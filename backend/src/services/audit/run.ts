// Capas 3 y 4 de la auditoría v3 (CONTRACT v3.1–v3.4): para cada afirmación, subafirmaciones atómicas y
// cuatro niveles de verificación informados por separado, con su estado final, evidencias enlazadas en el
// registro, justificación y recurso que faltaría.
// Orden por afirmación: atomizar → propia ubicación y papel (primaria/resumen) → nivel 1 determinista →
// juez LLM (una llamada por afirmación, con tope AUDIT_LLM_MAX_CALLS) → nivel 2 (coherencia y correcciones)
// → niveles 3 y 4 (hallazgos de las verificaciones) → estado.

import { createLlmAsker, type LlmAsker } from '../../lib/llm-ask.js'
import type { Claim } from '../claims.js'
import { computeVeracityV3 } from '../veracity.js'
import type { EvidenceRegistry } from '../evidence/types.js'
import { atomize } from './atomize.js'
import { correctionFor, parseCorrections, type CorrectionDirective } from './corrections.js'
import { buildIndex, CORPUS_KINDS, describeLocation, snippet, type EvidenceIndex, type IndexedEvidence } from './evidence-index.js'
import { externalLevels, reproductionLevels } from './findings.js'
import { judgeClaim, type JudgeVerdict } from './judge.js'
import { looseKey } from './numbers.js'
import { bestUnit, claimRole, decidePaper, findConsistent, ownItems, subWork, type ClaimRole, type PaperDecision, type SubWork, type Unit } from './paper-level.js'
import { aggregateConsistency, aggregateExternal, aggregatePaper, aggregateReproduction, decideStatus } from './status.js'
import type {
  ClaimAudit,
  ClaimLevels,
  ConsistencyLevel,
  LevelResult,
  PaperLevel,
  RunAudit,
  RunAuditInput,
  SubClaim,
  VerificationMethod,
} from './types.js'

export type AuditOptions = {
  /** Para pruebas: sustituye al modelo. */
  ask?: LlmAsker
  /** Tope de llamadas al juez (por defecto AUDIT_LLM_MAX_CALLS o 150; 0 = solo determinista). */
  maxLlmCalls?: number
  /** Evidencias por llamada al juez. */
  maxPassages?: number
}

const DEFAULT_MAX_CALLS = 150
const DEFAULT_PASSAGES = 10

export function auditLlmMaxCalls(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.AUDIT_LLM_MAX_CALLS
  if (raw === undefined || raw.trim() === '') return DEFAULT_MAX_CALLS
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_MAX_CALLS
}

export const runAudit: RunAudit = (input) => createRunAudit()(input)

export function createRunAudit(options: AuditOptions = {}): RunAudit {
  return async (input) => {
    const index = buildIndex(input.registry)
    const directives = parseCorrections(index.corrections)
    const maxCalls = options.maxLlmCalls ?? auditLlmMaxCalls()
    const ask = maxCalls > 0 ? (options.ask ?? createLlmAsker({ label: 'audit' }).ask) : null
    const state: AuditState = {
      input,
      index,
      directives,
      ask,
      maxCalls,
      calls: 0,
      maxPassages: options.maxPassages ?? DEFAULT_PASSAGES,
      dataResource: detectDataResource(index),
      transcribedData: detectTranscribedData(index),
    }
    const audits: ClaimAudit[] = []
    const total = input.claims.length
    for (const [i, claim] of input.claims.entries()) {
      input.signal.throwIfAborted()
      input.progress({ message: `Auditing ${i + 1} of ${total} claims`, done: i, total })
      const audit = await auditClaim(claim, state)
      for (const id of audit.evidenceIds) safeLink(input.registry, id, claim.id)
      audits.push(audit)
    }
    input.progress({ message: 'Audit finished', done: total, total })
    const counts = audits.reduce<Record<string, number>>((acc, a) => ({ ...acc, [a.status]: (acc[a.status] ?? 0) + 1 }), {})
    console.log(`[${input.paperId}] auditoría: ${JSON.stringify(counts)}, ${state.calls} llamada(s) al juez`)
    const importance = new Map(input.claims.map((c) => [c.id, c.importance]))
    const veracity = computeVeracityV3(audits.map((a) => ({ status: a.status, importance: importance.get(a.claimId) ?? 'secondary', levels: a.levels })))
    return { audits, veracity }
  }
}

