// Agregador del dossier de un artículo: asigna ids a los hallazgos, decide el veredicto de cada
// afirmación de forma determinista (CONTRACT.md §3) y genera el Markdown descargable.

import type { BibliographyEntry } from './bibliography.js'
import type { CheckKind, Finding, NewFinding, Severity, SourceLocation, Verdict } from './checks/types.js'
import type { ClaimsReport } from './claims.js'
import {
  emptyCounts,
  VERDICTS,
  type CheckSummary,
  type ClaimAssessment,
  type Confidence,
  type PaperDossier,
} from './reviews/types.js'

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
  supported: 'Supported',
  partially_supported: 'Partially supported',
  unsupported: 'Unsupported',
  contradicted: 'Contradicted',
  unverifiable: 'Unverifiable',
}

const CHECK_LABELS: Record<CheckKind, string> = {
  internal: 'internal consistency',
  references: 'references',
  data: 'data and code',
  web: 'web search',
}

/**
 * Asigna `${paperId}-F001`… en el orden de las verificaciones y, dentro de cada una, en el orden
 * devuelto. Normaliza valores inesperados, quita ids de afirmaciones inexistentes y descarta los
 * hallazgos sin ninguna fuente (todo hallazgo debe apuntar a su evidencia).
 */
export function assignFindingIds(paperId: string, runs: CheckRun[], claimIds: Set<string>): Finding[] {
  const findings: Finding[] = []
  for (const run of runs) {
    for (const raw of run.findings ?? []) {
      const sources = Array.isArray(raw?.sources) ? raw.sources.filter((s) => s && typeof s === 'object' && 'type' in s) : []
      if (sources.length === 0) {
        console.warn(`[${paperId}] hallazgo de ${run.kind} sin fuentes descartado: ${raw?.title}`)
        continue
      }
      findings.push({
        id: `${paperId}-F${String(findings.length + 1).padStart(3, '0')}`,
        check: run.kind,
        claimIds: [...new Set((raw.claimIds ?? []).filter((id) => claimIds.has(id)))],
        verdict: VERDICTS.includes(raw.verdict) ? raw.verdict : 'unverifiable',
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
 * Veredicto de una afirmación a partir de sus hallazgos (CONTRACT.md §3):
 * 1. algún `contradicted` con severidad ≥ major → contradicted
 * 2. apoyo (`supported`) sin `partially_supported`/`unsupported`/`contradicted` → supported
 * 3. algún apoyo (`supported` o `partially_supported`) mezclado con lo demás → partially_supported
 * 4. solo `unsupported` y/o `contradicted` leves → unsupported
 * 5. nada (o solo `unverifiable`) → unverifiable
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
  const majorContradiction = findings.some((f) => f.verdict === 'contradicted' && SEVERITY_RANK[f.severity] >= SEVERITY_RANK.major)
  const minorContradiction = findings.some((f) => f.verdict === 'contradicted' && SEVERITY_RANK[f.severity] < SEVERITY_RANK.major)

  let verdict: Verdict
  if (majorContradiction) verdict = 'contradicted'
  else if (has('supported') && !has('partially_supported') && !has('unsupported') && !minorContradiction) verdict = 'supported'
  else if (has('supported') || has('partially_supported')) verdict = 'partially_supported'
  else if (has('unsupported') || minorContradiction) verdict = 'unsupported'
  else verdict = 'unverifiable'

  if (verdict === 'unverifiable') return { verdict, confidence: 'low' }
  const agreeing = findings.filter((f) => agreesWith(f, verdict))
  const checks = new Set(agreeing.map((f) => f.check))
  const strong = STRONG_CHECKS.some((k) => checks.has(k))

  let confidence: Confidence = 'low'
  if (checks.size >= 2 && strong) confidence = 'high'
  else if (strong || agreeing.some((f) => f.check === 'internal' && hasTableOrFigure(f.sources))) confidence = 'medium'
  return { verdict, confidence }
}

/** ¿El hallazgo apunta en la misma dirección que el veredicto final? */
function agreesWith(f: Pick<Finding, 'verdict' | 'severity'>, verdict: Verdict): boolean {
  switch (verdict) {
    case 'contradicted':
      return f.verdict === 'contradicted' && SEVERITY_RANK[f.severity] >= SEVERITY_RANK.major
    case 'supported':
      return f.verdict === 'supported'
    case 'partially_supported':
      return f.verdict === 'supported' || f.verdict === 'partially_supported'
    case 'unsupported':
      return f.verdict === 'unsupported' || f.verdict === 'contradicted'
    default:
      return false
  }
}

function hasTableOrFigure(sources: SourceLocation[]): boolean {
  return sources.some((s) => s.type === 'paper' && Boolean(s.table || s.figure))
}

export function buildDossier(input: {
  reviewId: string
  paperId: string
  claimsReport: ClaimsReport
  runs: CheckRun[]
  now?: Date
}): PaperDossier {
  const { reviewId, paperId, claimsReport, runs } = input
  const claims = claimsReport.claims
  const findings = assignFindingIds(paperId, orderRuns(runs), new Set(claims.map((c) => c.id)))

  const assessments: ClaimAssessment[] = claims.map((claim) => {
    const related = findings.filter((f) => f.claimIds.includes(claim.id))
    const { verdict, confidence } = aggregateClaim(related)
    return { claimId: claim.id, verdict, confidence, findingIds: related.map((f) => f.id), summary: assessmentSentence(verdict, related) }
  })

  const counts = emptyCounts()
  for (const a of assessments) counts[a.verdict]++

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

  const dossier: PaperDossier = {
    reviewId,
    paperId,
    title: claimsReport.title,
    generatedAt: (input.now ?? new Date()).toISOString(),
    claimsReport,
    findings,
    assessments,
    checks,
    counts,
    overview: '',
  }
  dossier.overview = buildOverview(dossier)
  return dossier
}

function orderRuns(runs: CheckRun[]): CheckRun[] {
  return [...runs].sort((a, b) => CHECK_KINDS.indexOf(a.kind) - CHECK_KINDS.indexOf(b.kind))
}

function assessmentSentence(verdict: Verdict, related: Finding[]): string {
  const checksOf = (list: Finding[]) => joinList([...new Set(list.map((f) => CHECK_LABELS[f.check]))])
  const strongest = (list: Finding[]) => [...list].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity])[0]
  switch (verdict) {
    case 'supported': {
      const support = related.filter((f) => f.verdict === 'supported')
      return `Supported by ${plural(support.length, 'finding')} (${checksOf(support)}).`
    }
    case 'partially_supported': {
      const support = related.filter((f) => f.verdict === 'supported' || f.verdict === 'partially_supported')
      const against = related.filter((f) => f.verdict === 'unsupported' || f.verdict === 'contradicted')
      return against.length > 0
        ? `Partially supported: ${plural(support.length, 'supporting finding')} but ${plural(against.length, 'conflicting finding')} (${checksOf(related)}).`
        : `Partially supported by ${plural(support.length, 'finding')} (${checksOf(support)}).`
    }
    case 'contradicted': {
      const top = strongest(related.filter((f) => f.verdict === 'contradicted'))!
      return `Contradicted: ${sentence(top.title)} (${top.id}).`
    }
    case 'unsupported': {
      const top = strongest(related.filter((f) => f.verdict === 'unsupported' || f.verdict === 'contradicted'))!
      return `Unsupported: ${sentence(top.title)} (${top.id}).`
    }
    default:
      return related.length > 0
        ? `The checks could not verify this claim (${plural(related.length, 'inconclusive finding')}).`
        : 'No check produced evidence about this claim.'
  }
}

/** Hallazgos problemáticos, de más a menos graves: "P1-F003: Reported mean does not match the data". */
export function topIssues(dossier: Pick<PaperDossier, 'findings'>, max = 3): string[] {
  const verdictRank: Record<Verdict, number> = { contradicted: 3, unsupported: 2, partially_supported: 1, unverifiable: 0, supported: -1 }
  return dossier.findings
    .filter(
      (f) =>
        f.verdict === 'contradicted' ||
        f.verdict === 'unsupported' ||
        f.verdict === 'partially_supported' ||
        (SEVERITY_RANK[f.severity] >= SEVERITY_RANK.major && f.verdict !== 'supported'),
    )
    .sort(
      (a, b) =>
        SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || verdictRank[b.verdict] - verdictRank[a.verdict] || a.id.localeCompare(b.id),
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
  parts.push(
    `${name} has ${plural(report.totalPages, 'page')}; ${plural(claims, 'claim')} (${main} main) and ${plural(report.bibliography.length, 'bibliography entry', 'bibliography entries')} were extracted.`,
  )

  const byStatus = (s: CheckSummary['status']) => CHECK_KINDS.filter((k) => d.checks[k].status === s).map((k) => CHECK_LABELS[k])
  const completed = byStatus('completed')
  const skipped = byStatus('skipped')
  const failed = byStatus('failed')
  const checkParts = [
    completed.length ? `${joinList(completed)} completed` : 'no check completed',
    skipped.length ? `${joinList(skipped)} skipped` : '',
    failed.length ? `${joinList(failed)} failed` : '',
  ].filter(Boolean)
  parts.push(`Checks: ${checkParts.join('; ')}.`)

  if (claims > 0) {
    const c = d.counts
    parts.push(
      `Verdicts: ${c.supported} supported, ${c.partially_supported} partially supported, ${c.unsupported} unsupported, ${c.contradicted} contradicted and ${c.unverifiable} unverifiable.`,
    )
  } else {
    parts.push('No claims could be extracted, so no claim could be assessed.')
  }

  const issues = topIssues(d)
  parts.push(issues.length > 0 ? `Top issues: ${issues.join('; ')}.` : `No contradicted or unsupported findings were reported (${plural(d.findings.length, 'finding')} in total).`)
  return parts.join(' ')
}

// --- Markdown ---

/** Formato de una fuente en el dossier: "p. 8, § 6 Results, Table 2", "analysis/model.R:12"… */
export function formatSource(source: SourceLocation): string {
  switch (source.type) {
    case 'paper': {
      const parts = [`p. ${source.page}`]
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
  out.push(`- **Main PDF:** ${report.submission.paperFile} (${plural(report.totalPages, 'page')})`)
  out.push(`- **Model:** ${report.llm.provider} · ${report.llm.model}`)
  out.push(`- **Date:** ${d.generatedAt}`)
  out.push(`- **Review:** ${d.reviewId}`)
  out.push('- **Files reviewed:**')
  for (const f of report.submission.files) out.push(`  - \`${f.path}\` (${f.kind}, ${formatBytes(f.sizeBytes)})`)
  for (const f of report.submission.ignored) out.push(`  - ~~\`${f.path}\`~~ ignored: ${f.reason}`)
  out.push('')

  out.push('## Overview', '', d.overview, '')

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

  const paperLevel = d.findings.filter((f) => f.claimIds.length === 0)
  out.push('## Paper-level findings', '')
  if (paperLevel.length === 0) out.push('_None._', '')
  for (const f of paperLevel) out.push(...renderFinding(f))

  out.push('## Checks', '', '| Check | Status | Findings | Duration | Notes |', '| --- | --- | ---: | ---: | --- |')
  for (const kind of CHECK_KINDS) {
    const c = d.checks[kind]
    out.push(`| ${CHECK_LABELS[kind]} | ${c.status} | ${c.findings} | ${(c.durationMs / 1000).toFixed(1)} s | ${cell(c.reason ?? '')} |`)
  }
  out.push('')

  out.push(...renderBibliographyIssues(d.checks.references.artifacts, report.bibliography))
  out.push(...renderRRuns(d.checks.data.artifacts))

  if (report.warnings.length > 0) {
    out.push('## Extraction warnings', '')
    for (const w of report.warnings) out.push(`- ${oneLine(w)}`)
    out.push('')
  }
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

function renderFinding(f: Finding): string[] {
  const lines = [`- **${f.id}** [${CHECK_LABELS[f.check]} · ${f.severity} · ${VERDICT_LABELS[f.verdict].toLowerCase()}] ${oneLine(f.title)}`]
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

function renderRRuns(artifacts: unknown): string[] {
  const data = artifacts as { rAvailable?: unknown; rVersion?: unknown; runs?: unknown } | undefined
  if (!data || typeof data !== 'object') return []
  const runs = Array.isArray(data.runs) ? data.runs : []
  const out = ['## R runs', '']
  if (data.rAvailable === false) out.push('R was not available on the review server.', '')
  else if (typeof data.rVersion === 'string') out.push(`R version: ${data.rVersion}`, '')
  if (runs.length === 0) return [...out, '_No scripts were run._', '']
  out.push('| Script | Status | Exit code | Duration | Notes |', '| --- | --- | ---: | ---: | --- |')
  for (const raw of runs) {
    const r = (raw ?? {}) as Record<string, unknown>
    const notes = [
      typeof r.reason === 'string' ? r.reason : '',
      Array.isArray(r.missingPackages) && r.missingPackages.length ? `missing packages: ${r.missingPackages.join(', ')}` : '',
      Array.isArray(r.installedPackages) && r.installedPackages.length ? `installed: ${r.installedPackages.join(', ')}` : '',
    ].filter(Boolean)
    const duration = typeof r.durationMs === 'number' ? `${(r.durationMs / 1000).toFixed(1)} s` : ''
    out.push(`| \`${cell(String(r.script ?? '?'))}\` | ${cell(String(r.status ?? '?'))} | ${r.exitCode ?? ''} | ${duration} | ${cell(notes.join('; '))} |`)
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

function cell(text: string): string {
  return oneLine(text).replace(/\|/g, '\\|')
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

