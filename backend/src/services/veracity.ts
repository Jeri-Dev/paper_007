// Puntuación de veracidad.
// - v3 (CONTRACT v3.4, la vigente): a partir del estado de auditoría de cada afirmación; las parciales
//   cuentan la mitad y los recuentos por nivel se informan aparte (reproducción y corroboración externa
//   no se mezclan en la puntuación).
// - v2 (CONTRACT v2.2, se mantiene por compatibilidad): proporción de verificadas entre verificadas + contradichas.

import type { AuditStatus, ClaimLevels, ConsistencyLevel, ExternalLevel, PaperLevel, ReproductionLevel, VeracityCountsV3, VeracityScoreV3 } from './audit/types.js'
import { AUDIT_STATUSES } from './audit/types.js'
import type { Verdict } from './checks/types.js'
import type { VeracityCounts, VeracityScore } from './reviews/types.js'

// --- v3 ---

export type VeracityItemV3 = { status: AuditStatus; importance: 'main' | 'secondary'; levels?: ClaimLevels }

const POSITIVE: AuditStatus[] = ['SUPPORTED_IN_PAPER', 'REPRODUCED', 'EXTERNALLY_CORROBORATED', 'NOT_INDEPENDENTLY_REPRODUCED']

export function veracityCountsV3(items: Pick<VeracityItemV3, 'status'>[]): VeracityCountsV3 {
  let positive = 0
  let partial = 0
  let contradicted = 0
  let notLocated = 0
  for (const { status } of items) {
    if (POSITIVE.includes(status)) positive++
    else if (status === 'PARTIALLY_SUPPORTED') partial++
    else if (status === 'CONTRADICTED') contradicted++
    else notLocated++
  }
  const assessed = positive + partial + contradicted
  return { score: assessed > 0 ? Math.round((100 * (positive + 0.5 * partial)) / assessed) : null, positive, partial, contradicted, notLocated, total: items.length }
}

export function veracityLabelV3(counts: VeracityCountsV3): VeracityScoreV3['label'] {
  const assessed = counts.positive + counts.partial + counts.contradicted
  const coverage = counts.total > 0 ? (counts.total - counts.notLocated) / counts.total : 0
  if (coverage < MIN_COVERAGE || assessed < MIN_ASSESSED || counts.score === null) return 'insufficient'
  if (counts.score >= 85) return 'high'
  if (counts.score >= 60) return 'mixed'
  return 'low'
}

function zeroCounts<K extends string>(keys: readonly K[]): Record<K, number> {
  return Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>
}

const PAPER_LEVELS: PaperLevel[] = ['supported', 'partial', 'contradicted', 'not_located']
const CONSISTENCY_LEVELS: ConsistencyLevel[] = ['consistent', 'inconsistent', 'corrected', 'not_applicable']
const EXTERNAL_LEVELS: ExternalLevel[] = ['corroborated', 'contradicted', 'not_found', 'not_attempted']
const REPRODUCTION_LEVELS: ReproductionLevel[] = ['reproduced', 'not_reproduced', 'contradicted', 'not_attempted']

/** Puntuación v3 a partir del estado final y los niveles de cada afirmación. */
export function computeVeracityV3(items: VeracityItemV3[]): VeracityScoreV3 {
  const all = veracityCountsV3(items)
  const main = veracityCountsV3(items.filter((i) => i.importance === 'main'))
  const counts = zeroCounts(AUDIT_STATUSES)
  const levels = {
    paper: zeroCounts(PAPER_LEVELS),
    consistency: zeroCounts(CONSISTENCY_LEVELS),
    external: zeroCounts(EXTERNAL_LEVELS),
    reproduction: zeroCounts(REPRODUCTION_LEVELS),
  }
  for (const item of items) {
    counts[item.status]++
    if (!item.levels) continue
    levels.paper[item.levels.paper.status]++
    levels.consistency[item.levels.consistency.status]++
    levels.external[item.levels.external.status]++
    levels.reproduction[item.levels.reproduction.status]++
  }
  const coverage = all.total > 0 ? (all.total - all.notLocated) / all.total : 0
  return { ...all, counts, coverage, main, label: veracityLabelV3(all), levels }
}

export const AUDIT_STATUS_LABELS: Record<AuditStatus, string> = {
  SUPPORTED_IN_PAPER: 'Supported in the paper',
  PARTIALLY_SUPPORTED: 'Partially supported',
  CONTRADICTED: 'Contradicted',
  NOT_LOCATED: 'Not located',
  NOT_INDEPENDENTLY_REPRODUCED: 'Not independently reproduced',
  REPRODUCED: 'Reproduced',
  EXTERNALLY_CORROBORATED: 'Externally corroborated',
}

