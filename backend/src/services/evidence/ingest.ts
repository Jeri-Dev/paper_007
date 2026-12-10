// Capa 1 (ingesta): convierte cada fuente en borradores de evidencia con su ubicación exacta.
// - Artículo y suplementos: frases (con su párrafo), tablas (fila y celda), figuras (pie y texto).
// - Correcciones / fe de erratas: cada frase correctora es una evidencia con su objetivo (tabla, fila, columna).
// - README y notas: frases y tablas con archivo + línea.
// - Datos (CSV/TSV/XLSX): resumen por columna y, en tablas pequeñas, cada fila.

import { readFile } from 'node:fs/promises'
import { join, posix } from 'node:path'
import { datasetStats, readTables, type Table } from '../../lib/data-stats.js'
import { readMarkdownPaper } from '../../lib/markdown-paper.js'
import type { PdfDocument } from '../../lib/pdf.js'
import type { ColumnStats, ContextDocument, SupplementDocument } from '../checks/types.js'
import type { Submission } from '../submission.js'
import { clip, documentUnits, oneLine, type Unit } from './layout.js'
import { hasReportedNumber, parseNumbers, type EvidenceNumber } from './numbers.js'
import type { Evidence, EvidenceSourceKind, EvidenceType } from './types.js'

export type EvidenceDraft = {
  source: Evidence['source']
  location: Evidence['location']
  type: EvidenceType
  text: string
  context: string
  section?: string | null
  findingId?: string
  correction?: Evidence['correction']
  /** Texto para excluir la propia frase / enlazar fuentes (por defecto, `text`). */
  matchText?: string
  /** Texto adicional cuyos términos se indexan. */
  indexText?: string
  /** Números exactos (datos); por defecto se extraen de `text` y `context` según el tipo. */
  numbers?: EvidenceNumber[]
  /** Papel en el documento (sentence, table-row, table-cell...), para priorizar y enlazar. */
  role?: string
}

const MAX_QUOTE = 400
/** Tablas de datos con hasta estas filas se indexan fila a fila. */
export const MAX_DATA_ROWS = 50

// --- Documentos ---

type Locator = (u: Unit, line: number | undefined) => Evidence['location']

function unitType(u: Unit, kind: EvidenceSourceKind): EvidenceType {
  if (u.role.startsWith('table')) return 'tabular'
  if (u.role.startsWith('figure')) return 'figure'
  if (kind === 'context') return 'textual'
  return hasReportedNumber(parseNumbers(u.text)) ? 'numeric' : 'textual'
}

function extras(u: Unit) {
  return {
    ...(u.table ? { table: u.table } : {}),
    ...(u.figure ? { figure: u.figure } : {}),
    ...(u.row ? { row: u.row } : {}),
    ...(u.column ? { column: u.column } : {}),
  }
}

function unitDrafts(units: Unit[], pdf: Pick<PdfDocument, 'pages'>, source: Evidence['source'], locate: Locator): EvidenceDraft[] {
  const startLines = new Map(pdf.pages.map((p) => [p.page, p.startLine]))
  return units.map((u) => {
    const start = startLines.get(u.page)
    const line = typeof start === 'number' ? start + u.lineIndex : undefined
    return {
      source,
      location: locate(u, line),
      type: unitType(u, source.kind),
      text: u.text,
      context: u.context,
      section: u.section,
      matchText: u.matchText,
      indexText: `${u.indexText} ${u.section ?? ''}`.trim(),
      role: u.role,
    }
  })
}

export function paperDrafts(pdf: PdfDocument, paperFile: string): EvidenceDraft[] {
  const markdown = pdf.pages.some((p) => typeof p.startLine === 'number')
  const units = documentUnits({ pages: pdf.pages, tables: pdf.tables, markdown, bibliography: true })
  return unitDrafts(units, pdf, { kind: 'paper', path: paperFile }, (u, line) => ({
    type: 'paper',
    page: u.page,
    ...(line !== undefined ? { line } : {}),
    section: u.section,
    quote: clip(u.text, MAX_QUOTE),
    ...extras(u),
  }))
}

