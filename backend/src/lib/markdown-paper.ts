// Artículo en Markdown (CONTRACT v2.4): se convierte en un objeto compatible con PdfDocument para que
// el resto del pipeline (afirmaciones, bibliografía, verificaciones) funcione igual que con un PDF.
// Las "páginas" son tramos consecutivos del archivo cortados en los encabezados (máx. ~3.000 caracteres)
// y cada una guarda `startLine`, la línea (1-based) del .md donde empieza.
// El texto de cada página tiene EXACTAMENTE una línea por línea del archivo (limpiada de sintaxis
// Markdown), así que la línea i de una página es la línea `startLine + i` del .md.

import { findMarkdownTables, isPipeTableRow as isTableRow, isPipeTableSeparator, splitPipeRow } from './paper-tables.js'
import type { PdfDocument, PdfPage } from './pdf.js'
import { normalizeForMatch } from './references.js'

/** Tamaño máximo orientativo de cada tramo. */
export const MAX_CHUNK_CHARS = 3_000
/** Un encabezado solo abre un tramo nuevo si el actual ya tiene este texto (evita tramos de un título suelto). */
const MIN_CHUNK_CHARS = 400

export type MarkdownPaper = PdfDocument & {
  format: 'markdown'
  /** Todas las líneas del archivo, ya limpias (mismo número que el original). */
  lines: string[]
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})/
const ATX = /^\s{0,3}(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/
const SETEXT_OR_RULE = /^\s{0,3}(?:=+|-{3,}|\*{3,}|_{3,})\s*$/

export function isMarkdownPath(path: string): boolean {
  return /\.(?:md|markdown)$/i.test(path)
}

/** Lee el texto de un artículo en Markdown. */
export function readMarkdownPaper(source: string): MarkdownPaper {
  const raw = source.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')
  if (raw.length > 1 && raw.at(-1) === '') raw.pop()

  const { lines, headings, frontTitle } = cleanLines(raw)
  const firstH1 = headings.find((h) => h.level === 1)
  const title = frontTitle ?? (firstH1 ? cleanInline(firstH1.text).trim() || null : null)
  const pages = chunk(lines, new Set(headings.map((h) => h.index)))
  // Tablas con barras (desde el texto original, antes de aplanarlas): cada fila será una afirmación.
  const tables = findMarkdownTables({ raw, lines, headings, pages, clean: cleanInline })
  return { title, totalPages: pages.length, pages, tables, format: 'markdown', lines }
}

type Heading = { index: number; level: number; text: string }

/** Limpia cada línea (sin cambiar el número de líneas) y localiza encabezados y el título del front matter. */
function cleanLines(raw: string[]): { lines: string[]; headings: Heading[]; frontTitle: string | null } {
  const lines: string[] = []
  const headings: Heading[] = []
  let frontTitle: string | null = null
  let fence: string | null = null
  let i = 0

  // Front matter YAML al principio ("---" … "---" o "...").
  if (raw[0]?.trim() === '---') {
    const end = raw.findIndex((l, k) => k > 0 && (l.trim() === '---' || l.trim() === '...'))
    if (end > 0) {
      for (; i <= end; i++) {
        const m = raw[i]!.match(/^title\s*:\s*(.+?)\s*$/i)
        if (m) frontTitle = m[1]!.replace(/^["']|["']$/g, '').trim() || null
        lines.push('')
      }
    }
  }

  let lastItem: number | null = null
  for (; i < raw.length; i++) {
    const line = raw[i]!
    const fenceMatch = line.match(FENCE)
    if (fenceMatch) {
      const marker = fenceMatch[1]![0]!
      if (fence === null) fence = marker
      else if (marker === fence) fence = null
      lines.push('')
      continue
    }
    if (fence !== null) {
      lines.push(line.trimEnd())
      continue
    }

    const atx = line.match(ATX)
    if (atx) {
      headings.push({ index: i, level: atx[1]!.length, text: atx[2]! })
      lines.push(cleanInline(atx[2]!).trim())
      lastItem = null
      continue
    }
    if (isPipeTableSeparator(line) && isTableRow(raw[i - 1] ?? '')) {
      lines.push('')
      continue
    }
    if (SETEXT_OR_RULE.test(line)) {
      // Encabezado setext: la línea anterior ya se guardó como texto; se marca como encabezado.
      const previous = raw[i - 1]?.trim()
      if (previous && /^\s{0,3}(=+|-+)\s*$/.test(line) && !isTableRow(previous) && !/^[-*+]\s/.test(previous)) {
        headings.push({ index: i - 1, level: line.trim().startsWith('=') ? 1 : 2, text: previous })
      }
      lines.push('')
      continue
    }

    let text = line
    if (isTableRow(text)) {
      text = splitPipeRow(text).filter(Boolean).join(' ')
      lines.push(cleanInline(text))
      lastItem = null
      continue
    }

    text = text.replace(/^\s{0,3}(?:>\s?)+/, '') // citas en bloque
    text = text.replace(/^\s*[-*+]\s+(?:\[[ xX]\]\s+)?/, '') // viñetas
    // Listas numeradas "perezosas" (todas "1."): se renumeran para que la bibliografía numerada funcione.
    const ordered = text.match(/^(\s*)(\d{1,4})([.)])(\s+)/)
    if (ordered) {
      const n = Number(ordered[2])
      const fixed: number = lastItem !== null && n <= lastItem ? lastItem + 1 : n
      lastItem = fixed
      text = `${ordered[1]}${fixed}.${ordered[4]}${text.slice(ordered[0].length)}`
    } else if (lastItem !== null && text.trim() && !/^\s/.test(line) && !(raw[i - 1] ?? '').trim()) {
      // Un párrafo nuevo (sin sangría, tras una línea en blanco) termina la lista.
      lastItem = null
    }
    lines.push(cleanInline(text).trimEnd())
  }
  return { lines, headings, frontTitle }
}

/** Quita la sintaxis en línea: énfasis, código, enlaces, imágenes, notas al pie y etiquetas HTML simples. */
export function cleanInline(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label: string, url: string) => {
      const l = label.trim()
      if (!l || l === url) return url
      return /doi\.org|arxiv\.org/i.test(url) && !l.includes(url) ? `${l} (${url})` : l
    })
    .replace(/<((?:https?:\/\/|www\.)[^>\s]+)>/g, '$1')
    .replace(/\[\^[^\]]+\]/g, '')
    .replace(/<\/?(?:sup|sub|br|em|strong|b|i|u|span|small|mark)\b[^>]*>/gi, '')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*\*|__)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(^|[^\w*\\])\*(?=[^\s*])([^*]+?)(?<=[^\s*])\*(?![\w*])/g, '$1$2')
    .replace(/(^|[^\w\\])_(?=[^\s_])([^_]+?)(?<=[^\s_])_(?!\w)/g, '$1$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!|>~])/g, '$1')
}

