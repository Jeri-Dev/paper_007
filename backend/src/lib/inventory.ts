// Inventario de los archivos de un envío: tipo de cada archivo, estructura de los CSV
// y dependencias de los scripts de R (librerías y archivos de datos que leen).

import { posix } from 'node:path'
import readXlsxFile from 'read-excel-file/node'

export type FileKind =
  | 'paper'
  | 'supplementary-pdf'
  | 'csv'
  | 'xlsx'
  | 'r-script'
  | 'markdown'
  /** Otros datos que pueden leer los scripts (.rds, .RData, .rda, .xls, .json, .txt): se guardan pero no se inspeccionan. */
  | 'data-other'

export type CsvInfo = { delimiter: string; columns: string[]; rowCount: number }

export type RDataFile = { path: string; line: number; found: boolean }

export type RScriptInfo = { lines: number; libraries: string[]; dataFiles: RDataFile[] }

export type XlsxInfo = { sheets: { name: string; columns: string[]; rowCount: number }[] }

export type MarkdownInfo = { lines: number; headings: string[] }

export type SubmissionFile = {
  /** Ruta relativa dentro de la carpeta, con separadores '/'. */
  path: string
  kind: FileKind
  sizeBytes: number
  csv?: CsvInfo
  xlsx?: XlsxInfo
  r?: RScriptInfo
  markdown?: MarkdownInfo
}

/** Tipo provisional por extensión; los PDF se separan después en artículo / suplemento. */
export type UploadKind = 'pdf' | 'csv' | 'xlsx' | 'r-script' | 'markdown' | 'data-other'

const KIND_BY_EXTENSION: Record<string, UploadKind> = {
  '.pdf': 'pdf',
  '.csv': 'csv',
  '.tsv': 'csv',
  '.xlsx': 'xlsx',
  '.r': 'r-script',
  '.rmd': 'r-script',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.rds': 'data-other',
  '.rdata': 'data-other',
  '.rda': 'data-other',
  '.xls': 'data-other',
  '.json': 'data-other',
  '.txt': 'data-other',
}

/** Clasifica por extensión. Devuelve el motivo (en inglés, se muestra al usuario) si el archivo se ignora. */
export function classifyPath(path: string): { kind: UploadKind } | { ignored: string } {
  const segments = path.split('/')
  if (segments.some((s) => s === '__MACOSX')) return { ignored: 'macOS metadata (__MACOSX)' }
  if (segments.some((s) => s.startsWith('.'))) return { ignored: 'hidden file' }

  const ext = posix.extname(path).toLowerCase()
  const kind = KIND_BY_EXTENSION[ext]
  if (kind) return { kind }
  return { ignored: ext ? `unsupported file type (${ext})` : 'file without extension' }
}

