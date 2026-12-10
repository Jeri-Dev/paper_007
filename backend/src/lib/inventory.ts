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
  /** Scripts de Python (.py): se ejecutan en la verificación de datos como los de R. */
  | 'python-script'
  | 'markdown'
  /** Otros datos que pueden leer los scripts (.rds, .RData, .rda, .xls, .json, .txt): se guardan pero no se inspeccionan. */
  | 'data-other'

export type CsvInfo = { delimiter: string; columns: string[]; rowCount: number }

export type RDataFile = { path: string; line: number; found: boolean }

export type RScriptInfo = { lines: number; libraries: string[]; dataFiles: RDataFile[] }

export type XlsxInfo = { sheets: { name: string; columns: string[]; rowCount: number }[] }

export type MarkdownInfo = { lines: number; headings: string[] }

/** `imports`: módulos de nivel superior importados (únicos, ordenados), p. ej. "pandas", "sklearn". */
export type PythonScriptInfo = { lines: number; imports: string[]; dataFiles: RDataFile[] }

export type SubmissionFile = {
  /** Ruta relativa dentro de la carpeta, con separadores '/'. */
  path: string
  kind: FileKind
  sizeBytes: number
  csv?: CsvInfo
  xlsx?: XlsxInfo
  r?: RScriptInfo
  python?: PythonScriptInfo
  markdown?: MarkdownInfo
}

/** Tipo provisional por extensión; los PDF se separan después en artículo / suplemento. */
export type UploadKind = 'pdf' | 'csv' | 'xlsx' | 'r-script' | 'python-script' | 'markdown' | 'data-other'

