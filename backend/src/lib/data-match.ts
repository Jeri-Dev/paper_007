// Comparación de los números de las afirmaciones con salidas de R y estadísticas de los datos.

import type { SourceLocation } from '../services/checks/types.js'
import { columnsOf, datasetStats, groupStats, type ColumnData, type Table } from './data-stats.js'
import { extractNumbers, numbersMatch, roundTo, type ExtractedNumber } from './numbers.js'

export type ClaimNumber = ExtractedNumber & {
  /** "p < 0.05": umbral, no un valor; solo cuenta si se encuentra un p-valor menor. */
  threshold: boolean
  /** Recuento ("120 participants", "n = 8"): exige un entero exacto. */
  count: boolean
}

const COUNT_BEFORE = /\b(?:n|N|sample size(?: of)?|total of)\s*[=:]?\s*$/
const COUNT_AFTER =
  /^\s*(?:participants?|patients?|subjects?|samples?|sites?|plots?|individuals?|animals?|mice|rats?|respondents?|cases?|controls?|observations?|records?|trees?|farms?|households?|schools?|children|adults?|women|men|people|persons?|studies|trials?|replicates?|groups?|cohorts?|centres?|centers?|hospitals?|countries|regions?)\b/i

const TIME_UNIT = /^\s*-?(?:weeks?|days?|months?|hours?|minutes?|seconds?|h|min|wk|yrs?)\b/i

function significantDigits(raw: string): number {
  const digits = raw.replace(/[^\d.]/g, '')
  const [int = '', frac = ''] = digits.split('.')
  const intDigits = int.replace(/^0+/, '')
  if (intDigits) return intDigits.length + frac.length
  return frac.replace(/^0+/, '').length
}

/**
 * Números de una afirmación que vale la pena buscar en los datos: sin años, etiquetas de
 * figuras/tablas, "95% CI", ni números de una cifra salvo que sean recuentos ("n = 8", "6 sites").
 */