type AuditState = {
  input: RunAuditInput
  index: EvidenceIndex
  directives: CorrectionDirective[]
  ask: LlmAsker | null
  maxCalls: number
  calls: number
  maxPassages: number
  dataResource: string | null
  /** Los autores dicen que los datos entregados son transcripciones de las cifras publicadas. */
  transcribedData: boolean
}

function safeLink(registry: EvidenceRegistry, evidenceId: string, claimId: string) {
  try {
    registry.link(evidenceId, claimId)
  } catch (error) {
    console.warn(`[auditoría] no se pudo enlazar ${evidenceId} con ${claimId}: ${error instanceof Error ? error.message : error}`)
  }
}

/** Recurso de datos que los autores declaran no disponible (README/notas). */
export function detectDataResource(index: EvidenceIndex): string | null {
  const text = index.context.map((e) => `${e.evidence.text} ${e.evidence.context}`).join(' ')
  if (/controlled[- ]access|dbgap|data use agreement|restricted[- ]access/i.test(text)) return 'participant-level data (controlled access)'
  if (/available (?:up)?on (?:reasonable )?request/i.test(text)) return 'participant-level data (available from the authors on request)'
  return null
}

/** README/notas: los CSV se hicieron a partir de las cifras publicadas (transcripción, no datos independientes). */
export function detectTranscribedData(index: EvidenceIndex): boolean {
  const text = index.context.map((e) => `${e.evidence.text} ${e.evidence.context}`).join(' ')
  return /b(?:made|built|created|derived|taken|transcribed|extracted|compiled)\s+from\s+the\s+(?:paper|article|published)|published\s+summary\s+(?:numbers|statistics|values|data)|transcri(?:bed|ption)s?\s+of\s+the\s+(?:paper|published)/i.test(text)
}

type SubState = {
  sub: SubWork
  decision: PaperDecision & { unit: Unit | null }
  judge?: JudgeVerdict
  judgeNote?: string
}

function ids(items: IndexedEvidence[]): string[] {
  return [...new Set(items.map((e) => e.evidence.id))]
}

function quoted(text: string, max = 160): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return `"${t.length > max ? `${t.slice(0, max - 1)}…` : t}"`
}

function whereFound(items: IndexedEvidence[], max = 2): string {
  const parts = items.slice(0, max).map((e) => `${describeLocation(e.evidence)}: ${quoted(snippet(e.evidence, 140))}`)
  const more = items.length > max ? ` (and ${items.length - max} more)` : ''
  return `${parts.join('; ')}${more}`
}

function scopeText(index: EvidenceIndex): string {
  const s = index.scope
  const parts = [`the full text (${s.pages} page${s.pages === 1 ? '' : 's'})`]
  if (s.tables) parts.push(`${s.tables} table${s.tables === 1 ? '' : 's'}`)
  if (s.figures) parts.push(`${s.figures} figure${s.figures === 1 ? '' : 's'}`)
  if (s.supplements) parts.push(`${s.supplements} supplement${s.supplements === 1 ? '' : 's'}`)
  if (s.corrections) parts.push(`${s.corrections} published correction${s.corrections === 1 ? '' : 's'}`)
  return parts.join(', ')
}

/** La evidencia repite la propia cita (misma página). */
function overlapsQuote(e: IndexedEvidence, claim: Claim, quoteKey: string): boolean {
  return e.page === claim.page && e.key.length >= 15 && quoteKey.includes(e.key)
}

