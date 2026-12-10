// Etapa "paper" del flujo v4 (CONTRACT v4.1 paso 4): cada afirmación principal frente al artículo COMPLETO
// (resultados, tablas, figuras, métodos, suplementos y correcciones) a través del registro de evidencias.
// Nunca afirmación contra afirmación: la propia frase y las secciones de resumen (Abstract, Introduction,
// Conclusions; la Discusión solo si informa datos) no cuentan como evidencia.
// Por afirmación: partes atómicas (audit/atomize) → correcciones publicadas → apoyo numérico determinista
// → UNA llamada al juez con los ~12 mejores pasajes para lo que quede → veredicto, justificación y citas.

import { createLlmAsker, type LlmAsker } from '../../lib/llm-ask.js'
import { atomize } from '../audit/atomize.js'
import { correctionFor, parseCorrections, type CorrectionDirective } from '../audit/corrections.js'
import { buildIndex, type EvidenceIndex, type IndexedEvidence } from '../audit/evidence-index.js'
import { evidenceNumbers, looseKey, numberStrength, sameValue, type AuditNumber } from '../audit/numbers.js'
import { decidePaper, ownItems, subWork, type SubWork } from '../audit/paper-level.js'
import type { Verdict } from '../checks/types.js'
import type { EvidenceRegistry } from '../evidence/types.js'
import type { VerifyAgainstPaper } from '../review-dossier/interfaces.js'
import type { Citation, ClaimVerification, EvidenceKind, MainClaim } from '../review-dossier/types.js'
import { dedupeCitations, evidenceCitation, evidenceKindOf } from './citations.js'
import { judgeParts, type PartVerdict } from './judge.js'
import { gatherPassages, rowIndex } from './retrieval.js'
import { verifyLlmMaxCalls } from './settings.js'

export type VerifyPaperOptions = {
  /** Para pruebas: sustituye al modelo. */
  ask?: LlmAsker
  /** Tope de llamadas al juez (por defecto VERIFY_LLM_MAX_CALLS o 20; 0 = solo determinista). */
  maxLlmCalls?: number
  /** Pasajes por llamada al juez (por defecto 12). */
  maxPassages?: number
}

const DEFAULT_PASSAGES = 12
const MAX_CITATIONS = 4

/**
 * Partes interpretativas sin un número que identifique la magnitud (solo enteros pequeños como "18 loci"):
 * se juzgan frente a los resultados concretos, nunca por coincidencia de un número pequeño.
 */
const INTERPRETIVE =
  /\b(?:better|worse|only|slight(?:ly)?|modest(?:ly)?|marginal(?:ly)?|improv\w*|predict\w*|suggest\w*|indicat\w*|support\w*|demonstrat\w*|effective\w*|important\w*|significant\w*|substantial\w*|strong(?:ly)?|weak(?:ly)?|robust\w*|superior|inferior|outperform\w*|associated|reliabl\w*|accurate\w*)\b/i

type PartStatus = 'supported' | 'partial' | 'contradicted' | 'not_found'

type PartState = {
  sub: SubWork
  status: PartStatus
  evidence: IndexedEvidence[]
  quote: string | null
  explanation: string
  via: 'deterministic' | 'judge' | 'correction' | null
}

export const verifyAgainstPaper: VerifyAgainstPaper = (input) => createVerifyAgainstPaper()(input)

export function createVerifyAgainstPaper(options: VerifyPaperOptions = {}): VerifyAgainstPaper {
  return async (input) => {
    const index = buildIndex(input.registry)
    const maxCalls = options.maxLlmCalls ?? verifyLlmMaxCalls()
    const state: State = {
      paperId: input.paperId,
      registry: input.registry,
      index,
      rows: rowIndex(index),
      directives: parseCorrections(index.corrections),
      ask: maxCalls > 0 ? (options.ask ?? createLlmAsker({ label: 'verify' }).ask) : null,
      maxCalls,
      calls: 0,
      maxPassages: options.maxPassages ?? DEFAULT_PASSAGES,
      signal: input.signal,
    }
    const out: ClaimVerification[] = []
    const total = input.claims.length
    for (const [i, claim] of input.claims.entries()) {
      input.signal.throwIfAborted()
      input.progress({ message: `Checking claim ${i + 1} of ${total} against the paper`, done: i, total })
      out.push(await verifyClaim(claim, state))
    }
    input.progress({ message: 'Paper check finished', done: total, total })
    const counts = out.reduce<Record<string, number>>((acc, v) => ({ ...acc, [v.verdict]: (acc[v.verdict] ?? 0) + 1 }), {})
    console.log(`[${input.paperId}] verificación frente al artículo: ${JSON.stringify(counts)}, ${state.calls} llamada(s) al juez`)
    return out
  }
}