export function claimNumbers(text: string): ClaimNumber[] {
  const result: ClaimNumber[] = []
  const seen = new Set<string>()
  for (const n of extractNumbers(text)) {
    const before = text.slice(Math.max(0, n.index - 30), n.index)
    const after = text.slice(n.index + n.raw.length, n.index + n.raw.length + 30)
    if (n.likelyYear) continue
    if (/[A-Za-z]-$/.test(before)) continue // "COVID-19", "IL-6"
    if (/^\s*%?\s*(?:CI\b|confidence|credible)/i.test(after) && (n.value === 95 || n.value === 90 || n.value === 99)) continue
    if (/^\s*(?:st|nd|rd|th)\b/.test(after)) continue // ordinales
    // Duraciones del diseño ("12 weeks", "30 days"), salvo que sean un resultado ("mean follow-up 14 months").
    if (n.decimals === 0 && TIME_UNIT.test(after) && !/\b(?:mean|median|average)\b[^,;]{0,15}$/i.test(before)) continue
    const isCount = COUNT_BEFORE.test(before) || COUNT_AFTER.test(after)
    const threshold = /\bp\s*(?:<|≤|<=|&lt;)\s*$/i.test(before)
    if (!isCount && !threshold) {
      if (Number.isInteger(n.value) && n.decimals === 0 && Math.abs(n.value) < 10) continue
      if (significantDigits(n.raw) < 2 && !n.percent) continue
    }
    const key = `${n.raw}|${threshold}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push({ ...n, threshold, count: isCount && n.decimals === 0 && !n.percent })
  }
  return result
}

/** ¿`candidate` (con `candidateDecimals` escritos, si es texto) es el número de la afirmación? */
export function valueMatches(n: ClaimNumber, candidate: number, candidateDecimals?: number): boolean {
  if (n.threshold) return candidate >= 0 && candidate < n.value
  if (n.count) return candidate === n.value
  if (numbersMatch(n, candidate)) return true
  // Diferencias con signo: "reduced by 31%" frente a -0.31.
  if (n.value > 0 && candidate < 0 && numbersMatch(n, -candidate)) return true
  // La salida está más redondeada que el artículo ("45.28" frente a "45.3").
  if (candidateDecimals !== undefined && candidateDecimals < n.decimals) {
    const r = roundTo(n.value, candidateDecimals)
    if (Math.abs(r - candidate) < 1e-9 || Math.abs(r + candidate) < 1e-9) return true
  }
  return false
}

// --- Candidatos ---

export type OutputLine = {
  /** Log de la ejecución (ruta relativa a la carpeta del artículo). */
  logPath: string
  line: number
  text: string
  script: string
  scriptLine: number | null
  scriptCode: string | null
}

export type Evidence = {
  source: SourceLocation
  /** Descripción para el detalle del hallazgo (en inglés). */
  label: string
  origin: 'r-output' | 'r-csv' | 'data'
  /** Línea del script que produjo la salida (para R). */
  script?: { path: string; line: number; code: string }
}

const P_CONTEXT = /p[-.]?value|Pr\(>|\bp\s*[=<]|\*{1,3}\s*$/i

/** Busca el número en las líneas de salida de R (solo líneas de salida, no el eco del código). */
export function findInOutput(n: ClaimNumber, lines: OutputLine[]): Evidence | null {
  for (const l of lines) {
    if (n.threshold && !P_CONTEXT.test(l.text)) continue
    for (const c of extractNumbers(l.text)) {
      if (!valueMatches(n, c.value, c.decimals)) continue
      const evidence: Evidence = {
        source: { type: 'file', path: l.logPath, line: l.line, quote: l.text.trim() },
        label: `R output of ${l.script}${l.scriptLine ? ` (line ${l.scriptLine})` : ''}`,
        origin: 'r-output',
      }
      if (l.scriptLine && l.scriptCode !== null) evidence.script = { path: l.script, line: l.scriptLine, code: l.scriptCode }
      return evidence
    }
  }
  return null
}

/** Busca el número en las celdas de tablas generadas por R (CSV de resultados). */
export function findInOutputTables(n: ClaimNumber, tables: { table: Table; rawLines?: string[] }[]): Evidence | null {
  for (const { table, rawLines } of tables) {
    const columns = columnsOf(table)
    for (let r = 0; r < table.rows.length; r++) {
      for (const col of columns) {
        const cell = table.rows[r]![col.index]
        const text = typeof cell === 'string' ? cell : cell === null ? '' : String(cell)
        const num = extractNumbers(text)[0]
        const value = typeof cell === 'number' ? cell : num?.value
        if (value === undefined) continue
        if (n.threshold && !/p[._ ]?val|^p$|pr\(/i.test(col.name)) continue
        if (!valueMatches(n, value, typeof cell === 'number' ? undefined : num?.decimals)) continue
        const line = table.lines?.[r]
        const source: SourceLocation = { type: 'file', path: table.path, column: col.name }
        if (table.sheet !== undefined) source.sheet = table.sheet
        if (line !== undefined) {
          source.line = line
          const raw = rawLines?.[line - 1]
          if (raw !== undefined) source.quote = raw.trim()
        }
        return { source, label: `${table.path}${table.sheet ? ` [${table.sheet}]` : ''}, column "${col.name}"`, origin: 'r-csv' }
      }
    }
  }
  return null
}

export type StatKind = 'rows' | 'count' | 'percent' | 'mean' | 'sd' | 'median' | 'min' | 'max'

export type StatCandidate = { value: number; path: string; sheet?: string; column?: string; stat: StatKind; label: string }

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6))))

/** Estadísticas de un conjunto de datos como lista de candidatos (globales y por grupo). */
export function statCandidates(table: Table): StatCandidate[] {
  const all = datasetStats(table)
  // Los identificadores ("id", "patient_id", enteros únicos 1..n) no tienen estadísticas con sentido.
  const ids = new Set(columnsOf(table).filter(isIdColumn).map((c) => c.name))
  const stats = { ...all, columns: all.columns.filter((c) => !ids.has(c.name)) }
  const base = { path: table.path, ...(table.sheet !== undefined ? { sheet: table.sheet } : {}) }
  const where = `${table.path}${table.sheet ? ` [${table.sheet}]` : ''}`
  const out: StatCandidate[] = []
  out.push({ ...base, stat: 'rows', value: stats.rowCount, label: `number of rows of ${where} (${stats.rowCount})` })
  for (const c of stats.columns) {
    for (const key of ['mean', 'sd', 'median', 'min', 'max'] as const) {
      const v = c[key]
      if (v !== undefined) out.push({ ...base, column: c.name, stat: key, value: v, label: `${key} of "${c.name}" in ${where} (${fmt(v)})` })
    }
    if (c.missing > 0) out.push({ ...base, column: c.name, stat: 'count', value: c.count, label: `non-missing values of "${c.name}" in ${where} (${c.count})` })
    for (const l of c.levels ?? []) {
      out.push({ ...base, column: c.name, stat: 'count', value: l.count, label: `count of "${c.name}" = "${l.value}" in ${where} (${l.count})` })
      out.push({ ...base, column: c.name, stat: 'percent', value: l.percent, label: `percent of "${c.name}" = "${l.value}" in ${where} (${fmt(l.percent)}%)` })
    }
  }
  const groups = groupStats(table)
  for (const g of groups) {
    if (ids.has(g.column)) continue
    const group = `"${g.by}" = "${g.level}"`
    let label: string
    let stat: StatKind
    if (g.stat === 'count') {
      label = `rows with ${group} in ${where} (${g.result})`
      stat = 'count'
    } else if (g.stat === 'level-count') {
      label = `count of "${g.column}" = "${g.value}" among ${group} in ${where} (${g.result})`
      stat = 'count'
    } else if (g.stat === 'level-percent') {
      label = `percent of "${g.column}" = "${g.value}" among ${group} in ${where} (${fmt(g.result)}%)`
      stat = 'percent'
    } else {
      label = `${g.stat} of "${g.column}" for ${group} in ${where} (${fmt(g.result)})`
      stat = g.stat
    }
    out.push({ ...base, column: g.column, stat, value: g.result, label })
  }
  // Diferencias de medias entre niveles de un grupo ("treatment reduced the score by 5.2 points").
  const means = groups.filter((g) => g.stat === 'mean' && !ids.has(g.column))
  for (const a of means) {
    for (const b of means) {
      if (a.by !== b.by || a.column !== b.column || a.level >= b.level) continue
      const diff = a.result - b.result
      const label = `difference in mean "${a.column}" between "${a.by}" = "${a.level}" and "${b.level}" in ${where} (${fmt(diff)})`
      out.push({ ...base, column: a.column, stat: 'mean', value: diff, label })
    }
  }
  return out
}

function isIdColumn(c: ColumnData): boolean {
  if (/^(?:id|.*[_.]id|.*Id|.*ID|row|rownames|X)$/.test(c.name)) return true
  if (c.type !== 'numeric') return false
  const values = c.numbers.filter((n): n is number => n !== null)
  if (values.length < 20 || !values.every(Number.isInteger) || new Set(values).size !== values.length) return false
  // Secuencia consecutiva (1..n): un identificador de fila.
  return Math.max(...values) - Math.min(...values) + 1 === values.length
}

/** Qué estadística sugiere el texto junto al número ("mean age of 45", "SD 9.7", "53%", "n = 60"). */
export function statHint(text: string, n: ClaimNumber): StatKind[] {
  const before = text.slice(Math.max(0, n.index - 40), n.index).toLowerCase()
  const near = text.slice(Math.max(0, n.index - 12), n.index).toLowerCase()
  if (n.percent) return ['percent']
  if (/\b(?:sd|s\.d\.|standard deviation)\b[\s=:,]*$|±\s*$/.test(near)) return ['sd']
  if (n.count) return ['rows', 'count']
  if (/\bmedian\b/.test(before)) return ['median']
  if (/\b(?:mean|average|averaged)\b/.test(before)) return ['mean']
  if (/\b(?:min(?:imum)?|lowest|from)\b/.test(near)) return ['min']
  if (/\b(?:max(?:imum)?|highest|to|up to)\b/.test(near)) return ['max']
  return []
}

/**
 * Estadística que reproduce el número. Preferencias, en orden: columnas que menciona la afirmación,
 * tipo de estadística que sugiere el texto ("mean", "SD", "%"), y la más cercana al valor reportado.
 */
export function findInStats(n: ClaimNumber, candidates: StatCandidate[], preferColumns: string[] = [], hints: StatKind[] = []): Evidence | null {
  if (n.threshold) return null
  const distance = (v: number) => Math.min(Math.abs(v - n.value), Math.abs(-v - n.value), n.percent ? Math.abs(v * 100 - n.value) : Infinity)
  // "25.0" no es un recuento: con decimales solo valen estadísticas continuas.
  const matching = candidates.filter((c) => valueMatches(n, c.value) && !(n.decimals > 0 && (c.stat === 'count' || c.stat === 'rows')))
  if (matching.length === 0) return null
  const score = (c: StatCandidate) => (c.column && preferColumns.includes(c.column) ? 2 : 0) + (hints.includes(c.stat) ? 1 : 0)
  const best = matching.reduce((a, b) => {
    const d = score(b) - score(a)
    return d > 0 || (d === 0 && distance(b.value) < distance(a.value)) ? b : a
  })
  const source: SourceLocation = { type: 'file', path: best.path }
  if (best.sheet !== undefined) source.sheet = best.sheet
  if (best.column !== undefined) source.column = best.column
  return { source, label: best.label, origin: 'data' }
}

// --- ¿Afirmación sobre los datos? ---

const DATA_SECTION = /method|material|result|experiment|analys|finding|outcome|data|sample|participant|statistic|evaluation|table/i

export type ContextVariable = { name: string; description: string | null }

/** Variables descritas en los documentos de contexto (`código`, tablas Markdown "| var | descripción |", listas "- var: ..."). */
export function contextVariables(docs: { text: string }[]): ContextVariable[] {
  const vars = new Map<string, string | null>()
  const add = (name: string, description: string | null) => {
    const n = name.trim()
    if (!/^[A-Za-z][\w.]*$/.test(n) || /^(?:variable|column|name|description|type|unit|units|value|values)$/i.test(n)) return
    if (!vars.get(n)) vars.set(n, description?.trim() || null)
  }
  for (const { text } of docs) {
    for (const m of text.matchAll(/^\s*\|\s*`?([A-Za-z][\w.]{1,39})`?\s*\|\s*([^|\n]*)\|/gm)) add(m[1]!, m[2]!)
    for (const m of text.matchAll(/^\s*[-*]\s+\**`?([A-Za-z][\w.]{1,39})`?\**\s*[:—–-]\s*(.*)$/gm)) add(m[1]!, m[2]!)
    for (const m of text.matchAll(/`([^`\n]{2,40})`/g)) add(m[1]!, null)
  }
  return [...vars].map(([name, description]) => ({ name, description }))
}

