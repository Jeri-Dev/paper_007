// Agregador del dossier de un artículo: asigna ids a los hallazgos, decide el veredicto v2 de cada
// afirmación de forma determinista (CONTRACT.md §3, compatibilidad), incorpora la auditoría v3
// (estados, cuatro niveles, evidencias con ubicación exacta) y genera el Markdown descargable.

import { AUDIT_STATUSES, type AuditStatus, type ClaimAudit, type ClaimLevels, type SubClaim, type VeracityScoreV3 } from './audit/types.js'
import type { BibliographyEntry } from './bibliography.js'
import type { CheckKind, Finding, NewFinding, Severity, SourceLocation, Verdict } from './checks/types.js'
import type { ClaimsReport } from './claims.js'
import type { Evidence } from './evidence/types.js'
import {
  AUDIT_VERSION,
  CONSISTENCY_LEVELS,
  emptyCounts,
  EXTERNAL_LEVELS,
  PAPER_LEVELS,
  REPRODUCTION_LEVELS,
  VERDICTS,
  type CheckSummary,
  type ClaimAssessment,
  type Confidence,
  type LevelCounts,
  type PaperDossier,
  type PaperFormat,
} from './reviews/types.js'
import { computeVeracity, renderVeracityMarkdown, VERACITY_LABELS } from './reviews/veracity-v2.js'

export const CHECK_KINDS: CheckKind[] = ['internal', 'references', 'data', 'web']

/** Resultado de una verificación tal como lo registra el pipeline. */
export type CheckRun = {
  kind: CheckKind
  status: 'completed' | 'skipped' | 'failed'
  reason?: string
  durationMs: number
  findings: NewFinding[]
  artifacts?: unknown
}

const SEVERITY_RANK: Record<Severity, number> = { info: 0, minor: 1, major: 2, critical: 3 }
const SEVERITIES = Object.keys(SEVERITY_RANK) as Severity[]
/** Verificaciones "fuertes": comparan con datos externos al texto del artículo. */
const STRONG_CHECKS: CheckKind[] = ['data', 'references']

export const VERDICT_LABELS: Record<Verdict, string> = {
  verified: 'Verified',
  contradicted: 'Contradicted',
  cannot_assess: 'Cannot be assessed',
}

/** Motivo de las verificaciones no elegidas en la revisión (CONTRACT v2.3). */
export const NOT_SELECTED_REASON = 'Not selected for this review'

export const CHECK_LABELS: Record<CheckKind, string> = {
  internal: 'internal consistency',
  references: 'references',
  data: 'data and code',
  web: 'web search',
}

/** Etiquetas de los estados de auditoría v3 (CONTRACT v3.2). */
export const STATUS_LABELS: Record<AuditStatus, string> = {
  SUPPORTED_IN_PAPER: 'Supported in paper',
  REPRODUCED: 'Reproduced',
  EXTERNALLY_CORROBORATED: 'Externally corroborated',
  PARTIALLY_SUPPORTED: 'Partially supported',
  NOT_INDEPENDENTLY_REPRODUCED: 'Not independently reproduced',
  NOT_LOCATED: 'Not located',
  CONTRADICTED: 'Contradicted',
}

export type LevelName = keyof ClaimLevels

export const LEVEL_NAMES: LevelName[] = ['paper', 'consistency', 'external', 'reproduction']

export const LEVEL_LABELS: Record<LevelName, string> = {
  paper: 'Paper (L1)',
  consistency: 'Consistency (L2)',
  external: 'External (L3)',
  reproduction: 'Reproduction (L4)',
}

/** Relación de un hallazgo con la afirmación tal como la muestra la v3. */
export const RELATION_LABELS: Record<Verdict, string> = {
  verified: 'supports',
  contradicted: 'contradicts',
  cannot_assess: 'inconclusive',
}

export const LEVEL_VALUES: { [K in LevelName]: readonly string[] } = {
  paper: PAPER_LEVELS,
  consistency: CONSISTENCY_LEVELS,
  external: EXTERNAL_LEVELS,
  reproduction: REPRODUCTION_LEVELS,
}

/**
 * Asigna `${paperId}-F001`… en el orden de las verificaciones y, dentro de cada una, en el orden
 * devuelto. Normaliza valores inesperados, quita ids de afirmaciones inexistentes y descarta los
 * hallazgos sin ninguna fuente (todo hallazgo debe apuntar a su evidencia).
 */
export function assignFindingIds(paperId: string, runs: CheckRun[], claimIds: Set<string>, offset = 0): Finding[] {
  const findings: Finding[] = []
  for (const run of runs) {
    for (const raw of run.findings ?? []) {
      const sources = Array.isArray(raw?.sources) ? raw.sources.filter((s) => s && typeof s === 'object' && 'type' in s) : []
      if (sources.length === 0) {
        console.warn(`[${paperId}] hallazgo de ${run.kind} sin fuentes descartado: ${raw?.title}`)
        continue
      }
      findings.push({
        id: `${paperId}-F${String(offset + findings.length + 1).padStart(3, '0')}`,
        check: run.kind,
        claimIds: [...new Set((raw.claimIds ?? []).filter((id) => claimIds.has(id)))],
        verdict: VERDICTS.includes(raw.verdict) ? raw.verdict : 'cannot_assess',
        severity: SEVERITIES.includes(raw.severity) ? raw.severity : 'info',
        title: String(raw.title ?? '').trim() || 'Untitled finding',
        detail: String(raw.detail ?? '').trim(),
        sources,
      })
    }
  }
  return findings
}