/** Candidatas para el juez: búsqueda del registro + coincidencia de términos + unidad parcial, por turnos. */
function gatherPassages(state: AuditState, claim: Claim, role: ClaimRole, pending: SubState[], allowed: Set<IndexedEvidence>): IndexedEvidence[] {
  const { index, input } = state
  const lists: IndexedEvidence[][] = pending.map(({ sub, decision }) => {
    const list: IndexedEvidence[] = [...(decision.unit?.items ?? [])]
    try {
      const found = input.registry.search({
        text: sub.atom.text,
        numbers: sub.nums.map((n) => n.raw),
        kinds: CORPUS_KINDS,
        ...(role === 'summary' ? { exclude: { page: claim.page, quote: claim.quote } } : {}),
        limit: 12,
      })
      for (const r of found) {
        const e = index.byId.get(r.evidence.id)
        if (e) list.push(e)
      }
    } catch (error) {
      console.warn(`[auditoría] búsqueda en el registro fallida: ${error instanceof Error ? error.message : error}`)
    }
    const byTerms = [...allowed]
      .map((e) => ({ e, shared: [...sub.terms].filter((t) => e.terms.has(t)).length }))
      .filter((x) => x.shared >= 2)
      .sort((a, b) => b.shared - a.shared || a.e.order - b.e.order)
      .slice(0, 6)
      .map((x) => x.e)
    list.push(...byTerms)
    return list.filter((e) => allowed.has(e))
  })
  const out: IndexedEvidence[] = []
  const seen = new Set<IndexedEvidence>()
  for (let round = 0; out.length < state.maxPassages && lists.some((l) => l.length > round); round++) {
    for (const list of lists) {
      const e = list[round]
      if (e && !seen.has(e) && out.length < state.maxPassages) {
        seen.add(e)
        out.push(e)
      }
    }
  }
  return out
}

function paperLevelOf(s: SubState, state: AuditState, role: ClaimRole): LevelResult<PaperLevel> & { justification: string } {
  const { decision, judge, sub } = s
  if (judge && judge.relation !== 'not_found') {
    const status: PaperLevel = judge.relation === 'supports' ? 'supported' : judge.relation === 'partially_supports' ? 'partial' : 'contradicted'
    const where = `${describeLocation(judge.evidence[0]!.evidence)}: ${quoted(judge.quote ?? snippet(judge.evidence[0]!.evidence))}`
    const verb = status === 'supported' ? 'Supported by' : status === 'partial' ? 'Partly supported by' : 'Contradicted by'
    const extra = judge.downgraded ? ` (downgraded: ${judge.downgraded})` : ''
    return { status, evidenceIds: ids(judge.evidence), note: `${verb} ${where}.`, justification: `${verb} ${where}. ${judge.explanation}${extra}`.trim() }
  }
  if (decision.status === 'supported' || decision.status === 'partial') {
    const where = decision.evidence.length > 0 ? whereFound(decision.evidence) : null
    let justification: string
    if (decision.own && decision.status === 'supported' && decision.evidence.every((e) => !decision.unit?.items.includes(e))) {
      justification = sub.atom.cell
        ? `${decision.note}${where ? ` ${where}.` : ''}`
        : `Reported at its own location (${where ?? `${s.sub.atom.quote ? quoted(s.sub.atom.quote) : 'the claim quote'}`}).`
    } else {
      justification = `${decision.note}${where ? ` Found in ${where}.` : ''}`
    }
    return { status: decision.status, evidenceIds: ids(decision.evidence), note: decision.note, justification }
  }
  const values = sub.nums.length > 0 ? `${sub.nums.map((n) => n.raw).join(', ')} for this quantity` : 'this statement'
  const excluded = role === 'summary' ? " (excluding the claim's own sentence and other summary sections)" : ''
  const judged = s.judgeNote ? ` ${s.judgeNote}` : ''
  const note = `Not located in ${scopeText(state.index)}${excluded}.`
  return { status: 'not_located', evidenceIds: [], note, justification: `Searched ${scopeText(state.index)}${excluded}; no passage reports ${values}.${judged}` }
}

