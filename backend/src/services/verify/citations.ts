// Citas trazables del flujo v4 (CONTRACT v4): ID del artículo + ubicación exacta, con la etiqueta ya
// formateada ("P001 · p. 5 · § Results · Table 2", "P001 · analysis/model.R:12", "P001 · ref. [12] (https://doi.org/…)").

import type { BibliographyEntry } from '../bibliography.js'
import type { SourceLocation } from '../checks/types.js'
import type { Evidence, EvidenceSourceKind } from '../evidence/types.js'
import type { Citation, EvidenceKind } from '../review-dossier/types.js'

const SEP = ' · '
const MAX_QUOTE = 300

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Sección corta: "Results: Genotype Score and Risk of Diabetes" → "Results: Genotype Score and Risk of Diabetes" (recortada). */
function sectionLabel(section: string | null | undefined): string | null {
  const s = section?.replace(/\s+/g, ' ').trim()
  return s ? `§ ${clip(s, 60)}` : null
}

/** Fila jerárquica de una tabla ("Model 3 › Discriminatory capability › C statistic"), recortada. */
function rowLabel(row: string): string {
  const full = row.replace(/\s+/g, ' ').trim()
  if (full.length <= 100) return `row "${full}"`
  // Fila jerárquica larga: el primer nivel y la fila en sí ("Model 3: … › … › C statistic").
  const parts = full.split('›').map((p) => p.trim())
  const short = parts.length > 2 ? `${parts[0]} › … › ${parts.at(-1)}` : full
  return `row "${clip(short, 100)}"`
}

type Location = Citation['location']

/** Etiqueta de una ubicación (sin la cita literal). */
export function locationLabel(paperId: string, loc: Location, kind?: EvidenceSourceKind): string {
  const parts: string[] = [paperId]
  switch (loc.type) {
    case 'paper': {
      parts.push(typeof loc.line === 'number' ? `line ${loc.line}` : `p. ${loc.page}`)
      const tabular = Boolean(loc.table || loc.figure)
      // La sección de una tabla o figura es solo la de la página donde cae: no se muestra.
      if (!tabular) {
        const s = sectionLabel(loc.section)
        if (s) parts.push(s)
      }
      if (loc.table) parts.push(loc.table)
      if (loc.figure && !loc.table) parts.push(loc.figure)
      if (loc.row) parts.push(rowLabel(loc.row))
      if (loc.column) parts.push(`column "${clip(loc.column, 60)}"`)
      break
    }
    case 'supplement': {
      parts.push(`${kind === 'correction' ? 'published correction ' : 'supplement '}${loc.path}`, `p. ${loc.page}`)
      if (loc.table) parts.push(loc.table)
      if (loc.figure && !loc.table) parts.push(loc.figure)
      if (loc.row) parts.push(rowLabel(loc.row))
      if (loc.column) parts.push(`column "${clip(loc.column, 60)}"`)
      break
    }
    case 'file': {
      const sheet = loc.sheet ? ` [${loc.sheet}]` : ''
      parts.push(`${loc.path}${typeof loc.line === 'number' ? `:${loc.line}` : ''}${sheet}`)
      if (loc.column) parts.push(`column ${loc.column}`)
      break
    }
    case 'reference':
      parts.push(`ref. ${loc.key}${loc.url ? ` (${loc.url})` : ''}`)
      break
    case 'web':
      parts.push(loc.url)
      break
  }
  return parts.join(SEP)
}

/** Cita de una evidencia del registro (con la cita literal validada si se da; si no, el texto de la evidencia). */
export function evidenceCitation(paperId: string, e: Evidence, quote?: string | null): Citation {
  const text = quote ?? e.text
  const location: Location = { ...e.location }
  // La sección de la evidencia (si la ubicación no la trae) ayuda a leer la etiqueta.
  if (location.type === 'paper' && !location.section && e.section) location.section = e.section
  // Bloque de código: la cita apunta a la línea exacta del fragmento citado, no al inicio del bloque.
  if (location.type === 'file' && typeof location.line === 'number' && e.source.kind === 'code' && quote) {
    const offset = e.text.split('\n').findIndex((l) => l.includes(quote.trim().split('\n')[0]!.trim()))
    if (offset > 0) location.line += offset
  }
  delete (location as { quote?: string }).quote
  return { paperId, location, quote: clip(text, MAX_QUOTE), label: locationLabel(paperId, location, e.source.kind) }
}

/** Cita de una fuente de un hallazgo (datos, código, logs, referencias...). */
export function sourceCitation(paperId: string, source: SourceLocation): Citation {
  const location: Location = { ...source }
  const quote = source.quote ? clip(source.quote, MAX_QUOTE) : undefined
  delete (location as { quote?: string }).quote
  return { paperId, location, ...(quote ? { quote } : {}), label: locationLabel(paperId, location) }
}

/** "[12]" para entradas numeradas; si no, la clave autor-año. */
export function referenceKey(entry: Pick<BibliographyEntry, 'key' | 'number'>): string {
  if (entry.key && /^\[.*\]$/.test(entry.key.trim())) return entry.key.trim()
  if (typeof entry.number === 'number') return `[${entry.number}]`
  return entry.key || '?'
}

export function referenceCitation(paperId: string, entry: BibliographyEntry, url: string | null, quote?: string | null): Citation {
  const location: Location = { type: 'reference', entryId: entry.id, key: referenceKey(entry), url, title: entry.title }
  return { paperId, location, ...(quote ? { quote: clip(quote, MAX_QUOTE) } : {}), label: locationLabel(paperId, location) }
}

export function evidenceKindOf(kind: EvidenceSourceKind): EvidenceKind {
  switch (kind) {
    case 'supplement':
      return 'supplement'
    case 'correction':
      return 'correction'
    case 'data':
      return 'data'
    case 'code-output':
    case 'code':
      return 'code'
    case 'reference':
    case 'web':
      return 'reference'
    default:
      return 'paper'
  }
}

/** Clave para no repetir la misma cita: ubicación y fragmento (un párrafo puede aportar dos pasajes distintos). */
export function citationKey(c: Citation): string {
  return `${c.label}|${c.quote ?? ''}`
}

export function dedupeCitations(list: Citation[]): Citation[] {
  const seen = new Set<string>()
  return list.filter((c) => {
    const key = citationKey(c)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