export function contextIdentifiers(docs: { text: string }[]): string[] {
  return contextVariables(docs).map((v) => v.name)
}

/** Palabras de un identificador para buscarlo en lenguaje natural ("age_years" → "age years"). */
function identifierPhrase(id: string): string {
  return id
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_.]+/g, ' ')
    .toLowerCase()
    .trim()
}

const DESCRIPTION_STOPWORDS = new Set(['a', 'an', 'the', 'of', 'in', 'at', 'on', 'for', 'and', 'or', 'to', 'by', 'with', 'per', 'is'])

/**
 * Columnas/variables que menciona el texto: por su nombre ("age", "age_years" → "age years")
 * o por las dos primeras palabras de su descripción en el README ("Symptom score at 12 weeks").
 */
export function mentionedNames(text: string, names: string[], variables: ContextVariable[] = []): string[] {
  const lower = ` ${text.toLowerCase().replace(/[^\w%.-]+/g, ' ')} `
  const words = new Set(lower.split(/\s+/).filter(Boolean))
  const hits = new Set<string>()
  for (const name of names) {
    const phrase = identifierPhrase(name)
    if (phrase.length < 3 || /^(?:id|v\d+|x|y)$/.test(phrase)) continue
    if (lower.includes(` ${phrase} `) || lower.includes(` ${name.toLowerCase()} `)) hits.add(name)
  }
  for (const v of variables) {
    if (!v.description) continue
    const key = v.description
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length > 1 && !DESCRIPTION_STOPWORDS.has(w))
      .slice(0, 2)
    if (key.length === 2 && key.every((w) => words.has(w))) hits.add(v.name)
  }
  return [...hits]
}

export type DataRelatedness = 'yes' | 'no' | 'unsure'

/** Heurística: Métodos/Resultados con números, o menciona variables/datos; las de fondo con citas no. */
export function dataRelatedness(
  claim: { section: string | null; type: string; citedReferences?: string[] },
  hasNumbers: boolean,
  mentions: string[],
): DataRelatedness {
  if (mentions.length > 0) return 'yes'
  if (!hasNumbers) return 'no'
  if (claim.type === 'background' || (claim.citedReferences?.length ?? 0) > 0) return 'no'
  if (claim.section && DATA_SECTION.test(claim.section)) return 'yes'
  if (claim.type === 'result' || claim.type === 'comparison') return 'unsure'
  return claim.section ? 'no' : 'unsure'
}
