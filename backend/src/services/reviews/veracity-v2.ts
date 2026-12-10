// Puntuación de veracidad v2 (CONTRACT v2.2), conservada para compatibilidad: los dossiers v3 la
// guardan en `veracityV2` y las revisiones anteriores a v3 se muestran con ella ("legacy").

import type { Verdict } from '../checks/types.js'
import type { VeracityCounts, VeracityScore } from './types.js'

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