function consistencyOf(s: SubState, claim: Claim, state: AuditState, pool: IndexedEvidence[], otherStudy: boolean): LevelResult<ConsistencyLevel> & { justification: string; method?: VerificationMethod } {
  const correction = correctionFor(claim, s.sub, state.directives)
  const where = correction ? describeLocation(correction.directive.evidence) : ''
  const q = correction ? quoted(correction.directive.quote, 220) : ''
  if (correction?.outcome === 'corrected') {
    const target = correction.directive.figure && !correction.directive.table ? `${correction.directive.figure}${correction.directive.panel ? `, Panel ${correction.directive.panel}` : ''}` : 'this value'
    const note = `A published correction gives a different value for ${target} (${where}): ${q}.`
    return { status: 'corrected', evidenceIds: [correction.directive.evidence.id], note, justification: note, method: 'correction-check' }
  }
  if (correction?.outcome === 'consistent') {
    const note = `Matches the corrected value in the published correction (${where}): ${q}.`
    return { status: 'consistent', evidenceIds: [correction.directive.evidence.id], note, justification: note, method: 'correction-check' }
  }
  // Corrección sin valor con el que comparar: se menciona, sin cambiar la coherencia.
  const noted = correction
    ? {
        ids: [correction.directive.evidence.id],
        text: ` A published correction concerns this (${where}): ${q}; it gives no value to compare with, so nothing shows that the submitted paper's values differ.`,
        method: 'correction-check' as const,
      }
    : null
  if (s.judge?.relation === 'contradicts' && s.sub.nums.length > 0) {
    const e = s.judge.evidence[0]!
    const note = `Another passage reports a different value for the same quantity (${describeLocation(e.evidence)}: ${quoted(s.judge.quote ?? snippet(e.evidence))}).`
    return { status: 'inconsistent', evidenceIds: ids(s.judge.evidence), note, justification: `${note}${noted?.text ?? ''}`, method: 'llm-judge' }
  }
  // Otro estudio: los valores del propio artículo son de otra población, no una mención de la misma magnitud.
  const unit = otherStudy ? null : findConsistent(s.sub, claim, pool)
  if (unit) {
    const note = `Consistent with ${whereFound(unit.items, 1)}.`
    return { status: 'consistent', evidenceIds: [...ids(unit.items), ...(noted?.ids ?? [])], note, justification: `${note}${noted?.text ?? ''}`, ...(noted ? { method: noted.method } : {}) }
  }
  const note = s.sub.nums.length > 0 ? 'No other mention of the same quantity to compare with.' : 'No values to compare.'
  return { status: 'not_applicable', evidenceIds: noted?.ids ?? [], note, justification: noted?.text.trim() ?? '', ...(noted ? { method: noted.method } : {}) }
}

function methodsOf(items: IndexedEvidence[]): VerificationMethod[] {
  return items.map((e) => (e.isTable ? 'table-lookup' : e.isFigure ? 'figure-lookup' : e.evidence.source.kind === 'correction' ? 'correction-check' : 'text-search'))
}

function citesWork(claim: Claim): boolean {
  if (claim.citedReferences.length > 0 || claim.references.citations.length > 0) return true
  if (claim.type === 'background') return true
  const quote = claim.quote.trim()
  // Superíndice de cita al final de la frase ("… alone.18,19", "… diabetes.6", "… was 0.58.15").
  if (/[a-z)][.,;]\d{1,3}(?:[,–-]\d{1,3})*\s*$/i.test(quote) || /\d\.\d+\.\d{1,3}(?:[,–-]\d{1,3})*\s*$/.test(quote)) return true
  // Resultados de otros estudios ("In the Botnia study", "In a UK study", "previous studies").
  return OTHER_STUDY.test(claim.statement)
}

const OTHER_STUDY =
  /\b(?:in|from)\s+(?:the|a|an|another|other|previous|prior|earlier)\s+(?:[A-Z][\w-]*\s+){0,3}(?:study|studies|trial|trials|cohort|meta-analysis)\b|\b(?:previous|prior|earlier|other|recent)\s+(?:[\w-]+\s+){0,2}studies\b/