type State = {
  paperId: string
  registry: EvidenceRegistry
  index: EvidenceIndex
  rows: Map<string, IndexedEvidence>
  directives: CorrectionDirective[]
  ask: LlmAsker | null
  maxCalls: number
  calls: number
  maxPassages: number
  signal: AbortSignal
}

/** ¿Sección de resumen o interpretación? (Abstract, Introduction, Conclusions...; la Discusión aparte). */
const JUDGE_MATERIAL_KINDS = new Set<string>(['context', 'code', 'code-output'])

function isSummary(e: IndexedEvidence): boolean {
  return e.summary
}

function isDiscussion(e: IndexedEvidence): boolean {
  return /\bdiscussion\b/i.test(e.section ?? '')
}

function hasData(e: IndexedEvidence): boolean {
  return e.numbers.some((n) => numberStrength(n) !== 'weak')
}

/** Portada del artículo (título, autores, filiaciones): frases sin sección antes de la primera con sección. */
function frontMatter(index: EvidenceIndex): Set<IndexedEvidence> {
  const out = new Set<IndexedEvidence>()
  for (const e of index.corpus) {
    if (e.evidence.source.kind !== 'paper') continue
    if (e.section || e.isTable || e.isFigure) break
    out.add(e)
  }
  return out
}

/**
 * Evidencias que pueden respaldar la afirmación: artículo, suplementos y correcciones, sin la propia
 * ubicación, sin frases que la repiten y sin resúmenes (la Discusión, solo los pasajes con datos).
 */
export function allowedEvidence(claim: MainClaim, index: EvidenceIndex): { judge: IndexedEvidence[]; strict: IndexedEvidence[] } {
  const own = new Set(ownItems(claim, index))
  const keys = [looseKey(claim.quote), looseKey(claim.statement)].filter((k) => k.length >= 20)
  // Una frase de Resultados/Métodos que repite la del resumen ES la evidencia primaria; solo se descartan
  // las repeticiones en otras secciones de resumen (Abstract, Introducción, Discusión, Conclusiones).
  const restates = (e: IndexedEvidence) =>
    isSummary(e) && !e.isTable && e.key.length >= 25 && keys.some((k) => k.includes(e.key) || (k.length >= 25 && e.key.includes(k)))
  const front = frontMatter(index)
  const base = index.corpus.filter((e) => !own.has(e) && !restates(e) && !front.has(e))
  // El juez también ve las notas de los autores (README), el código entregado y el resultado de
  // ejecutarlo: afirmaciones sobre cómo se generaron o analizaron los datos se verifican ahí. Las
  // transcripciones de datos ('data') no: harían circular la verificación de cifras publicadas.
  const materials = index.all.filter((e) => JUDGE_MATERIAL_KINDS.has(e.evidence.source.kind))
  const judge = [...base.filter((e) => !isSummary(e) || (isDiscussion(e) && hasData(e))), ...materials]
  const strict = base.filter((e) => !isSummary(e))
  return { judge, strict }
}

