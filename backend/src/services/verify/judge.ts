// Juez del artículo (v4): UNA llamada por afirmación principal con sus partes sin resolver y los pasajes
// candidatos. Se valida la respuesta (adaptado del juez v3, audit/judge.ts):
// - ids desconocidos se descartan;
// - la cita debe estar literalmente en uno de los pasajes (`verifyQuote`); si no → not_found;
// - "contradicts" exige la misma magnitud (sin conflicto de modelo, ajuste, subgrupo o análisis);
// - "supports" de una parte con números que identifican algo exige que alguno esté en los pasajes citados
//   (los enteros pequeños como "18 loci" no cuentan: una conclusión se apoya en otros resultados).

import { config, isApiLlm } from '../../config.js'
import { verifyQuote, type LlmAsker } from '../../lib/llm-ask.js'
import { buildVerifyJudgeUserPrompt, VERIFY_JUDGE_SYSTEM_PROMPT, type VerifyPassage } from '../../prompts/verify.js'
import { describeLocation, type IndexedEvidence } from '../audit/evidence-index.js'
import { judgeSchema, qualifierConflict, type JudgeAnswer, type JudgeRelation } from '../audit/judge.js'
import { evidenceNumbers, numberStrength, sameValue, type AuditNumber } from '../audit/numbers.js'

export type JudgePart = { id: string; text: string; nums: AuditNumber[] }

export type PartVerdict = {
  relation: JudgeRelation
  evidence: IndexedEvidence[]
  quote: string | null
  explanation: string
  /** Motivo si se rebajó la respuesta del modelo. */
  downgraded?: string
}

const MAX_TEXT = 420
const MAX_CONTEXT = 520
const MAX_CONTEXT_API = 1400

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/**
 * Ventana del contexto (párrafo completo) centrada en la frase encontrada: cortar desde el inicio del
 * párrafo dejaba fuera los datos que siguen a la frase. Con modelos por API la ventana es más amplia.
 */
function contextWindow(text: string, context: string, max: number): string {
  const c = context.replace(/\s+/g, ' ').trim()
  if (c.length <= max) return c
  const anchor = c.indexOf(text.replace(/\s+/g, ' ').trim().slice(0, 40))
  const center = anchor >= 0 ? anchor + Math.min(text.length, max) / 2 : 0
  const start = Math.max(0, Math.min(c.length - max, Math.round(center - max / 2)))
  return `${start > 0 ? '…' : ''}${c.slice(start, start + max)}${start + max < c.length ? '…' : ''}`
}

export function passageOf(e: IndexedEvidence): VerifyPassage {
  const text = clip(e.evidence.text, MAX_TEXT)
  const context = contextWindow(e.evidence.text, e.evidence.context, isApiLlm(config.llm) ? MAX_CONTEXT_API : MAX_CONTEXT)
  const section = e.section && !e.isTable && !e.isFigure && e.evidence.location.type !== 'paper' ? `, § ${clip(e.section, 60)}` : ''
  return { id: e.evidence.id, location: `${describeLocation(e.evidence)}${section}`, text, context: context === text ? '' : context }
}

function holderText(e: IndexedEvidence): string {
  return `${e.evidence.text}\n${e.evidence.context}`
}

export function validateAnswer(answer: JudgeAnswer, parts: JudgePart[], passages: IndexedEvidence[]): Map<string, PartVerdict> {
  const byId = new Map(passages.map((p) => [p.evidence.id, p]))
  const out = new Map<string, PartVerdict>()
  for (const part of parts) {
    const item = answer.subclaims.find((s) => s.id.trim() === part.id)
    if (!item) {
      out.set(part.id, { relation: 'not_found', evidence: [], quote: null, explanation: 'The judge gave no answer for this part.', downgraded: 'no answer' })
      continue
    }
    const explanation = item.explanation.trim().slice(0, 300)
    if (item.relation === 'not_found') {
      out.set(part.id, { relation: 'not_found', evidence: [], quote: null, explanation })
      continue
    }
    const chosen = item.evidenceIds.map((id) => byId.get(id.trim().replace(/^\[|\]$/g, ''))).filter((e): e is IndexedEvidence => Boolean(e))
    const holder = chosen.find((e) => verifyQuote(item.quote, holderText(e))) ?? passages.find((e) => verifyQuote(item.quote, holderText(e)))
    const quote = holder ? verifyQuote(item.quote, holderText(holder)) : null
    if (!holder || !quote) {
      out.set(part.id, { relation: 'not_found', evidence: [], quote: null, explanation, downgraded: 'quote not found in the cited passages' })
      continue
    }
    const evidence = [holder, ...chosen.filter((e) => e !== holder)]
    if (item.relation === 'contradicts') {
      const conflict = qualifierConflict(part.text, `${holder.evidence.context} ${holder.evidence.text}`)
      if (conflict) {
        out.set(part.id, { relation: 'not_found', evidence: [], quote: null, explanation, downgraded: `different quantity (${conflict})` })
        continue
      }
    }
    const strong = part.nums.filter((n) => numberStrength(n) !== 'weak')
    if (item.relation === 'supports' && strong.length > 0) {
      const found = evidence.flatMap((e) => evidenceNumbers(`${e.evidence.text} ${e.evidence.context}`))
      if (!strong.some((n) => found.some((m) => sameValue(n, m)))) {
        out.set(part.id, { relation: 'partially_supports', evidence, quote, explanation, downgraded: 'the cited passages do not contain the reported values' })
        continue
      }
    }
    out.set(part.id, { relation: item.relation, evidence, quote, explanation })
  }
  return out
}

export async function judgeParts(params: {
  claim: string
  location: string
  parts: JudgePart[]
  passages: IndexedEvidence[]
  ask: LlmAsker
  signal: AbortSignal
}): Promise<Map<string, PartVerdict> | null> {
  const answer = await params.ask({
    system: VERIFY_JUDGE_SYSTEM_PROMPT,
    user: buildVerifyJudgeUserPrompt({
      claim: params.claim,
      location: params.location,
      parts: params.parts.map((p) => ({ id: p.id, text: p.text })),
      passages: params.passages.map(passageOf),
    }),
    schema: judgeSchema,
    signal: params.signal,
  })
  return answer ? validateAnswer(answer, params.parts, params.passages) : null
}
