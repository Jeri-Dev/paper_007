// Resumen de la colección: una fila por artículo, totales y puntos destacados deterministas.

import type { Verdict } from './checks/types.js'
import { CHECK_KINDS, plural, topIssues, VERDICT_LABELS } from './dossier.js'
import { emptyCounts, VERDICTS, type CollectionSummary, type PaperDossier, type ReviewState } from './reviews/types.js'

const MAX_CONTRADICTED = 5

export function buildCollectionSummary(review: ReviewState, dossiers: Map<string, PaperDossier>, now = new Date()): CollectionSummary {
  const totals = emptyCounts()
  const papers = review.papers.map((paper) => {
    const dossier = dossiers.get(paper.paperId)
    const counts = dossier?.counts ?? paper.counts ?? null
    if (counts) for (const v of VERDICTS) totals[v] += counts[v]
    return {
      paperId: paper.paperId,
      title: dossier?.title ?? paper.title,
      status: paper.status,
      counts,
      topIssues: dossier ? topIssues(dossier) : paper.error ? [paper.error] : [],
    }
  })

  const highlights = buildHighlights(review, dossiers)
  const summary: CollectionSummary = { generatedAt: now.toISOString(), papers, totals, highlights, markdown: '' }
  summary.markdown = renderSummaryMarkdown(review, summary)
  return summary
}

function buildHighlights(review: ReviewState, dossiers: Map<string, PaperDossier>): string[] {
  const highlights: string[] = []

  for (const paper of review.papers) {
    if (paper.status === 'failed') highlights.push(`${paper.paperId}: the review failed (${paper.error ?? 'unknown error'}).`)
    else if (paper.status === 'cancelled') highlights.push(`${paper.paperId}: the review was cancelled before finishing.`)
  }

  // Afirmaciones contradichas, primero las de hallazgos más graves.
  const severityRank = { info: 0, minor: 1, major: 2, critical: 3 }
  const contradicted = [...dossiers.values()].flatMap((d) =>
    d.assessments
      .filter((a) => a.verdict === 'contradicted')
      .map((a) => {
        const claim = d.claimsReport.claims.find((c) => c.id === a.claimId)
        const worst = d.findings
          .filter((f) => a.findingIds.includes(f.id) && f.verdict === 'contradicted')
          .sort((x, y) => severityRank[y.severity] - severityRank[x.severity])[0]
        return { d, a, claim, worst, rank: worst ? severityRank[worst.severity] : 0 }
      }),
  )
  contradicted.sort((x, y) => y.rank - x.rank || x.a.claimId.localeCompare(y.a.claimId))
  for (const { a, claim, worst } of contradicted.slice(0, MAX_CONTRADICTED)) {
    const statement = claim ? ` "${truncate(claim.statement, 140)}"` : ''
    const why = worst ? `: ${truncate(worst.title, 120).replace(/[.\s]+$/, '')} (${worst.id})` : ''
    highlights.push(`Contradicted claim ${a.claimId}${statement}${why}.`)
  }
  if (contradicted.length > MAX_CONTRADICTED) highlights.push(`…and ${contradicted.length - MAX_CONTRADICTED} more contradicted claims.`)

  for (const d of dossiers.values()) {
    const total = d.assessments.length
    if (d.counts.unsupported > 0) highlights.push(`${d.paperId}: ${plural(d.counts.unsupported, 'claim')} of ${total} unsupported by the evidence checked.`)

    // Scripts de R que fallan.
    const runs = (d.checks.data.artifacts as { runs?: unknown } | undefined)?.runs
    if (Array.isArray(runs)) {
      for (const run of runs as { script?: string; status?: string; exitCode?: number | null; reason?: string }[]) {
        if (run?.status === 'error') {
          highlights.push(`${d.paperId}: R script \`${run.script}\` failed${run.exitCode !== null && run.exitCode !== undefined ? ` (exit code ${run.exitCode})` : ''}.`)
        } else if (run?.status === 'timeout') {
          highlights.push(`${d.paperId}: R script \`${run.script}\` timed out.`)
        }
      }
    }

    // Referencias no encontradas o con discrepancias.
    const lookups = (d.checks.references.artifacts as { lookups?: unknown } | undefined)?.lookups
    if (Array.isArray(lookups)) {
      const status = (s: string) => lookups.filter((l) => (l as { status?: string })?.status === s).length
      const notFound = status('not_found')
      const mismatch = status('mismatch')
      if (notFound > 0) highlights.push(`${d.paperId}: ${notFound} of ${lookups.length} references could not be found in bibliographic databases.`)
      if (mismatch > 0) highlights.push(`${d.paperId}: ${plural(mismatch, 'reference')} with metadata that does not match the bibliographic record.`)
    }

    for (const kind of CHECK_KINDS) {
      const check = d.checks[kind]
      if (check.status === 'failed') highlights.push(`${d.paperId}: the ${kind} check failed${check.reason ? ` (${truncate(check.reason, 160)})` : ''}.`)
    }
  }

  if (highlights.length === 0) {
    const n = review.papers.length
    highlights.push(`No contradicted or unsupported claims were found across ${plural(n, 'paper')}.`)
  }
  return highlights
}

function renderSummaryMarkdown(review: ReviewState, s: CollectionSummary): string {
  const out: string[] = []
  const completed = review.papers.filter((p) => p.status === 'completed').length
  out.push('# Collection summary', '')
  out.push(`- **Review:** ${review.id}`)
  out.push(`- **Generated:** ${s.generatedAt}`)
  out.push(`- **Papers:** ${review.papers.length} (${completed} completed)`, '')

  const header: Verdict[] = VERDICTS
  out.push(`| Paper | Title | Status | ${header.map((v) => VERDICT_LABELS[v]).join(' | ')} |`)
  out.push(`| --- | --- | --- | ${header.map(() => '---:').join(' | ')} |`)
  for (const p of s.papers) {
    const counts = header.map((v) => (p.counts ? String(p.counts[v]) : '–'))
    out.push(`| ${cell(p.paperId)} | ${cell(p.title ?? '')} | ${p.status} | ${counts.join(' | ')} |`)
  }
  out.push(`| **Total** | | | ${header.map((v) => `**${s.totals[v]}**`).join(' | ')} |`, '')

  out.push('## Highlights', '')
  for (const h of s.highlights) out.push(`- ${h}`)
  out.push('')

  out.push('## Top issues by paper', '')
  for (const p of s.papers) {
    out.push(`### ${p.paperId}${p.title ? ` · ${p.title}` : ''}`, '')
    if (p.topIssues.length === 0) out.push('_No issues reported._')
    for (const issue of p.topIssues) out.push(`- ${issue}`)
    out.push('')
  }
  return `${out.join('\n').trimEnd()}\n`
}

function truncate(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

function cell(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()
}
