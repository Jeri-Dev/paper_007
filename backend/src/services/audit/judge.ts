// Juez LLM del nivel 1: una llamada por afirmación con todas sus subafirmaciones sin resolver y las
// evidencias candidatas (texto + contexto + id + ubicación). Su respuesta se valida:
// - ids de subafirmación y de evidencia desconocidos se descartan;
// - la cita debe estar literalmente en una de las evidencias (`verifyQuote`); si no, se rebaja a not_found;
// - "contradicts" exige además que no haya un conflicto de calificadores (modelo, ajuste, subgrupo,
//   análisis) entre la subafirmación y la evidencia: si lo hay, son magnitudes distintas → not_found;
// - "supports" de una subafirmación con números que no aparecen en la evidencia se rebaja a parcial.

import * as z from 'zod'
import { verifyQuote, type LlmAsker } from '../../lib/llm-ask.js'
import { AUDIT_JUDGE_SYSTEM_PROMPT, buildAuditJudgeUserPrompt, type JudgePassage } from '../../prompts/audit.js'
import type { Claim } from '../claims.js'
import { describeLocation, type IndexedEvidence } from './evidence-index.js'
import { extractAuditNumbers, sameValue } from './numbers.js'
import type { SubWork } from './paper-level.js'

export const judgeSchema = z.object({
  subclaims: z.array(
    z.object({
      id: z.string(),
      relation: z.enum(['supports', 'partially_supports', 'contradicts', 'not_found']),
      evidenceIds: z.array(z.string()),
      quote: z.string(),
      explanation: z.string(),
    }),
  ),
})

export type JudgeAnswer = z.infer<typeof judgeSchema>
export type JudgeRelation = JudgeAnswer['subclaims'][number]['relation']

export type JudgeVerdict = {
  relation: JudgeRelation
  evidence: IndexedEvidence[]
  quote: string | null
  explanation: string
  /** Motivo si se rebajó la respuesta del modelo. */
  downgraded?: string
}

const MAX_TEXT = 420
const MAX_CONTEXT = 520

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

export function toPassage(e: IndexedEvidence): JudgePassage {
  const text = clip(e.evidence.text, MAX_TEXT)
  const context = clip(e.evidence.context, MAX_CONTEXT)
  return { id: e.evidence.id, location: describeLocation(e.evidence), text, context: context === text ? '' : context }
}

// --- Calificadores de una magnitud ---

type Qualifiers = { model?: string; adjustment?: 'adjusted' | 'unadjusted'; adjustedFor?: Set<string>; analysis?: string; stratum?: string }

const ADJ_WORDS = /\b(age|sex|gender|race|ethnicity|bmi|smoking|education|income|family|history|clinical|risk|factors?|covariates?|baseline)\b/gi

function qualifiersOf(text: string): Qualifiers {
  const t = text.toLowerCase()
  const q: Qualifiers = {}
  const model = t.match(/\bmodel\s*(\d+)\b/)
  if (model) q.model = model[1]
  if (/\b(?:unadjusted|crude|univariate|univariable|non-adjusted)\b/.test(t)) q.adjustment = 'unadjusted'
  else if (/\b(?:adjusted|multivariable|multivariate)\b/.test(t)) q.adjustment = 'adjusted'
  const set = new Set<string>()
  for (const m of t.matchAll(/\b([a-z]+(?:\s+and\s+[a-z]+)?)-adjusted\b/g)) for (const w of m[1]!.match(ADJ_WORDS) ?? []) set.add(w.replace(/s$/, ''))
  const forList = t.match(/\badjusted\s+(?:only\s+)?for\s+([^.;:)]{1,120})/)
  if (forList) for (const w of forList[1]!.match(ADJ_WORDS) ?? []) set.add(w.replace(/s$/, ''))
  if (set.size > 0) q.adjustedFor = set
  const analysis = t.match(/\b(sensitivity|secondary|subgroup|post[- ]hoc|per[- ]protocol|intention[- ]to[- ]treat|stratified)\b/)
  if (analysis) q.analysis = analysis[1]!.replace(/\s+/g, '-')
  const stratum = t.match(/[<≥>≤]\s*\d+(?:\.\d+)?\s*(?:years?|yr)/)
  if (stratum) q.stratum = stratum[0].replace(/\s+/g, '')
  return q
}

function sameSet(a: Set<string>, b: Set<string>): boolean {
  return a.size === b.size && [...a].every((x) => b.has(x))
}

