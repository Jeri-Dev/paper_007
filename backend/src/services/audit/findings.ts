// Niveles 3 (fuente externa) y 4 (reproducción) a partir de los hallazgos de las verificaciones.
// - Reproducción (check 'data'): verified → reproduced; contradicted → contradicted (solo los números que
//   el hallazgo compara); reproducción parcial → not_reproduced para la subafirmación con parte de sus
//   valores sin reproducir; "no hay un valor calculado de la misma magnitud" → not_attempted (la ausencia
//   de un número en un CSV auxiliar no es evidencia en contra).
// - Externo (references/web): verified → corroborated; contradicted → contradicted; consultado sin
//   conclusión → not_found; sin consulta → not_attempted. Las fuentes externas nunca son obligatorias.

import type { Claim } from '../claims.js'
import type { DataArtifacts, Finding, ReferencesArtifacts } from '../checks/types.js'
import type { ExternalLevel, LevelResult, ReproductionLevel, RunAuditInput } from './types.js'
import { extractAuditNumbers, sameValue } from './numbers.js'
import type { SubWork } from './paper-level.js'

type Level<S> = LevelResult<S>

const REPRO_ORDER: ReproductionLevel[] = ['contradicted', 'reproduced', 'not_reproduced', 'not_attempted']
const EXTERNAL_ORDER: ExternalLevel[] = ['contradicted', 'corroborated', 'not_found', 'not_attempted']

function merge<S extends string>(order: S[], a: Level<S> | undefined, b: Level<S>): Level<S> {
  if (!a) return b
  const ia = order.indexOf(a.status)
  const ib = order.indexOf(b.status)
  if (ia === ib) return { status: a.status, evidenceIds: [...new Set([...a.evidenceIds, ...b.evidenceIds])], note: a.note === b.note ? a.note : `${a.note} ${b.note}`.trim() }
  return ia < ib ? a : b
}

function covers(sub: SubWork, values: string[]): { all: boolean; some: boolean } {
  if (sub.nums.length === 0) return { all: false, some: false }
  const parsed = values.flatMap((v) => extractAuditNumbers(v))
  const hit = sub.nums.filter((n) => parsed.some((p) => sameValue(n, p)))
  return { all: hit.length === sub.nums.length, some: hit.length > 0 }
}