/** Hojas de un .xlsx: nombre, columnas de la primera fila no vacía y filas de datos posteriores. */
export async function inspectXlsx(bytes: Uint8Array): Promise<XlsxInfo> {
  const sheets = await readXlsxFile(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
  return {
    sheets: sheets.map(({ sheet, data }) => {
      const rows = data.filter((row) => row.some((cell) => cellText(cell) !== ''))
      const header = rows[0] ?? []
      const columns = header.map(cellText)
      while (columns.length > 0 && columns.at(-1) === '') columns.pop()
      return { name: sheet, columns, rowCount: Math.max(0, rows.length - 1) }
    }),
  }
}

function cellText(cell: unknown): string {
  if (cell === null || cell === undefined) return ''
  if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? '' : cell.toISOString().slice(0, 10)
  return String(cell).trim()
}

const MAX_HEADINGS = 100

/** Líneas y encabezados (ATX "# …" y setext) de un Markdown, sin contar los bloques de código. */
export function inspectMarkdown(text: string): MarkdownInfo {
  const lines = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  const headings: string[] = []
  let fence: string | null = null
  for (const [i, line] of lines.entries()) {
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (fenceMatch) {
      const marker = fenceMatch[1]!
      if (fence === null) fence = marker[0]!
      else if (marker[0] === fence) fence = null
      continue
    }
    if (fence !== null) continue
    const atx = line.match(/^\s{0,3}#{1,6}\s+(.*?)(?:\s+#+)?\s*$/)
    if (atx && atx[1]) headings.push(atx[1].trim())
    else if (/^\s{0,3}(=+|-+)\s*$/.test(line) && i > 0 && lines[i - 1]!.trim() && !/^\s{0,3}#/.test(lines[i - 1]!)) {
      // Setext: la línea anterior es el encabezado ("Título\n=====").
      const previous = lines[i - 1]!.trim()
      if (/^=+$/.test(line.trim()) || !/^[-*+]\s/.test(previous)) headings.push(previous)
    }
    if (headings.length >= MAX_HEADINGS) break
  }
  return { lines: lines.length, headings }
}

/** Delimitador, columnas y número de filas (sin cabecera) de un CSV/TSV. */
export function inspectCsv(text: string, path: string): CsvInfo {
  const content = text.replace(/^﻿/, '')
  const delimiter = detectDelimiter(content, path)
  let columns: string[] | null = null
  let rowCount = 0
  for (const record of parseDelimited(content, delimiter)) {
    if (record.length === 1 && record[0]!.trim() === '') continue // líneas en blanco
    if (columns === null) columns = record.map((c) => c.trim())
    else rowCount++
  }
  return { delimiter, columns: columns ?? [], rowCount }
}

/** Elige el delimitador más frecuente (fuera de comillas) en las primeras líneas. */
function detectDelimiter(text: string, path: string): string {
  const candidates = [',', ';', '\t']
  const sample = text.slice(0, 64 * 1024)
  const counts = new Map(candidates.map((d) => [d, 0]))
  let inQuotes = false
  let lines = 0
  for (const ch of sample) {
    if (ch === '"') inQuotes = !inQuotes
    else if (!inQuotes && ch === '\n' && ++lines >= 20) break
    else if (!inQuotes && counts.has(ch)) counts.set(ch, counts.get(ch)! + 1)
  }
  const [best, n] = [...counts].sort((a, b) => b[1] - a[1])[0]!
  if (n === 0) return path.toLowerCase().endsWith('.tsv') ? '\t' : ','
  return best
}

/** Parser mínimo tipo RFC 4180: campos entre comillas con delimitadores, comillas dobles y saltos de línea. */
function* parseDelimited(text: string, delimiter: string): Generator<string[]> {
  let field = ''
  let record: string[] = []
  let inQuotes = false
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
        field += ch
      }
    } else if (ch === '"' && field === '') {
      inQuotes = true
    } else if (ch === delimiter) {
      record.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      record.push(field)
      yield record
      record = []
      field = ''
    } else {
      field += ch
    }
  }
  if (field !== '' || record.length > 0) {
    record.push(field)
    yield record
  }
}