/** Sección "Overall veracity" v3 (Markdown): puntuación, cobertura y recuentos por estado y por nivel. */
export function renderVeracityV3Markdown(v: VeracityScoreV3, scope: string): string[] {
  const pct = (x: number) => `${Math.round(x * 100)}%`
  const score = (s: number | null) => (s === null ? 'n/a' : `${s}/100`)
  const out = ['## Overall veracity', '']
  out.push(`- **Score:** ${v.score === null ? 'n/a (no claim could be assessed)' : `${v.score}/100`}`)
  out.push(`- **Label:** ${VERACITY_LABELS[v.label]}`)
  out.push(`- **Coverage:** ${pct(v.coverage)} of ${scope} have evidence located (${v.total - v.notLocated} of ${v.total})`)
  out.push(
    `- **Main claims:** ${score(v.main.score)} (${v.main.positive} supported, ${v.main.partial} partially supported, ${v.main.contradicted} contradicted, ${v.main.notLocated} not located, of ${v.main.total})`,
  )
  out.push(`- **Statuses:** ${AUDIT_STATUSES.map((s) => `${AUDIT_STATUS_LABELS[s]} ${v.counts[s]}`).join(' · ')}`)
  out.push(`- **In the paper (level 1):** ${v.levels.paper.supported} supported, ${v.levels.paper.partial} partial, ${v.levels.paper.contradicted} contradicted, ${v.levels.paper.not_located} not located`)
  out.push(
    `- **Consistency (level 2):** ${v.levels.consistency.consistent} consistent, ${v.levels.consistency.inconsistent} inconsistent, ${v.levels.consistency.corrected} changed by a published correction, ${v.levels.consistency.not_applicable} nothing to compare`,
  )
  out.push(
    `- **External sources (level 3):** ${v.levels.external.corroborated} corroborated, ${v.levels.external.contradicted} contradicted, ${v.levels.external.not_found} looked up without a conclusion, ${v.levels.external.not_attempted} not looked up`,
  )
  out.push(
    `- **Reproduction (level 4):** ${v.levels.reproduction.reproduced} reproduced, ${v.levels.reproduction.not_reproduced} not reproduced, ${v.levels.reproduction.contradicted} contradicted, ${v.levels.reproduction.not_attempted} not attempted (no data or code for that quantity)`,
  )
  out.push('')
  out.push(
    `_Score = (supported + ½ × partially supported) / (supported + partially supported + contradicted), where "supported" includes reproduced, externally corroborated and not independently reproduced claims. Claims not located do not count against the paper; reproduction and external corroboration are reported separately and are not folded into the score. The label is "insufficient evidence" when fewer than ${MIN_ASSESSED} claims were assessed or evidence was located for less than ${Math.round(MIN_COVERAGE * 100)}% of them._`,
  )
  out.push('')
  return out
}

// --- v2 ---

/** Cobertura mínima y afirmaciones evaluadas mínimas para dar una etiqueta distinta de "insufficient". */
export const MIN_COVERAGE = 0.15
export const MIN_ASSESSED = 3

export type VeracityItem = { verdict: Verdict; importance: 'main' | 'secondary' }

export function veracityCounts(items: Pick<VeracityItem, 'verdict'>[]): VeracityCounts {
  let verified = 0
  let contradicted = 0
  let cannotAssess = 0
  for (const { verdict } of items) {
    if (verdict === 'verified') verified++
    else if (verdict === 'contradicted') contradicted++
    else cannotAssess++
  }
  const assessed = verified + contradicted
  return { score: assessed > 0 ? Math.round((100 * verified) / assessed) : null, verified, contradicted, cannotAssess, total: items.length }
}

export function veracityLabel(counts: VeracityCounts): VeracityScore['label'] {
  const assessed = counts.verified + counts.contradicted
  const coverage = counts.total > 0 ? assessed / counts.total : 0
  if (coverage < MIN_COVERAGE || assessed < MIN_ASSESSED || counts.score === null) return 'insufficient'
  if (counts.score >= 85) return 'high'
  if (counts.score >= 60) return 'mixed'
  return 'low'
}

/** Puntuación a partir del veredicto final de cada afirmación y su importancia. */
export function computeVeracity(items: VeracityItem[]): VeracityScore {
  const all = veracityCounts(items)
  const main = veracityCounts(items.filter((i) => i.importance === 'main'))
  const coverage = all.total > 0 ? (all.verified + all.contradicted) / all.total : 0
  return { ...all, coverage, main, label: veracityLabel(all) }
}

export const VERACITY_LABELS: Record<VeracityScore['label'], string> = {
  high: 'High',
  mixed: 'Mixed',
  low: 'Low',
  insufficient: 'Insufficient evidence',
}

/** Sección "Overall veracity" del dossier y del resumen (Markdown). */
export function renderVeracityMarkdown(v: VeracityScore, scope: string): string[] {
  const pct = (x: number) => `${Math.round(x * 100)}%`
  const score = v.score === null ? 'n/a (no claim could be assessed)' : `${v.score}/100`
  const out = ['## Overall veracity', '']
  out.push(`- **Score:** ${score}`)
  out.push(`- **Label:** ${VERACITY_LABELS[v.label]}`)
  out.push(`- **Coverage:** ${pct(v.coverage)} of ${scope} could be assessed (${v.verified + v.contradicted} of ${v.total})`)
  out.push(
    `- **Main claims:** ${v.main.score === null ? 'n/a' : `${v.main.score}/100`} (${v.main.verified} verified, ${v.main.contradicted} contradicted, ${v.main.cannotAssess} cannot be assessed, of ${v.main.total})`,
  )
  out.push(`- **Counts:** ${v.verified} verified, ${v.contradicted} contradicted, ${v.cannotAssess} cannot be assessed (${v.total} claims)`)
  out.push('')
  out.push(
    `_Score = verified / (verified + contradicted). Claims that cannot be assessed do not count against the paper; the label is "insufficient evidence" when fewer than ${MIN_ASSESSED} claims or less than ${Math.round(MIN_COVERAGE * 100)}% of them could be assessed._`,
  )
  out.push('')
  return out
}