/** Valores que un hallazgo de datos da por reproducidos ("X matches …" o artefactos `matches`). */
function reproducedValues(finding: Finding, claimId: string, artifacts: DataArtifacts | undefined): string[] {
  const fromArtifacts = (artifacts?.matches ?? []).filter((m) => m.claimId === claimId).map((m) => m.value)
  const fromDetail = [...finding.detail.matchAll(/(?:^|\n)(?:Row "[^"]*": )?(?:[^\n=]*= )?(\S+?) matches /g)].map((m) => m[1]!)
  return [...new Set([...fromArtifacts, ...fromDetail])]
}

/** Valores que un hallazgo de datos declara distintos de lo calculado ("the paper reports X for …"). */
function contradictedValues(finding: Finding): string[] {
  return [...finding.detail.matchAll(/the paper reports (\S+?)(?: for|,|\s)/gi)].map((m) => m[1]!)
}

/**
 * Evidencias de un hallazgo que son de datos/código o externas: las fuentes que apuntan al propio
 * artículo (p. ej. la frase de la afirmación) no son evidencia de reproducción ni de corroboración.
 */
function checkEvidenceIds(input: RunAuditInput, findingId: string): string[] {
  return (input.findingEvidence.get(findingId) ?? []).filter((id) => {
    const kind = input.registry.get(id)?.source.kind
    return kind === undefined || kind === 'data' || kind === 'code-output' || kind === 'reference' || kind === 'web'
  })
}

function dataArtifacts(input: RunAuditInput): DataArtifacts | undefined {
  const a = input.checks.data?.artifacts as Partial<DataArtifacts> | undefined
  return a && Array.isArray(a.matches) ? (a as DataArtifacts) : undefined
}

export type ReproductionResult = { levels: Map<string, Level<ReproductionLevel>>; attempted: boolean; scriptsFailed: boolean }

export function reproductionLevels(claim: Claim, subs: SubWork[], input: RunAuditInput): ReproductionResult {
  const levels = new Map<string, Level<ReproductionLevel>>()
  const summary = input.checks.data
  const notAttempted = (note: string): ReproductionResult => {
    for (const s of subs) levels.set(s.atom.id, { status: 'not_attempted', evidenceIds: [], note })
    return { levels, attempted: false, scriptsFailed: false }
  }
  if (!summary || summary.status === 'skipped') return notAttempted(`Data check not run${summary?.reason ? ` (${summary.reason})` : ''}.`)
  if (summary.status === 'failed') return notAttempted(`Data check failed${summary.reason ? ` (${summary.reason})` : ''}.`)
  const findings = input.findings.filter((f) => f.check === 'data' && f.claimIds.includes(claim.id))
  if (findings.length === 0) return notAttempted('No submitted data or code output relates to this quantity.')

  const artifacts = dataArtifacts(input)
  let scriptsFailed = false
  let attempted = false
  for (const f of findings) {
    const ids = checkEvidenceIds(input, f.id)
    const reproduced = reproducedValues(f, claim.id, artifacts)
    for (const s of subs) {
      let level: Level<ReproductionLevel>
      if (f.verdict === 'verified') {
        const c = covers(s, reproduced)
        const all = subs.length === 1 || c.all || (reproduced.length === 0 && s.nums.length > 0)
        level = all
          ? { status: 'reproduced', evidenceIds: ids, note: f.title }
          : { status: 'not_attempted', evidenceIds: [], note: 'No computed value for this part of the claim.' }
      } else if (f.verdict === 'contradicted') {
        const wrong = contradictedValues(f)
        const mapped = subs.some((x) => covers(x, wrong).some)
        if (covers(s, wrong).some || (!mapped && s.nums.length > 0)) level = { status: 'contradicted', evidenceIds: ids, note: f.title }
        else if (covers(s, reproduced).all) level = { status: 'reproduced', evidenceIds: ids, note: 'Reproduced from the submitted data or code outputs.' }
        else level = { status: 'not_attempted', evidenceIds: [], note: 'No computed value for this part of the claim.' }
      } else if (/\bonly \d+ of \d+ (?:numbers|values) reproduced/i.test(f.title)) {
        const c = covers(s, reproduced)
        level = c.all
          ? { status: 'reproduced', evidenceIds: ids, note: 'Reproduced from the submitted data or code outputs.' }
          : c.some
            ? { status: 'not_reproduced', evidenceIds: ids, note: `Only part of these values was reproduced: ${f.title}.` }
            : { status: 'not_attempted', evidenceIds: [], note: 'No computed value for the same quantity in the submitted data or code outputs.' }
      } else if (/analysis scripts did not run/i.test(f.title)) {
        scriptsFailed = true
        level = { status: 'not_attempted', evidenceIds: ids, note: 'The analysis scripts could not be run, so model results were not reproduced.' }
      } else {
        level = {
          status: 'not_attempted',
          evidenceIds: [],
          note: 'The submitted data and code outputs contain no computed value for the same quantity (absence of data is not evidence against the claim).',
        }
      }
      if (level.status !== 'not_attempted') attempted = true
      levels.set(s.atom.id, merge(REPRO_ORDER, levels.get(s.atom.id), level))
    }
  }
  return { levels, attempted, scriptsFailed }
}

function externalQuoteNumbers(f: Finding): string[] {
  return f.sources.filter((s) => s.type === 'web' || s.type === 'reference').flatMap((s) => (s.quote ? [s.quote] : []))
}

export type ExternalResult = { levels: Map<string, Level<ExternalLevel>>; references: boolean; web: boolean }

export function externalLevels(claim: Claim, subs: SubWork[], input: RunAuditInput): ExternalResult {
  const levels = new Map<string, Level<ExternalLevel>>()
  const findings = input.findings.filter((f) => (f.check === 'references' || f.check === 'web') && f.claimIds.includes(claim.id))
  const lookups = (input.checks.references?.artifacts as Partial<ReferencesArtifacts> | undefined)?.lookups ?? []
  const inconclusive = lookups.flatMap((l) => l.attributions.filter((a) => a.claimId === claim.id && a.verdict === 'cannot_assess').map((a) => ({ lookup: l, a })))
  let references = inconclusive.length > 0
  let web = false

  for (const f of findings) {
    if (f.check === 'references') references = true
    else web = true
    const ids = checkEvidenceIds(input, f.id)
    const quotes = externalQuoteNumbers(f)
    const quoteHasNumbers = quotes.some((q) => extractAuditNumbers(q).length > 0)
    const source = f.check === 'references' ? 'the cited work' : 'an independent web source'
    for (const s of subs) {
      let level: Level<ExternalLevel>
      if (f.verdict === 'verified') {
        // Una cita externa con números que no incluye ninguno de esta subafirmación no la corrobora.
        level =
          s.nums.length > 0 && quoteHasNumbers && !covers(s, quotes).some && subs.length > 1
            ? { status: 'not_found', evidenceIds: [], note: `The text from ${source} does not mention these values.` }
            : { status: 'corroborated', evidenceIds: ids, note: `${f.title}.` }
      } else if (f.verdict === 'contradicted') {
        level = { status: 'contradicted', evidenceIds: ids, note: `${f.title}.` }
      } else {
        level = { status: 'not_found', evidenceIds: ids, note: `Looked up ${source}, but the text found does not address it.` }
      }
      levels.set(s.atom.id, merge(EXTERNAL_ORDER, levels.get(s.atom.id), level))
    }
  }
  for (const { lookup } of inconclusive) {
    const title = lookup.matched?.title ? `"${lookup.matched.title}"` : 'the cited work'
    for (const s of subs) {
      levels.set(s.atom.id, merge(EXTERNAL_ORDER, levels.get(s.atom.id), { status: 'not_found', evidenceIds: [], note: `Text found online for ${title} does not address it.` }))
    }
  }
  for (const s of subs) {
    if (!levels.has(s.atom.id)) {
      const ran = [input.checks.references, input.checks.web].some((c) => c?.status === 'completed')
      levels.set(s.atom.id, { status: 'not_attempted', evidenceIds: [], note: ran ? 'No external source was looked up for this claim.' : 'External checks were not run.' })
    }
  }
  return { levels, references, web }
}
