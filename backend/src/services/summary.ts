// Resumen de la colección (CONTRACT V4.4): una fila por artículo (decisión, confianza, recuentos y
// una frase) y un párrafo breve; summary.md ≤ 1 página. Determinista (sin llamadas al modelo).
// Al final, los cálculos de la puntuación v3, que solo se usan para cargar revisiones legacy.

import { AUDIT_STATUSES, type VeracityCountsV3, type VeracityScoreV3 } from './audit/types.js'
import type { Verdict } from './checks/types.js'
import { LEVEL_NAMES, LEVEL_VALUES, plural } from './dossier.js'
import { emptyVerdictCounts, VERDICT_ORDER } from './review-dossier/counts.js'
import { DECISION_LABELS, maxUnassessedShare } from './review-dossier/recommend.js'
import type { CollectionSummaryV4, Decision, ReviewDossierV4 } from './review-dossier/types.js'
import { emptyLevelCounts, emptyStatusCounts, type LevelCounts, type ReviewState } from './reviews/types.js'

type SummaryRow = CollectionSummaryV4['papers'][number]

export function buildCollectionSummaryV4(review: ReviewState, dossiers: Map<string, ReviewDossierV4>, now = new Date()): CollectionSummaryV4 {
  const papers: SummaryRow[] = review.papers.map((paper) => {
    const d = dossiers.get(paper.paperId)
    const status = paper.status === 'completed' && !d ? 'failed' : paper.status
    return {
      paperId: paper.paperId,
      title: d?.title ?? paper.title,
      status,
      decision: d?.recommendation.decision ?? null,
      confidence: d?.recommendation.confidence ?? null,
      counts: d ? { ...d.recommendation.counts } : null,
      oneLine: d ? paperOneLine(d) : paper.error ? `The review did not finish: ${clip(paper.error, 140)}` : `The review did not finish (${paper.status}).`,
    }
  })
  const overview = buildOverview(review, papers, [...dossiers.values()])
  const summary: CollectionSummaryV4 = { version: 4, generatedAt: now.toISOString(), papers, overview, markdown: '' }
  summary.markdown = renderSummaryV4Markdown(review, summary)
  return summary
}

/** Lo esencial del dossier en una frase. */
export function paperOneLine(d: ReviewDossierV4): string {
  const r = d.recommendation
  const n = r.counts.verified + r.counts.contradicted + r.counts.cannot_assess
  if (n === 0) return 'No main claims could be identified.'
  const parts = [`${r.counts.verified} of ${n} main claims verified`]
  const contradicted = d.verification.find((v) => v.verdict === 'contradicted')
  if (contradicted) {
    parts.push(`${r.counts.contradicted} contradicted (e.g. claim ${contradicted.number}: ${clip(contradicted.rationale, 90).replace(/[.\s]+$/, '')})`)
  }
  if (r.counts.cannot_assess > 0) parts.push(`${r.counts.cannot_assess} could not be assessed`)
  let line = `${joinList(parts)}.`
  if (r.cannotAssessShare > maxUnassessedShare()) line += ' Most claims could not be checked, so the result is not reliable.'
  else if (d.dataCode.failed.length > 0) line += ` Data/code: ${clip(d.dataCode.failed[0]!.text, 80).replace(/[.\s]+$/, '')}.`
  return line
}

function buildOverview(review: ReviewState, papers: SummaryRow[], dossiers: ReviewDossierV4[]): string {
  const completed = papers.filter((p) => p.decision !== null)
  const sentences: string[] = []
  sentences.push(`${plural(review.papers.length, 'paper')} reviewed, ${completed.length} with a dossier.`)
  if (completed.length > 0) {
    const decisions = (['accept', 'minor_revision', 'major_revision', 'reject'] as Decision[])
      .map((d) => [d, completed.filter((p) => p.decision === d).length] as const)
      .filter(([, k]) => k > 0)
      .map(([d, k]) => `${k} ${DECISION_LABELS[d].toLowerCase()}`)
    sentences.push(`Recommendations: ${joinList(decisions)}.`)
    const totals = emptyVerdictCounts()
    for (const p of completed) for (const v of VERDICT_ORDER) totals[v] += p.counts?.[v] ?? 0
    const n = totals.verified + totals.contradicted + totals.cannot_assess
    if (n > 0) {
      sentences.push(
        `Across ${plural(n, 'main claim')}, ${totals.verified} ${totals.verified === 1 ? 'was' : 'were'} verified, ${totals.contradicted} contradicted and ${totals.cannot_assess} could not be assessed (${Math.round((100 * totals.cannot_assess) / n)}%).`,
      )
    }
    const unreliable = dossiers.filter((d) => d.recommendation.cannotAssessShare > maxUnassessedShare()).map((d) => d.paperId)
    if (unreliable.length > 0) {
      sentences.push(`For ${joinList(unreliable)}, more than ${Math.round(maxUnassessedShare() * 100)}% of the main claims could not be assessed, so ${unreliable.length === 1 ? 'that result is' : 'those results are'} of low confidence.`)
    }
    const withFailures = dossiers.filter((d) => d.dataCode.failed.length > 0).map((d) => d.paperId)
    if (withFailures.length > 0) sentences.push(`The data and code check documented failures in ${joinList(withFailures)}.`)
  }
  const failed = papers.filter((p) => p.decision === null).map((p) => p.paperId)
  if (failed.length > 0) sentences.push(`No dossier for ${joinList(failed)}.`)
  if (review.basedOn) sentences.push(`Re-evaluation of review ${review.basedOn}.`)
  return sentences.join(' ')
}