/**
 * Veredicto de una afirmación a partir de sus hallazgos (CONTRACT v2.1):
 * algún `contradicted` → contradicted; si no, algún `verified` → verified; si no, cannot_assess.
 * (Las verificaciones solo emiten `contradicted`/`verified` con evidencia positiva en sus fuentes.)
 *
 * Confianza, según las verificaciones independientes que coinciden con el veredicto:
 * high si son ≥ 2 e incluyen data o references; medium si hay una fuerte (data/references) o la
 * interna con evidencia directa de una tabla o figura; low en el resto (web sola, interna sin tabla/figura).
 */
export function aggregateClaim(findings: Pick<Finding, 'check' | 'verdict' | 'severity' | 'sources'>[]): {
  verdict: Verdict
  confidence: Confidence
} {
  const has = (v: Verdict) => findings.some((f) => f.verdict === v)
  const verdict: Verdict = has('contradicted') ? 'contradicted' : has('verified') ? 'verified' : 'cannot_assess'
  if (verdict === 'cannot_assess') return { verdict, confidence: 'low' }

  const agreeing = findings.filter((f) => f.verdict === verdict)
  const checks = new Set(agreeing.map((f) => f.check))
  const strong = STRONG_CHECKS.some((k) => checks.has(k))

  let confidence: Confidence = 'low'
  if (checks.size >= 2 && strong) confidence = 'high'
  else if (strong || agreeing.some((f) => f.check === 'internal' && hasTableOrFigure(f.sources))) confidence = 'medium'
  return { verdict, confidence }
}

function hasTableOrFigure(sources: SourceLocation[]): boolean {
  return sources.some((s) => s.type === 'paper' && Boolean(s.table || s.figure))
}

/** Resultado de la auditoría v3 que se incorpora al dossier. */
export type DossierAudit = {
  audits: ClaimAudit[]
  veracity: VeracityScoreV3
  /** Todas las evidencias del registro (se filtran con `selectDossierEvidence`). */
  evidence: readonly Evidence[]
}

export function buildDossier(input: {
  reviewId: string
  paperId: string
  claimsReport: ClaimsReport
  runs: CheckRun[]
  /** Hallazgos con id ya asignados por el pipeline (por defecto se asignan aquí, en el mismo orden). */
  findings?: Finding[]
  /** Auditoría v3; sin ella el dossier queda con la forma "legacy" (sin `auditVersion`). */
  audit?: DossierAudit
  /** Reevaluación: revisión de origen. */
  basedOn?: string
  /** Por defecto, según la extensión del archivo principal. */
  paperFormat?: PaperFormat
  /** Verificaciones elegidas en la revisión (por defecto, las cuatro). */
  selectedChecks?: CheckKind[]
  now?: Date
}): PaperDossier {
  const { reviewId, paperId, claimsReport, runs } = input
  const claims = claimsReport.claims
  const findings = input.findings ?? assignFindingIds(paperId, orderRuns(runs), new Set(claims.map((c) => c.id)))

  const assessments: ClaimAssessment[] = claims.map((claim) => {
    const related = findings.filter((f) => f.claimIds.includes(claim.id))
    const { verdict, confidence } = aggregateClaim(related)
    return { claimId: claim.id, verdict, confidence, findingIds: related.map((f) => f.id), summary: assessmentSentence(verdict, related) }
  })

  const counts = emptyCounts()
  for (const a of assessments) counts[a.verdict]++
  const importance = new Map(claims.map((c) => [c.id, c.importance]))
  const veracityV2 = computeVeracity(assessments.map((a) => ({ verdict: a.verdict, importance: importance.get(a.claimId) ?? 'secondary' })))
  const checks = summarizeChecks(runs, findings)

  const audit = input.audit
  const dossier: PaperDossier = {
    reviewId,
    paperId,
    title: claimsReport.title,
    generatedAt: (input.now ?? new Date()).toISOString(),
    claimsReport,
    findings,
    assessments,
    checks,
    selectedChecks: input.selectedChecks ? CHECK_KINDS.filter((k) => input.selectedChecks!.includes(k)) : [...CHECK_KINDS],
    counts,
    veracityV2,
    ...(audit ? { auditVersion: AUDIT_VERSION } : {}),
    audits: audit?.audits ?? [],
    evidence: audit ? selectDossierEvidence(audit.evidence, audit.audits) : [],
    veracity: audit?.veracity ?? null,
    ...(input.basedOn ? { basedOn: input.basedOn } : {}),
    paperFormat: input.paperFormat ?? paperFormatOf(claimsReport.submission.paperFile),
    overview: '',
  }
  dossier.overview = buildOverview(dossier)
  return dossier
}

/** Resumen por verificación (`checks[kind]`), con el número de hallazgos que conservó cada una. */
export function summarizeChecks(runs: CheckRun[], findings: Pick<Finding, 'check'>[]): Record<CheckKind, CheckSummary> {
  const checks = {} as Record<CheckKind, CheckSummary>
  for (const kind of CHECK_KINDS) {
    const run = runs.find((r) => r.kind === kind)
    checks[kind] = run
      ? {
          status: run.status,
          ...(run.reason ? { reason: run.reason } : {}),
          durationMs: run.durationMs,
          findings: findings.filter((f) => f.check === kind).length,
          ...(run.artifacts !== undefined ? { artifacts: run.artifacts } : {}),
        }
      : { status: 'skipped', reason: 'Not run', durationMs: 0, findings: 0 }
  }
  return checks
}

