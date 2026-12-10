// dossier.md v4 (CONTRACT V4.2): cabecera + exactamente 7 secciones, corto (≤ ~2 páginas con 8
// afirmaciones). Nada de listas por frase ni volcados de evidencias.

import { VERDICT_TEXT } from './counts.js'
import { DECISION_LABELS } from './recommend.js'
import type { Citation, ReviewDossierV4 } from './types.js'

export type DossierMarkdownMeta = {
  /** Archivos revisados (rutas del envío). */
  files: string[]
}

const MAX_CITATIONS_PER_CLAIM = 2
const MAX_QUOTE = 140
const MAX_ITEMS = 6
const MAX_FILES = 10
/** Longitud máxima de cada elemento de las listas de las secciones 4 y 5. */
const MAX_ITEM = 260

export const DOSSIER_SECTIONS = [
  '1. Summary',
  '2. Main claims',
  '3. Evidence verification',
  '4. Data and code check',
  '5. Reporting gaps',
  '6. Questions for the authors',
  '7. Recommendation',
] as const

export function renderDossierV4Markdown(d: ReviewDossierV4, meta: DossierMarkdownMeta): string {
  const out: string[] = []
  out.push(`# Review dossier · ${d.paperId}`, '')
  out.push(`- **Title:** ${oneLine(d.title ?? 'Untitled')}`)
  out.push(`- **Files reviewed:** ${listFiles(meta.files)}`)
  out.push(`- **Model:** ${d.model.provider} · ${d.model.model}`)
  out.push(`- **Date:** ${d.generatedAt.slice(0, 10)} · review ${d.reviewId}`, '')

  out.push(`## ${DOSSIER_SECTIONS[0]}`, '', oneLine(d.summary) || '_No summary could be produced._', '')

  out.push(`## ${DOSSIER_SECTIONS[1]}`, '')
  if (d.mainClaims.length === 0) out.push('_No main claims could be identified._')
  for (const c of d.mainClaims) out.push(`${c.number}. ${oneLine(c.statement)} _(${d.paperId} · ${c.location})_`)
  out.push('')

  out.push(`## ${DOSSIER_SECTIONS[2]}`, '')
  if (d.verification.length === 0) out.push('_Nothing to verify._', '')
  for (const v of d.verification) {
    out.push(`**Claim ${v.number} — ${VERDICT_TEXT[v.verdict]}.** ${oneLine(v.rationale)}`)
    for (const c of v.citations.slice(0, MAX_CITATIONS_PER_CLAIM)) out.push(`- ${citationText(c)}`)
    if (v.citations.length > MAX_CITATIONS_PER_CLAIM) out.push(`- _…and ${v.citations.length - MAX_CITATIONS_PER_CLAIM} more source(s)._`)
    out.push('')
  }

  out.push(`## ${DOSSIER_SECTIONS[3]}`, '')
  const { data, code } = d.dataCode.provided
  out.push(
    data.length + code.length === 0
      ? '_No data or code was provided._'
      : `Provided: ${data.length > 0 ? `data ${listFiles(data, 6)}` : 'no data'}; ${code.length > 0 ? `code ${listFiles(code, 6)}` : 'no code'}.`,
    '',
  )
  out.push('**Verified**', '', ...items(d.dataCode.verified.map((v) => withCitations(v.text, v.citations)), 'Nothing could be verified.'), '')
  out.push('**Failed**', '', ...items(d.dataCode.failed.map((f) => withCitations(f.text, f.citations)), 'Nothing failed.'), '')
  out.push('**Not run**', '', ...items(notRunLines(d.dataCode.notRun), 'Everything provided was run.'), '')

  out.push(`## ${DOSSIER_SECTIONS[4]}`, '')
  out.push('**Documented problems**', '', ...items(d.reportingGaps.documentedProblems.map((p) => withCitations(p.text, p.citations)), 'None documented.'), '')
  out.push('**Missing information**', '', ...items(d.reportingGaps.missingInformation.map((m) => withCitations(m.text, m.citations ?? [])), 'None identified.'), '')

  out.push(`## ${DOSSIER_SECTIONS[5]}`, '')
  if (d.questions.length === 0) out.push('_No questions._')
  d.questions.forEach((q, i) => out.push(`${i + 1}. ${oneLine(q)}`))
  out.push('')

  const r = d.recommendation
  const n = r.counts.verified + r.counts.contradicted + r.counts.cannot_assess
  out.push(`## ${DOSSIER_SECTIONS[6]}`, '')
  out.push(`**${DECISION_LABELS[r.decision]}** (confidence: ${r.confidence})`, '')
  out.push(oneLine(r.rationale), '')
  out.push(
    `Main claims: ${n} · Verified ${r.counts.verified} · Contradicted ${r.counts.contradicted} · Cannot be assessed ${r.counts.cannot_assess} (${Math.round(r.cannotAssessShare * 100)}% unassessed).`,
  )
  return `${out.join('\n').trimEnd()}\n`
}

/** "`P001 · p. 5 · Table 2` — "fragmento…"" */
export function citationText(c: Citation): string {
  const quote = c.quote ? oneLine(c.quote) : ''
  return quote ? `\`${c.label}\` — "${clip(quote, MAX_QUOTE)}"` : `\`${c.label}\``
}

/** "Not run" agrupado por motivo: los elementos con el mismo motivo van en una sola línea. */
function notRunLines(notRun: ReviewDossierV4['dataCode']['notRun']): string[] {
  const groups = new Map<string, { reason: string; texts: string[] }>()
  for (const n of notRun) {
    const key = trimDot(n.reason).toLowerCase()
    const group = groups.get(key) ?? { reason: trimDot(n.reason), texts: [] }
    group.texts.push(trimDot(n.text))
    groups.set(key, group)
  }
  return [...groups.values()].map(({ reason, texts }) =>
    texts.length === 1 ? `${clip(texts[0]!, MAX_ITEM)} — ${reason}.` : `${reason} (${texts.length} items, e.g. ${clip(texts[0]!, 120)}).`,
  )
}

function withCitations(text: string, citations: Citation[]): string {
  const t = clip(oneLine(text), MAX_ITEM)
  if (citations.length === 0) return t
  return `${t} (${citations.slice(0, 2).map((c) => `\`${c.label}\``).join('; ')})`
}

function items(lines: string[], empty: string): string[] {
  if (lines.length === 0) return [`- _${empty}_`]
  const shown = lines.slice(0, MAX_ITEMS).map((l) => `- ${l}`)
  if (lines.length > MAX_ITEMS) shown.push(`- _…and ${lines.length - MAX_ITEMS} more._`)
  return shown
}

function listFiles(files: string[], max = MAX_FILES): string {
  if (files.length === 0) return '–'
  const shown = files.slice(0, max).map((f) => `\`${f}\``).join(', ')
  return files.length > max ? `${shown} and ${files.length - max} more` : shown
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function trimDot(text: string): string {
  return oneLine(text).replace(/[.\s]+$/, '')
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}