function missingResourceFor(claim: Claim, audit: Pick<ClaimAudit, 'status' | 'levels'>, subs: SubWork[], state: AuditState, scriptsFailed: boolean): string | undefined {
  const numeric = subs.some((s) => s.nums.length > 0)
  if (audit.status === 'NOT_LOCATED' || audit.status === 'PARTIALLY_SUPPORTED') {
    if (citesWork(claim)) return "the cited work's full text"
    if (claim.references.supplementary.length > 0 || /\bsupplement(?:ary|al)?\b|\bappendix\b/i.test(`${claim.quote} ${claim.statement}`)) {
      return state.index.scope.supplements > 0 ? 'the Supplementary Appendix section it cites' : 'the Supplementary Appendix (not submitted)'
    }
    if (numeric && (claim.type === 'result' || claim.type === 'comparison')) return state.dataResource ?? 'the analysis output or data that report this value'
    return undefined
  }
  if (audit.levels.reproduction.status === 'not_attempted' && numeric && (claim.type === 'result' || claim.type === 'comparison')) {
    if (scriptsFailed) return 'a runnable version of the analysis code'
    return state.dataResource ?? undefined
  }
  return undefined
}

async function auditClaim(claim: Claim, state: AuditState): Promise<ClaimAudit> {
  const { index, input } = state
  const atoms = atomize(claim)
  const subs = atoms.map(subWork)
  const own = ownItems(claim, index)
  const role = claimRole(claim, own)
  const ownSet = new Set(own)
  const quoteKey = looseKey(claim.quote)
  const notOwn = index.corpus.filter((e) => !ownSet.has(e) && !overlapsQuote(e, claim, quoteKey))
  // Resúmenes: ni su propia frase ni otros resúmenes (Abstract, Discussion…) cuentan como evidencia.
  const pool = role === 'summary' ? notOwn.filter((e) => !e.summary) : notOwn
  const rowKey = claim.tableRow ? looseKey(claim.tableRow.label.split('›').at(-1) ?? '') : ''
  // Coherencia: otra mención de la misma magnitud, no la frase vecina que la afirmación parafrasea.
  const nearOwn = (e: IndexedEvidence) => !e.isTable && own.some((o) => !o.isTable && o.container === e.container && Math.abs(o.order - e.order) <= 2)
  const consistencyPool = notOwn.filter((e) => !nearOwn(e) && !(rowKey.length >= 4 && e.page === claim.page && !e.isTable && e.key.includes(rowKey)))

  // Resultados de otros estudios citados: los números del propio artículo son otra población, nunca su apoyo
  // determinista (el juez decide si algún pasaje los recoge).
  const otherStudy = role === 'summary' && citesWork(claim)
  const states: SubState[] = subs.map((sub) => ({
    sub,
    decision: otherStudy ? { status: 'unresolved' as const, evidence: [], own: false, note: '', unit: bestUnit(sub, pool) } : decidePaper({ claim, sub, role, own, pool }),
  }))
  const methods = new Set<VerificationMethod>(['text-search'])
  if (index.corrections.length > 0) methods.add('correction-check')

  // Juez: una llamada con todas las subafirmaciones sin resolver.
  const pending = states.filter((s) => s.decision.status === 'unresolved')
  // Sin juez (AUDIT_LLM_MAX_CALLS=0): solo lo determinista.
  if (pending.length > 0 && state.ask) {
    if (state.calls >= state.maxCalls) {
      for (const s of pending) s.judgeNote = 'The LLM judge was not consulted (call limit reached).'
    } else {
      const passages = gatherPassages(state, claim, role, pending, new Set(pool))
      if (passages.length === 0) {
        for (const s of pending) s.judgeNote = 'No candidate passage shares its terms or values.'
      } else {
        state.calls++
        methods.add('llm-judge')
        let verdicts: Map<string, JudgeVerdict> | null = null
        try {
          verdicts = await judgeClaim({ claim, subs: pending.map((s) => s.sub), passages, ask: state.ask, signal: input.signal })
        } catch (error) {
          if (input.signal.aborted) throw error
          console.warn(`[auditoría] juez fallido para ${claim.id}: ${error instanceof Error ? error.message : error}`)
        }
        for (const s of pending) {
          const v = verdicts?.get(s.sub.atom.id)
          if (!verdicts) s.judgeNote = 'The LLM judge did not answer.'
          else if (v && v.relation !== 'not_found') s.judge = v
          else s.judgeNote = `The LLM judge found no passage among ${passages.length} candidates that states it${v?.downgraded ? ` (answer rejected: ${v.downgraded})` : ''}.`
        }
      }
    }
  }

  const reproduction = reproductionLevels(claim, subs, input)
  if (state.transcribedData) {
    for (const s of subs) {
      const level = reproduction.levels.get(s.atom.id)!
      if (level.status === 'not_attempted' && s.nums.length > 0) {
        level.note = `${level.note} The submitted data files are transcriptions of the paper's published summary numbers (per the authors' notes), not independent data, so they cannot reproduce it.`.trim()
      }
    }
  }
  const external = externalLevels(claim, subs, input)
  if (reproduction.attempted || input.findings.some((f) => f.check === 'data' && f.claimIds.includes(claim.id))) methods.add('data-reproduction')
  if (external.references) methods.add('reference-lookup')
  if (external.web) methods.add('web-search')

  const subclaims: SubClaim[] = []
  for (const s of states) {
    const paper = paperLevelOf(s, state, role)
    const consistency = consistencyOf(s, claim, state, consistencyPool, otherStudy)
    const repro = reproduction.levels.get(s.sub.atom.id)!
    const ext = external.levels.get(s.sub.atom.id)!
    for (const id of paper.evidenceIds) methods.add(methodsOf([index.byId.get(id)!].filter(Boolean))[0] ?? 'text-search')
    for (const id of consistency.evidenceIds) methods.add(methodsOf([index.byId.get(id)!].filter(Boolean))[0] ?? 'text-search')
    if (consistency.method) methods.add(consistency.method)
    const levels: ClaimLevels = {
      paper: { status: paper.status, evidenceIds: paper.evidenceIds, note: paper.note },
      consistency: { status: consistency.status, evidenceIds: consistency.evidenceIds, note: consistency.note },
      external: ext,
      reproduction: repro,
    }
    const parts = [paper.justification, consistency.justification]
    if (repro.status !== 'not_attempted') parts.push(`Reproduction: ${repro.note}`)
    if (ext.status !== 'not_attempted') parts.push(`External: ${ext.note}`)
    subclaims.push({
      id: s.sub.atom.id,
      text: s.sub.atom.text,
      quote: s.sub.atom.quote,
      numbers: s.sub.atom.numbers,
      levels,
      status: decideStatus(levels),
      justification: parts.filter(Boolean).join(' '),
    })
  }

  // Niveles de la afirmación: la reproducción solo considera las partes con números (si las hay).
  const numericSubs = subclaims.filter((s, i) => states[i]!.sub.nums.length > 0)
  const reproSource = numericSubs.length > 0 ? numericSubs : subclaims
  const levels: ClaimLevels = {
    paper: aggregatePaper(subclaims.map((s) => s.levels.paper)),
    consistency: aggregateConsistency(subclaims.map((s) => s.levels.consistency)),
    external: aggregateExternal(subclaims.map((s) => s.levels.external)),
    reproduction: aggregateReproduction(reproSource.map((s) => s.levels.reproduction)),
  }
  const status = decideStatus(levels)
  const evidenceIds = [
    ...new Set(subclaims.flatMap((s) => [...s.levels.paper.evidenceIds, ...s.levels.consistency.evidenceIds, ...s.levels.external.evidenceIds, ...s.levels.reproduction.evidenceIds])),
  ].filter((id) => index.byId.has(id) || input.registry.get(id))

  const justification =
    subclaims.length === 1
      ? subclaims[0]!.justification
      : [
          `${subclaims.filter((s) => s.levels.paper.status === 'supported').length} of ${subclaims.length} parts supported in the paper.`,
          ...subclaims.map((s, i) => `(${i + 1}) ${s.justification}`),
        ].join(' ')
  const audit: ClaimAudit = {
    claimId: claim.id,
    original: claim.statement,
    quote: claim.quote,
    subclaims,
    levels,
    status,
    methods: [...methods],
    evidenceIds,
    justification,
  }
  const missing = missingResourceFor(claim, audit, subs, state, reproduction.scriptsFailed)
  if (missing) audit.missingResource = missing
  const previous = input.previousStatuses?.[claim.id]
  if (previous !== undefined) audit.previousStatus = previous
  return audit
}
