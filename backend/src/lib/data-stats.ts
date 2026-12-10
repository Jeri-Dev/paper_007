// Lectura de tablas (CSV/TSV/XLSX) y estadísticas descriptivas por columna.
// Las usa la verificación de datos para comprobar números de las afirmaciones contra los datos crudos.

import { readFile, stat } from 'node:fs/promises'
import { posix } from 'node:path'
import type { ColumnStats, DatasetStats } from '../services/checks/types.js'

/** Celda leída: texto (CSV) o valor ya tipado (XLSX). */
export type Cell = string | number | boolean | null

export type Table = {
  path: string
  sheet?: string
  header: string[]
  rows: Cell[][]
  /** Línea física (1-based) de cada fila en el archivo; solo para CSV. */
  lines?: number[]
  delimiter?: string
}

export type ParsedCsv = { delimiter: string; header: string[]; rows: string[][]; lines: number[] }

/** Archivos mayores se omiten: el objetivo son datos de un artículo, no bases de datos enteras. */
export const MAX_TABLE_BYTES = 50 * 1024 * 1024
/** Columnas de texto con más valores distintos no llevan frecuencias. */
export const MAX_LEVELS = 20

const MISSING = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', '.', '-', '#n/a', 'missing'])

// --- CSV ---

/** Parser tipo RFC 4180: comillas, comillas dobles, saltos de línea dentro de comillas, BOM y CRLF. */
export function parseCsv(text: string, path = ''): ParsedCsv {
  const content = text.replace(/^﻿/, '')
  const delimiter = detectDelimiter(content, path)
  let header: string[] | null = null
  const rows: string[][] = []
  const lines: number[] = []
  for (const { record, line } of parseDelimited(content, delimiter)) {
    if (record.length === 1 && record[0]!.trim() === '') continue // líneas en blanco
    if (header === null) {
      header = dedupeHeader(record.map((c) => c.trim()))
      continue
    }
    rows.push(record)
    lines.push(line)
  }
  return { delimiter, header: header ?? [], rows, lines }
}

/** Delimitador más frecuente (fuera de comillas) en las primeras líneas; '\t' por defecto en .tsv. */
export function detectDelimiter(text: string, path = ''): string {
  if (path.toLowerCase().endsWith('.tsv') && text.slice(0, 4096).includes('\t')) return '\t'
  const candidates = [',', ';', '\t', '|']
  const counts = new Map(candidates.map((d) => [d, 0]))
  let inQuotes = false
  let lines = 0
  const sample = text.slice(0, 64 * 1024)
  for (const ch of sample) {
    if (ch === '"') inQuotes = !inQuotes
    else if (!inQuotes && ch === '\n' && ++lines >= 20) break
    else if (!inQuotes && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1)
  }
  const [best, n] = [...counts].sort((a, b) => b[1] - a[1])[0]!
  if (n === 0) return path.toLowerCase().endsWith('.tsv') ? '\t' : ','
  return best
}

function* parseDelimited(text: string, delimiter: string): Generator<{ record: string[]; line: number }> {
  let field = ''
  let record: string[] = []
  let inQuotes = false
  let line = 1
  let recordLine = 1
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        if (ch === '\n') line++
        field += ch
      }
    } else if (ch === '"' && field.trim() === '') {
      inQuotes = true
      field = ''
    } else if (ch === delimiter) {
      record.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      record.push(field)
      yield { record, line: recordLine }
      line++
      recordLine = line
      record = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field !== '' || record.length > 0) {
    record.push(field)
    yield { record, line: recordLine }
  }
}