/** ¿Describen magnitudes distintas (otro modelo, otro ajuste, otro subgrupo u otro análisis)? */
export function qualifierConflict(subclaim: string, evidence: string): string | null {
  const a = qualifiersOf(subclaim)
  const b = qualifiersOf(evidence)
  if (a.model && b.model && a.model !== b.model) return `model ${a.model} vs model ${b.model}`
  if (a.adjustment && b.adjustment && a.adjustment !== b.adjustment) return `${a.adjustment} vs ${b.adjustment} estimate`
  if (a.adjustedFor && b.adjustedFor && !sameSet(a.adjustedFor, b.adjustedFor)) return `adjusted for ${[...a.adjustedFor].join(', ')} vs ${[...b.adjustedFor].join(', ')}`
  if ((a.analysis ?? null) !== (b.analysis ?? null) && (a.analysis || b.analysis)) return `${a.analysis ?? 'main'} vs ${b.analysis ?? 'main'} analysis`
  if (a.stratum && b.stratum && a.stratum !== b.stratum) return `subgroup ${a.stratum} vs ${b.stratum}`
  return null
}

/** Valida y rebaja la respuesta del modelo para cada subafirmación pedida. */
export function validateJudgement(answer: JudgeAnswer, subs: SubWork[], passages: IndexedEvidence[]): Map<string, JudgeVerdict> {
  const byId = new Map(passages.map((p) => [p.evidence.id, p]))
  const out = new Map<string, JudgeVerdict>()
  for (const sub of subs) {
    const item = answer.subclaims.find((s) => s.id.trim() === sub.atom.id)
    if (!item) {
      out.set(sub.atom.id, { relation: 'not_found', evidence: [], quote: null, explanation: 'The model gave no answer for this part.', downgraded: 'no answer' })
      continue
    }
    if (item.relation === 'not_found') {
      out.set(sub.atom.id, { relation: 'not_found', evidence: [], quote: null, explanation: item.explanation })
      continue
    }
    const chosen = item.evidenceIds.map((id) => byId.get(id.trim().replace(/^\[|\]$/g, ''))).filter((e): e is IndexedEvidence => Boolean(e))
    // La cita debe estar en una evidencia elegida (o, si el modelo se equivocó de id, en otra de la lista).
    const holder =
      chosen.find((e) => verifyQuote(item.quote, `${e.evidence.text}\n${e.evidence.context}`)) ??
      passages.find((e) => verifyQuote(item.quote, `${e.evidence.text}\n${e.evidence.context}`))
    const quote = holder ? verifyQuote(item.quote, `${holder.evidence.text}\n${holder.evidence.context}`) : null
    if (!holder || !quote) {
      out.set(sub.atom.id, { relation: 'not_found', evidence: [], quote: null, explanation: item.explanation, downgraded: 'quote not found in the cited evidence' })
      continue
    }
    const evidence = chosen.includes(holder) ? chosen : [holder, ...chosen]
    if (item.relation === 'contradicts') {
      const conflict = qualifierConflict(sub.atom.text, `${holder.evidence.context} ${holder.evidence.text}`)
      if (conflict) {
        out.set(sub.atom.id, { relation: 'not_found', evidence: [], quote: null, explanation: item.explanation, downgraded: `different quantity (${conflict})` })
        continue
      }
    }
    if (item.relation === 'supports' && sub.nums.length > 0) {
      const evNums = evidence.flatMap((e) => extractAuditNumbers(`${e.evidence.text} ${e.evidence.context}`))
      const found = sub.nums.filter((n) => evNums.some((m) => sameValue(n, m))).length
      if (found === 0) {
        out.set(sub.atom.id, { relation: 'partially_supports', evidence, quote, explanation: item.explanation, downgraded: 'the evidence does not contain the reported values' })
        continue
      }
    }
    out.set(sub.atom.id, { relation: item.relation, evidence, quote, explanation: item.explanation })
  }
  return out
}

export async function judgeClaim(params: { claim: Claim; subs: SubWork[]; passages: IndexedEvidence[]; ask: LlmAsker; signal: AbortSignal }): Promise<Map<string, JudgeVerdict> | null> {
  const { claim, subs, passages, ask, signal } = params
  const answer = await ask({
    system: AUDIT_JUDGE_SYSTEM_PROMPT,
    user: buildAuditJudgeUserPrompt({
      claim: claim.statement,
      location: claim.location,
      subclaims: subs.map((s) => ({ id: s.atom.id, text: s.atom.text })),
      passages: passages.map(toPassage),
    }),
    schema: judgeSchema,
    signal,
  })
  return answer ? validateJudgement(answer, subs, passages) : null
}
