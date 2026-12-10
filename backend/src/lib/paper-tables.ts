// Detección determinista de tablas del artículo, para convertir cada fila en una afirmación verificable.
// - Markdown: tablas con barras ("| a | b |") y fila separadora ("|---|---:|").
// - PDF: se reconstruyen las filas por línea base (y) y las columnas por rangos de x de los textos
//   posicionados (unpdf `extractTextItems`). Es conservadora: exige ≥ 2 filas de datos con la misma
//   estructura de columnas, columnas de valores mayoritariamente numéricas y una fila de cabecera encima.
// La `quote` de cada fila es el texto tal como aparece en la página que ve el resto del pipeline
// (para que la cita de la afirmación coincida de forma exacta).

import type { PdfPage } from './pdf.js'

export type PaperTableRow = {
  /** Valor de la primera columna ("Acción"). */
  label: string
  /** Celdas de las columnas de valores, con su cabecera. */
  cells: { header: string; value: string }[]
  /** La fila tal como aparece en el texto de la página. */
  quote: string
  /** Solo Markdown: línea (1-based) de la fila en el .md. */
  line?: number
}

export type PaperTable = {
  page: number
  /** Pie ("Table 2: …", "Tabla 1. …") o, si no lo hay, el encabezado de sección más cercano por encima. */
  title: string
  /** "Table 2" si el título es un pie numerado; null en otro caso. */
  label: string | null
  /** Cabecera de la primera columna ("Género"); puede estar vacía. */
  labelHeader: string
  /** Cabeceras de las columnas de valores (mismo orden que `rows[i].cells`). */
  headers: string[]
  rows: PaperTableRow[]
}

// --- Utilidades comunes ---

/** Pie de tabla al principio de una línea: "Table 2: …", "Tabla 1. …", "**Table 3** …". */
const CAPTION = /^(?:\*\*|__)?\s*(Table|TABLE|Tabla|TABLA|Tableau|TABLEAU|Tabelle|TABELLE|Tab\.)\s*([A-Z]?\d+[a-z]?|[IVXL]+)\b\s*(?:\*\*|__)?\s*([:.|–—-])?\s*(.?)/
/** Pie al estilo Pandoc: "Table: …" o ": …" junto a la tabla. */
const PANDOC_CAPTION = /^(?:Table|Tabla)?\s*:\s+(\S.*)$/