export function renderSummaryV4Markdown(review: ReviewState, s: CollectionSummaryV4): string {
  const out: string[] = []
  out.push('# Collection summary', '')
  out.push(`Review ${review.id} · ${s.generatedAt.slice(0, 10)} · ${plural(s.papers.length, 'paper')}`, '')
  out.push(s.overview, '')
  out.push('| Paper | Decision | Confidence | Verified | Contradicted | Cannot assess | Key point |', '| --- | --- | --- | ---: | ---: | ---: | --- |')
  for (const p of s.papers) {
    const c = (v: Verdict) => (p.counts ? String(p.counts[v]) : '–')
    const name = p.title ? `${p.paperId} · ${clip(p.title, 50)}` : p.paperId
    out.push(
      `| ${cell(name)} | ${p.decision ? DECISION_LABELS[p.decision] : p.status} | ${p.confidence ?? '–'} | ${c('verified')} | ${c('contradicted')} | ${c('cannot_assess')} | ${cell(p.oneLine)} |`,
    )
  }
  return `${out.join('\n').trimEnd()}\n`
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

function cell(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim()
}

// --- Revisiones legacy (v3): puntuación de veracidad v3 (CONTRACT v3.4) ---

/** Cobertura mínima y afirmaciones con evidencia mínimas para una etiqueta distinta de "insufficient". */
const MIN_COVERAGE = 0.15
const MIN_ASSESSED = 3

/** Puntuación v3 a partir de recuentos (CONTRACT v3.4). */
export function scoreV3(positive: number, partial: number, contradicted: number): number | null {
  const denominator = positive + partial + contradicted
  return denominator > 0 ? Math.round((100 * (positive + 0.5 * partial)) / denominator) : null
}

/** Combina las puntuaciones v3 de varios artículos en una sola (sumando recuentos, no promediando puntuaciones). */
export function mergeVeracityV3(scores: VeracityScoreV3[]): VeracityScoreV3 {
  const counts = emptyStatusCounts()
  const levels = emptyLevelCounts()
  const main = { positive: 0, partial: 0, contradicted: 0, notLocated: 0, total: 0 }
  for (const v of scores) {
    for (const s of AUDIT_STATUSES) counts[s] += v.counts?.[s] ?? 0
    addLevels(levels, v.levels)
    if (v.main) {
      main.positive += v.main.positive
      main.partial += v.main.partial
      main.contradicted += v.main.contradicted
      main.notLocated += v.main.notLocated
      main.total += v.main.total
    }
  }
  const positive = counts.SUPPORTED_IN_PAPER + counts.REPRODUCED + counts.EXTERNALLY_CORROBORATED + counts.NOT_INDEPENDENTLY_REPRODUCED
  const partial = counts.PARTIALLY_SUPPORTED
  const contradicted = counts.CONTRADICTED
  const notLocated = counts.NOT_LOCATED
  const total = positive + partial + contradicted + notLocated
  const all: VeracityCountsV3 = { score: scoreV3(positive, partial, contradicted), positive, partial, contradicted, notLocated, total }
  const coverage = total > 0 ? (total - notLocated) / total : 0
  const assessed = total - notLocated
  const label: VeracityScoreV3['label'] =
    coverage < MIN_COVERAGE || assessed < MIN_ASSESSED || all.score === null ? 'insufficient' : all.score >= 85 ? 'high' : all.score >= 60 ? 'mixed' : 'low'
  return {
    ...all,
    counts,
    coverage,
    main: { ...main, score: scoreV3(main.positive, main.partial, main.contradicted) },
    label,
    levels,
  }
}

function addLevels(target: LevelCounts, source: LevelCounts | undefined): void {
  if (!source) return
  for (const name of LEVEL_NAMES) {
    const into = target[name] as Record<string, number>
    const from = (source[name] ?? {}) as Record<string, number>
    for (const key of LEVEL_VALUES[name]) into[key] = (into[key] ?? 0) + (from[key] ?? 0)
  }
}