/** Ids de evidencia que cita una auditoría (afirmación, niveles y subafirmaciones). */
export function auditEvidenceIds(audit: ClaimAudit): string[] {
  const ids = new Set(audit.evidenceIds ?? [])
  const fromLevels = (levels: ClaimLevels | undefined) => {
    for (const name of LEVEL_NAMES) for (const id of levels?.[name]?.evidenceIds ?? []) ids.add(id)
  }
  fromLevels(audit.levels)
  for (const sub of audit.subclaims ?? []) fromLevels(sub.levels)
  return [...ids]
}

/**
 * Evidencias que se guardan en el dossier (CONTRACT v3.3): las relacionadas con al menos una
 * afirmación (por el registro o porque una auditoría las cita) y todas las de correcciones
 * publicadas. `claimIds` se completa con las afirmaciones cuya auditoría las cita.
 */
export function selectDossierEvidence(items: readonly Evidence[], audits: ClaimAudit[]): Evidence[] {
  const citedBy = new Map<string, Set<string>>()
  for (const a of audits) {
    for (const id of auditEvidenceIds(a)) {
      if (!citedBy.has(id)) citedBy.set(id, new Set())
      citedBy.get(id)!.add(a.claimId)
    }
  }
  const out: Evidence[] = []
  for (const e of items) {
    const claimIds = [...new Set([...(e.claimIds ?? []), ...(citedBy.get(e.id) ?? [])])]
    if (claimIds.length === 0 && e.source?.kind !== 'correction') continue
    out.push({ ...e, claimIds })
  }
  return out
}

/** Recuentos por nivel de un conjunto de auditorías (cada nivel por separado). */
export function countLevels(audits: Pick<ClaimAudit, 'levels'>[]): LevelCounts {
  const counts = Object.fromEntries(
    LEVEL_NAMES.map((name) => [name, Object.fromEntries(LEVEL_VALUES[name].map((k) => [k, 0]))]),
  ) as Record<LevelName, Record<string, number>>
  for (const a of audits) {
    for (const name of LEVEL_NAMES) {
      const status = a.levels?.[name]?.status
      if (status !== undefined && status in counts[name]) counts[name][status]!++
    }
  }
  return counts as LevelCounts
}

/**
 * Problemas principales en términos v3: primero las afirmaciones CONTRADICTED (con su justificación),
 * después los hallazgos problemáticos (`topIssues`). Dossiers legacy: solo `topIssues`.
 */
export function topIssuesV3(dossier: Pick<PaperDossier, 'findings' | 'audits' | 'auditVersion'>, max = 3): string[] {
  if (dossier.auditVersion !== AUDIT_VERSION) return topIssues(dossier, max)
  const out = (dossier.audits ?? [])
    .filter((a) => a.status === 'CONTRADICTED')
    .map((a) => `${a.claimId}: contradicted (${truncateText(sentence(a.justification || 'contradicting evidence found'), 160)})`)
  for (const issue of topIssues(dossier, max)) if (out.length < max) out.push(issue)
  return out.slice(0, max)
}

function orderRuns(runs: CheckRun[]): CheckRun[] {
  return [...runs].sort((a, b) => CHECK_KINDS.indexOf(a.kind) - CHECK_KINDS.indexOf(b.kind))
}

function assessmentSentence(verdict: Verdict, related: Finding[]): string {
  const checksOf = (list: Finding[]) => joinList([...new Set(list.map((f) => CHECK_LABELS[f.check]))])
  const strongest = (list: Finding[]) => [...list].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])[0]
  switch (verdict) {
    case 'verified': {
      const support = related.filter((f) => f.verdict === 'verified')
      return `Verified by ${plural(support.length, 'finding')} (${checksOf(support)}).`
    }
    case 'contradicted': {
      const against = related.filter((f) => f.verdict === 'contradicted')
      const top = strongest(against)!
      const support = related.filter((f) => f.verdict === 'verified').length
      return `Contradicted: ${sentence(top.title)} (${top.id})${support > 0 ? `, although ${plural(support, 'other finding')} matched it` : ''}.`
    }
    default: {
      const top = strongest(related.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK.minor))
      if (top) return `Cannot be assessed: ${sentence(top.title)} (${top.id}).`
      return related.length > 0
        ? `Cannot be assessed: the checks found no positive evidence for or against it (${plural(related.length, 'inconclusive finding')}).`
        : 'Cannot be assessed: no check produced evidence about this claim.'
    }
  }
}

/**
 * Hallazgos problemáticos, de más a menos graves: "P1-F003: Reported mean does not match the data".
 * Primero las contradicciones; después lo que no se pudo evaluar con severidad ≥ minor ligado a una
 * afirmación (p. ej. una tabla citada que no existe) o ≥ major a nivel de artículo.
 */
export function topIssues(dossier: Pick<PaperDossier, 'findings'>, max = 3): string[] {
  const verdictRank: Record<Verdict, number> = { contradicted: 2, cannot_assess: 1, verified: 0 }
  return dossier.findings
    .filter(
      (f) =>
        f.verdict === 'contradicted' ||
        (f.verdict === 'cannot_assess' && SEVERITY_RANK[f.severity] >= (f.claimIds.length > 0 ? SEVERITY_RANK.minor : SEVERITY_RANK.major)),
    )
    .sort(
      (a, b) =>
        verdictRank[b.verdict] - verdictRank[a.verdict] || SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.id.localeCompare(b.id),
    )
    .slice(0, max)
    .map((f) => `${f.id}: ${sentence(f.title)}`)
}