/** Pie de tabla reconocible en `text` (no una mención en prosa como "Table 2 shows that…"). */
export function parseCaption(text: string): { title: string; label: string | null } | null {
  const t = text.trim()
  const m = t.match(CAPTION)
  if (m) {
    const [, , id, sep, next] = m
    if (!sep && !(next && /[A-ZÁÉÍÓÚÑ(]/.test(next))) return null
    return { title: clipTitle(t.replace(/\*\*|__/g, '')), label: `Table ${/^[a-z]?\d/i.test(id!) ? id!.toUpperCase() : id}` }
  }
  const p = t.match(PANDOC_CAPTION)
  if (p) return { title: clipTitle(p[1]!), label: null }
  return null
}

function clipTitle(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length <= 200 ? t : `${t.slice(0, 197).trimEnd()}…`
}

/**
 * ¿Es la celda un valor numérico? Números, %, decimales, ±, intervalos ("1.2–3.4", "[0.1, 0.5]"),
 * errores estándar entre paréntesis, "p < .001" o asteriscos de significación. Se toleran hasta dos
 * letras sueltas (p, CI, SD, ms, e de notación científica). Un guion solo cuenta como valor ausente.
 */
export function isNumericCell(value: string): boolean {
  const v = value.trim()
  if (!/\d/.test(v)) return false
  const letters = v
    .replace(/\d/g, '')
    .replace(/[\s.,%±+\-−–—()[\]<>=≤≥/:;*†‡'’×x^]/g, '')
  return letters.length <= 2
}

/** Celda vacía o marcador de valor ausente. */
function isMissing(value: string): boolean {
  return /^(?:|[-–—]|n\/?a|nd|\.{1,3})$/i.test(value.trim())
}

/** Proporción de celdas de valores (no vacías) que son numéricas. */
function numericShare(rows: { values: string[] }[]): number {
  const values = rows.flatMap((r) => r.values).filter((v) => !isMissing(v))
  if (values.length === 0) return 0
  return values.filter(isNumericCell).length / values.length
}

/** Mínimo de celdas de valores numéricas para aceptar una tabla. */
const MIN_NUMERIC_SHARE = 0.7

// --- Markdown ---

const PIPE_SEPARATOR = /^\s*\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?\s*$/
const FENCE = /^\s{0,3}(`{3,}|~{3,})/

/** ¿Es la línea una fila de tabla con barras? */
export function isPipeTableRow(line: string): boolean {
  const t = line.trim()
  if (!t.includes('|')) return false
  const pipes = (t.match(/(?<!\\)\|/g) ?? []).length
  return t.startsWith('|') ? pipes >= 2 : pipes >= 2 && /\S\s*\|\s*\S/.test(t)
}

/** ¿Es la línea la fila separadora de una tabla ("|---|:--:|")? */
export function isPipeTableSeparator(line: string): boolean {
  return PIPE_SEPARATOR.test(line) && line.includes('-') && (line.includes('|') || /^\s*:?-{2,}/.test(line))
}

/** Celdas de una fila con barras (sin descartar las vacías, para conservar las columnas). */
export function splitPipeRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|\s*$/, '')
    .split(/(?<!\\)\|/)
    .map((c) => c.trim())
}

export type MarkdownTableInput = {
  /** Líneas originales del .md. */
  raw: string[]
  /** Líneas limpias (mismo número), tal como quedan en el texto de las páginas. */
  lines: string[]
  /** Encabezados (índice 0-based de la línea y su texto ya limpio). */
  headings: { index: number; text: string }[]
  pages: PdfPage[]
  /** Limpieza de la sintaxis en línea (énfasis, enlaces…), la misma que se aplica al texto de las páginas. */
  clean: (text: string) => string
}

/** Tablas con barras de un artículo en Markdown. */
export function findMarkdownTables({ raw, lines, headings, pages, clean }: MarkdownTableInput): PaperTable[] {
  const tables: PaperTable[] = []
  let fence: string | null = null
  for (let i = 0; i < raw.length; i++) {
    const line = raw[i]!
    const f = line.match(FENCE)
    if (f) {
      const marker = f[1]![0]!
      if (fence === null) fence = marker
      else if (marker === fence) fence = null
      continue
    }
    if (fence !== null) continue
    if (!isPipeTableRow(line) || !isPipeTableSeparator(raw[i + 1] ?? '')) continue

    const headerIndex = i
    const header = splitPipeRow(line).map((c) => clean(c).trim())
    const body: { index: number; cells: string[] }[] = []
    let j = i + 2
    for (; j < raw.length && isPipeTableRow(raw[j]!) && !isPipeTableSeparator(raw[j]!); j++) {
      body.push({ index: j, cells: splitPipeRow(raw[j]!).map((c) => clean(c).trim()) })
    }
    const end = j
    i = end - 1
    if (header.length < 2 || body.length === 0) continue

    const width = header.length
    const rows = body
      .map((r) => ({ ...r, label: r.cells[0] ?? '', values: Array.from({ length: width - 1 }, (_, k) => r.cells[k + 1] ?? '') }))
      .filter((r) => r.label && r.values.some(isNumericCell))
    if (rows.length === 0 || numericShare(rows) < MIN_NUMERIC_SHARE) continue

    const headers = header.slice(1).map((h, k) => h || `Column ${k + 2}`)
    const { title, label } = markdownTitle(lines, headings, headerIndex, end)
    // Una tabla muy larga puede quedar repartida entre dos tramos: una entrada por tramo.
    const byPage = new Map<number, PaperTableRow[]>()
    for (const r of rows) {
      const page = pageOfLine(pages, r.index + 1)
      if (page === null) continue
      const row = { label: r.label, cells: r.values.map((value, k) => ({ header: headers[k]!, value })), quote: lines[r.index]!.trim(), line: r.index + 1 }
      byPage.set(page, [...(byPage.get(page) ?? []), row])
    }
    for (const [page, pageRows] of byPage) tables.push({ page, title, label, labelHeader: header[0] ?? '', headers, rows: pageRows })
  }
  return tables
}

/** Pie junto a la tabla (encima, o debajo al estilo Pandoc) o, si no hay, el encabezado anterior. */
function markdownTitle(lines: string[], headings: { index: number; text: string }[], headerIndex: number, end: number) {
  // La primera línea no vacía por encima o por debajo.
  const neighbour = (from: number, step: number) => {
    for (let k = from; k >= 0 && k < lines.length; k += step) {
      const text = lines[k]!.trim()
      if (!text) continue
      if (headings.some((h) => h.index === k)) {
        // Un encabezado con forma de pie ("### Table 2: …") también vale como pie.
        const cap = parseCaption(text)
        return cap?.label ? cap : null
      }
      return parseCaption(text)
    }
    return null
  }
  const caption = neighbour(headerIndex - 1, -1) ?? neighbour(end, 1)
  if (caption) return caption
  const heading = headings.filter((h) => h.index < headerIndex).at(-1)
  const text = heading ? lines[heading.index]!.trim() : ''
  return { title: text ? clipTitle(text) : `Table at line ${headerIndex + 1}`, label: null }
}

/** Página (tramo) que contiene la línea (1-based) del .md. */
function pageOfLine(pages: PdfPage[], line: number): number | null {
  for (const p of pages) {
    if (typeof p.startLine !== 'number') continue
    const last = p.startLine + p.text.split('\n').length - 1
    if (line >= p.startLine && line <= last) return p.page
  }
  return null
}

// --- PDF ---

/** Lo que se usa de los textos posicionados de unpdf (origen abajo a la izquierda). */
export type PositionedText = { str: string; x: number; y: number; width: number; fontSize: number; dir?: string }

type Cell = { x0: number; x1: number; text: string }
type Line = { y: number; fontSize: number; cells: Cell[]; text: string }
type Column = { x0: number; x1: number }
/**
 * Fila de datos de un bloque: columnas de cada celda (una celda puede abarcar dos) y, si la precede,
 * el bloque de líneas de grupo ("Male sex vs. female sex") que la encabeza.
 */
type RunRow = { line: Line; sets: number[][]; groupBlock: string[] }
type Run = { start: number; end: number; columns: Column[]; rows: RunRow[] }

/**
 * Tablas de un PDF a partir de sus textos posicionados (una lista por página) y del texto de cada
 * página tal como lo usa el pipeline (para que las citas de las filas coincidan de forma exacta).
 */
export function findPdfTables(itemsByPage: PositionedText[][], pageTexts: string[]): PaperTable[] {
  const linesByPage = itemsByPage.map(buildLines)
  const bodySize = bodyFontSize(linesByPage.flat())
  const tables: PaperTable[] = []

  linesByPage.forEach((lines, p) => {
    const text = pageTexts[p] ?? ''
    let cursor = 0 // las filas se buscan en orden dentro del texto de la página
    let i = 0
    while (i < lines.length) {
      const run = growRun(lines, i)
      if (!run) {
        i++
        continue
      }
      i = run.end
      const draft = buildPdfTable(run, lines, linesByPage, p, bodySize)
      if (!draft) continue
      const rows: PaperTableRow[] = []
      for (const r of draft.rows) {
        const found = findRowQuote(text, r.parts, cursor)
        if (found) cursor = found.end
        rows.push({ label: r.label, cells: r.cells, quote: found?.quote ?? r.parts.join(' ') })
      }
      tables.push({ page: p + 1, title: draft.title, label: draft.label, labelHeader: draft.labelHeader, headers: draft.headers, rows })
    }
  })
  return tables
}

/**
 * Agrupa los textos por línea base (los superíndices y subíndices se unen a su línea) y separa cada
 * línea en celdas por los huecos horizontales grandes (≥ 0,8 em; un espacio entre palabras ronda 0,25 em).
 */
function buildLines(items: PositionedText[]): Line[] {
  const pieces = items
    .filter((it) => it.str.trim() && (it.dir === undefined || it.dir === 'ltr') && Number.isFinite(it.x) && Number.isFinite(it.y))
    .flatMap(splitWideSpaces)
    .sort((a, b) => b.y - a.y || a.x - b.x)

  // Cada grupo tiene un ancla: la y del texto con la letra más grande (la línea base "real").
  const groups: { y: number; size: number; items: PositionedText[] }[] = []
  for (const it of pieces) {
    const size = it.fontSize || 10
    const g = groups.at(-1)
    if (g && Math.abs(g.y - it.y) <= Math.max(1.5, 0.45 * Math.max(g.size, size))) {
      g.items.push(it)
      if (size > g.size) {
        g.size = size
        g.y = it.y
      }
    } else groups.push({ y: it.y, size, items: [it] })
  }

  return groups.map((g) => {
    const sorted = g.items.sort((a, b) => a.x - b.x)
    const fontSize = g.size
    const cells: Cell[] = []
    for (const it of sorted) {
      const x1 = it.x + Math.max(it.width, 0)
      const last = cells.at(-1)
      const gap = last ? it.x - last.x1 : Infinity
      if (last && gap < 0.8 * fontSize) {
        // Mismo bloque de texto: se une con espacio si hay un hueco de palabra.
        const space = gap > 0.15 * fontSize && !last.text.endsWith(' ') && !it.str.startsWith(' ')
        last.text += (space ? ' ' : '') + it.str
        last.x1 = Math.max(last.x1, x1)
      } else cells.push({ x0: it.x, x1, text: it.str })
    }
    for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim()
    return { y: g.y, fontSize, cells, text: cells.map((c) => c.text).join(' ') }
  })
}

/** Un texto con varias columnas separadas por espacios ("57   64.9%") se parte, estimando las x. */
function splitWideSpaces(it: PositionedText): PositionedText[] {
  if (!/\S\s{2,}\S/.test(it.str)) return [it]
  const charWidth = it.width / it.str.length
  const parts: PositionedText[] = []
  for (const m of it.str.matchAll(/\S+(?:\s\S+)*/g)) {
    parts.push({ ...it, str: m[0], x: it.x + m.index * charWidth, width: m[0].length * charWidth })
  }
  return parts
}

/** Tamaño de letra del cuerpo: mediana ponderada por caracteres. */
function bodyFontSize(lines: Line[]): number {
  const sizes = lines.map((l) => ({ size: l.fontSize, weight: l.text.length })).sort((a, b) => a.size - b.size)
  const total = sizes.reduce((s, x) => s + x.weight, 0)
  let acc = 0
  for (const s of sizes) {
    acc += s.weight
    if (acc >= total / 2) return s.size
  }
  return 10
}

/** Solapamiento horizontal de una celda con una columna (negativo si no se tocan). */
function overlap(c: Column, col: Column): number {
  return Math.min(c.x1, col.x1) - Math.max(c.x0, col.x0)
}

/** ¿Están dos líneas consecutivas lo bastante cerca para ser filas de la misma tabla? */
function near(upper: Line, lower: Line): boolean {
  return upper.y - lower.y <= 2.6 * Math.max(upper.fontSize, lower.fontSize)
}

/** Columnas = uniones de los rangos x de las celdas que se solapan (de todas las filas del bloque). */
function clusterColumns(lines: Line[]): Column[] {
  const spans = lines.flatMap((l) => l.cells.map((c) => ({ x0: c.x0, x1: c.x1 }))).sort((a, b) => a.x0 - b.x0)
  const columns: Column[] = []
  for (const s of spans) {
    const last = columns.at(-1)
    if (last && s.x0 <= last.x1) last.x1 = Math.max(last.x1, s.x1)
    else columns.push({ ...s })
  }
  return columns
}

/** Columna de cada celda (la que más se solapa); null si dos celdas caen en la misma o alguna no encaja. */
function mapCells(cells: Cell[], columns: Column[]): number[] | null {
  const mapping: number[] = []
  for (const cell of cells) {
    let best = -1
    let bestScore = 0
    columns.forEach((col, k) => {
      const score = overlap(cell, col)
      if (score > bestScore || (score === bestScore && best === -1 && score >= 0)) {
        bestScore = score
        best = k
      }
    })
    if (best === -1 || (mapping.length > 0 && best <= mapping.at(-1)!)) return null
    mapping.push(best)
  }
  return mapping
}

/**
 * Columnas de cada celda sin cambiar las columnas de la tabla: una celda puede abarcar dos (un valor
 * centrado entre ambas, que solapa > 25 % de su ancho con cada una). null si alguna celda no solapa
 * ninguna columna o se rompe el orden de izquierda a derecha.
 */
function mapLoose(cells: Cell[], columns: Column[]): number[][] | null {
  const sets: number[][] = []
  for (const cell of cells) {
    const width = Math.max(cell.x1 - cell.x0, 1)
    const cols = columns.flatMap((col, j) => (overlap(cell, col) > 0.25 * width ? [j] : []))
    if (cols.length === 0 || (sets.length > 0 && cols[0]! <= sets.at(-1)!.at(-1)!)) return null
    sets.push(cols)
  }
  return sets
}

/** ¿Puede la línea ser una fila de datos (etiqueta + al menos un valor numérico)? */
function looksLikeDataRow(line: Line): boolean {
  return line.cells.length >= 2 && line.cells.slice(1).some((c) => isNumericCell(c.text))
}

/** Línea de grupo dentro de la tabla ("Model 1: adjusted for sex"): un solo texto, a la izquierda de los valores. */
function isGroupLine(line: Line, columns: Column[]): boolean {
  const cell = line.cells[0]!
  if (line.cells.length !== 1 || columns.length < 2 || isNumericCell(cell.text) || cell.text.length > 100) return false
  return cell.x1 < columns[1]!.x0 && cell.x0 >= columns[0]!.x0 - 2 * line.fontSize && !parseCaption(cell.text)
}

/** Columnas del bloque y columna de cada celda; null si alguna fila no encaja. */
function fitColumns(block: Line[]): { columns: Column[]; mappings: number[][] } | null {
  const columns = clusterColumns(block)
  if (columns.length < 2) return null
  const mappings: number[][] = []
  for (const line of block) {
    const m = mapCells(line.cells, columns)
    if (!m || m[0] !== 0) return null
    mappings.push(m)
  }
  return { columns, mappings }
}

/**
 * Bloque de filas de datos desde `start`. Primero se fijan las columnas con las filas consecutivas
 * que encajan exactamente; después se siguen añadiendo filas que encajan en esas columnas (una celda
 * puede abarcar dos) y líneas de grupo. Una fila suelta que no encaja se omite; dos seguidas cierran el bloque.
 */
function growRun(lines: Line[], start: number): Run | null {
  if (!looksLikeDataRow(lines[start]!)) return null
  let fit: ReturnType<typeof fitColumns> = null
  let end = start + 1
  for (; end < lines.length; end++) {
    const line = lines[end]!
    if (!looksLikeDataRow(line) || !near(lines[end - 1]!, line)) break
    const next = fitColumns(lines.slice(start, end + 1))
    // Una fila que fusiona columnas (p. ej. un valor centrado entre dos) pasa a la fase siguiente.
    if (!next || (fit && next.columns.length < fit.columns.length)) break
    fit = next
  }
  if (!fit) return null
  const { columns, mappings } = fit
  const rows: RunRow[] = lines.slice(start, end).map((line, k) => ({ line, sets: mappings[k]!.map((j) => [j]), groupBlock: [] }))

  let lastKept = end - 1
  let pending: string[] = []
  let misses = 0
  for (let k = end; k < lines.length; k++) {
    const line = lines[k]!
    if (!near(lines[k - 1]!, line)) break
    if (isGroupLine(line, columns)) {
      if (pending.length >= 3) break
      pending.push(line.text)
      continue
    }
    if (!looksLikeDataRow(line)) break
    const sets = mapLoose(line.cells, columns)
    if (!sets || sets[0]!.length !== 1 || sets[0]![0] !== 0) {
      if (++misses >= 2) break
      continue
    }
    misses = 0
    rows.push({ line, sets, groupBlock: pending })
    pending = []
    lastKept = k
  }
  return { start, end: lastKept + 1, columns, rows }
}

/** Fila en construcción: `parts` son sus celdas tal como se leen, para localizarla en el texto. */
type DraftRow = { label: string; cells: { header: string; value: string }[]; parts: string[] }

type DraftTable = {
  title: string
  label: string | null
  labelHeader: string
  headers: string[]
  rows: DraftRow[]
}

function buildPdfTable(run: Run, lines: Line[], linesByPage: Line[][], pageIndex: number, bodySize: number): DraftTable | null {
  const header = collectHeader(lines, run)
  if (!header) return null
  // Columnas sin cabecera (un valor suelto desplazado): se descartan con las filas que las usan.
  const orphan = new Set(header.texts.flatMap((h, k) => (k > 0 && !h ? [k] : [])))
  const kept = run.rows.filter(({ sets }) => !sets.some((cols) => cols.some((k) => orphan.has(k))))
  const columnIndex = header.texts.flatMap((_, k) => (k > 0 && !orphan.has(k) ? [k] : []))
  const headers = columnIndex.map((k) => header.texts[k]!)
  // Cabeceras repetidas: no se sabe qué mide cada valor.
  if (headers.length === 0 || new Set(headers).size !== headers.length) return null

  // Etiqueta: la primera celda, precedida de los grupos que la encabezan ("Model 1 › Male sex › Odds ratio").
  let path = header.group
  const rows = kept.map(({ line, sets, groupBlock }) => {
    if (groupBlock.length > 0) path = groupBlock.length >= 2 || path.length < 2 ? groupBlock : [...path.slice(0, -1), ...groupBlock]
    const values = columnIndex.map(() => '')
    sets.forEach((cols, c) => {
      for (const k of cols) if (k > 0) values[columnIndex.indexOf(k)] = line.cells[c]!.text
    })
    const label = [...path, line.cells[0]!.text].join(' › ')
    return { label, values, parts: line.cells.map((c) => c.text) }
  })
  if (rows.length < 2 || numericShare(rows) < MIN_NUMERIC_SHARE) return null
  // Cada columna de valores debe tener algún número (no una columna de texto suelta).
  for (let k = 0; k < headers.length; k++) if (!rows.some((r) => isNumericCell(r.values[k]!))) return null

  const { title, label } = pdfTitle(lines, linesByPage, pageIndex, header.above, run.end, bodySize)
  return {
    title,
    label,
    labelHeader: header.texts[0] ?? '',
    headers,
    rows: rows.map((r) => ({ label: r.label, cells: r.values.map((value, k) => ({ header: headers[k]!, value })), parts: r.parts })),
  }
}

/**
 * Cabecera: hasta tres líneas encima de la primera fila (tras las posibles líneas de grupo), con
 * textos cortos y no numéricos. Una celda que abarca varias columnas ("BLEU" sobre "EN-DE  EN-FR") se
 * antepone a todas ellas. `above` = índice de la primera línea por encima de la cabecera.
 */
function collectHeader(lines: Line[], run: Run): { texts: string[]; above: number; group: string[] } | null {
  // Líneas de grupo justo encima de la primera fila; si sin ellas no hay cabecera, eran la cabecera.
  let k = run.start - 1
  const group: string[] = []
  while (k >= 0 && group.length < 3 && isGroupLine(lines[k]!, run.columns) && near(lines[k]!, lines[k + 1]!)) {
    group.unshift(lines[k]!.text)
    k--
  }
  const found = headerFrom(lines, run, k)
  if (found) return { ...found, group }
  if (group.length === 0) return null
  const plain = headerFrom(lines, run, run.start - 1)
  return plain ? { ...plain, group: [] } : null
}

function headerFrom(lines: Line[], run: Run, from: number): { texts: string[]; above: number } | null {
  const parts: string[][] = run.columns.map(() => [])
  let below = lines[from + 1]!
  let k = from
  let used = 0
  let skipped = false
  for (; k >= 0 && used < 3; k--) {
    const line = lines[k]!
    const maxGap = (used === 0 ? 3.5 : 2.2) * Math.max(line.fontSize, below.fontSize)
    if (line.y - below.y > maxGap) break
    // Una línea de números bajo la cabecera y sin etiqueta (tamaños de muestra: "392k 363k …") se salta.
    if (used === 0 && !skipped && !isHeaderLine(line) && line.cells[0]!.x0 > run.columns[0]!.x1 && lines[k - 1] && isHeaderLine(lines[k - 1]!)) {
      skipped = true
      below = line
      continue
    }
    if (!isHeaderLine(line)) break
    const assigned = line.cells.map((cell) => {
      const cols = run.columns.flatMap((col, j) => (overlap(cell, col) > 0 ? [j] : []))
      if (cols.length > 0) return cols
      // Sin solaparse con ninguna (cabecera centrada y estrecha): la columna más cercana.
      const centre = (cell.x0 + cell.x1) / 2
      const distances = run.columns.map((col) => Math.max(col.x0 - centre, centre - col.x1, 0))
      const nearest = distances.indexOf(Math.min(...distances))
      return distances[nearest]! <= 2 * line.fontSize ? [nearest] : []
    })
    if (assigned.some((cols) => cols.length === 0)) break
    assigned.forEach((cols, c) => {
      for (const j of cols) parts[j]!.unshift(line.cells[c]!.text)
    })
    used++
    below = line
  }
  if (used === 0) return null
  return { texts: parts.map((p) => p.join(' ').trim()), above: k }
}

/** Línea de cabecera: textos cortos, sin números como valores, que no es un pie ni el final de una frase. */
function isHeaderLine(line: Line): boolean {
  if (parseCaption(line.text) || /[.;]$/.test(line.text.trim())) return false
  if (line.cells.some((c) => c.text.length > 60 || c.text.split(' ').length > 8)) return false
  const numeric = line.cells.filter((c) => isNumericCell(c.text)).length
  return numeric * 2 < line.cells.length && /\p{L}/u.test(line.text)
}

/** Pie "Table N…" encima o debajo de la tabla; si no hay, el encabezado más cercano por encima. */
function pdfTitle(lines: Line[], linesByPage: Line[][], pageIndex: number, above: number, below: number, bodySize: number) {
  const captionAt = (index: number, step: -1 | 1): { title: string; label: string | null } | null => {
    const line = lines[index]
    if (!line || line.cells.length > 2) return null
    const cap = parseCaption(line.text)
    if (!cap?.label) return null
    // Pie en varias líneas: encima, todo lo que hay hasta la cabecera; debajo, hasta 2 líneas más.
    let title = line.text
    if (step < 0) {
      for (let k = index + 1; k <= above; k++) title += ` ${lines[k]!.text}`
    } else {
      for (let k = index + 1; k < Math.min(lines.length, index + 3); k++) {
        const next = lines[k]!
        if (lines[k - 1]!.y - next.y > 1.8 * next.fontSize || next.cells.length > 1 || /[.:]$/.test(title.trim())) break
        title += ` ${next.text}`
      }
    }
    return { title: clipTitle(title), label: cap.label }
  }
  for (let k = above; k >= Math.max(0, above - 3); k--) {
    const cap = captionAt(k, -1)
    if (cap) return cap
  }
  const capBelow = captionAt(below, 1) ?? captionAt(below + 1, 1)
  if (capBelow) return capBelow

  // Encabezado: esta página hacia arriba y, si no, las dos anteriores desde abajo.
  for (let p = pageIndex; p >= Math.max(0, pageIndex - 2); p--) {
    const pageLines = linesByPage[p]!
    const from = p === pageIndex ? above : pageLines.length - 1
    for (let k = from; k >= 0; k--) {
      if (isHeadingLine(pageLines[k]!, bodySize)) return { title: clipTitle(pageLines[k]!.text), label: null }
    }
  }
  return { title: `Table on p. ${pageIndex + 1}`, label: null }
}

/** Encabezado de sección: una sola línea corta con letra mayor que la del cuerpo. */
function isHeadingLine(line: Line, bodySize: number): boolean {
  const t = line.text.trim()
  if (line.cells.length !== 1 || t.length < 3 || t.length > 150 || !/\p{L}{2}/u.test(t)) return false
  if (t.split(/\s+/).length > 16 || /[.,;]$/.test(t)) return false
  return line.fontSize >= bodySize * 1.08
}

/** Busca la fila en el texto de la página: sus celdas en orden, con o sin espacios entre ellas. */
export function findRowQuote(pageText: string, parts: string[], from = 0): { quote: string; end: number } | null {
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*')
  const pattern = new RegExp(parts.map((p) => escape(p.trim())).join('\\s*'), 'u')
  let offset = from
  let m = pageText.slice(from).match(pattern)
  if (!m) {
    offset = 0
    m = pageText.match(pattern)
  }
  if (!m || m.index === undefined) return null
  return { quote: m[0].trim(), end: offset + m.index + m[0].length }
}