function supplementLocator(path: string): Locator {
  return (u) => ({ type: 'supplement', path, page: u.page, quote: clip(u.text, MAX_QUOTE), ...extras(u) })
}

export function supplementDrafts(doc: SupplementDocument): EvidenceDraft[] {
  if (isCorrectionDocument(doc)) return correctionDrafts(doc)
  const units = documentUnits({ pages: doc.pdf.pages, tables: doc.pdf.tables, markdown: false, bibliography: true })
  return unitDrafts(units, doc.pdf, { kind: 'supplement', path: doc.path }, supplementLocator(doc.path))
}

export function contextDrafts(doc: ContextDocument): EvidenceDraft[] {
  const md = readMarkdownPaper(doc.text)
  const units = documentUnits({ pages: md.pages, tables: md.tables, markdown: true, bibliography: false })
  return unitDrafts(units, md, { kind: 'context', path: doc.path }, (u, line) => ({
    type: 'file',
    path: doc.path,
    ...(line !== undefined ? { line } : {}),
    quote: clip(u.text, MAX_QUOTE),
    ...extras(u),
  }))
}

// --- Correcciones / fe de erratas ---

const CORRECTION_NAME = /correct|errat|corrigend|fe[\s_-]*de[\s_-]*errat|retract/i
const CORRECTION_HEADING = /^(?:notice of\s+)?(?:correction|corrections|erratum|errata|corrigendum|corrigenda|fe de erratas|correcci[oó]n|retraction)\b.{0,60}$/i
const CORRECTION_WORDS = /\b(?:Erratum|Corrigendum|Corrigenda|Fe de erratas)\b/i

/** ¿Es el suplemento una corrección publicada? Por nombre de archivo o por su primera página. */
export function isCorrectionDocument(doc: SupplementDocument): boolean {
  if (CORRECTION_NAME.test(posix.basename(doc.path.replace(/\\/g, '/')))) return true
  const first = doc.pdf.pages[0]?.text ?? ''
  const lines = first.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 15)
  return lines.some((l) => CORRECTION_HEADING.test(l)) || CORRECTION_WORDS.test(first.slice(0, 1500))
}

const CORRECTIVE =
  /\b(?:should (?:read|be|have been|appear|not)|(?:is|are|was|were) (?:incorrect|wrong|erroneous|misstated|omitted|reversed|transposed)|incorrectly|erroneously|ha(?:s|ve) been corrected|should be (?:deleted|removed|replaced)|debe(?:r[ií]a)? decir|donde dice|en lugar de|en vez de|es incorrect[oa]|son incorrect[oa]s)\b/i

type Target = { table?: string; figure?: string; panel?: string }

function findTarget(text: string): Target {
  const t: Target = {}
  const table = text.match(/\b(Supplementary\s+)?(?:Table|Tabla)\s+(S?\d+[A-Za-z]?)\b/i)
  if (table) t.table = `${table[1] ? 'Supplementary ' : ''}Table ${table[2]!.toUpperCase()}`
  const figure = text.match(/\b(Supplementary\s+)?(?:Figure|Fig\.?|Figura)\s+(S?\d+)([A-Za-z])?\b(?:,?\s*(?:Panel|panel)\s+([A-Z])\b)?/)
  if (figure) {
    t.figure = `${figure[1] ? 'Supplementary ' : ''}Figure ${figure[2]!.toUpperCase()}`
    const panel = figure[4] ?? figure[3]
    if (panel) t.panel = panel.toUpperCase()
  }
  return t
}