function buildOverview(d: PaperDossier): string {
  const report = d.claimsReport
  const name = d.title ? `"${d.title}"` : `Paper ${d.paperId}`
  const claims = report.claims.length
  const main = report.claims.filter((c) => c.importance === 'main').length
  const parts: string[] = []
  const size = d.paperFormat === 'markdown' ? plural(report.totalPages, 'section') + ' (Markdown)' : plural(report.totalPages, 'page')
  parts.push(
    `${name} has ${size}; ${plural(claims, 'claim')} (${main} main) and ${plural(report.bibliography.length, 'bibliography entry', 'bibliography entries')} were extracted.`,
  )

  const notSelected = CHECK_KINDS.filter((k) => d.checks[k].status === 'skipped' && d.checks[k].reason === NOT_SELECTED_REASON).map((k) => CHECK_LABELS[k])
  const byStatus = (s: CheckSummary['status']) =>
    CHECK_KINDS.filter((k) => d.checks[k].status === s && !(s === 'skipped' && d.checks[k].reason === NOT_SELECTED_REASON)).map((k) => CHECK_LABELS[k])
  const completed = byStatus('completed')
  const skipped = byStatus('skipped')
  const failed = byStatus('failed')
  const checkParts = [
    completed.length ? `${joinList(completed)} completed` : 'no check completed',
    skipped.length ? `${joinList(skipped)} skipped` : '',
    failed.length ? `${joinList(failed)} failed` : '',
    notSelected.length ? `${joinList(notSelected)} not selected` : '',
  ].filter(Boolean)
  parts.push(`Checks: ${checkParts.join('; ')}.`)

  const v3 = d.auditVersion === AUDIT_VERSION && d.veracity ? d.veracity : null
  if (claims > 0 && v3) {
    const statuses = AUDIT_STATUSES.filter((s) => (v3.counts[s] ?? 0) > 0).map((s) => `${v3.counts[s]} ${STATUS_LABELS[s].toLowerCase()}`)
    parts.push(`Audit: ${statuses.length ? joinList(statuses) : 'no claim audited'}.`)
    const corrections = d.evidence.filter((e) => e.source?.kind === 'correction').length
    parts.push(
      `${plural(d.evidence.length, 'evidence item')} linked to the claims or taken from published corrections${corrections > 0 ? ` (${corrections} from corrections)` : ''}.`,
    )
    parts.push(
      v3.score === null
        ? 'Veracity score: not available (no claim has located evidence).'
        : `Veracity score: ${v3.score}/100 (${VERACITY_LABELS[v3.label].toLowerCase()}; evidence located for ${Math.round(v3.coverage * 100)}% of claims).`,
    )
  } else if (claims > 0) {
    const c = d.counts
    parts.push(`Verdicts: ${c.verified} verified, ${c.contradicted} contradicted and ${c.cannot_assess} cannot be assessed.`)
    const v = d.veracityV2
    if (v) {
      parts.push(
        v.score === null
          ? 'Veracity score: not available (no claim could be assessed).'
          : `Veracity score: ${v.score}/100 (${VERACITY_LABELS[v.label].toLowerCase()}; ${Math.round(v.coverage * 100)}% of claims assessed).`,
      )
    }
  } else {
    parts.push('No claims could be extracted, so no claim could be assessed.')
  }

  const issues = v3 ? topIssuesV3(d) : topIssues(d)
  parts.push(issues.length > 0 ? `Top issues: ${issues.join('; ')}.` : `No contradicted findings were reported (${plural(d.findings.length, 'finding')} in total).`)
  return parts.join(' ')
}

// --- Compatibilidad con revisiones guardadas antes de CONTRACT v2.1 ---

/** Veredictos antiguos → los tres estados (solo `supported` era evidencia positiva a favor). */
export function legacyVerdict(value: unknown): Verdict {
  if (value === 'verified' || value === 'supported') return 'verified'
  if (value === 'contradicted') return 'contradicted'
  return 'cannot_assess'
}

/** Recuentos con claves antiguas → `Record<Verdict, number>` con exactamente las tres claves. */
export function legacyCounts(counts: Record<string, number> | null | undefined): Record<Verdict, number> | null {
  if (!counts) return null
  const out = emptyCounts()
  for (const [key, n] of Object.entries(counts)) out[legacyVerdict(key)] += typeof n === 'number' ? n : 0
  return out
}

/**
 * Dossier guardado. Auditoría v3 → tal cual. Anterior a v3 ("legacy"): la puntuación v2 pasa a
 * `veracityV2`, `audits`/`evidence` quedan vacíos y `veracity` en null (no se inventan auditorías);
 * los veredictos anteriores a v2.1 se traducen a los tres estados.
 */
