// Estructura de un documento (artículo, suplemento, corrección o README) para el registro de
// evidencias: cabeceras/pies repetidos y bibliografía fuera; tablas (detectadas por lib/paper-tables
// o reconstruidas a partir de su pie), figuras (pie + texto de la propia figura), secciones,
// párrafos y frases. Cada unidad conserva la página y la línea (índice dentro de la página) donde
// empieza, y su texto es literal (con los saltos de línea originales) para que las citas coincidan.

import { findBibliography } from '../../lib/bibliography.js'
import { parseCaption, type PaperTable, type PaperTableRow } from '../../lib/paper-tables.js'
import type { PdfPage } from '../../lib/pdf.js'
import { normalizeForMatch } from '../../lib/references.js'
import { foldText } from '../../lib/text-similarity.js'
import { parseNumbers } from './numbers.js'

export type UnitRole = 'sentence' | 'footnote' | 'table-caption' | 'table-row' | 'table-cell' | 'figure-caption' | 'figure-text'

export type Unit = {
  role: UnitRole
  page: number
  /** Índice (0-based) de la línea de la página donde empieza. */
  lineIndex: number
  /** Fragmento literal. */
  text: string
  /** Contexto para interpretarlo (párrafo, pie + cabeceras, pie de figura...). */
  context: string
  section: string | null
  table?: string
  figure?: string
  row?: string
  column?: string
  /** Texto con el que se compara para excluir la propia frase o enlazar una fuente (la fila entera en una celda). */
  matchText: string
  /** Texto extra cuyos términos se indexan (etiqueta de fila, cabecera de columna, título de tabla). */
  indexText: string
}

export type DocumentInput = {
  pages: PdfPage[]
  tables?: PaperTable[]
  /** Texto de Markdown (líneas = líneas del archivo, párrafos separados por líneas en blanco). */
  markdown: boolean
  /** Quitar la bibliografía (artículo y suplementos). */
  bibliography: boolean
}

type Role = 'body' | 'blank' | 'boiler' | 'bib' | 'region'

type DocLine = { page: number; index: number; text: string; role: Role; region?: Region }

type Region = {
  kind: 'table' | 'figure'
  page: number
  start: number
  label: string
  units: Unit[]
}

/** Unidades del documento, en orden de lectura. */
export function documentUnits(input: DocumentInput): Unit[] {
  const doc = buildLines(input.pages)
  if (!input.markdown) markBoilerplate(doc)
  if (input.bibliography) markBibliography(input.pages, doc)
  const typical = typicalLengths(doc)
  const regions: Region[] = []
  markDetectedTables(input, doc, regions)
  markCaptionedTables(doc, regions, input.markdown)
  markFigures(doc, regions, input.markdown, typical)
  markTableRuns(doc, regions)
  const units = walk(doc, regions, input.markdown, typical)
  for (const r of regions) units.push(...r.units)
  // Orden de lectura determinista: página, línea y orden de creación.
  return units
    .map((u, i) => ({ u, i }))
    .sort((a, b) => a.u.page - b.u.page || a.u.lineIndex - b.u.lineIndex || a.i - b.i)
    .map(({ u }) => u)
}

// --- Líneas ---

function buildLines(pages: PdfPage[]): DocLine[][] {
  return pages.map((p) => p.text.split('\n').map((text, index) => ({ page: p.page, index, text, role: text.trim() ? 'body' : 'blank' })))
}

function boilerKey(text: string): string {
  return foldText(text).replace(/\d+/g, '#').replace(/\s+/g, '')
}

const BOILER = /^(?:copyright\b|©)|all rights reserved\.?$|^downloaded from\b|^this article is protected by copyright|^page \d+(?: of \d+)?$|^\d{1,4}$/i

