import type { SourceLocation } from '@/lib/api'

/** "p. 8 · § 6 Results · Table 2" */
export function paperSourceLabel(source: Extract<SourceLocation, { type: 'paper' }>): string {
  return [
    `p. ${source.page}`,
    source.section && `§ ${source.section}`,
    source.figure && (/^fig/i.test(source.figure) ? source.figure : `Figure ${source.figure}`),
    source.table && (/^tab/i.test(source.table) ? source.table : `Table ${source.table}`),
  ]
    .filter(Boolean)
    .join(' · ')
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