export function migrateDossier(stored: PaperDossier): PaperDossier {
  if (stored.auditVersion === AUDIT_VERSION) return stored
  const raw = stored as Omit<PaperDossier, 'veracity'> & { veracity?: unknown }
  const storedV2 = raw.veracityV2 ?? (isV2Score(raw.veracity) ? raw.veracity : undefined)
  const d: PaperDossier = { ...stored, audits: [], evidence: [], veracity: null, veracityV2: storedV2 as PaperDossier['veracityV2'] }
  delete d.auditVersion
  const legacy = d.findings.some((f) => !VERDICTS.includes(f.verdict)) || !storedV2 || !d.paperFormat || !d.selectedChecks
  if (!legacy) return d
  const findings = d.findings.map((f) => ({ ...f, verdict: legacyVerdict(f.verdict) }))
  const byId = new Map(findings.map((f) => [f.id, f]))
  const assessments = d.assessments.map((a) => {
    const related = a.findingIds.map((id) => byId.get(id)).filter((f): f is Finding => Boolean(f))
    const { verdict, confidence } = aggregateClaim(related)
    return { ...a, verdict, confidence, summary: assessmentSentence(verdict, related) }
  })
  const counts = emptyCounts()
  for (const a of assessments) counts[a.verdict]++
  const importance = new Map(d.claimsReport.claims.map((c) => [c.id, c.importance]))
  const veracity = computeVeracity(assessments.map((a) => ({ verdict: a.verdict, importance: importance.get(a.claimId) ?? 'secondary' })))
  const lookups = (d.checks.references?.artifacts as { lookups?: { attributions?: { verdict: unknown }[] }[] } | undefined)?.lookups
  if (Array.isArray(lookups)) for (const l of lookups) for (const at of l.attributions ?? []) at.verdict = legacyVerdict(at.verdict)
  const migrated: PaperDossier = {
    ...d,
    findings,
    assessments,
    counts,
    veracityV2: veracity,
    selectedChecks: d.selectedChecks ?? CHECK_KINDS.filter((k) => d.checks[k]?.reason !== NOT_SELECTED_REASON),
    paperFormat: d.paperFormat ?? paperFormatOf(d.claimsReport.submission.paperFile),
  }
  migrated.overview = buildOverview(migrated)
  return migrated
}

function isV2Score(value: unknown): value is PaperDossier['veracityV2'] {
  return Boolean(value) && typeof value === 'object' && 'verified' in (value as object) && 'cannotAssess' in (value as object)
}

/** Formato del artículo según la extensión del archivo principal. */
export function paperFormatOf(path: string): PaperFormat {
  return /\.(?:md|markdown)$/i.test(path) ? 'markdown' : 'pdf'
}

// --- Markdown ---

/**
 * Formato de una fuente en el dossier: "p. 8, § 6 Results, Table 2", "line 120, § Results" (artículo
 * en Markdown), "analysis/model.R:12"…
 */
export function formatSource(source: SourceLocation): string {
  switch (source.type) {
    case 'paper': {
      const parts = [typeof source.line === 'number' ? `line ${source.line}` : `p. ${source.page}`]
      if (source.section) parts.push(`§ ${source.section}`)
      if (source.figure) parts.push(labelled(source.figure, 'Figure', /^(?:fig|figure|extended data fig)/i))
      if (source.table) parts.push(labelled(source.table, 'Table', /^(?:tab|table)/i))
      return parts.join(', ')
    }
    case 'supplement':
      return `${source.path} p. ${source.page}`
    case 'file': {
      let text = source.line !== undefined && source.line !== null ? `${source.path}:${source.line}` : source.path
      if (source.sheet) text += ` [${source.sheet}]`
      if (source.column) text += ` column ${source.column}`
      return text
    }
    case 'reference': {
      let text = source.key || source.entryId
      if (source.title) text += ` ${source.title}`
      if (source.url) text += ` (${source.url})`
      return text
    }
    case 'web':
      return source.title ? `${source.title} (${source.url})` : source.url
    default:
      return JSON.stringify(source)
  }
}

function labelled(value: string, prefix: string, already: RegExp): string {
  const v = value.trim()
  return already.test(v) ? v : `${prefix} ${v}`
}