const KIND_BY_EXTENSION: Record<string, UploadKind> = {
  '.pdf': 'pdf',
  '.csv': 'csv',
  '.tsv': 'csv',
  '.xlsx': 'xlsx',
  '.r': 'r-script',
  '.rmd': 'r-script',
  '.py': 'python-script',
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

// --- Python ---

type PyString = { start: number; end: number; value: string; fString: boolean }

/**
 * Separa un script de Python en código y literales: `code` tiene la misma longitud que el texto, con
 * comentarios y contenido de las cadenas en blanco (se conservan comillas y saltos de línea), así las
 * posiciones y las líneas siguen valiendo. Entiende prefijos (r, b, f, rb...) y comillas triples.
 */
function scanPython(text: string): { code: string; strings: PyString[] } {
  const out: string[] = []
  const strings: PyString[] = []
  const n = text.length
  let i = 0
  let plain = 0
  const flush = (to: number) => {
    if (to > plain) out.push(text.slice(plain, to))
  }
  while (i < n) {
    const ch = text[i]!
    if (ch === '#') {
      const nl = text.indexOf('\n', i)
      const stop = nl === -1 ? n : nl
      flush(i)
      out.push(' '.repeat(stop - i))
      i = plain = stop
      continue
    }
    if (ch !== '"' && ch !== "'") {
      i++
      continue
    }
    // Prefijo (r, f, b, rb, fr...) pegado a la comilla y que no forma parte de un identificador.
    let p = i
    while (p > 0 && i - p < 2 && /[rRbBuUfF]/.test(text[p - 1]!)) p--
    if (p > 0 && /\w/.test(text[p - 1]!)) p = i
    const prefix = text.slice(p, i).toLowerCase()
    const triple = text.startsWith(ch.repeat(3), i)
    const q = triple ? ch.repeat(3) : ch
    let j = i + q.length
    let value = ''
    let closed = false
    while (j < n) {
      if (text[j] === '\\') {
        value += text.slice(j, j + 2)
        j += 2
        continue
      }
      if (text.startsWith(q, j)) {
        closed = true
        break
      }
      if (!triple && text[j] === '\n') break // cadena sin cerrar
      value += text[j]
      j++
    }
    const end = Math.min(n, closed ? j + q.length : j)
    if (!prefix.includes('r')) value = value.replace(/\\(["'\\])/g, '$1')
    strings.push({ start: p, end, value, fString: prefix.includes('f') })
    flush(i)
    const body = text.slice(i, end).replace(/[^\n]/g, ' ')
    out.push(closed && end - i >= 2 ? `${ch}${body.slice(1, -1)}${ch}` : `${ch}${body.slice(1)}`)
    i = plain = end
  }
  flush(n)
  return { code: out.join(''), strings }
}

export type PythonImport = {
  /** Módulo tal como se escribe ("pandas", "sklearn.linear_model"; con puntos iniciales si es relativo: ".helpers"). */
  module: string
  /** Nombres de `from x import a, b` ([] en `import x`). */
  names: string[]
  line: number
}

/** Sentencias `import x`, `import a.b as c, d` y `from x import y` (también relativas), fuera de comentarios y cadenas. */
export function pythonImports(text: string): PythonImport[] {
  const { code } = scanPython(text.replace(/\r\n?/g, '\n'))
  const lines = code.split('\n')
  const result: PythonImport[] = []
  for (let i = 0; i < lines.length; i++) {
    const first = i
    let logical = lines[i]!
    // Continuación con barra invertida o paréntesis abiertos ("from x import (\n a,\n b)").
    while (i + 1 < lines.length && (/\\\s*$/.test(logical) || depthOf(logical) > 0)) logical = `${logical.replace(/\\\s*$/, '')} ${lines[++i]!}`
    for (const statement of logical.split(';')) {
      const plain = /^\s*import\s+(.+)$/.exec(statement)
      if (plain) {
        for (const part of plain[1]!.split(',')) {
          const name = /^\s*([A-Za-z_][\w.]*)/.exec(part)?.[1]
          if (name) result.push({ module: name, names: [], line: first + 1 })
        }
        continue
      }
      const from = /^\s*from\s+(\.*)([A-Za-z_][\w.]*)?\s+import\s+\(?([^)]*)\)?/.exec(statement)
      if (from && (from[1] || from[2])) {
        const names = from[3]!
          .split(',')
          .map((s) => /^\s*([A-Za-z_]\w*|\*)/.exec(s)?.[1])
          .filter((s): s is string => Boolean(s))
        result.push({ module: `${from[1]}${from[2] ?? ''}`, names, line: first + 1 })
      }
    }
  }
  return result
}

function depthOf(code: string): number {
  let depth = 0
  for (const ch of code) {
    if (ch === '(' || ch === '[' || ch === '{') depth++
    else if (ch === ')' || ch === ']' || ch === '}') depth--
  }
  return depth
}

const PY_DATA_EXTENSIONS = /\.(?:csv|tsv|txt|xlsx|xls|json|parquet|feather|pkl|pickle|npy|npz|h5|hdf5|dta|sav|rds|rdata|rda|dat)$/i
/** Llamadas que reciben rutas de datos (también calificadas: pd.read_csv, np.loadtxt, os.path.join). */
const PY_READ_CALLS =
  /(?<![\w.])((?:[A-Za-z_]\w*\.)*)(read_csv|read_excel|read_table|read_parquet|read_json|read_feather|read_pickle|read_stata|read_spss|read_fwf|read_hdf|loadtxt|genfromtxt|load|open|Path|PurePath|join)\s*\(/g
/** Escrituras: sus rutas son salidas, no datos de entrada. */
const PY_WRITE_CALLS =
  /(?:\.\s*(?:to_csv|to_excel|to_parquet|to_json|to_pickle|to_feather|to_stata|to_hdf|to_latex|to_markdown|to_html|savefig|write_text|write_bytes)|\b(?:np|numpy)\.(?:savetxt|save|savez|savez_compressed)|\b(?:json|pickle|joblib)\.dump|\bsavefig)\s*\(/g

/**
 * Líneas, módulos importados y archivos de datos de un script de Python (como `inspectRScript`):
 * literales con extensión de datos pasados a pd.read_*, np.loadtxt/genfromtxt/load, open(), Path()
 * u os.path.join(), aunque la llamada ocupe varias líneas, y rutas asignadas a variables.
 */
export function inspectPythonScript(text: string, scriptPath: string, submittedPaths: string[]): PythonScriptInfo {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n')
  if (lines.at(-1) === '') lines.pop()
  const { code, strings } = scanPython(normalized)

  const imports = new Set<string>()
  for (const imp of pythonImports(normalized)) {
    if (imp.module.startsWith('.')) continue // relativo: módulo local
    imports.add(imp.module.split('.')[0]!)
  }

  const lineStarts = [0]
  for (let i = 0; i < code.length; i++) if (code[i] === '\n') lineStarts.push(i + 1)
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
  const literalsIn = (from: number, to: number) => strings.filter((s) => s.start >= from && s.end <= to && !s.fString)

  const dataFiles: RDataFile[] = []
  const seen = new Set<string>()
  const add = (path: string, line: number) => {
    const key = `${line}\u0000${path}`
    if (seen.has(key)) return
    seen.add(key)
    dataFiles.push({ path, line, found: isSubmitted(path, scriptPath, submittedPaths) })
  }
  const consumed = new Set<number>()

  // Escrituras (to_csv, savefig, np.save...): sus literales no son datos de entrada.
  for (const m of code.matchAll(PY_WRITE_CALLS)) {
    const args = argumentsOf(code, m.index + m[0].length)
    for (const s of literalsIn(m.index, args.start + args.text.length)) consumed.add(s.start)
  }

  for (const m of code.matchAll(PY_READ_CALLS)) {
    const qualifier = m[1]!
    const fn = m[2]!
    if (fn === 'join' && !/(?:^|\.)path\.$/.test(qualifier)) continue // ", ".join(...) no es una ruta
    if (fn === 'load' && !/^(?:np|numpy)\.$/.test(qualifier)) continue
    const args = argumentsOf(code, m.index + m[0].length)
    const end = args.start + args.text.length
    const literals = literalsIn(args.start, end).filter((s) => !consumed.has(s.start))
    if (literals.length === 0) continue
    // open(ruta, "w"): salida.
    if (fn === 'open' && literals.some((s, k) => k > 0 && /^[rbt+]*[wax][rbt+]*$/.test(s.value))) {
      for (const s of literals) consumed.add(s.start)
      continue
    }
    const line = lineOf(m.index)
    literals.forEach((s, k) => {
      if (!PY_DATA_EXTENSIONS.test(s.value)) return
      // Segmentos anteriores unidos por ',' (os.path.join, Path) o '/' (Path("data") / "x.csv") → "data/x.csv".
      const parts = [s.value]
      for (let p = k - 1; p >= 0; p--) {
        const prev = literals[p]!
        if (PY_DATA_EXTENSIONS.test(prev.value) || !/^[\s)]*[,/]\s*(?:(?:Path|PurePath)\s*\(\s*)?$/.test(code.slice(prev.end, literals[p + 1]!.start))) break
        parts.unshift(prev.value.replace(/[\\/]+$/, ''))
      }
      add(parts.join('/'), line)
    })
    for (const s of literals) consumed.add(s.start)
  }

  // Rutas asignadas a variables: `DATA = "data/x.csv"` (no se cuentan comparaciones "==").
  for (const s of strings) {
    if (consumed.has(s.start) || s.fString || !PY_DATA_EXTENSIONS.test(s.value)) continue
    const before = code.slice(lineStarts[lineOf(s.start) - 1]!, s.start)
    if (/^\s*[A-Za-z_][\w.]*\s*(?::[^=]*)?=\s*$/.test(before)) add(s.value, lineOf(s.start))
  }

  dataFiles.sort((a, b) => a.line - b.line)
  return { lines: lines.length, imports: [...imports].sort((a, b) => a.localeCompare(b)), dataFiles }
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