async function verifyClaim(claim: MainClaim, state: State): Promise<ClaimVerification> {
  const { index } = state
  const { judge: judgePool, strict } = allowedEvidence(claim, index)
  const own = ownItems(claim, index)
  const subs = atomize(claim).map(subWork)
  const parts: PartState[] = []
  const seeds: IndexedEvidence[] = []
  const notes: string[] = []

  for (const sub of subs) {
    const part: PartState = { sub, status: 'not_found', evidence: [], quote: null, explanation: '', via: null }
    parts.push(part)
    // 1) Correcciones publicadas (prevalecen sobre el original).
    const correction = correctionFor(claim, sub, state.directives)
    if (correction?.outcome === 'corrected' || correction?.outcome === 'consistent') {
      const d = correction.directive
      const holder = index.byId.get(d.evidence.id)
      part.status = correction.outcome === 'corrected' ? 'contradicted' : 'supported'
      part.evidence = holder ? [holder] : []
      part.quote = d.quote
      part.via = 'correction'
      part.explanation =
        correction.outcome === 'corrected' ? 'A published correction gives a different value for this quantity.' : 'The value matches the published correction.'
      continue
    }
    if (correction?.outcome === 'noted') notes.push('A published correction concerns this result but gives no value to compare with.')
    // 2) Apoyo numérico determinista (no para partes interpretativas).
    const identifying = sub.nums.some((n) => numberStrength(n) !== 'weak')
    if (sub.nums.length > 0 && (identifying || !INTERPRETIVE.test(sub.atom.text))) {
      const d = decidePaper({ claim, sub, role: 'summary', own, pool: strict })
      if (d.unit) seeds.push(...d.unit.items)
      if (d.status === 'supported') {
        part.status = 'supported'
        part.evidence = d.evidence
        part.via = 'deterministic'
        continue
      }
      if (d.status === 'partial') {
        part.status = 'partial'
        part.evidence = d.evidence
        part.via = 'deterministic'
        part.explanation = d.note
      }
    }
  }

  // 3) Juez: una llamada con las partes sin resolver.
  const pending = parts.filter((p) => p.status === 'not_found' || p.status === 'partial')
  let judgeNote = ''
  let passagesShown = 0
  if (pending.length > 0) {
    if (!state.ask) judgeNote = 'the LLM judge is disabled (VERIFY_LLM_MAX_CALLS=0)'
    else if (state.calls >= state.maxCalls) judgeNote = `the LLM judge call limit (${state.maxCalls}) was reached`
    else {
      const passages = gatherPassages({
        registry: state.registry,
        index,
        rows: state.rows,
        allowed: new Set(judgePool),
        parts: pending.map((p) => ({ text: p.sub.atom.text, numbers: p.sub.nums })),
        claimText: `${claim.statement} ${claim.quote}`,
        seeds,
        limit: state.maxPassages,
      })
      passagesShown = passages.length
      if (passages.length === 0) judgeNote = 'no passage shares its terms or values'
      else {
        state.calls++
        let verdicts: Map<string, PartVerdict> | null = null
        try {
          verdicts = await judgeParts({
            claim: claim.statement,
            location: claim.location,
            parts: pending.map((p) => ({ id: p.sub.atom.id, text: p.sub.atom.text, nums: p.sub.nums })),
            passages,
            ask: state.ask,
            signal: state.signal,
          })
        } catch (error) {
          if (state.signal.aborted) throw error
          console.warn(`[verificación] juez fallido para ${claim.id}: ${error instanceof Error ? error.message : error}`)
        }
        if (!verdicts) judgeNote = 'the LLM judge did not answer'
        for (const p of pending) {
          const v = verdicts?.get(p.sub.atom.id)
          if (!v || v.relation === 'not_found') {
            if (v?.downgraded) notes.push(`A judge answer was rejected (${v.downgraded}).`)
            continue
          }
          p.status = v.relation === 'supports' ? 'supported' : v.relation === 'contradicts' ? 'contradicted' : 'partial'
          p.evidence = v.evidence
          p.quote = v.quote
          p.explanation = v.explanation
          p.via = 'judge'
        }
      }
    }
  }

  const verification = conclude(claim, parts, state, { judgeNote, passagesShown, notes })
  for (const c of verification.citations) {
    const id = parts.flatMap((p) => p.evidence).find((e) => evidenceCitation(state.paperId, e.evidence).label === c.label)?.evidence.id
    if (id) safeLink(state.registry, id, claim.id)
  }
  return verification
}

