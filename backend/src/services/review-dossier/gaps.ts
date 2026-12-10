// Sección "Reporting gaps" del dossier v4: problemas documentados (con citas) separados de la
// información que falta. Corta: los duplicados se agrupan en una sola línea.

import type { BibliographyEntry } from '../bibliography.js'
import type { Evidence } from '../evidence/types.js'
import type { Submission } from '../submission.js'
import { evidenceCitation } from '../verify/citations.js'
import type { ReferenceJudgement } from './interfaces.js'
import type { Citation, ClaimVerification, DataCodeCheck, MainClaim, PaperIssue, ReferenceLookupV4, ReportingGaps } from './types.js'

export type GapsInput = {
  paperId: string
  claims: MainClaim[]
  /** Veredictos finales (ya combinados). */
  verification: ClaimVerification[]
  dataCode: DataCodeCheck
  /** Estado de la verificación de datos y código. */
  dataStatus: DataCheckStatus
  references: ReferenceLookupV4[]
  judgements: ReferenceJudgement[]
  /** Evidencias de correcciones/erratas publicadas (registro de evidencias). */
  corrections: Evidence[]
  /** Archivos de correcciones que el PDF entregado ya incorpora. */
  appliedCorrections?: { path: string; summary?: string }[]
  submission: Submission
  bibliography: BibliographyEntry[]
  /** Avisos de lectura del artículo y de la extracción de afirmaciones. */
  warnings: string[]
  /** Problemas (con cita) e información que falta señalados al leer el artículo completo. */
  paperIssues?: PaperIssue[]
}

export type DataCheckStatus = 'completed' | 'skipped' | 'failed' | 'not_selected'

export type GapsResult = {
  gaps: ReportingGaps
  /** Problemas documentados graves (CONTRACT V4.3): fallos de la verificación de datos y código. */
  majorProblems: number
}

const MAX_LISTED = 4
const MAX_CITATIONS = 3

