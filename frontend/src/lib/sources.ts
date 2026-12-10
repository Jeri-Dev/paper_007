import type { Claim, PaperFormat, SourceLocation } from '@/lib/api'

type PaperSource = Extract<SourceLocation, { type: 'paper' }>

/**
 * Where a page number points to. Markdown papers are split into numbered sections
 * ("pages" for the pipeline), which mean nothing to a reader: lines are used instead.
 */
export function pageLabel(page: number, format: PaperFormat = 'pdf'): string {
  return format === 'markdown' ? `part ${page}` : `p. ${page}`
}

/**
 * PDF: "p. 8 · § 6 Results · Table 2".
 * Markdown: "line 120 · § Results · Table 2" (no page; falls back to the part when the line is unknown).
 */
export function paperSourceLabel(source: PaperSource, format: PaperFormat = 'pdf'): string {
  const where = format === 'markdown' ? (source.line ? `line ${source.line}` : source.section ? null : pageLabel(source.page, format)) : `p. ${source.page}`
  return [
    where,
    source.section && `§ ${source.section}`,
    source.figure && (/^fig/i.test(source.figure) ? source.figure : `Figure ${source.figure}`),
    source.table && (/^tab/i.test(source.table) ? source.table : `Table ${source.table}`),
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Accessible description of a paper link: "Open the paper at page 8" / "Open the paper (line 120)". */
export function paperSourceTitle(source: Pick<PaperSource, 'page' | 'line'>, format: PaperFormat = 'pdf'): string {
  if (format === 'markdown') return source.line ? `Open the paper (line ${source.line})` : 'Open the paper'
  return `Open the paper at page ${source.page}`
}

/** Location of a claim in its paper: "p. 4 · § 3 Methods" or "line 120 · § Results". */
export function claimLocationLabel(claim: Pick<Claim, 'page' | 'line' | 'section'>, format: PaperFormat = 'pdf'): string {
  return paperSourceLabel({ type: 'paper', page: claim.page, line: claim.line, section: claim.section }, format)
}

/** `path:line` plus sheet/column when present. */
export function fileSourceLabel(source: Extract<SourceLocation, { type: 'file' }>): string {
  return [
    source.line ? `${source.path}:${source.line}` : source.path,
    source.sheet && `sheet ${source.sheet}`,
    source.column && `column ${source.column}`,
  ]
    .filter(Boolean)
    .join(' · ')
}