function firstGroup(text: string, patterns: RegExp[]): string | undefined {
  for (const re of patterns) {
    const m = text.match(re)
    if (m?.[1]?.trim()) return m[1].trim().replace(/^["“']|["”']$/g, '')
  }
  return undefined
}

/** Objetivo y valores de una frase correctora ("In Table 2 … for rs864745, the value under Published P Value should read 4.6×10−5"). */
export function parseCorrective(clause: string, inherited: Target = {}): NonNullable<Evidence['correction']> {
  const text = oneLine(clause)
  const own = findTarget(text)
  const target: Target = own.table || own.figure ? own : inherited
  const row = firstGroup(text, [
    /\b(?:data|row|values?|results?|entry|line)\s+(?:for|of)\s+(?:the\s+)?([^,;]+?)(?=,|;|\s+(?:the|should|in)\b)/i,
    /\b(?:fila|datos|valores?)\s+(?:de|del|para)\s+(?:la\s+|el\s+)?([^,;]+?)(?=,|;|\s+(?:debe|el|la)\b)/i,
    /\bfila\s+["“]?([^,;]+?)["”]?(?=,|;)/i,
    /\brow\s+["“]([^"”]+)["”]/i,
  ])
  const column = firstGroup(text, [
    /\bunder\s+(?:the\s+)?(?:column\s+)?["“]?(.+?)["”]?\s+(?:column\s+)?(?:heading\s+)?(?:should|must|was|is|were)\b/i,
    /\bin the\s+["“]?([^,;]+?)["”]?\s+column\b/i,
    /\bnext to the\s+["“]?([^,;]+?)["”]?\s+column\b/i,
    /\bcolumna\s+["“]?([^,;]+?)["”]?(?=,|;|\s+debe)/i,
  ])
  let newValue = firstGroup(text, [
    /\bshould (?:read|be|have been|appear as)\s+["“]?(.+?)["”]?\s*(?:[,;]|\.?$|\s+(?:rather than|instead of|not)\b)/i,
    /\bdebe(?:r[ií]a)? decir:?\s*["“]?(.+?)["”]?\s*(?:[,;]|\.?$)/i,
  ])
  if (newValue && /^(?:deleted|removed|omitted|replaced|corrected)\b/i.test(newValue)) newValue = undefined
  const oldValue = firstGroup(text, [
    /\b(?:rather than|instead of|in place of|en lugar de|en vez de)\s+["“]?(.+?)["”]?\s*(?:[,;]|\.?$)/i,
    /\bdonde dice:?\s*["“]?(.+?)["”]?\s*,?\s*debe/i,
  ])
  const where = target.table ?? (target.figure ? `${target.figure}${target.panel ? `, Panel ${target.panel}` : ''}` : undefined)
  const parts = [where, row, column].filter(Boolean)
  return {
    target: parts.length > 0 ? parts.join(', ') : 'the article',
    ...(target.table ? { table: target.table } : {}),
    ...(target.figure ? { figure: target.figure } : {}),
    ...(row ? { row } : {}),
    ...(column ? { column } : {}),
    ...(newValue ? { newValue } : {}),
    ...(oldValue ? { oldValue } : {}),
  }
}

/** Divide una frase en cláusulas correctoras (", and in the data for …", "; …"), literales. */
export function correctiveClauses(sentence: string): string[] {
  const cuts: number[] = []
  for (const m of sentence.matchAll(/,\s+and\s+(?=(?:in|on|for|the|en|la|el)\b)|;\s+/gi)) cuts.push(m.index)
  const pieces: string[] = []
  let start = 0
  for (const c of [...cuts, sentence.length]) {
    const piece = sentence.slice(start, c).replace(/^[,;]?\s*(?:and\s+)?/i, '').trim()
    if (piece) pieces.push(piece)
    start = c
  }
  const corrective = pieces.filter((p) => CORRECTIVE.test(oneLine(p)))
  return corrective.length > 1 ? corrective : [sentence]
}

function correctionDrafts(doc: SupplementDocument): EvidenceDraft[] {
  const units = documentUnits({ pages: doc.pdf.pages, tables: doc.pdf.tables, markdown: false, bibliography: false })
  const source = { kind: 'correction' as const, path: doc.path }
  const locate = supplementLocator(doc.path)
  const drafts: EvidenceDraft[] = []
  for (const u of units) {
    const sentence = oneLine(u.text)
    if (u.role !== 'sentence' || !CORRECTIVE.test(sentence)) {
      drafts.push(...unitDrafts([u], doc.pdf, source, locate).map((d) => ({ ...d, section: 'Correction' })))
      continue
    }
    let inherited: Target = {}
    for (const clause of correctiveClauses(u.text)) {
      const correction = parseCorrective(clause, inherited)
      inherited = { ...(correction.table ? { table: correction.table } : {}), ...(correction.figure ? { figure: correction.figure } : {}) }
      const context = [
        `Published correction (${doc.path}). Target: ${correction.target}.`,
        correction.newValue ? `Corrected value: ${correction.newValue}.` : null,
        correction.oldValue ? `Original value: ${correction.oldValue}.` : null,
        `Statement: ${sentence}`,
      ]
      drafts.push({
        source,
        location: {
          type: 'supplement',
          path: doc.path,
          page: u.page,
          quote: clip(clause.trim(), MAX_QUOTE),
          ...(correction.table ? { table: correction.table } : {}),
          ...(correction.figure ? { figure: correction.figure } : {}),
          ...(correction.row ? { row: correction.row } : {}),
          ...(correction.column ? { column: correction.column } : {}),
        },
        type: hasReportedNumber(parseNumbers(clause)) ? 'numeric' : 'textual',
        text: clause.trim(),
        context: context.filter(Boolean).join(' '),
        section: 'Correction',
        correction,
        matchText: clause.trim(),
        indexText: `${correction.target} ${correction.table ?? ''} ${correction.figure ?? ''} correction erratum`,
        role: 'correction',
      })
    }
  }
  return drafts
}

// --- Datos ---

function fmt(v: number): string {
  return String(Number(v.toPrecision(6)))
}

/** Constructor de un texto con números exactos (las estadísticas se muestran redondeadas pero se comparan completas). */
class StatText {
  text = ''
  numbers: EvidenceNumber[] = []
  add(s: string) {
    this.text += s
    return this
  }
  num(value: number, display = fmt(value), percent = false) {
    const raw = percent ? `${display}%` : display
    const frac = display.split('.')[1]
    this.numbers.push({
      raw,
      value,
      decimals: frac && !/e/i.test(display) ? frac.length : 0,
      percent,
      likelyYear: false,
      index: this.text.length,
      scientific: false,
      ciLevel: false,
    })
    this.text += raw
    return this
  }
}

function columnText(c: ColumnStats): StatText {
  const s = new StatText().add(`${c.name}: n = `).num(c.count).add(', missing = ').num(c.missing)
  if (c.type === 'numeric') {
    for (const key of ['mean', 'sd', 'median', 'min', 'max'] as const) {
      const v = c[key]
      if (typeof v === 'number') s.add(`, ${key === 'sd' ? 'SD' : key} = `).num(v)
    }
  }
  if (c.levels?.length) {
    s.add('; levels: ')
    c.levels.slice(0, 20).forEach((l, i) => {
      s.add(`${i > 0 ? ', ' : ''}${l.value} = `).num(l.percent, l.percent.toFixed(2), true).add(' (n = ').num(l.count).add(')')
    })
  } else if (c.type === 'text') {
    s.add('; many distinct values')
  }
  return s
}

function cellText(cell: unknown): string {
  return cell === null || cell === undefined ? '' : String(cell).trim()
}

export function tableDrafts(table: Table): EvidenceDraft[] {
  const drafts: EvidenceDraft[] = []
  const stats = datasetStats(table)
  const where = `${table.path}${table.sheet !== undefined ? ` [${table.sheet}]` : ''}`
  const sheet = table.sheet !== undefined ? { sheet: table.sheet } : {}
  const source = { kind: 'data' as const, path: table.path }
  const summary = new StatText().add(`${where}: `).num(stats.rowCount).add(` rows, ${table.header.length} columns (${table.header.join(', ')})`)
  drafts.push({
    source,
    location: { type: 'file', path: table.path, ...sheet, quote: clip(table.header.join(', '), MAX_QUOTE) },
    type: 'computational',
    text: summary.text,
    context: `Dataset ${where} as submitted.`,
    section: null,
    numbers: summary.numbers,
    role: 'data-summary',
  })
  for (const c of stats.columns) {
    const s = columnText(c)
    drafts.push({
      source,
      location: { type: 'file', path: table.path, ...sheet, column: c.name },
      type: 'computational',
      text: s.text,
      context: `Descriptive statistics of column "${c.name}" in ${where} (${stats.rowCount} rows), computed from the submitted file.`,
      section: null,
      numbers: s.numbers,
      indexText: c.name,
      role: 'data-column',
    })
  }
  if (table.rows.length <= MAX_DATA_ROWS) {
    const sep = table.delimiter ?? ', '
    table.rows.forEach((row, i) => {
      const cells = table.header.map((_, j) => cellText(row[j]))
      const named = table.header.map((h, j) => `${h} = ${cells[j]}`).join(', ')
      const line = table.lines?.[i]
      drafts.push({
        source,
        location: { type: 'file', path: table.path, ...sheet, ...(line !== undefined ? { line } : {}), row: `row ${i + 1}`, quote: clip(cells.join(sep), MAX_QUOTE) },
        type: 'computational',
        text: cells.join(sep),
        context: `Row ${i + 1} of ${where}: ${named}`,
        section: null,
        numbers: parseNumbers(named),
        indexText: table.header.join(' '),
        role: 'data-row',
      })
    })
  }
  return drafts
}

export async function dataDrafts(filesDir: string, submission: Submission): Promise<EvidenceDraft[]> {
  const drafts: EvidenceDraft[] = []
  for (const f of submission.files) {
    if (f.kind !== 'csv' && f.kind !== 'xlsx') continue
    try {
      for (const table of await readTables(join(filesDir, f.path), f.path)) drafts.push(...tableDrafts(table))
    } catch (error) {
      console.warn(`[evidence] no se pudo leer ${f.path}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return drafts
}

// --- Código fuente ---

const MAX_BLOCK_LINES = 8

/**
 * Scripts de R/Python por bloques (líneas no vacías consecutivas, con sus comentarios), con archivo y
 * línea: permiten verificar afirmaciones sobre cómo se generaron o analizaron los datos leyendo el código
 * (p. ej. el mecanismo de simulación de un generador de datos sintéticos).
 */
export function codeDrafts(path: string, source: string): EvidenceDraft[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const drafts: EvidenceDraft[] = []
  let block: { start: number; lines: string[] } | null = null
  const flush = () => {
    if (block && block.lines.some((l) => l.trim() && !/^\s*#/.test(l))) {
      const text = block.lines.join('\n').trimEnd()
      const end = block.start + block.lines.length - 1
      drafts.push({
        source: { kind: 'code', path },
        location: { type: 'file', path, line: block.start },
        type: 'computational',
        text,
        context: `${path}, lines ${block.start}–${end}`,
        role: 'code-block',
      })
    }
    block = null
  }
  lines.forEach((line, i) => {
    if (!line.trim()) return flush()
    if (!block) block = { start: i + 1, lines: [] }
    block.lines.push(line)
    if (block.lines.length >= MAX_BLOCK_LINES) flush()
  })
  flush()
  return drafts
}

export async function scriptDrafts(filesDir: string, submission: Submission): Promise<EvidenceDraft[]> {
  const drafts: EvidenceDraft[] = []
  for (const f of submission.files) {
    if (f.kind !== 'r-script' && f.kind !== 'python-script') continue
    try {
      drafts.push(...codeDrafts(f.path, await readFile(join(filesDir, f.path), 'utf8')))
    } catch (error) {
      console.warn(`[evidence] no se pudo leer ${f.path}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return drafts
}