/** Cabeceras vacías o repetidas → "V3", "age.2" (como haría R). */
function dedupeHeader(header: string[]): string[] {
  const seen = new Map<string, number>()
  return header.map((h, i) => {
    const base = h.replace(/^"|"$/g, '') || `V${i + 1}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    return n === 0 ? base : `${base}.${n}`
  })
}

// --- Lectura de archivos ---

/** Lee un CSV/TSV o todas las hojas de un XLSX. `relPath` es la ruta que se mostrará como fuente. */
export async function readTables(absPath: string, relPath: string): Promise<Table[]> {
  const info = await stat(absPath)
  if (info.size > MAX_TABLE_BYTES) throw new Error(`file too large (${Math.round(info.size / 1024 / 1024)} MB)`)
  const ext = posix.extname(relPath).toLowerCase()
  if (ext === '.xlsx') return readXlsx(absPath, relPath)
  const csv = parseCsv(await readFile(absPath, 'utf8'), relPath)
  return [{ path: relPath, header: csv.header, rows: csv.rows, lines: csv.lines, delimiter: csv.delimiter }]
}

async function readXlsx(absPath: string, relPath: string): Promise<Table[]> {
  const { default: readXlsxFile } = await import('read-excel-file/node')
  const sheets = await readXlsxFile(absPath)
  const tables: Table[] = []
  for (const { sheet, data } of sheets) {
    const rows = data.map((row) => row.map(toCell))
    // La cabecera es la primera fila con algún valor.
    const start = rows.findIndex((r) => r.some((c) => c !== null && String(c).trim() !== ''))
    if (start < 0) {
      tables.push({ path: relPath, sheet, header: [], rows: [] })
      continue
    }
    const header = dedupeHeader(rows[start]!.map((c) => (c === null ? '' : String(c).trim())))
    const body = rows.slice(start + 1).filter((r) => r.some((c) => c !== null && String(c).trim() !== ''))
    tables.push({ path: relPath, sheet, header, rows: body })
  }
  return tables
}

function toCell(value: unknown): Cell {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' || typeof value === 'string' || typeof value === 'boolean') return value
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  return String(value)
}

// --- Estadísticas ---

/** Número de una celda o null (vacío, NA...). Con delimitador ';' acepta coma decimal ("3,14"). */
export function parseNumber(cell: Cell, decimalComma = false): number | null | undefined {
  if (cell === null) return null
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null
  if (typeof cell === 'boolean') return undefined
  const s = cell.trim()
  if (MISSING.has(s.toLowerCase())) return null
  let t = s.replace(/^"|"$/g, '').replace(/[−–]/g, '-')
  if (decimalComma && /^-?\d+,\d+$/.test(t)) t = t.replace(',', '.')
  if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(t)) return undefined
  const n = Number(t)
  return Number.isFinite(n) ? n : undefined
}

export function isMissing(cell: Cell): boolean {
  return cell === null || (typeof cell === 'string' && MISSING.has(cell.trim().toLowerCase()))
}

export type NumericSummary = { count: number; mean: number; sd?: number; min: number; max: number; median: number }

export function summarize(values: number[]): NumericSummary | null {
  const n = values.length
  if (n === 0) return null
  const mean = values.reduce((a, b) => a + b, 0) / n
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(n / 2)
  const median = n % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
  const result: NumericSummary = { count: n, mean, min: sorted[0]!, max: sorted[n - 1]!, median }
  if (n > 1) result.sd = Math.sqrt(values.reduce((a, v) => a + (v - mean) ** 2, 0) / (n - 1))
  return result
}

export type ColumnData = {
  name: string
  index: number
  type: 'numeric' | 'text'
  /** Valor numérico por fila (null si falta o no es número). */
  numbers: (number | null)[]
  /** Texto normalizado por fila (null si falta). */
  texts: (string | null)[]
}

/** Tipifica las columnas: numérica si ≥95% de los valores presentes son números. */
export function columnsOf(table: Table): ColumnData[] {
  const decimalComma = table.delimiter === ';'
  return table.header.map((name, index) => {
    const texts: (string | null)[] = []
    const numbers: (number | null)[] = []
    let present = 0
    let numeric = 0
    for (const row of table.rows) {
      const cell = row[index] ?? null
      if (isMissing(cell)) {
        texts.push(null)
        numbers.push(null)
        continue
      }
      present++
      const n = parseNumber(cell, decimalComma)
      if (typeof n === 'number') numeric++
      numbers.push(typeof n === 'number' ? n : null)
      texts.push(String(cell).trim().replace(/^"|"$/g, ''))
    }
    const type = present > 0 && numeric / present >= 0.95 ? 'numeric' : 'text'
    return { name, index, type, numbers, texts }
  })
}

/** Frecuencias de un vector de etiquetas (null = falta). Porcentaje sobre los valores presentes. */
export function levelsOf(values: (string | null)[]): { value: string; count: number; percent: number }[] | null {
  const counts = new Map<string, number>()
  let total = 0
  for (const v of values) {
    if (v === null) continue
    total++
    counts.set(v, (counts.get(v) ?? 0) + 1)
    if (counts.size > MAX_LEVELS) return null
  }
  if (total === 0) return null
  return [...counts]
    .map(([value, count]) => ({ value, count, percent: (100 * count) / total }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
}

/** Valor como etiqueta de nivel: los números se escriben sin ceros sobrantes ("1", "0.5"). */
function levelLabel(column: ColumnData, row: number): string | null {
  if (column.type === 'numeric') {
    const n = column.numbers[row]
    return n === null || n === undefined ? null : String(n)
  }
  return column.texts[row] ?? null
}

/** ¿Columna categórica? Texto con pocos niveles, o numérica codificada con ≤5 enteros distintos (0/1, 1/2/3). */
export function categoricalLevels(column: ColumnData): string[] | null {
  const labels = column.texts.map((_, i) => levelLabel(column, i))
  const levels = levelsOf(labels)
  if (!levels) return null
  if (column.type === 'numeric') {
    const ints = levels.every((l) => Number.isInteger(Number(l.value)))
    if (!ints || levels.length > 5) return null
  }
  return levels.map((l) => l.value)
}

export function columnStats(column: ColumnData): ColumnStats {
  const missing = column.texts.filter((t) => t === null).length
  if (column.type === 'numeric') {
    const values = column.numbers.filter((n): n is number => n !== null)
    const s = summarize(values)
    const stats: ColumnStats = { name: column.name, type: 'numeric', count: values.length, missing: column.numbers.length - values.length }
    if (s) Object.assign(stats, { mean: s.mean, sd: s.sd, min: s.min, max: s.max, median: s.median })
    // Variables codificadas (0/1...): las frecuencias también son útiles ("52% female").
    if (categoricalLevels(column)) stats.levels = levelsOf(column.texts.map((_, i) => levelLabel(column, i))) ?? undefined
    return stats
  }
  const present = column.texts.length - missing
  const stats: ColumnStats = { name: column.name, type: 'text', count: present, missing }
  const levels = levelsOf(column.texts)
  if (levels) stats.levels = levels
  return stats
}

export function datasetStats(table: Table): DatasetStats {
  const stats: DatasetStats = { path: table.path, rowCount: table.rows.length, columns: columnsOf(table).map(columnStats) }
  if (table.sheet !== undefined) stats.sheet = table.sheet
  return stats
}

/** Redondea las estadísticas para guardarlas en los artefactos (la comparación usa los valores completos). */
export function roundStats(stats: DatasetStats, digits = 6): DatasetStats {
  const r = (v: number | undefined) => (v === undefined ? undefined : Number(v.toPrecision(digits)))
  return {
    ...stats,
    columns: stats.columns.map((c) => {
      const out: ColumnStats = { ...c }
      for (const key of ['mean', 'sd', 'min', 'max', 'median'] as const) {
        if (out[key] === undefined) delete out[key]
        else out[key] = r(out[key])
      }
      if (c.levels) out.levels = c.levels.map((l) => ({ ...l, percent: Number(l.percent.toFixed(2)) }))
      return out
    }),
  }
}

// --- Correlaciones ---

/** Correlación de Pearson (casos completos); null con menos de 3 pares o varianza nula. */
export function pearson(xs: number[], ys: number[]): number | null {
  const n = Math.min(xs.length, ys.length)
  if (n < 3) return null
  let mx = 0
  let my = 0
  for (let i = 0; i < n; i++) {
    mx += xs[i]!
    my += ys[i]!
  }
  mx /= n
  my /= n
  let sxy = 0
  let sxx = 0
  let syy = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i]! - mx
    const dy = ys[i]! - my
    sxy += dx * dy
    sxx += dx * dx
    syy += dy * dy
  }
  if (sxx === 0 || syy === 0) return null
  return sxy / Math.sqrt(sxx * syy)
}

/** Rangos con empates promediados (1-based), como `rank()` de R. */
export function ranks(values: number[]): number[] {
  const order = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v)
  const out = new Array<number>(values.length)
  for (let k = 0; k < order.length; ) {
    let j = k
    while (j + 1 < order.length && order[j + 1]!.v === order[k]!.v) j++
    const rank = (k + j) / 2 + 1
    for (let t = k; t <= j; t++) out[order[t]!.i] = rank
    k = j + 1
  }
  return out
}

/** Correlación de Spearman (Pearson de los rangos, casos completos). */
export function spearman(xs: number[], ys: number[]): number | null {
  return pearson(ranks(xs), ranks(ys))
}

/** Pares completos de dos columnas numéricas. */
export function completePairs(a: (number | null)[], b: (number | null)[]): { xs: number[]; ys: number[] } {
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i]
    const y = b[i]
    if (x === null || x === undefined || y === null || y === undefined) continue
    xs.push(x)
    ys.push(y)
  }
  return { xs, ys }
}

// --- Estadísticas por grupo ---

export type GroupStat = {
  /** Columna de agrupación y su nivel. */
  by: string
  level: string
  column: string
  stat: 'count' | 'mean' | 'sd' | 'median' | 'min' | 'max' | 'level-count' | 'level-percent'
  /** Para level-count/level-percent: el nivel de `column`. */
  value?: string
  result: number
}

/**
 * Estadísticas por grupo cuando una columna categórica tiene pocos niveles (2–8):
 * media/sd/mediana de cada numérica y tabla cruzada con las demás categóricas.
 */
export function groupStats(table: Table, maxGroups = 8): GroupStat[] {
  const columns = columnsOf(table)
  const categorical = columns
    .map((c) => ({ c, levels: categoricalLevels(c) }))
    .filter((x): x is { c: ColumnData; levels: string[] } => x.levels !== null && x.levels.length >= 2)
  const out: GroupStat[] = []
  for (const { c: by, levels } of categorical) {
    if (levels.length > maxGroups) continue
    for (const level of levels) {
      const rows: number[] = []
      for (let i = 0; i < table.rows.length; i++) if (levelLabel(by, i) === level) rows.push(i)
      out.push({ by: by.name, level, column: by.name, stat: 'count', result: rows.length })
      for (const col of columns) {
        if (col === by) continue
        if (col.type === 'numeric') {
          const s = summarize(rows.map((i) => col.numbers[i]!).filter((n) => n !== null && n !== undefined))
          if (!s) continue
          out.push({ by: by.name, level, column: col.name, stat: 'mean', result: s.mean })
          if (s.sd !== undefined) out.push({ by: by.name, level, column: col.name, stat: 'sd', result: s.sd })
          out.push({ by: by.name, level, column: col.name, stat: 'median', result: s.median })
        }
        const sub = categorical.find((x) => x.c === col)
        if (sub) {
          const lv = levelsOf(rows.map((i) => levelLabel(col, i)))
          for (const l of lv ?? []) {
            out.push({ by: by.name, level, column: col.name, stat: 'level-count', value: l.value, result: l.count })
            out.push({ by: by.name, level, column: col.name, stat: 'level-percent', value: l.value, result: l.percent })
          }
        }
      }
    }
  }
  return out
}