const DATA_EXTENSIONS = /\.(?:csv|tsv|txt|rds|rdata|rda|xlsx|xls|json)$/i
const READ_CALLS = /\b(?:read\.csv2?|read_csv2?|read\.table|read\.delim2?|read_delim|read_tsv|read_table|fread|vroom|readRDS|read_rds|load|read_excel|read_xlsx|read_xls|read\.xlsx|read_json|fromJSON|readLines|read_lines|here|file\.path|source)\s*\(/g
const WRITE_CALLS = /\b(?:write\.csv2?|write_csv2?|write\.table|write_delim|write_tsv|fwrite|saveRDS|write_rds|save|ggsave|write_xlsx|write\.xlsx|write_json|writeLines|sink)\s*\(/g
const STRING_LITERAL = /"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/g
const PATH_BUILDERS = /\b(here|file\.path)\s*\(/g

/**
 * Líneas, librerías y archivos de datos de un script de R.
 * `submittedPaths` son las rutas de todos los archivos del envío, para marcar si cada dato existe.
 */
export function inspectRScript(text: string, scriptPath: string, submittedPaths: string[]): RScriptInfo {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  const code = lines.map(stripComment)

  const libraries = new Set<string>()
  const whole = code.join('\n')
  for (const m of whole.matchAll(/\b(?:library|require|requireNamespace)\s*\(\s*["']?([A-Za-z][\w.]*)["']?/g)) libraries.add(m[1]!)
  for (const m of whole.matchAll(/\bp_load\s*\(([^)]*)\)/g)) {
    for (const arg of m[1]!.split(',')) {
      const name = arg.trim().replace(/^["']|["']$/g, '')
      if (/^[A-Za-z][\w.]*$/.test(name) && !name.includes('=')) libraries.add(name)
    }
  }
  for (const m of whole.matchAll(/(?<![\w.])([A-Za-z][\w.]*):::?(?=[A-Za-z.])/g)) libraries.add(m[1]!)

  // Desplazamiento → número de línea (1-based) en `whole`.
  const lineStarts = [0]
  for (let i = 0; i < whole.length; i++) if (whole[i] === '\n') lineStarts.push(i + 1)
  const lineOf = (offset: number) => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid]! <= offset) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }

  const dataFiles: RDataFile[] = []
  const seen = new Set<string>()
  const add = (path: string, line: number) => {
    const key = `${line}\u0000${path}`
    if (seen.has(key)) return
    seen.add(key)
    dataFiles.push({ path, line, found: isSubmitted(path, scriptPath, submittedPaths) })
  }
  /** Líneas ya cubiertas por una llamada de lectura o escritura (no se buscan asignaciones en ellas). */
  const covered = new Set<number>()
  const cover = (from: number, to: number) => {
    for (let l = lineOf(from); l <= lineOf(Math.max(from, to)); l++) covered.add(l)
  }

  // Las llamadas de escritura pueden ocupar varias líneas: sus rutas son salidas, no datos de entrada.
  const writeSpans = [...whole.matchAll(WRITE_CALLS)].map((m) => {
    const args = argumentsOf(whole, m.index + m[0].length)
    const end = args.start + args.text.length
    cover(m.index, end)
    return { start: m.index, end }
  })

  // Llamadas de lectura, aunque sus argumentos sigan en las líneas siguientes: se une su tramo entre paréntesis.
  let readEnd = -1
  for (const m of whole.matchAll(READ_CALLS)) {
    if (m.index < readEnd) continue // anidada en otra lectura ya procesada (p. ej. here() dentro de read.csv())
    if (writeSpans.some((s) => m.index >= s.start && m.index < s.end)) continue
    const args = argumentsOf(whole, m.index + m[0].length)
    readEnd = args.start + args.text.length
    cover(m.index, readEnd)
    const line = lineOf(m.index)
    for (const path of dataPathsIn(args.text)) add(path, line)
  }

  // Rutas asignadas a variables: `ruta <- "data/x.csv"`.
  code.forEach((text, i) => {
    if (covered.has(i + 1) || !/(?:<-|=)\s*["']/.test(text)) return
    for (const path of dataPathsIn(text)) add(path, i + 1)
  })

  dataFiles.sort((a, b) => a.line - b.line)
  return { lines: lines.length, libraries: [...libraries].sort((a, b) => a.localeCompare(b)), dataFiles }
}

/** Rutas de datos en un fragmento de código: literales y here("data", "x.csv") / file.path(...) → "data/x.csv". */
function dataPathsIn(text: string): string[] {
  const paths = new Set<string>()
  const consumed = new Set<number>()
  for (const m of text.matchAll(PATH_BUILDERS)) {
    const args = argumentsOf(text, m.index + m[0].length)
    const literals = [...args.text.matchAll(STRING_LITERAL)]
    for (const lit of literals) consumed.add(args.start + lit.index)
    const joined = literals.map((lit) => lit[1] ?? lit[2] ?? '').join('/')
    if (DATA_EXTENSIONS.test(joined)) paths.add(joined)
  }
  for (const lit of text.matchAll(STRING_LITERAL)) {
    const value = lit[1] ?? lit[2] ?? ''
    if (!consumed.has(lit.index) && DATA_EXTENSIONS.test(value)) paths.add(value)
  }
  return [...paths]
}

/** Quita el comentario de una línea de R (un '#' fuera de comillas). */
function stripComment(line: string): string {
  let quote: string | null = null
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '#') {
      return line.slice(0, i)
    }
  }
  return line
}

/** Texto de los argumentos de una llamada desde `start` (justo tras el paréntesis) hasta su cierre. */
function argumentsOf(line: string, start: number): { start: number; text: string } {
  let depth = 1
  let quote: string | null = null
  for (let i = start; i < line.length; i++) {
    const ch = line[i]!
    if (quote) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
    } else if (ch === '"' || ch === "'") quote = ch
    else if (ch === '(') depth++
    else if (ch === ')' && --depth === 0) return { start, text: line.slice(start, i) }
  }
  return { start, text: line.slice(start) }
}

/** ¿Algún archivo del envío corresponde a la ruta usada en el script? Primero por ruta, después por nombre. */
function isSubmitted(path: string, scriptPath: string, submittedPaths: string[]): boolean {
  const normalize = (p: string) => posix.normalize(p.replace(/\\/g, '/')).replace(/^(\.\/)+/, '').replace(/^\/+/, '').toLowerCase()
  const ref = normalize(path)
  const fromScript = normalize(posix.join(posix.dirname(scriptPath), path))
  const submitted = submittedPaths.map(normalize)
  const byPath = submitted.some((p) => p === ref || p === fromScript || p.endsWith(`/${ref}`))
  if (byPath) return true
  const base = posix.basename(ref)
  return submitted.some((p) => posix.basename(p) === base)
}