export function buildReportingGaps(input: GapsInput): GapsResult {
  const { paperId, claims, verification, dataCode } = input
  const byId = new Map(claims.map((c) => [c.id, c]))
  const numberOf = (claimId: string) => byId.get(claimId)?.number ?? verification.find((v) => v.claimId === claimId)?.number
  const documentedProblems: ReportingGaps['documentedProblems'] = []
  const missingInformation: ReportingGaps['missingInformation'] = []

  // 1) Afirmaciones contradichas (con las citas de su veredicto y de las referencias que las contradicen).
  const contradicted = verification.filter((v) => v.verdict === 'contradicted').sort((a, b) => a.number - b.number)
  for (const v of contradicted) {
    const refCitations = input.judgements.filter((j) => j.claimId === v.claimId && j.verdict === 'contradicted').flatMap((j) => j.citations)
    documentedProblems.push({
      text: `Claim ${v.number} is contradicted: ${sentence(v.rationale)}`,
      citations: uniqueCitations([...v.citations, ...refCitations]).slice(0, MAX_CITATIONS),
    })
  }

  // 2) Referencias que contradicen lo que una afirmación (no contradicha ya) les atribuye.
  const contradictedIds = new Set(contradicted.map((v) => v.claimId))
  const refProblems = input.judgements.filter((j) => j.verdict === 'contradicted' && !contradictedIds.has(j.claimId))
  for (const j of dedupeBy(refProblems, (j) => `${j.claimId}|${j.entryId}`)) {
    const lookup = input.references.find((l) => l.entryId === j.entryId)
    const n = numberOf(j.claimId)
    documentedProblems.push({
      text: `Reference ${lookup?.key ?? j.entryId} does not support what claim ${n ?? j.claimId} attributes to it: ${sentence(j.rationale)}`,
      citations: uniqueCitations(j.citations).slice(0, MAX_CITATIONS),
    })
  }

  // 3) Fallos de la verificación de datos y código (graves por definición: CONTRACT V4.3). Un script que
  //    falla solo porque faltan paquetes en este entorno es una limitación del sistema, no de los autores.
  const authorFailures = dataCode.failed.filter((f) => !ENVIRONMENT_FAILURE.test(f.text))
  // "Reported 0.41 differs…" de una afirmación ya listada como contradicha no se repite.
  const contradictedQuotes = contradicted.map((v) => byId.get(v.claimId)?.quote ?? '')
  const alreadyListed = (text: string) => {
    const m = text.match(/^Reported (\S+) differs/)
    return Boolean(m && contradictedQuotes.some((q) => q.includes(m[1]!)))
  }
  for (const f of authorFailures) {
    if (alreadyListed(f.text)) continue
    documentedProblems.push({ text: sentence(f.text), citations: uniqueCitations(f.citations).slice(0, MAX_CITATIONS) })
  }
  // Una cifra de apoyo que no se reproduce es un problema documentado, pero no grave por sí sola.
  // La misma discrepancia vista por dos vías (salida de R y reanálisis) cuenta una vez.
  const majorKeys = authorFailures.filter((f) => !/^Supporting value /.test(f.text)).map((f) => f.text.match(/^Reported (\S+) differs/)?.[1] ?? f.text)
  const majorProblems = new Set(majorKeys).size

  // 4) Correcciones publicadas que cambian valores del artículo: una línea por archivo de corrección.
  const changing = input.corrections.filter((e) => e.correction && (e.correction.newValue || e.correction.oldValue))
  //    Una corrección cuyo cambio no se pudo interpretar también se menciona (con su primera frase).
  const changingPaths = new Set(changing.map((e) => e.source.path))
  for (const [path, items] of groupBy(input.corrections.filter((e) => !changingPaths.has(e.source.path)), (e) => e.source.path)) {
    // La frase que dice qué cambia ("should read…"), no el título de la nota.
    const first =
      items.find((e) => /should (?:read|have read|have been|be)\b|\bincorrect|\berroneous|\bin error\b|\bwas (?:wrong|misstated|mislabel)/i.test(e.text)) ??
      items.find((e) => e.text.trim().length >= 30) ??
      items[0]!
    const text = first.text.replace(/\s+/g, ' ').trim()
    documentedProblems.push({
      text: `A published correction (${path}) amends the article: "${text.length > 220 ? `${text.slice(0, 219)}…` : text}"`,
      citations: [evidenceCitation(paperId, first)],
    })
  }
  for (const [path, items] of groupBy(changing, (e) => e.source.path)) {
    const targets = dedupeBy(items, (e) => e.correction!.target).map((e) => describeCorrection(e))
    documentedProblems.push({
      text: `A published correction (${path}) changes reported values: ${listText(targets, MAX_LISTED)}.`,
      citations: items.slice(0, MAX_CITATIONS).map((e) => evidenceCitation(paperId, e)),
    })
  }

  // 5) Problemas que el artículo muestra (señalados al leerlo completo, con cita literal validada).
  //    Uno que repite la MISMA discrepancia ya listada (la cifra publicada y la otra) no se lista otra vez;
  //    uno que solo comparte una cifra ("highly significant" con P = 0.014) es otro problema.
  const mismatchPairs: [string, string][] = []
  for (const v of contradicted) {
    const claimNums = distinctiveNumbers(byId.get(v.claimId)?.quote ?? '')
    const others = distinctiveNumbers(v.rationale).filter((n) => !claimNums.includes(n))
    for (const a of claimNums) for (const b of others) mismatchPairs.push([a, b])
  }
  for (const f of dataCode.failed) {
    const m = f.text.match(/^(?:Reported|Supporting value) (\S+)[^(]*?differs[^(]*\(([^)]+)\)/)
    if (m) mismatchPairs.push([String(Number(m[1]!.replace(/%$/, ''))), String(Number(m[2]!.replace(/%$/, '')))])
  }
  for (const issue of (input.paperIssues ?? []).filter((i) => i.kind === 'problem')) {
    const nums = new Set(distinctiveNumbers(issue.text))
    if (mismatchPairs.some(([a, b]) => nums.has(a) && nums.has(b))) continue
    documentedProblems.push({ text: issue.text, citations: uniqueCitations(issue.citations).slice(0, MAX_CITATIONS) })
  }

  // --- Información que falta ---
  const { data, code } = dataCode.provided
  if (data.length === 0 && code.length === 0) {
    missingInformation.push({ text: 'No data or analysis code was provided, so no reported result could be recomputed.' })
  } else if (data.length === 0) {
    missingInformation.push({ text: 'Analysis code was provided but no data files, so the code could not be run on the original data.' })
  } else if (code.length === 0) {
    missingInformation.push({ text: 'Data were provided but no analysis code, so the reported analyses could not be re-run as the authors ran them.' })
  }

  // Lo que la verificación de datos no pudo ejecutar por falta de material (transcripciones, acceso restringido...).
  // Las limitaciones de este sistema (verificación no elegida o fallida) no son información que falte en el artículo.
  const authorSide = dataCode.notRun.filter((n) => !SYSTEM_REASON.test(`${n.text} ${n.reason}`))
  if (authorSide.length > 0) {
    // Agrupado por motivo: una línea, con el número de elementos de cada motivo.
    const parts = [...groupBy(authorSide, (n) => trimDot(n.reason).toLowerCase())].map(([, items]) =>
      items.length === 1 ? lowerFirst(trimDot(items[0]!.reason)) : `${lowerFirst(trimDot(items[0]!.reason))} (${items.length} items)`,
    )
    missingInformation.push({ text: `Data and code that could not be checked: ${listText(parts, 3)}.` })
  }

  // Referencias citadas por las afirmaciones principales sin URL/DOI/arXiv.
  const noUrl = referencesWithoutUrl(input)
  if (noUrl.length > 0) {
    const claimNumbers = [...new Set(noUrl.flatMap((r) => r.claimIds).map(numberOf).filter((n): n is number => n !== undefined))].sort((a, b) => a - b)
    missingInformation.push({
      text: `${noUrl.length === 1 ? 'A reference' : `${noUrl.length} references`} cited by main claim${claimNumbers.length === 1 ? '' : 's'} ${claimNumbers.join(', ')} ${noUrl.length === 1 ? 'has' : 'have'} no URL, DOI or arXiv id, so what the paper attributes to ${noUrl.length === 1 ? 'it' : 'them'} could not be checked: ${listText(noUrl.map((r) => r.key), MAX_LISTED)}.`,
    })
  }

  for (const issue of (input.paperIssues ?? []).filter((i) => i.kind === 'missing')) missingInformation.push({ text: issue.text })
  // Nota neutra (no es un problema): una corrección publicada que el PDF entregado ya incorpora.
  for (const { path, summary } of input.appliedCorrections ?? []) {
    if (input.corrections.some((e) => e.source.path === path)) continue
    const what = summary ? ` It says: "${summary}"` : ''
    missingInformation.push({ text: `Note: the published correction (${path}) is already incorporated in the submitted PDF, so nothing in it remains pending.${what}` })
  }

  // Afirmaciones que no se pudieron evaluar: una sola línea con sus números.
  const unassessed = verification.filter((v) => v.verdict === 'cannot_assess').sort((a, b) => a.number - b.number)
  if (unassessed.length > 0) {
    const numbers = unassessed.map((v) => v.number)
    missingInformation.push({
      text: `${unassessed.length === 1 ? `Claim ${numbers[0]} could` : `Claims ${joinNumbers(numbers)} could`} not be assessed: the paper, its supplements${data.length + code.length > 0 ? ', data and code' : ''} do not contain the evidence needed to verify or contradict ${unassessed.length === 1 ? 'it' : 'them'}.`,
      citations: uniqueCitations(unassessed.flatMap((v) => v.citations)).slice(0, MAX_CITATIONS),
    })
  }

  // Avisos de lectura que afectan a la revisión (páginas ilegibles, suplementos que no se pudieron leer...).
  const relevant = [...new Set(input.warnings.filter((w) => RELEVANT_WARNING.test(w)).map((w) => trimDot(w)))]
  if (relevant.length > 0) missingInformation.push({ text: `Parts of the submission could not be read: ${listText(relevant, 2)}.` })

  return { gaps: { documentedProblems, missingInformation }, majorProblems }
}

/** Motivos que dependen de este sistema y no de los autores. */
const SYSTEM_REASON = /not selected|check failed|internal error|timed? ?out|not installed|could not be installed|packages? (?:are |is )?not available|not available on this (?:machine|server)|R is not|Python is not|disabled/i

/** Fallos de scripts debidos al entorno de ejecución (paquetes que faltan), no al trabajo de los autores. */
const ENVIRONMENT_FAILURE = /no package called|there is no package|ModuleNotFoundError|No module named|packages? (?:are |is )?not available|could not be installed|Instale primero los paquetes|install (?:the )?(?:required )?packages/i

/** Cifras que identifican un resultado (con decimales o porcentaje): "9.5", "0.41", "70%". */
function distinctiveNumbers(text: string): string[] {
  return (text.match(/\d+\.\d+|\d+(?=\s?%)/g) ?? []).map((n) => String(Number(n)))
}

function lowerFirst(text: string): string {
  return /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text
}

/** Avisos de extracción que importan para el lector del dossier. */
const RELEVANT_WARNING = /could not (?:be )?read|unreadable|scanned|figure-only|no text|password|encrypted/i

function referencesWithoutUrl(input: GapsInput): { key: string; claimIds: string[] }[] {
  if (input.references.length > 0) return input.references.filter((r) => r.status === 'no_url' && r.claimIds.length > 0).map((r) => ({ key: r.key, claimIds: r.claimIds }))
  // Sin consulta de referencias (no elegida): se calcula desde la bibliografía y las citas de las afirmaciones.
  const out: { key: string; claimIds: string[] }[] = []
  for (const entry of input.bibliography) {
    const claimIds = input.claims.filter((c) => c.citedReferences.includes(entry.id)).map((c) => c.id)
    if (claimIds.length > 0 && !entry.url && !entry.doi && !entry.arxivId) out.push({ key: entry.key || entry.id, claimIds })
  }
  return out
}

function describeCorrection(e: Evidence): string {
  const c = e.correction!
  if (c.oldValue && c.newValue) return `${c.target} (${c.oldValue} → ${c.newValue})`
  if (c.newValue) return `${c.target} (now ${c.newValue})`
  return c.target
}

export function uniqueCitations(citations: Citation[]): Citation[] {
  return dedupeBy(citations, (c) => c.label)
}

function dedupeBy<T>(items: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    const k = key(item)
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>()
  for (const item of items) map.set(key(item), [...(map.get(key(item)) ?? []), item])
  return map
}

function listText(items: string[], max: number): string {
  if (items.length <= max) return items.join('; ')
  return `${items.slice(0, max).join('; ')} and ${items.length - max} more`
}

export function joinNumbers(numbers: number[]): string {
  if (numbers.length <= 1) return String(numbers[0] ?? '')
  return `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`
}

function trimDot(text: string): string {
  return text.replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '')
}

/** Texto como frase: sin espacios sobrantes y terminado en punto. */
function sentence(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t) return ''
  return /[.!?]$/.test(t) ? t : `${t}.`
}