/** Tramos consecutivos cortados en los encabezados (o en una línea en blanco si el tramo se hace largo). */
function chunk(lines: string[], headingIndexes: Set<number>): PdfPage[] {
  const pages: PdfPage[] = []
  let start = -1
  let size = 0
  let lastBlank = -1

  const flush = (end: number) => {
    // [start, end): sin líneas en blanco al final.
    let stop = end
    while (stop > start && !lines[stop - 1]!.trim()) stop--
    if (start >= 0 && stop > start) {
      pages.push({ page: pages.length + 1, startLine: start + 1, text: lines.slice(start, stop).join('\n') })
    }
    start = -1
    size = 0
    lastBlank = -1
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const blank = !line.trim()
    if (start === -1) {
      if (blank) continue
      start = i
    } else if (headingIndexes.has(i) && size >= MIN_CHUNK_CHARS) {
      flush(i)
      start = i
    } else if (size + line.length > MAX_CHUNK_CHARS && size > 0) {
      // Se corta en el último párrafo completo; si no lo hay, justo antes de esta línea.
      const cut = lastBlank > start ? lastBlank : i
      flush(cut)
      i = cut - 1
      continue
    }
    if (blank) lastBlank = i
    size += line.length + 1
  }
  if (start !== -1) flush(lines.length)
  return pages
}

/**
 * Índice (0-based) de la línea donde empieza `quote` dentro de `lines`, ignorando espacios, mayúsculas
 * y tipografía. Si la cita no aparece literal, prueba con su comienzo y, en último caso, con la línea
 * que comparte más palabras. null si no se encuentra nada razonable.
 */
export function locateQuoteLine(lines: string[], quote: string): number | null {
  const starts: { offset: number; index: number }[] = []
  let joined = ''
  lines.forEach((line, index) => {
    const n = normalizeForMatch(line)
    if (!n) return
    if (joined) joined += ' '
    starts.push({ offset: joined.length, index })
    joined += n
  })
  if (starts.length === 0) return null
  const lineAt = (offset: number) => {
    let found = starts[0]!.index
    for (const s of starts) {
      if (s.offset > offset) break
      found = s.index
    }
    return found
  }

  const q = normalizeForMatch(quote).replace(/^["']+|["']+$/g, '')
  if (!q) return null
  for (const probe of [q, q.slice(0, 60), q.split(' ').slice(0, 6).join(' ')]) {
    if (probe.length < 12 && probe !== q) continue
    const at = joined.indexOf(probe)
    if (at !== -1) return lineAt(at)
  }

  // Cita aproximada: la línea con más palabras de la cita.
  const words = new Set(q.split(/\W+/).filter((w) => w.length >= 4))
  if (words.size === 0) return null
  let best: { index: number; hits: number } | null = null
  lines.forEach((line, index) => {
    const lw = new Set(normalizeForMatch(line).split(/\W+/))
    const hits = [...words].filter((w) => lw.has(w)).length
    if (hits > 0 && (!best || hits > best.hits)) best = { index, hits }
  })
  const chosen = best as { index: number; hits: number } | null
  return chosen && chosen.hits >= Math.min(3, words.size) ? chosen.index : null
}

/** Línea (1-based) del .md donde empieza `quote` dentro de una página de un artículo en Markdown. */
export function quoteLineInPage(page: Pick<PdfPage, 'text' | 'startLine'>, quote: string): number | null {
  if (typeof page.startLine !== 'number') return null
  const index = locateQuoteLine(page.text.split('\n'), quote)
  return index === null ? null : page.startLine + index
}