function safeLink(registry: EvidenceRegistry, evidenceId: string, claimId: string) {
  try {
    registry.link(evidenceId, claimId)
  } catch (error) {
    console.warn(`[verificación] no se pudo enlazar ${evidenceId} con ${claimId}: ${error instanceof Error ? error.message : error}`)
  }
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Ubicación corta para la justificación (sin el ID del artículo). */
function where(paperId: string, e: IndexedEvidence): string {
  return evidenceCitation(paperId, e.evidence).label.slice(paperId.length + 3)
}

/** Frase de la evidencia que contiene alguno de los valores (para citar solo lo pertinente de un párrafo o nota). */
function focusQuote(text: string, nums: AuditNumber[]): string | null {
  if (nums.length === 0 || text.length <= 200) return null
  const sentences = text.split(/(?<=[.;])\s+(?=[A-Z(*])/)
  const hit = sentences.find((s) => evidenceNumbers(s).some((m) => nums.some((n) => sameValue(n, m))))
  return hit && hit.length < text.length ? hit.trim() : null
}

function partCitations(paperId: string, p: PartState): Citation[] {
  if (p.evidence.length === 0) return []
  const [first, ...rest] = p.evidence
  const quoteOf = (e: IndexedEvidence) => (p.via === 'deterministic' ? focusQuote(e.evidence.text, p.sub.nums) : null)
  const out = [evidenceCitation(paperId, first!.evidence, p.quote ?? quoteOf(first!))]
  for (const e of rest.slice(0, p.via === 'deterministic' ? 2 : 1)) out.push(evidenceCitation(paperId, e.evidence, quoteOf(e)))
  return out
}

function sentence(text: string): string {
  const t = text.trim()
  if (!t) return ''
  return /[.!?]$/.test(t) ? t : `${t}.`
}

function conclude(
  claim: MainClaim,
  parts: PartState[],
  state: State,
  info: { judgeNote: string; passagesShown: number; notes: string[] },
): ClaimVerification {
  const { paperId } = state
  const contradicted = parts.filter((p) => p.status === 'contradicted')
  const supported = parts.filter((p) => p.status === 'supported')
  let verdict: Verdict
  let rationale: string
  let cited: PartState[]
  if (contradicted.length > 0) {
    verdict = 'contradicted'
    const p = contradicted[0]!
    const at = p.evidence[0] ? where(paperId, p.evidence[0]) : 'the paper'
    const quote = p.quote ? `: "${clip(p.quote, 160)}"` : ''
    rationale =
      p.via === 'correction'
        ? `A published correction (${at}) gives a different value for this result${quote}.`
        : `${at} reports a different result for the same quantity${quote}. ${sentence(p.explanation)}`.trim()
    cited = [...contradicted, ...supported]
  } else if (supported.length === parts.length && parts.length > 0) {
    verdict = 'verified'
    cited = supported
    const judged = supported.find((p) => p.via === 'judge')
    const places = [...new Set(supported.flatMap((p) => p.evidence.slice(0, 1)).map((e) => where(paperId, e)))].slice(0, 3)
    if (judged && supported.length === 1) {
      rationale = `Backed by ${places[0]}${judged.quote ? `: "${clip(judged.quote, 160)}"` : ''}. ${sentence(judged.explanation)}`.trim()
    } else if (supported.every((p) => p.via === 'deterministic')) {
      const values = [...new Set(supported.flatMap((p) => p.sub.nums.map((n) => n.raw)))].slice(0, 6)
      rationale = `The same values (${values.join(', ')}) for the same quantities are reported in ${places.join('; ')}, outside the claim's own sentence.`
    } else {
      rationale = `All ${parts.length} parts are backed by the paper (${places.join('; ')}).${judged ? ` ${sentence(judged.explanation)}` : ''}`
    }
  } else {
    verdict = 'cannot_assess'
    cited = [...supported, ...parts.filter((p) => p.status === 'partial')]
    const searched = "the results, tables, figures, methods, supplements and corrections (excluding the claim's own sentence and the summary sections)"
    const missing = parts.filter((p) => p.status !== 'supported')
    const why = info.judgeNote ? `; ${info.judgeNote}` : ''
    if (supported.length > 0) {
      rationale = `Only ${supported.length} of ${parts.length} parts are backed by the paper (${[...new Set(supported.map((p) => (p.evidence[0] ? where(paperId, p.evidence[0]) : 'the paper')))].slice(0, 2).join('; ')}); nothing in ${searched} establishes "${clip(missing[0]!.sub.atom.text, 100)}"${why}.`
    } else {
      const partial = missing.find((p) => p.status === 'partial' && p.explanation)
      rationale = `Nothing in ${searched} establishes this claim${why}.${partial ? ` ${sentence(partial.explanation)}` : ''}`
    }
  }
  if (info.notes.length > 0 && verdict !== 'verified') rationale = `${rationale} ${info.notes[0]}`
  const citations = dedupeCitations(cited.flatMap((p) => partCitations(paperId, p))).slice(0, MAX_CITATIONS)
  const kinds = new Set<EvidenceKind>()
  for (const p of cited) for (const e of p.evidence) if (citations.some((c) => c.label === evidenceCitation(paperId, e.evidence).label)) kinds.add(evidenceKindOf(e.evidence.source.kind))
  return { claimId: claim.id, number: claim.number, verdict, rationale: rationale.replace(/\s+/g, ' ').trim(), citations, evidenceKinds: [...kinds] }
}