export function renderDossierMarkdown(d: PaperDossier): string {
  const report = d.claimsReport
  const out: string[] = []
  const findingById = new Map(d.findings.map((f) => [f.id, f]))

  out.push(`# Review dossier: ${d.title ?? d.paperId}`, '')
  out.push(`- **Paper ID:** ${d.paperId}`)
  out.push(`- **Title:** ${d.title ?? 'unknown'}`)
  out.push(
    d.paperFormat === 'markdown'
      ? `- **Main paper:** ${report.submission.paperFile} (Markdown, ${plural(report.totalPages, 'section')})`
      : `- **Main paper:** ${report.submission.paperFile} (PDF, ${plural(report.totalPages, 'page')})`,
  )
  out.push(`- **Model:** ${report.llm.provider} · ${report.llm.model}`)
  out.push(`- **Date:** ${d.generatedAt}`)
  out.push(`- **Review:** ${d.reviewId}`)
  if (d.basedOn) out.push(`- **Re-evaluation of:** ${d.basedOn}`)
  const v3 = d.auditVersion === AUDIT_VERSION && d.veracity ? d.veracity : null
  if (!v3) out.push('- **Audit:** legacy (v2) review: re-evaluate it to obtain the evidence-first audit (v3)')
  out.push('- **Files reviewed:**')
  for (const f of report.submission.files) out.push(`  - \`${f.path}\` (${f.kind}, ${formatBytes(f.sizeBytes)})`)
  for (const f of report.submission.ignored) out.push(`  - ~~\`${f.path}\`~~ ignored: ${f.reason}`)
  out.push('')

  out.push('## Overview', '', d.overview, '')

  if (v3) out.push(...renderAuditClaims(d, v3, findingById))
  else out.push(...renderLegacyClaims(d, findingById))

  const paperLevel = d.findings.filter((f) => f.claimIds.length === 0)
  out.push('## Paper-level findings', '')
  if (paperLevel.length === 0) out.push('_None._', '')
  for (const f of paperLevel) out.push(...renderFinding(f, v3 ? RELATION_LABELS : undefined))

  const corrections = d.evidence.filter((e) => e.source?.kind === 'correction')
  if (corrections.length > 0) {
    out.push('## Published corrections', '', '_Corrections and errata take precedence over the original text._', '')
    for (const e of corrections) out.push(...renderEvidence(e))
  }

  out.push('## Checks', '', '| Check | Status | Findings | Duration | Notes |', '| --- | --- | ---: | ---: | --- |')
  for (const kind of CHECK_KINDS) {
    const c = d.checks[kind]
    out.push(`| ${CHECK_LABELS[kind]} | ${c.status} | ${c.findings} | ${(c.durationMs / 1000).toFixed(1)} s | ${cell(c.reason ?? '')} |`)
  }
  out.push('')

  out.push(...renderBibliographyIssues(d.checks.references.artifacts, report.bibliography))
  out.push(...renderScriptRuns(d.checks.data.artifacts))

  if (report.warnings.length > 0) {
    out.push('## Extraction warnings', '')
    for (const w of report.warnings) out.push(`- ${oneLine(w)}`)
    out.push('')
  }

  // Al final, la visión general de la veracidad (v3; v2 en los dossiers legacy).
  if (v3) out.push(...renderVeracityV3Markdown(v3, 'the claims'))
  else if (d.veracityV2) out.push(...renderVeracityMarkdown(d.veracityV2, 'the claims'))
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

function renderLegacyClaims(d: PaperDossier, findingById: Map<string, Finding>): string[] {
  const report = d.claimsReport
  const out: string[] = []
  out.push('## Verdicts', '', '| Verdict | Claims |', '| --- | ---: |')
  for (const v of VERDICTS) out.push(`| ${VERDICT_LABELS[v]} | ${d.counts[v]} |`)
  out.push(`| **Total** | **${d.assessments.length}** |`, '')

  out.push('## Claims', '')
  if (report.claims.length === 0) out.push('_No claims were extracted._', '')
  const claimsById = new Map(report.claims.map((c) => [c.id, c]))
  for (const a of d.assessments) {
    const claim = claimsById.get(a.claimId)
    if (!claim) continue
    out.push(`### ${claim.id} · ${VERDICT_LABELS[a.verdict]} (${a.confidence} confidence)`, '')
    out.push(`**Statement:** ${oneLine(claim.statement)}`, '')
    out.push(`**Location:** ${claim.location} · ${claim.type}, ${claim.importance}`, '')
    out.push(...blockquote(claim.quote), '')
    out.push(`**Assessment:** ${a.summary}`, '')
    const related = a.findingIds.map((id) => findingById.get(id)).filter((f): f is Finding => Boolean(f))
    if (related.length > 0) {
      out.push('**Findings:**', '')
      for (const f of related) out.push(...renderFinding(f))
    }
  }
  return out
}

/** Afirmaciones v3: estado, cuatro niveles con notas, subafirmaciones y evidencias con ubicación exacta. */
function renderAuditClaims(d: PaperDossier, v: VeracityScoreV3, findingById: Map<string, Finding>): string[] {
  const report = d.claimsReport
  const out: string[] = []
  out.push('## Claim statuses', '', '| Status | Claims |', '| --- | ---: |')
  for (const s of AUDIT_STATUSES) out.push(`| ${STATUS_LABELS[s]} | ${v.counts[s] ?? 0} |`)
  out.push(`| **Total** | **${d.audits.length}** |`, '')

  out.push('## Claims', '')
  if (report.claims.length === 0) out.push('_No claims were extracted._', '')
  const claimsById = new Map(report.claims.map((c) => [c.id, c]))
  const evidenceById = new Map(d.evidence.map((e) => [e.id, e]))
  const assessmentById = new Map(d.assessments.map((a) => [a.claimId, a]))
  for (const a of d.audits) {
    const claim = claimsById.get(a.claimId)
    out.push(`### ${a.claimId} · ${STATUS_LABELS[a.status] ?? a.status}`, '')
    out.push(`**Statement:** ${oneLine(a.original || claim?.statement || '')}`, '')
    if (claim) out.push(`**Location:** ${claim.location} · ${claim.type}, ${claim.importance}`, '')
    const quote = a.quote || claim?.quote
    if (quote) out.push(...blockquote(quote), '')
    if (a.previousStatus) out.push(`**Previous status:** ${a.previousStatus}`, '')
    out.push(...renderLevelsTable(a.levels))
    if (a.justification) out.push(`**Justification:** ${oneLine(a.justification)}`, '')
    if (a.missingResource) out.push(`**Missing resource:** ${oneLine(a.missingResource)}`, '')
    if (a.methods?.length) out.push(`**Methods:** ${a.methods.join(', ')}`, '')

    if ((a.subclaims ?? []).length > 0) {
      out.push('**Subclaims:**', '')
      for (const sub of a.subclaims) out.push(...renderSubclaim(sub))
      out.push('')
    }

    const evidence = auditEvidenceIds(a)
      .map((id) => evidenceById.get(id))
      .filter((e): e is Evidence => Boolean(e))
    out.push('**Evidence:**', '')
    if (evidence.length === 0) out.push('_No evidence located._', '')
    for (const e of evidence) out.push(...renderEvidence(e))

    const related = (assessmentById.get(a.claimId)?.findingIds ?? []).map((id) => findingById.get(id)).filter((f): f is Finding => Boolean(f))
    if (related.length > 0) {
      out.push('**Check findings:**', '')
      for (const f of related) out.push(...renderFinding(f, RELATION_LABELS))
    }
  }
  return out
}

function renderLevelsTable(levels: ClaimLevels | undefined): string[] {
  const out = ['| Level | Result | Evidence | Note |', '| --- | --- | --- | --- |']
  for (const name of LEVEL_NAMES) {
    const level = levels?.[name]
    out.push(`| ${LEVEL_LABELS[name]} | ${level?.status ?? '–'} | ${cell((level?.evidenceIds ?? []).join(', '))} | ${cell(level?.note ?? '')} |`)
  }
  out.push('')
  return out
}

function renderSubclaim(sub: SubClaim): string[] {
  const levels = LEVEL_NAMES.map((name) => `${name}: ${sub.levels?.[name]?.status ?? '–'}`).join(' · ')
  const lines = [`- **${sub.id}** · ${STATUS_LABELS[sub.status] ?? sub.status}: ${oneLine(sub.text)}`]
  if (sub.quote) lines.push(`  - Quote: "${oneLine(sub.quote)}"`)
  lines.push(`  - Levels: ${levels}`)
  const evidence = [...new Set(LEVEL_NAMES.flatMap((name) => sub.levels?.[name]?.evidenceIds ?? []))]
  if (evidence.length > 0) lines.push(`  - Evidence: ${evidence.join(', ')}`)
  if (sub.justification) lines.push(`  - ${oneLine(sub.justification)}`)
  return lines
}

/**
 * Ubicación exacta de una evidencia: "p. 5, § Results, Table 2, row "Age", column "Mean"",
 * "analysis/model.R:12", "Correction: supplements/correction.pdf p. 1", "Title (https://…)"…
 */
export function formatEvidenceLocation(e: Pick<Evidence, 'source' | 'location'>): string {
  const loc = e.location
  let text = loc && typeof loc === 'object' && 'type' in loc ? formatSource(loc as SourceLocation) : (e.source?.path ?? 'unknown location')
  const extras: string[] = []
  if (loc?.row) extras.push(`row "${oneLine(String(loc.row))}"`)
  if (loc?.column && loc.type !== 'file') extras.push(`column "${oneLine(String(loc.column))}"`)
  if (extras.length > 0) text += `, ${extras.join(', ')}`
  if (e.source?.kind === 'correction') text = `Correction: ${text.includes(e.source.path) ? text : `${e.source.path}, ${text}`}`
  return text
}

function renderEvidence(e: Evidence): string[] {
  const lines = [`- **${e.id}** [${e.source?.kind ?? '?'} · ${e.type}] ${formatEvidenceLocation(e)}`]
  if (e.text) lines.push(...blockquote(e.text).map((l) => `  ${l}`))
  lines.push('')
  return lines
}

/** Sección "Overall veracity" v3 (CONTRACT v3.4): puntuación y recuentos por nivel, siempre por separado. */
export function renderVeracityV3Markdown(v: VeracityScoreV3, scope: string): string[] {
  const pct = (x: number) => `${Math.round(x * 100)}%`
  const out = ['## Overall veracity', '']
  out.push(`- **Score:** ${v.score === null ? 'n/a (no claim with located evidence)' : `${v.score}/100`}`)
  out.push(`- **Label:** ${VERACITY_LABELS[v.label] ?? v.label}`)
  out.push(`- **Coverage:** evidence located for ${pct(v.coverage)} of ${scope} (${v.total - v.notLocated} of ${v.total})`)
  const m = v.main
  if (m) {
    out.push(
      `- **Main claims:** ${m.score === null ? 'n/a' : `${m.score}/100`} (${m.positive} supported, ${m.partial} partially supported, ${m.contradicted} contradicted, ${m.notLocated} not located, of ${m.total})`,
    )
  }
  out.push(
    `- **Counts:** ${v.positive} supported (in the paper, reproduced, externally corroborated or not independently reproduced), ${v.partial} partially supported, ${v.contradicted} contradicted, ${v.notLocated} not located (${v.total} claims)`,
  )
  out.push('')
  out.push('| Status | Claims |', '| --- | ---: |')
  for (const s of AUDIT_STATUSES) out.push(`| ${STATUS_LABELS[s]} | ${v.counts?.[s] ?? 0} |`)
  out.push('')
  out.push('### Per-level counts (reported separately)', '')
  out.push(...renderLevelCountLines(v.levels))
  out.push('')
  out.push(
    '_Score = (supported + 0.5 × partially supported) / (supported + partially supported + contradicted). Claims without located evidence do not count against the paper. External corroboration (L3) and computational reproduction (L4) are reported separately and are never folded into documentary support (L1)._',
  )
  out.push('')
  return out
}

/** "- **Paper (L1):** 10 supported, 2 partial, 0 contradicted, 5 not located" por nivel. */
export function renderLevelCountLines(levels: LevelCounts | undefined): string[] {
  if (!levels) return []
  return LEVEL_NAMES.map((name) => {
    const counts = (levels[name] ?? {}) as Record<string, number>
    const parts = LEVEL_VALUES[name].map((k) => `${counts[k] ?? 0} ${k.replace(/_/g, ' ')}`)
    return `- **${LEVEL_LABELS[name]}:** ${parts.join(', ')}`
  })
}

function renderFinding(f: Finding, relations?: Record<Verdict, string>): string[] {
  const verdict = relations ? relations[f.verdict] : VERDICT_LABELS[f.verdict].toLowerCase()
  const lines = [`- **${f.id}** [${CHECK_LABELS[f.check]} · ${f.severity} · ${verdict}] ${oneLine(f.title)}`]
  if (f.detail) lines.push(`  ${oneLine(f.detail)}`)
  for (const s of f.sources) {
    lines.push(`  - Source: ${formatSource(s)}`)
    if (s.quote) lines.push(...blockquote(s.quote).map((l) => `    ${l}`))
  }
  lines.push('')
  return lines
}

function renderBibliographyIssues(artifacts: unknown, bibliography: BibliographyEntry[]): string[] {
  const lookups = (artifacts as { lookups?: unknown } | undefined)?.lookups
  if (!Array.isArray(lookups)) return []
  const problems = lookups.filter(
    (l): l is { entryId: string; status: string; mismatches?: unknown } =>
      Boolean(l) && typeof l === 'object' && ['not_found', 'mismatch', 'error'].includes((l as { status?: string }).status ?? ''),
  )
  const out = ['## Bibliography lookup issues', '']
  const resolved = lookups.filter((l) => (l as { status?: string })?.status === 'found').length
  out.push(`${resolved} of ${lookups.length} looked-up references were found without discrepancies.`, '')
  if (problems.length === 0) return [...out, '_No issues._', '']
  const byId = new Map(bibliography.map((e) => [e.id, e]))
  for (const p of problems) {
    const entry = byId.get(p.entryId)
    const name = entry ? `${entry.key}${entry.title ? ` ${entry.title}` : ''}` : p.entryId
    const mismatches = Array.isArray(p.mismatches) ? p.mismatches.filter((m): m is string => typeof m === 'string') : []
    const status = p.status === 'not_found' ? 'not found' : p.status
    out.push(`- ${oneLine(name)}: ${status}${mismatches.length ? ` (${mismatches.join('; ')})` : ''}`)
  }
  out.push('')
  return out
}

function renderScriptRuns(artifacts: unknown): string[] {
  const data = artifacts as
    | { rAvailable?: unknown; rVersion?: unknown; pythonAvailable?: unknown; pythonVersion?: unknown; runs?: unknown }
    | undefined
  if (!data || typeof data !== 'object') return []
  const runs = Array.isArray(data.runs) ? data.runs : []
  const out = ['## Script runs', '']
  const languages = new Set(runs.map((r) => ((r as { language?: unknown })?.language === 'python' ? 'python' : 'r')))
  const versions: string[] = []
  if (data.rAvailable === false) versions.push('R was not available on the review server.')
  else if (typeof data.rVersion === 'string') versions.push(`R version: ${data.rVersion}.`)
  if (data.pythonAvailable === false) {
    if (languages.has('python')) versions.push('Python was not available on the review server.')
  } else if (typeof data.pythonVersion === 'string') versions.push(`Python version: ${data.pythonVersion}.`)
  if (versions.length > 0) out.push(versions.join(' '), '')
  if (runs.length === 0) return [...out, '_No scripts were run._', '']
  out.push('| Script | Language | Status | Exit code | Duration | Notes |', '| --- | --- | --- | ---: | ---: | --- |')
  for (const raw of runs) {
    const r = (raw ?? {}) as Record<string, unknown>
    const notes = [
      typeof r.reason === 'string' ? r.reason : '',
      Array.isArray(r.missingPackages) && r.missingPackages.length ? `missing packages: ${r.missingPackages.join(', ')}` : '',
      Array.isArray(r.installedPackages) && r.installedPackages.length ? `installed: ${r.installedPackages.join(', ')}` : '',
    ].filter(Boolean)
    const duration = typeof r.durationMs === 'number' ? `${(r.durationMs / 1000).toFixed(1)} s` : ''
    const language = r.language === 'python' ? 'Python' : 'R'
    out.push(
      `| \`${cell(String(r.script ?? '?'))}\` | ${language} | ${cell(String(r.status ?? '?'))} | ${r.exitCode ?? ''} | ${duration} | ${cell(notes.join('; '))} |`,
    )
  }
  out.push('')
  return out
}

// --- utilidades de texto ---

function blockquote(text: string): string[] {
  return text
    .trim()
    .split(/\r?\n/)
    .map((l) => `> ${l}`.trimEnd())
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Celda de tabla Markdown: una sola línea y barras verticales escapadas. */
export function cell(text: string): string {
  return oneLine(text).replace(/\|/g, '\\|')
}

export function truncateText(text: string, max: number): string {
  const t = oneLine(text)
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

function sentence(text: string): string {
  return oneLine(text).replace(/[.\s]+$/, '')
}

export function plural(n: number, singular: string, pluralForm = `${singular}s`): string {
  return `${n} ${n === 1 ? singular : pluralForm}`
}

export function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