/** Cabeceras y pies: líneas de los bordes de la página repetidas en varias páginas, números de página, copyright. */
function markBoilerplate(doc: DocLine[][]) {
  const edges = doc.map((lines) => {
    const body = lines.filter((l) => l.role === 'body')
    return [...new Set([...body.slice(0, 4), ...body.slice(-4)])]
  })
  const counts = new Map<string, number>()
  for (const page of edges) {
    for (const key of new Set(page.map((l) => boilerKey(l.text)))) counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const min = Math.max(2, Math.ceil(doc.length * 0.3))
  for (const page of edges) {
    for (const l of page) {
      const key = boilerKey(l.text)
      if (BOILER.test(l.text.trim()) || (doc.length >= 2 && key.length >= 3 && (counts.get(key) ?? 0) >= min)) l.role = 'boiler'
    }
  }
  // Cabeceras que la extracción deja en medio de la página (columnas): una línea corta repetida en la mitad
  // de las páginas o más (y en 3 o más) es una cabecera o un pie, no un título de sección ("Article reSeArcH MEthodS").
  if (doc.length < 3) return
  const anywhere = new Map<string, number>()
  for (const lines of doc) {
    for (const key of new Set(lines.filter((l) => l.role === 'body' && l.text.trim().length <= 120).map((l) => boilerKey(l.text)))) anywhere.set(key, (anywhere.get(key) ?? 0) + 1)
  }
  const minAnywhere = Math.max(3, Math.ceil(doc.length / 2))
  for (const lines of doc) {
    for (const l of lines) {
      if (l.role !== 'body' || l.text.trim().length > 120) continue
      const key = boilerKey(l.text)
      if (key.length >= 5 && (anywhere.get(key) ?? 0) >= minAnywhere) l.role = 'boiler'
    }
  }
}

function markBibliography(pages: PdfPage[], doc: DocLine[][]) {
  const layout = findBibliography(pages)
  layout.pages.forEach((split, i) => {
    if (!split.bibliography) return
    const pending = new Map<string, number>()
    for (const t of split.bibliography.split('\n')) pending.set(t.trim(), (pending.get(t.trim()) ?? 0) + 1)
    for (const l of doc[i] ?? []) {
      const n = pending.get(l.text.trim()) ?? 0
      if (n > 0 && l.role !== 'blank') {
        l.role = 'bib'
        pending.set(l.text.trim(), n - 1)
      }
    }
  })
}

/** Longitud típica de una línea de texto en cada página (para reconocer la última línea de un párrafo). */
function typicalLengths(doc: DocLine[][]): number[] {
  return doc.map((lines) => {
    const lengths = lines.filter((l) => l.role === 'body' && l.text.trim().length >= 20).map((l) => l.text.trim().length).sort((a, b) => a - b)
    return lengths.length >= 5 ? lengths[Math.floor(lengths.length * 0.6)]! : 60
  })
}

function setRegion(line: DocLine | undefined, region: Region) {
  if (!line || line.role === 'region') return
  if (line.role === 'body') {
    line.role = 'region'
    line.region = region
  }
}

// --- Clasificación de líneas ---

const WORD = /\p{L}{3,}/gu
const PROSE_WORDS = /\b(?:the|was|were|which|that|than|with|from|these|el|los|las|que|fue|fueron|con|para)\b/i

function wordCount(text: string): number {
  return (text.match(WORD) ?? []).length
}

/** Fila de tabla: varios números y pocas palabras, sin palabras típicas de la prosa. */
export function rowLike(text: string): boolean {
  const t = text.trim()
  if (t.endsWith('-')) return false
  const nums = parseNumbers(t).length
  const words = wordCount(t)
  return nums >= 2 && words <= Math.max(2, nums) && !PROSE_WORDS.test(t)
}

/** Línea de prosa (para cortar regiones de tablas y figuras). */
function proseLike(text: string): boolean {
  const t = text.trim()
  if (rowLike(t)) return false
  const words = t.match(WORD) ?? []
  if (/\p{L}-$/u.test(t) && words.length >= 3) return true
  if (words.length < 5 || t.length < 30) return false
  // Las cabeceras de tabla van en tipo título ("No Risk Allele 1 Risk Allele"); la prosa, en minúsculas.
  const lower = words.filter((w) => /^\p{Ll}/u.test(w)).length
  return lower / words.length >= 0.4 || PROSE_WORDS.test(t)
}

/** Final de frase, con o sin llamada de cita en superíndice pegada ("diabetes.6", "factors.5,29"). */
function endsSentence(text: string): boolean {
  const t = text.trim()
  // "0.534" al final de línea no cierra una frase; "diabetes.6" (cita en superíndice) sí; "Dr." no.
  if (!/(?:[.!?]["”’)\]]*|(?<=[\p{L})])\.\d{1,3}(?:[,–-]\d{1,3})*)$/u.test(t)) return false
  const before = t.replace(/\.$/, '')
  return !(t.endsWith('.') && (ABBREVIATION.test(before) || INITIAL.test(before)))
}

const FOOTNOTE = /^[*†‡§¶‖]+\s*\S/

const FIGURE_CAPTION =
  /^(?:(Supplementary|Supplemental|Extended\s+Data)\s+)?(?:Figure|FIGURE|Fig\.?|FIG\.?|Figura|FIGURA)\s*(S?\d+)([a-z])?\s*([:.|–—-])?\s*(.?)/

function figureCaption(text: string): string | null {
  const m = text.trim().match(FIGURE_CAPTION)
  if (!m) return null
  const [, prefix, id, , sep, next] = m
  if (!sep && !(next && /[\p{Lu}(]/u.test(next))) return null
  return `${prefix ? `${prefix.replace(/\s+/g, ' ')} ` : ''}Figure ${id!.toUpperCase()}`
}

function tableCaption(text: string): { title: string; label: string } | null {
  const c = parseCaption(text)
  return c?.label ? { title: c.title, label: c.label } : null
}

// --- Secciones ---

const CANONICAL: [RegExp, string][] = [
  [/^(?:abstract|summary|resumen|resumo|zusammenfassung)$/, 'Abstract'],
  [/^(?:introduction|introduccion|background|antecedentes)$/, 'Introduction'],
  [/^(?:methods?|materialsandmethods|methodsandmaterials|methodology|patientsandmethods|subjectsandmethods|metodos?|metodologia|materialesymetodos|materialymetodos|experimentalprocedures)$/, 'Methods'],
  [/^(?:results|resultsanddiscussion|resultados|resultadosydiscusion|findings)$/, 'Results'],
  [/^(?:discussion|discusion)$/, 'Discussion'],
  [/^(?:conclusions?|concludingremarks|conclusiones|conclusion)$/, 'Conclusion'],
  [/^(?:references|bibliography|literaturecited|workscited|referencias|bibliografia|referenciasbibliograficas)$/, 'References'],
  [/^(?:acknowledge?ments?|agradecimientos)$/, 'Acknowledgments'],
  [/^(?:limitations|limitaciones)$/, 'Limitations'],
  [/^(?:appendix|appendices|supplementarymaterials?|supplementaryappendix|anexos?|apendice)$/, 'Appendix'],
]

const ABSTRACT_SUBS =
  /^(?:background|objectives?|aims?|purpose|context|importance|methods?|design|setting|participants|interventions?|measurements|mainoutcomemeasures?|results|findings|conclusions?|interpretation|relevance|antecedentes|objetivos?|metodos?|resultados|conclusiones?)$/

const NUMBERING = /^(?:\d+(?:\.\d+)*\.?|[IVXL]+\.|[A-Z]\.)\s+/

/** Etiqueta de tipo de artículo que algunas revistas pegan al título de sección ("Article RESEARCH METHODS"). */
const RUNNING_LABEL = /^(?:article|letter|report|research|researcharticle|brieflcommunication|briefcommunication)+(?=[a-z])/

function headingKey(text: string): string {
  const key = foldText(text.trim().replace(NUMBERING, '')).replace(/[^a-z]/g, '')
  // "articleresearchmethods" → "methods" solo si lo que queda es una sección conocida.
  const stripped = key.replace(RUNNING_LABEL, '')
  return stripped !== key && CANONICAL.some(([re]) => re.test(stripped)) ? stripped : key
}

function canonicalSection(text: string): string | null {
  const t = text.trim()
  if (t.length > 45 || /\d/.test(t.replace(NUMBERING, ''))) return null
  const key = headingKey(t)
  for (const [re, name] of CANONICAL) if (re.test(key)) return name
  return null
}

function cleanHeading(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/(\p{Ll})- (\p{Ll})/gu, '$1$2')
    .replace(NUMBERING, '')
    .trim()
}

class SectionState {
  top: string | null = null
  sub: string | null = null
  seenCanonical = false

  heading(text: string, page: number, firstPage: number) {
    const canon = canonicalSection(text)
    const key = headingKey(text)
    if (this.top === 'Abstract' && ABSTRACT_SUBS.test(key)) {
      this.sub = prettyCanonical(text)
      return
    }
    if (canon) {
      this.top = canon
      this.sub = null
      this.seenCanonical = true
      return
    }
    if (this.top === null) {
      // Título y autores de la primera página: no son secciones.
      if (page > firstPage && !this.seenCanonical) this.top = cleanHeading(text)
      return
    }
    this.sub = cleanHeading(text)
  }

  get section(): string | null {
    if (!this.top) return null
    return this.sub ? `${this.top}: ${this.sub}` : this.top
  }
}

/** "R esult s" → "Results"; "ME THODS" → "Methods". */
function prettyCanonical(text: string): string {
  const t = cleanHeading(text)
  if (/^\p{Lu}?\p{Ll}+(?: \p{Ll}+)*$/u.test(t) || /^\p{Lu}\p{Ll}+$/u.test(t)) return t
  const letters = t.replace(/\s+/g, '').toLowerCase()
  return letters.charAt(0).toUpperCase() + letters.slice(1)
}

function titleCaseish(text: string, allowLowerStart: boolean): boolean {
  const words = text.match(/\p{L}[\p{L}'’-]*/gu) ?? []
  if (words.length === 0) return false
  if (!allowLowerStart && !/^\p{Lu}/u.test(words[0]!)) return false
  const big = words.filter((w) => w.length >= 4)
  if (big.length === 0) return /^\p{Lu}/u.test(words[0]!)
  return big.filter((w) => /^\p{Lu}/u.test(w)).length / big.length >= 0.5
}

// --- Tablas detectadas (lib/paper-tables) ---

function isMissingValue(value: string): boolean {
  return /^(?:|[-–—]|n\/?a|nd|\.{1,3})$/i.test(value.trim())
}

function markDetectedTables(input: DocumentInput, doc: DocLine[][], regions: Region[]) {
  const pageIndex = new Map(input.pages.map((p, i) => [p.page, i]))
  for (const table of input.tables ?? []) {
    const pi = pageIndex.get(table.page)
    if (pi === undefined) continue
    const lines = doc[pi]!
    const startLine = input.pages[pi]!.startLine
    const label = table.label ?? table.title
    const region: Region = { kind: 'table', page: table.page, start: 0, label, units: [] }

    // Pie (solo los numerados: un encabezado de sección que hace de título sigue siendo encabezado).
    let captionStart = -1
    let captionEnd = -1
    if (table.label) {
      const probe = normalizeForMatch(table.title.replace(/…$/, '')).slice(0, 40)
      captionStart = lines.findIndex((l) => l.role === 'body' && normalizeForMatch(l.text).startsWith(probe.slice(0, Math.min(probe.length, 25))))
      if (captionStart >= 0) {
        const target = normalizeForMatch(table.title.replace(/…$/, '')).length
        let acc = 0
        captionEnd = captionStart
        for (let k = captionStart; k < lines.length && k < captionStart + 5; k++) {
          acc += normalizeForMatch(lines[k]!.text).length + 1
          captionEnd = k
          if (acc >= target - 3) break
        }
      }
    }

    // Filas: línea exacta (Markdown) o la siguiente línea que contiene la cita de la fila.
    const rowIndexes: number[] = []
    let cursor = Math.max(0, captionEnd + 1)
    for (const row of table.rows) {
      let idx = -1
      if (typeof row.line === 'number' && typeof startLine === 'number') idx = row.line - startLine
      else {
        const q = normalizeForMatch(row.quote)
        const find = (from: number) => lines.findIndex((l, k) => k >= from && l.role !== 'region' && normalizeForMatch(l.text).includes(q))
        idx = find(cursor)
        if (idx < 0) idx = find(0)
      }
      rowIndexes.push(idx)
      if (idx >= 0) cursor = idx + 1
    }
    const found = rowIndexes.filter((i) => i >= 0)
    const first = found.length > 0 ? Math.min(...found) : -1
    const last = found.length > 0 ? Math.max(...found) : -1

    let regionStart = captionStart >= 0 ? captionStart : first
    if (captionStart < 0 && first > 0) {
      // Fila de cabecera justo encima (en Markdown, separada por la línea "|---|" que queda vacía).
      const headerProbe = normalizeForMatch(table.headers[0] ?? table.labelHeader ?? '')
      for (const k of [first - 1, first - 2]) {
        const l = lines[k]
        if (l && l.role === 'body' && headerProbe && normalizeForMatch(l.text).includes(headerProbe)) {
          regionStart = k
          break
        }
      }
    }
    region.start = Math.max(0, regionStart)
    if (regionStart >= 0) {
      const end = Math.max(last, captionEnd)
      for (let k = regionStart; k <= end; k++) setRegion(lines[k], region)
    }

    const headerRow = [table.labelHeader, ...table.headers].join(' | ')
    if (table.label && captionStart >= 0) {
      const caption = lines.slice(captionStart, captionEnd + 1).map((l) => l.text).join('\n')
      region.units.push(unit('table-caption', table.page, captionStart, caption, `${oneLine(caption)}\nColumns: ${headerRow}`, { table: label }))
    }
    const rows = [
      ...table.rows.map((row, r) => ({ row, at: rowIndexes[r]! >= 0 ? rowIndexes[r]! : Math.max(0, regionStart) })),
      ...singleValueRows(table, lines, region, rowIndexes, first, Math.max(last, captionEnd)),
    ]
    rows.forEach(({ row, at }) => {
      const rowValues = [row.label, ...row.cells.map((c) => c.value)].join(' | ')
      const base = { table: label, row: row.label }
      region.units.push({
        ...unit('table-row', table.page, at, row.quote, `${table.title}\n${headerRow}\n${rowValues}`, base),
        indexText: `${row.label} ${table.headers.join(' ')} ${table.labelHeader} ${label}`,
      })
      for (const cell of row.cells) {
        if (isMissingValue(cell.value)) continue
        region.units.push({
          ...unit('table-cell', table.page, at, cell.value, `${table.title}\nRow: ${row.label}\nColumn: ${cell.header}\n${headerRow}\n${rowValues}`, {
            ...base,
            column: cell.header,
          }),
          matchText: row.quote,
          indexText: `${row.label} ${cell.header} ${label}`,
        })
      }
    })
    regions.push(region)
  }
}

const LABEL_SEPARATOR = ' › '

/**
 * Filas de un solo valor que lib/paper-tables no devuelve porque no encajan en las columnas
 * ("P value for difference 0.11", con un valor que abarca las dos columnas). Se reconstruyen con la
 * jerarquía de grupos de la fila anterior ("Model 2 › Discriminatory capability › …") y su valor va a
 * la última columna de valores (no hay posiciones x para saber bajo qué cabecera cae).
 */
function singleValueRows(table: PaperTable, lines: DocLine[], region: Region, rowIndexes: number[], first: number, end: number): { row: PaperTableRow; at: number }[] {
  if (first < 0) return []
  const out: { row: PaperTableRow; at: number }[] = []
  const column = table.headers.at(-1) ?? table.labelHeader
  let prefix: string[] = []
  for (let k = first; k <= end; k++) {
    const l = lines[k]
    if (!l || l.region !== region) continue
    const r = rowIndexes.indexOf(k)
    if (r >= 0) {
      prefix = table.rows[r]!.label.split(LABEL_SEPARATOR).slice(0, -1)
      continue
    }
    const t = l.text.trim()
    if (!t || FOOTNOTE.test(t)) continue
    if (parseNumbers(t).length === 0) {
      // Línea de grupo: abre un grupo nuevo del mismo nivel ("Model 2: …") o sustituye al último subgrupo.
      const head = (s: string) => s.split(/\s+/)[0]!.toLowerCase()
      prefix = prefix.length > 0 && head(prefix[0]!) === head(t) ? [t] : [...prefix.slice(0, Math.max(1, prefix.length - 1)), t]
      continue
    }
    const own = rowLabelOf(t)
    if (!own) continue
    const value = t.slice(t.indexOf(own) + own.length).trim()
    if (!value) continue
    out.push({ row: { label: [...prefix, own].join(LABEL_SEPARATOR), cells: [{ header: column, value }], quote: t }, at: k })
  }
  return out
}

// --- Tablas no detectadas: pie "Table N." seguido de filas ---

/** Etiqueta de una fila sin columnas conocidas: el texto antes del primer valor numérico. */
function rowLabelOf(text: string): string | undefined {
  const tokens = text.trim().split(/\s+/)
  const label: string[] = []
  for (const t of tokens) {
    if (/^[<>≤≥=±(]*[-−–]?\d/.test(t)) break
    label.push(t)
  }
  const l = label.join(' ').trim()
  return l || undefined
}

function markCaptionedTables(doc: DocLine[][], regions: Region[], markdown: boolean) {
  for (const lines of doc) {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!
      if (l.role !== 'body') continue
      const cap = tableCaption(l.text)
      if (!cap) continue
      // Pie: hasta la línea que lo cierra ("." "*" "†") o 4 líneas.
      let capEnd = i
      while (capEnd < i + 3 && !/[.*†‡§]\s*$/.test(lines[capEnd]!.text.trim()) && lines[capEnd + 1]?.role === 'body' && !rowLike(lines[capEnd + 1]!.text)) capEnd++
      const region: Region = { kind: 'table', page: l.page, start: i, label: cap.label, units: [] }
      // Cuerpo: hasta una nota al pie, otra región, un pie o tres líneas seguidas de prosa.
      let end = capEnd
      let prose = 0
      for (let j = capEnd + 1; j < lines.length && j <= capEnd + 120; j++) {
        const t = lines[j]!
        if (t.role === 'blank') {
          if (markdown) break
          continue
        }
        if (t.role !== 'body' || FOOTNOTE.test(t.text.trim()) || canonicalSection(t.text) || tableCaption(t.text) || figureCaption(t.text)) break
        if (proseLike(t.text)) {
          prose++
          if (prose >= 3) break
        } else {
          prose = 0
          end = j
        }
      }
      for (let k = i; k <= end; k++) setRegion(lines[k], region)

      const caption = lines.slice(i, capEnd + 1).map((x) => x.text).join('\n')
      const header: string[] = []
      let group: string[] = []
      const rows: { index: number; text: string; group: string[] }[] = []
      for (let k = capEnd + 1; k <= end; k++) {
        const t = lines[k]!.text.trim()
        if (!t) continue
        if (rows.length === 0 ? rowLike(t) || singleValueLine(t) : parseNumbers(t).length > 0) rows.push({ index: k, text: lines[k]!.text, group: [...group] })
        else if (rows.length === 0) header.push(t)
        else group = [...group.slice(-1), t]
      }
      region.units.push(unit('table-caption', l.page, i, caption, `${oneLine(caption)}${header.length ? `\nHeader: ${header.join(' ')}` : ''}`, { table: cap.label }))
      for (const row of rows) {
        const label = rowLabelOf(row.text)
        const ctx = [oneLine(caption), header.length ? `Header: ${header.join(' ')}` : null, row.group.length ? `Group: ${row.group.join(' › ')}` : null, `Row: ${row.text.trim()}`]
        region.units.push({
          ...unit('table-row', l.page, row.index, row.text, ctx.filter(Boolean).join('\n'), { table: cap.label, ...(label ? { row: label } : {}) }),
          indexText: `${row.group.join(' ')} ${header.join(' ')} ${cap.label}`,
        })
        // Fila de un solo valor ("P value 0.004"): también como celda, con su etiqueta como fila.
        const value = label ? row.text.trim().slice(row.text.trim().indexOf(label) + label.length).trim() : ''
        if (label && value && parseNumbers(value).length === 1) {
          region.units.push({
            ...unit('table-cell', l.page, row.index, value, ctx.filter(Boolean).join('\n'), { table: cap.label, row: label }),
            matchText: row.text.trim(),
            indexText: `${row.group.join(' ')} ${label} ${cap.label}`,
          })
        }
      }
      regions.push(region)
      i = end
    }
  }
}

/** Línea con una etiqueta corta y un único valor al final ("P value for difference 0.11"). */
function singleValueLine(text: string): boolean {
  const t = text.trim()
  const label = rowLabelOf(t)
  return Boolean(label) && parseNumbers(t).length === 1 && wordCount(label!) <= 6 && /\d[%)]?$/.test(t) && !PROSE_WORDS.test(t)
}

// --- Bloques de filas sin pie (continuación de una tabla en otra página) ---

function markTableRuns(doc: DocLine[][], regions: Region[]) {
  let lastTable: string | null = null
  for (const lines of doc) {
    const page = lines[0]?.page ?? 0
    const pageLabels = regions.filter((r) => r.kind === 'table' && r.page === page && /^Table /.test(r.label)).map((r) => r.label.replace(/ \(continued\)$/, ''))
    const previous = lastTable
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]!.role !== 'body' || !rowLike(lines[i]!.text)) continue
      let j = i
      let rows = 0
      for (let k = i; k < lines.length; k++) {
        const t = lines[k]!
        if (t.role === 'blank') continue
        if (t.role !== 'body') break
        if (rowLike(t.text)) {
          rows++
          j = k
        } else if (!(t.text.trim().length <= 40 && !proseLike(t.text) && k + 1 < lines.length && rowLike(lines[k + 1]!.text))) break
      }
      if (rows < 3) {
        i = j
        continue
      }
      // Cabeceras encima (líneas cortas que no son prosa ni cierran una frase).
      let start = i
      for (let k = i - 1; k >= 0 && k >= i - 20; k--) {
        const t = lines[k]!
        if (t.role !== 'body' || proseLike(t.text) || endsSentence(t.text) || /\p{L}-$/u.test(t.text.trim())) break
        start = k
      }
      const label = previous ? `${previous} (continued)` : 'Unlabeled table'
      const region: Region = { kind: 'table', page, start, label, units: [] }
      for (let k = start; k <= j; k++) setRegion(lines[k], region)
      const header = lines.slice(start, i).map((l) => l.text.trim()).filter(Boolean)
      let group: string[] = []
      for (let k = i; k <= j; k++) {
        const t = lines[k]!.text.trim()
        if (!t) continue
        if (!rowLike(t) && parseNumbers(t).length === 0) {
          group = [...group.slice(-1), t]
          continue
        }
        const rowLabel = rowLabelOf(t)
        const ctx = [
          `${label} (no caption on this page${previous ? `; continuation of ${previous}` : ''})`,
          header.length ? `Header: ${header.join(' ')}` : null,
          group.length ? `Group: ${group.join(' › ')}` : null,
          `Row: ${t}`,
        ]
        region.units.push({
          ...unit('table-row', page, k, lines[k]!.text, ctx.filter(Boolean).join('\n'), { table: label, ...(rowLabel ? { row: rowLabel } : {}) }),
          indexText: `${group.join(' ')} ${header.join(' ')} ${previous ?? ''}`,
        })
      }
      regions.push(region)
      i = j
    }
    if (pageLabels.length > 0) lastTable = pageLabels.at(-1)!
  }
}

// --- Figuras ---

function markFigures(doc: DocLine[][], regions: Region[], markdown: boolean, typical: number[]) {
  doc.forEach((lines, pi) => {
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!
      if (l.role !== 'body') continue
      const label = figureCaption(l.text)
      if (!label) continue
      // Pie: hasta una línea en blanco (Markdown), otra región, un encabezado, otro pie o el final de párrafo.
      let end = i
      for (let j = i; j < lines.length && j < i + 30; j++) {
        const t = lines[j]!
        if (j > i && (t.role !== 'body' || canonicalSection(t.text) || tableCaption(t.text) || figureCaption(t.text))) break
        end = j
        // Fin del pie: frase terminada seguida de texto en minúscula (otro párrafo), o línea corta + mayúscula.
        const following = lines[j + 1]?.text.trim() ?? ''
        if (!markdown && j > i && endsSentence(t.text) && (/^\p{Ll}/u.test(following) || (t.text.trim().length < 0.8 * typical[pi]! && /^[\p{Lu}\d]/u.test(following)))) break
      }
      // Texto de la figura (ejes, leyendas, valores) justo encima del pie, en PDF.
      let start = i
      if (!markdown) {
        for (let k = i - 1; k >= 0 && k >= i - 80; k--) {
          const t = lines[k]!
          if (t.role !== 'body' || proseLike(t.text) || (endsSentence(t.text) && wordCount(t.text) >= 3)) break
          start = k
        }
      }
      const region: Region = { kind: 'figure', page: l.page, start, label, units: [] }
      for (let k = start; k <= end; k++) setRegion(lines[k], region)
      const captionLines = lines.slice(i, end + 1)
      const caption = captionLines.map((x) => x.text).join('\n')
      const figureText = lines.slice(start, i).map((x) => x.text).filter((t) => t.trim())
      const labels = figureText.map((t) => t.trim()).join(' | ')
      const ctx = `${oneLine(caption)}${labels ? `\nText in figure: ${clip(labels, 600)}` : ''}`
      for (const s of splitSentences(captionLines)) {
        region.units.push(unit('figure-caption', l.page, s.lineIndex, s.text, ctx, { figure: label }))
      }
      if (figureText.length > 0) {
        region.units.push({ ...unit('figure-text', l.page, start, figureText.join('\n'), clip(oneLine(caption), 1500), { figure: label }), indexText: oneLine(caption).slice(0, 200) })
      }
      regions.push(region)
      i = end
    }
  })
}

// --- Texto: encabezados, párrafos y frases ---

type Para = { lines: DocLine[]; section: string | null; table?: string; figure?: string; footnote: boolean }

function walk(doc: DocLine[][], regions: Region[], markdown: boolean, typical: number[]): Unit[] {
  const units: Unit[] = []
  const state = new SectionState()
  const firstPage = doc[0]?.[0]?.page ?? 1
  const flat = doc.flat()
  const regionSection = new Map<Region, string | null>()
  let para: Para | null = null
  let prev: DocLine | null = null
  let prevWasHeading = false
  let prevWasSubheading = false
  let gap = true
  let blank = true
  let lastRegion: Region | null = null
  const consumed = new Set<DocLine>()

  // Párrafo interrumpido por una tabla, una figura o un salto de página ("The Fram-" … "ingham Offspring
  // Study"): se guarda aparte y se retoma si el texto sigue en minúscula más adelante.
  let dangling: Para | null = null
  const emit = (p: Para | null) => {
    if (p) units.push(...paragraphUnits(p))
  }
  const flush = (keepDangling = true) => {
    const p = para as Para | null
    para = null
    if (!p) return
    const last = p.lines.at(-1)!.text
    if (keepDangling && !markdown && !p.footnote && (!endsSentence(last) || /\p{L}-$/u.test(last.trim()))) {
      emit(dangling)
      dangling = p
      return
    }
    emit(p)
  }
  const nextBody = (from: number): { line: DocLine; gapBefore: boolean } | null => {
    let gapBefore = false
    for (let k = from + 1; k < flat.length; k++) {
      const l = flat[k]!
      if (l.role === 'body') return { line: l, gapBefore }
      gapBefore = true
    }
    return null
  }

  for (let k = 0; k < flat.length; k++) {
    const l = flat[k]!
    if (prev && l.page !== prev.page && l.role === 'body') gap = true
    if (l.role === 'region') {
      if (l.region && !regionSection.has(l.region)) regionSection.set(l.region, state.section)
      lastRegion = l.region ?? lastRegion
      gap = true
      continue
    }
    if (l.role === 'blank') {
      blank = true
      continue
    }
    if (l.role !== 'body') {
      gap = true
      continue
    }
    if (consumed.has(l)) continue
    const text = l.text.trim()
    const pageChanged = !prev || prev.page !== l.page
    const next = nextBody(k)

    // Resumen estructurado que termina al cambiar de página (NEJM, JAMA...): lo que sigue es la introducción.
    if (!markdown && pageChanged && prev && state.top === 'Abstract' && !canonicalSection(text) && !isSubheading(l, prev, next, true, prevWasHeading)) {
      state.top = 'Introduction'
      state.sub = null
    }

    // Encabezados.
    const startsFresh = !prev || blank || gap || prevWasHeading || endsSentence(prev.text)
    let heading: string | null = null
    if (canonicalSection(text) && (startsFresh || markdown)) heading = text
    else if (markdown) {
      const isolated = (blank || !prev || gap) && (!next || next.gapBefore)
      if (isolated && text.length <= 120 && !/[.;:,!?]$/.test(text) && /^[\p{L}\d¿¡"“]/u.test(text) && wordCount(text) <= 16 && parseNumbers(text.replace(NUMBERING, '')).length <= 1) {
        heading = text
      }
    } else if (startsFresh && !prevWasSubheading && isSubheading(l, prev, next, false, prevWasHeading)) {
      heading = text
      // Encabezados de dos líneas ("Phenotypic Risk Factors and Definitions" + "of Diabetes").
      const cont = next?.line
      if (cont && !next!.gapBefore && isContinuation(cont, nextBody(flat.indexOf(cont)), text.endsWith(','))) {
        heading = `${text} ${cont.text.trim()}`
        consumed.add(cont)
      } else if (text.endsWith(',')) heading = null
    }
    // La cabecera de la revista ("Article RESEARCH", a veces pegada a un número de una figura) no es un título.
    if (heading && /^(?:article|letter|report|research|brief|communication|reseArcH)+$/i.test(headingKey(heading))) heading = null
    if (heading) {
      prevWasSubheading = !canonicalSection(heading)
      flush(false)
      emit(dangling)
      dangling = null
      state.heading(heading, l.page, firstPage)
      prev = l
      prevWasHeading = true
      gap = false
      blank = false
      continue
    }
    if (state.top === 'References' || state.top === 'Acknowledgments') {
      prev = l
      prevWasHeading = false
      blank = false
      gap = false
      continue
    }

    // Párrafos.
    const footnote = FOOTNOTE.test(text)
    let boundary = !para || footnote || prevWasHeading
    if (!boundary && para) {
      if (markdown) boundary = blank || gap
      else if (blank) boundary = true
      else if (gap || pageChanged) boundary = !(prev && (!endsSentence(prev.text) || /\p{L}-$/u.test(prev.text.trim())) && /^[\p{Ll}(]/u.test(text))
      else if (prev && endsSentence(prev.text) && prev.text.trim().length < 0.8 * typical[pageIndexOf(doc, prev.page)]! && /^[\p{Lu}\d"“(¿¡]/u.test(text)) boundary = true
    }
    // Continuación de un párrafo interrumpido (después de una tabla, sus notas o un salto de página).
    const resumable = !markdown && !footnote && (gap || pageChanged || (para as Para | null)?.footnote) && /^[\p{Ll}(]/u.test(text)
    if (boundary && resumable && dangling) {
      flush()
      para = dangling
      dangling = null
      boundary = false
    }
    if (boundary) {
      flush()
      if (!footnote) {
        emit(dangling)
        dangling = null
      }
      const p: Para = { lines: [], section: state.section, footnote }
      if (footnote && lastRegion && lastRegion.page === l.page) {
        if (lastRegion.kind === 'table') p.table = lastRegion.label
        else p.figure = lastRegion.label
      }
      para = p
    }
    para!.lines.push(l)
    prev = l
    prevWasHeading = false
    prevWasSubheading = false
    gap = false
    blank = false
  }
  flush(false)
  emit(dangling)
  for (const [region, section] of regionSection) for (const u of region.units) u.section = section
  return units
}

function pageIndexOf(doc: DocLine[][], page: number): number {
  const i = doc.findIndex((lines) => lines[0]?.page === page)
  return i < 0 ? 0 : i
}

/** Subtítulo de PDF: línea corta en tipo título, sin puntuación final, seguida de una línea que empieza en mayúscula. */
function isSubheading(l: DocLine, prev: DocLine | null, next: { line: DocLine; gapBefore: boolean } | null, loose: boolean, prevWasHeading: boolean): boolean {
  const t = l.text.trim()
  if (t.length > 70 || !/^[\p{Lu}\d]/u.test(t) || /[.;:!?-]$/.test(t) || FOOTNOTE.test(t)) return false
  if (canonicalSection(t)) return true
  const words = t.match(/\p{L}+/gu) ?? []
  if (words.length === 0 || words.length > 10) return false
  if (parseNumbers(t.replace(NUMBERING, '')).length > 1) return false
  if (!titleCaseish(t.replace(NUMBERING, ''), false)) return false
  if (/\b(?:in|of|the|and|with|for|to|a|an|at|by|on|from|was|were|is|are|de|del|la|el|en|y|con|para|por)$/i.test(t)) return false
  if (/, and\b/.test(t) || (t.match(/\(/g) ?? []).length !== (t.match(/\)/g) ?? []).length) return false
  if (!loose && prev && !prevWasHeading && !endsSentence(prev.text) && prev.page === l.page) return false
  if (!next) return false
  const n = next.line.text.trim()
  if (/^[\p{Lu}\d"“(]/u.test(n)) return true
  // Encabezado de dos líneas: la siguiente es su continuación.
  return t.length <= 70 && /^\p{Ll}/u.test(n) && n.length <= 50 && !/[.;:!?-]$/.test(n) && titleCaseish(n, true)
}

function isContinuation(l: DocLine, next: { line: DocLine; gapBefore: boolean } | null, headingEndsWithComma: boolean): boolean {
  const t = l.text.trim()
  // La segunda línea de un encabezado empieza por un conector ("of Diabetes", "and Genotype Score").
  if (!headingEndsWithComma && !/^\p{Ll}/u.test(t)) return false
  if (t.length > 50 || /[.;:!?,-]$/.test(t) || FOOTNOTE.test(t)) return false
  const words = t.match(/\p{L}+/gu) ?? []
  if (words.length === 0 || words.length > 6 || !titleCaseish(t, true)) return false
  return !next || /^[\p{Lu}\d"“(]/u.test(next.line.text.trim())
}

function paragraphUnits(para: Para): Unit[] {
  const role: UnitRole = para.footnote && (para.table || para.figure) ? 'footnote' : 'sentence'
  const paragraph = oneLine(para.lines.map((l) => l.text).join('\n'))
  return splitSentences(para.lines).map((s) => {
    const context = paragraph.length <= 1500 ? paragraph : windowAround(paragraph, oneLine(s.text), 1500)
    return {
      ...unit(role, s.page, s.lineIndex, s.text, context, { ...(para.table ? { table: para.table } : {}), ...(para.figure ? { figure: para.figure } : {}) }),
      section: para.section,
    }
  })
}

// --- Frases ---

const ABBREVIATION =
  /\b(?:al|e\.g|i\.e|vs|cf|ca|approx|fig|figs|eq|eqs|no|nos|nr|vol|pp|dr|mr|mrs|ms|prof|st|inc|ltd|jr|sr|resp|ref|refs|sect|suppl|supp|dept|univ|aprox|pág|págs|núm|sra|dra|ed|eds)$/i
/** Iniciales de nombres ("J.", "J.B."). */
const INITIAL = /(?:(?:^|[\s(])\p{Lu}|\p{Lu}\.\p{Lu})$/u
/** Una frase que hasta ahora solo es la etiqueta de un pie ("Table 1.", "Figure 2.") no termina ahí. */
const LABEL_ONLY = /^(?:(?:Supplementary|Supplemental|Extended Data)\s+)?(?:table|tabla|figure|figura|fig|panel|eq|equation)\.?\s*[A-Z]?\d+[a-z]?$/i
const BOUNDARY = /[.!?](?:["”’)\]]+)?(?:\d{1,3}(?:[,–-]\d{1,3})*)?(?=\s+["“(\[¿¡]?[\p{Lu}\d])/gu

/** Divide líneas consecutivas en frases literales (con sus saltos de línea), con su página y línea de inicio. */
export function splitSentences(lines: { page: number; index: number; text: string }[]): { page: number; lineIndex: number; text: string }[] {
  if (lines.length === 0) return []
  const text = lines.map((l) => l.text).join('\n')
  const offsets: number[] = []
  let acc = 0
  for (const l of lines) {
    offsets.push(acc)
    acc += l.text.length + 1
  }
  const cuts: number[] = []
  for (const m of text.matchAll(BOUNDARY)) {
    const before = text.slice(Math.max(0, m.index - 25), m.index)
    const sentenceSoFar = text.slice(cuts.at(-1) ?? 0, m.index).trim()
    if (m[0].startsWith('.') && (ABBREVIATION.test(before) || INITIAL.test(before) || LABEL_ONLY.test(sentenceSoFar))) continue
    // "was 2.6 The": un punto entre cifras es decimal, no final de frase.
    if (/\d$/.test(before) && /^\.\d/.test(m[0])) continue
    cuts.push(m.index + m[0].length)
  }
  const pieces: { start: number; end: number }[] = []
  let start = 0
  for (const c of [...cuts, text.length]) {
    if (c <= start) continue
    pieces.push({ start, end: c })
    start = c
  }
  const out: { page: number; lineIndex: number; text: string }[] = []
  for (const p of pieces) {
    const raw = text.slice(p.start, p.end)
    const lead = raw.length - raw.trimStart().length
    const s = raw.trim()
    if (!s) continue
    if (s.length < 3 && out.length > 0) {
      out[out.length - 1]!.text += ` ${s}`
      continue
    }
    const at = p.start + lead
    let li = 0
    while (li + 1 < offsets.length && offsets[li + 1]! <= at) li++
    out.push({ page: lines[li]!.page, lineIndex: lines[li]!.index, text: s })
  }
  return out
}

// --- Utilidades ---

function unit(role: UnitRole, page: number, lineIndex: number, text: string, context: string, extra: Partial<Unit> = {}): Unit {
  return { role, page, lineIndex, text: text.trim(), context, section: null, matchText: text.trim(), indexText: '', ...extra }
}

/** Una sola línea, con las palabras partidas por guion de fin de línea unidas (como normalizeForMatch). */
export function oneLine(text: string): string {
  return text
    .replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2')
    .replace(/\s*\n\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

function windowAround(paragraph: string, sentence: string, max: number): string {
  const at = paragraph.indexOf(sentence.slice(0, 40))
  if (at < 0) return clip(paragraph, max)
  const half = Math.max(0, Math.floor((max - sentence.length) / 2))
  const from = Math.max(0, at - half)
  const to = Math.min(paragraph.length, from + max)
  return `${from > 0 ? '…' : ''}${paragraph.slice(from, to).trim()}${to < paragraph.length ? '…' : ''}`
}
