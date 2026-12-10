// Comparación de los números de las afirmaciones con salidas de R/Python y estadísticas de los datos.
//
// Regla general: un número solo se da por verificado con un candidato que mide LA MISMA cantidad
// (misma estadística si el texto la dice, misma variable si la nombra, misma población: toda la muestra
// o el subgrupo nombrado). Sin candidato compatible el número queda sin evaluar.

import type { SourceLocation } from '../services/checks/types.js'
import { columnsOf, completePairs, datasetStats, groupStats, pearson, ranks, type ColumnData, type Table } from './data-stats.js'
import { extractNumbers, numbersMatch, roundTo, type ExtractedNumber } from './numbers.js'

export type ClaimNumber = ExtractedNumber & {
  /** "p < 0.05": umbral, no un valor; solo cuenta si se encuentra un p-valor menor. */
  threshold: boolean
  /** Recuento ("120 participants", "n = 8", "240 registros"): exige un entero exacto. */
  count: boolean
}

const COUNT_BEFORE = /(?<![\p{L}\p{N}])(?:n|sample size(?: of)?|total of|tama[ñn]o (?:muestral|de (?:la )?muestra)(?: de)?|total de|muestra de)\s*[=:]?\s*$/iu
const COUNT_AFTER =
  /^\s*(?:participants?|patients?|subjects?|samples?|sites?|plots?|individuals?|animals?|mice|rats?|respondents?|cases?|controls?|observations?|records?|rows?|trees?|farms?|households?|schools?|children|adults?|women|men|people|persons?|studies|trials?|replicates?|groups?|cohorts?|centres?|centers?|hospitals?|countries|regions?|players?|users?|participantes?|pacientes?|sujetos?|muestras?|individuos?|animales?|encuestad[oa]s?|casos?|controles?|observaci(?:ón|on|ones)|registros?|filas?|árboles?|arboles?|hogares?|escuelas?|niñ[oa]s|adultos?|mujeres|hombres|personas?|estudios?|ensayos?|grupos?|jugador(?:es|as)?|usuari[oa]s?|respuestas?)(?![\p{L}\p{N}])/iu

const TIME_UNIT = /^\s*-?(?:weeks?|days?|months?|hours?|minutes?|seconds?|h|min|wk|yrs?|semanas?|d[ií]as?|mes(?:es)?|horas?|minutos?|segundos?)(?![\p{L}\p{N}])/iu
const MEAN_BEFORE = /\b(?:mean|median|average|media|mediana|promedio|medio)\b[^,;]{0,15}$/i
/** Denominador de una escala: el "10" de "5.3/10", "5.3 sobre 10", "out of 10", "de 10". */
const SCALE_SLASH = /\d\s*\/\s*$/
const SCALE_WORD = /\d(?:\s+[\p{L}]+)?\s+(?:sobre|out of|de|of)\s+$/iu
const SCALE_VALUES = new Set([4, 5, 6, 7, 10, 20, 100])

function significantDigits(raw: string): number {
  const digits = raw.replace(/[^\d.]/g, '')
  const [int = '', frac = ''] = digits.split('.')
  const intDigits = int.replace(/^0+/, '')
  if (intDigits) return intDigits.length + frac.length
  return frac.replace(/^0+/, '').length
}

/**
 * Números de una afirmación que vale la pena buscar en los datos: sin años, etiquetas de
 * figuras/tablas, "95% CI", denominadores de escala ("5.3/10") ni números de una cifra salvo que
 * sean recuentos ("n = 8", "6 sites").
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
    const isCount = COUNT_BEFORE.test(before) || COUNT_AFTER.test(after)
    if (!isCount && !n.percent && n.value > 0 && (SCALE_SLASH.test(before) || (SCALE_VALUES.has(n.value) && n.decimals === 0 && SCALE_WORD.test(before)))) continue
    // Duraciones del diseño ("12 weeks", "30 days"), salvo que sean un resultado ("mean follow-up 14 months").
    if (n.decimals === 0 && TIME_UNIT.test(after) && !MEAN_BEFORE.test(before)) continue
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

/**
 * ¿`candidate` (con `candidateDecimals` escritos, si es texto) es el número de la afirmación?
 * `signed`: el signo cuenta (correlaciones, medias); sin él, "reduced by 31%" acepta -0.31.
 */
export function valueMatches(n: ClaimNumber, candidate: number, candidateDecimals?: number, opts: { signed?: boolean } = {}): boolean {
  if (n.threshold) return candidate >= 0 && candidate < n.value
  if (n.count) return candidate === n.value
  if (numbersMatch(n, candidate)) return true
  // Diferencias con signo: "reduced by 31%" frente a -0.31.
  if (!opts.signed && n.value > 0 && candidate < 0 && numbersMatch(n, -candidate)) return true
  // La salida está más redondeada que el artículo ("45.28" frente a "45.3").
  if (candidateDecimals !== undefined && candidateDecimals < n.decimals) {
    const r = roundTo(n.value, candidateDecimals)
    if (Math.abs(r - candidate) < 1e-9 || (!opts.signed && Math.abs(r + candidate) < 1e-9)) return true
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
  language?: 'r' | 'python'
}

export type Evidence = {
  source: SourceLocation
  /** Descripción para el detalle del hallazgo (en inglés). */
  label: string
  /** Salida de un script (R o Python), tabla escrita por un script, o estadística de los datos. */
  origin: 'script-output' | 'script-table' | 'data'
  /** Línea del script que produjo la salida. */
  script?: { path: string; line: number; code: string }
}

const P_CONTEXT = /p[-.]?value|Pr\(>|\bp\s*[=<]|\*{1,3}\s*$/i

const languageName = (l: OutputLine) => (l.language === 'python' ? 'Python' : 'R')

function outputEvidence(l: OutputLine): Evidence {
  const evidence: Evidence = {
    source: { type: 'file', path: l.logPath, line: l.line, quote: l.text.trim() },
    label: `${languageName(l)} output of ${l.script}${l.scriptLine ? ` (line ${l.scriptLine})` : ''}`,
    origin: 'script-output',
  }
  if (l.scriptLine && l.scriptCode !== null) evidence.script = { path: l.script, line: l.scriptLine, code: l.scriptCode }
  return evidence
}

/**
 * Números de una línea de salida sin el índice de fila de un data.frame / DataFrame
 * ("2 treatment 24.97667" → solo 24.97667). Un entero inicial solo es índice si hay más números.
 */
export function outputNumbers(text: string): ExtractedNumber[] {
  const numbers = extractNumbers(text)
  if (numbers.length > 1 && /^\s*\d+\s+\S/.test(text) && numbers[0]!.index === text.search(/\S/) && numbers[0]!.decimals === 0) return numbers.slice(1)
  return numbers
}

/** Busca el número en las líneas de salida de los scripts (sin comprobar la cantidad; solo para diagnósticos). */
export function findInOutput(n: ClaimNumber, lines: OutputLine[]): Evidence | null {
  for (const l of lines) {
    if (n.threshold && !P_CONTEXT.test(l.text)) continue
    for (const c of outputNumbers(l.text)) {
      if (valueMatches(n, c.value, c.decimals)) return outputEvidence(l)
    }
  }
  return null
}

export type ResultTable = { table: Table; rawLines?: string[] }

function cellEvidence({ table, rawLines }: ResultTable, row: number, column: string): Evidence {
  const line = table.lines?.[row]
  const source: SourceLocation = { type: 'file', path: table.path, column }
  if (table.sheet !== undefined) source.sheet = table.sheet
  if (line !== undefined) {
    source.line = line
    const raw = rawLines?.[line - 1]
    if (raw !== undefined) source.quote = raw.trim()
  }
  return { source, label: `${table.path}${table.sheet ? ` [${table.sheet}]` : ''}, column "${column}"${line !== undefined ? `, line ${line}` : ''}`, origin: 'script-table' }
}

/**
 * Busca el número en las celdas de tablas generadas por los scripts (CSV de resultados).
 * `accept(etiquetas de la fila, columna)` permite descartar celdas que miden otra cosa.
 */
export function findInOutputTables(n: ClaimNumber, tables: ResultTable[], accept?: (rowLabel: string, column: string) => boolean): Evidence | null {
  for (const t of tables) {
    const { table } = t
    const columns = columnsOf(table)
    for (let r = 0; r < table.rows.length; r++) {
      const rowLabel = accept
        ? columns
            .filter((c) => c.type === 'text')
            .map((c) => String(table.rows[r]![c.index] ?? '').trim())
            .join(' ')
        : ''
      for (const col of columns) {
        if (accept && !accept(rowLabel, col.name)) continue
        const cell = table.rows[r]![col.index]
        const text = typeof cell === 'string' ? cell : cell === null ? '' : String(cell)
        const num = extractNumbers(text)[0]
        const value = typeof cell === 'number' ? cell : num?.value
        if (value === undefined) continue
        if (n.threshold && !/p[._ ]?val|^p$|pr\(/i.test(col.name)) continue
        if (!valueMatches(n, value, typeof cell === 'number' ? undefined : num?.decimals)) continue
        return cellEvidence(t, r, col.name)
      }
    }
  }
  return null
}

export type StatKind = 'rows' | 'count' | 'percent' | 'mean' | 'sd' | 'median' | 'min' | 'max' | 'correlation'

export type StatCandidate = {
  value: number
  path: string
  sheet?: string
  column?: string
  stat: StatKind
  label: string
  /** Estadística de un subgrupo ("group" = "treatment"). */
  group?: { by: string; level: string }
  /** Para recuentos/porcentajes de un nivel: el nivel de `column` ("sex" = "female"). */
  level?: string
  /** Diferencia de medias entre dos niveles (no es una estadística directa de una columna). */
  difference?: true
  /** Niveles comparados en una diferencia (`a` − `b`). */
  contrast?: { by: string; a: string; b: string }
  /** Correlación: segunda variable y método. */
  column2?: string
  method?: 'pearson' | 'spearman'
}

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6))))

/** Máximo de columnas numéricas para calcular todas las correlaciones por pares. */
const MAX_CORRELATION_COLUMNS = 40

/** Estadísticas de un conjunto de datos como lista de candidatos (globales, por grupo y correlaciones). */
export function statCandidates(table: Table): StatCandidate[] {
  const all = datasetStats(table)
  // Los identificadores ("id", "patient_id", enteros únicos 1..n) no tienen estadísticas con sentido.
  const columnData = columnsOf(table)
  const ids = new Set(columnData.filter(isIdColumn).map((c) => c.name))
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
      out.push({ ...base, column: c.name, level: l.value, stat: 'count', value: l.count, label: `count of "${c.name}" = "${l.value}" in ${where} (${l.count})` })
      out.push({ ...base, column: c.name, level: l.value, stat: 'percent', value: l.percent, label: `percent of "${c.name}" = "${l.value}" in ${where} (${fmt(l.percent)}%)` })
    }
  }
  const groups = groupStats(table)
  for (const g of groups) {
    if (ids.has(g.column)) continue
    const group = `"${g.by}" = "${g.level}"`
    let label: string
    let stat: StatKind
    // Filas del grupo = recuento del nivel, que ya está como estadística global de la columna.
    if (g.stat === 'count') continue
    if (g.stat === 'level-count') {
      label = `count of "${g.column}" = "${g.value}" among ${group} in ${where} (${g.result})`
      stat = 'count'
    } else if (g.stat === 'level-percent') {
      label = `percent of "${g.column}" = "${g.value}" among ${group} in ${where} (${fmt(g.result)}%)`
      stat = 'percent'
    } else {
      label = `${g.stat} of "${g.column}" for ${group} in ${where} (${fmt(g.result)})`
      stat = g.stat
    }
    const candidate: StatCandidate = { ...base, column: g.column, stat, value: g.result, label, group: { by: g.by, level: g.level } }
    if (g.value !== undefined) candidate.level = g.value
    out.push(candidate)
  }
  // Diferencias de medias entre niveles de un grupo ("treatment reduced the score by 5.2 points").
  const means = groups.filter((g) => g.stat === 'mean' && !ids.has(g.column))
  for (const a of means) {
    for (const b of means) {
      if (a.by !== b.by || a.column !== b.column || a.level >= b.level) continue
      const diff = a.result - b.result
      const label = `difference in mean "${a.column}" between "${a.by}" = "${a.level}" and "${b.level}" in ${where} (${fmt(diff)})`
      out.push({ ...base, column: a.column, stat: 'mean', value: diff, label, difference: true, contrast: { by: a.by, a: a.level, b: b.level } })
    }
  }
  // Correlaciones (Pearson y Spearman) entre pares de variables numéricas.
  const numeric = columnData.filter((c) => c.type === 'numeric' && !ids.has(c.name))
  if (numeric.length >= 2 && numeric.length <= MAX_CORRELATION_COLUMNS) {
    const complete = new Map(numeric.map((c) => [c.name, c.numbers.every((v) => v !== null)]))
    const rankCache = new Map<string, number[]>()
    const rankOf = (c: ColumnData) => {
      if (!rankCache.has(c.name)) rankCache.set(c.name, ranks(c.numbers as number[]))
      return rankCache.get(c.name)!
    }
    for (let i = 0; i < numeric.length; i++) {
      for (let j = i + 1; j < numeric.length; j++) {
        const a = numeric[i]!
        const b = numeric[j]!
        const { xs, ys } = completePairs(a.numbers, b.numbers)
        const r = pearson(xs, ys)
        if (r === null) continue
        const both = complete.get(a.name) && complete.get(b.name)
        const rho = both ? pearson(rankOf(a), rankOf(b)) : pearson(ranks(xs), ranks(ys))
        const pair = `"${a.name}" and "${b.name}" in ${where}`
        out.push({ ...base, column: a.name, column2: b.name, stat: 'correlation', method: 'pearson', value: r, label: `Pearson correlation between ${pair} (${fmt(r)})` })
        if (rho !== null) out.push({ ...base, column: a.name, column2: b.name, stat: 'correlation', method: 'spearman', value: rho, label: `Spearman correlation between ${pair} (${fmt(rho)})` })
      }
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
  if (/\b(?:median|mediana)\b/.test(before)) return ['median']
  if (/\b(?:mean|average|averaged|media|promedio)\b/.test(before)) return ['mean']
  if (/\b(?:min(?:imum)?|lowest|from)\b/.test(near)) return ['min']
  if (/\b(?:max(?:imum)?|highest|to|up to)\b/.test(near)) return ['max']
  return []
}

/**
 * Estadística que reproduce el número, sin comprobar la cantidad (búsqueda laxa; solo para
 * diagnósticos y pruebas). La verificación usa `assessNumber`, que exige la misma cantidad.
 */
export function findInStats(n: ClaimNumber, candidates: StatCandidate[], preferColumns: string[] = [], hints: StatKind[] = []): Evidence | null {
  if (n.threshold) return null
  const distance = (v: number) => Math.min(Math.abs(v - n.value), Math.abs(-v - n.value), n.percent ? Math.abs(v * 100 - n.value) : Infinity)
  // "25.0" no es un recuento: con decimales solo valen estadísticas continuas.
  const matching = candidates.filter((c) => c.stat !== 'correlation' && valueMatches(n, c.value) && !(n.decimals > 0 && (c.stat === 'count' || c.stat === 'rows')))
  if (matching.length === 0) return null
  const score = (c: StatCandidate) => (c.column && preferColumns.includes(c.column) ? 2 : 0) + (hints.includes(c.stat) ? 1 : 0)
  const best = matching.reduce((a, b) => {
    const d = score(b) - score(a)
    return d > 0 || (d === 0 && distance(b.value) < distance(a.value)) ? b : a
  })
  return statEvidence(best)
}

function statEvidence(c: StatCandidate): Evidence {
  const source: SourceLocation = { type: 'file', path: c.path }
  if (c.sheet !== undefined) source.sheet = c.sheet
  if (c.column !== undefined) source.column = c.column2 ? `${c.column}, ${c.column2}` : c.column
  return { source, label: c.label, origin: 'data' }
}

// --- ¿Afirmación sobre los datos? ---

const DATA_SECTION = /method|material|result|experiment|analys|finding|outcome|data|sample|participant|statistic|evaluation|table|m[ée]todo|resultado|an[áa]lisis|datos|muestra|participante|estad[íi]stic/i

export type ContextVariable = { name: string; description: string | null }

/** Variables descritas en los documentos de contexto (`código`, tablas Markdown "| var | descripción |", listas "- var: ..."). */
export function contextVariables(docs: { text: string }[]): ContextVariable[] {
  const vars = new Map<string, string | null>()
  const add = (name: string, description: string | null) => {
    const n = name.trim()
    if (!/^[A-Za-z][\w.]*$/.test(n) || /^(?:variable|column|name|description|type|unit|units|value|values|columna|nombre|descripci[oó]n|tipo|valor|valores)$/i.test(n)) return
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

const DESCRIPTION_STOPWORDS = new Set(['a', 'an', 'the', 'of', 'in', 'at', 'on', 'for', 'and', 'or', 'to', 'by', 'with', 'per', 'is', 'de', 'del', 'la', 'el', 'en', 'y', 'por', 'los', 'las'])

/**
 * Columnas/variables que menciona el texto: por su nombre ("age", "age_years" → "age years")
 * o por las dos primeras palabras de su descripción en el README ("Symptom score at 12 weeks").
 */
export function mentionedNames(text: string, names: string[], variables: ContextVariable[] = []): string[] {
  const lower = ` ${fold(text).replace(/[^\w%.-]+/g, ' ')} `
  const words = new Set(lower.split(/\s+/).filter(Boolean))
  const hits = new Set<string>()
  for (const name of names) {
    const phrase = identifierPhrase(name)
    if (phrase.length < 3 || /^(?:id|v\d+|x|y)$/.test(phrase)) continue
    if (lower.includes(` ${phrase} `) || lower.includes(` ${name.toLowerCase()} `)) hits.add(name)
  }
  for (const v of variables) {
    if (!v.description) continue
    const key = fold(v.description)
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
  // Lo que se atribuye a otros trabajos no se contrasta con los datos propios aunque nombre una variable.
  if (claim.type === 'background' || (claim.citedReferences?.length ?? 0) > 0) return 'no'
  if (mentions.length > 0) return 'yes'
  if (!hasNumbers) return 'no'
  if (claim.section && DATA_SECTION.test(claim.section)) return 'yes'
  if (claim.type === 'result' || claim.type === 'comparison') return 'unsure'
  return claim.section ? 'no' : 'unsure'
}

// --- Vocabulario: palabras del texto → columnas de los datos ---

/** Minúsculas sin tildes, conservando la longitud (las posiciones siguen valiendo para el texto original). */
export function fold(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const f = text[i]!.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    out += f.length === 1 ? f : f.length === 0 ? ' ' : f[0]
  }
  return out
}

/** Palabras vacías (ES/EN), palabras de estadísticas y genéricas: no identifican una variable. */
const STOPWORDS = new Set(
  (
    'a al an and are as at be by con de del e el en entre es este esta esto for from fue fueron ha han in is la las lo los no not o of on or para pero ' +
    'por que se segun ser si sin sobre son su sus than that the this to tuvo tuvieron un una unas uno unos was were with y u ' +
    'mean means media medias medio medios promedio promedios average averages avg mediana median sd std desviacion estandar tipica standard deviation ' +
    'porcentaje porcentajes percent percentage proporcion proporciones proportion proportions tasa tasas rate rates pct count counts recuento frecuencia frequency ' +
    'numero number total correlacion correlation correlaciones correlations pearson spearman rho min max minimo maximo minimum maximum valor value values ' +
    'global overall general principal resultado binario binary aproximado aproximada approximate variable codificada codificado coded indicador indicator ' +
    'usd eur ficticio ficticia identificador identifier fila row id unidad unidades units unit escala scale puntos points observada observado observed ' +
    'indicaron indico quienes those who which among amongst within cada each tambien also muy very mas more menos less fue was'
  ).split(/\s+/),
)

/** Raíz de una palabra ya normalizada: sin plural en -s y con un máximo de 6 letras. */
function stemOf(word: string): string {
  let w = word
  if (w.length > 4 && w.endsWith('s')) w = w.slice(0, -1)
  return w.length > 6 ? w.slice(0, 6) : w
}

type Token = { stem: string; index: number; end: number }

/** Raíces de las palabras con contenido de un texto, con su posición. */
export function contentTokens(text: string): Token[] {
  const out: Token[] = []
  for (const m of fold(text).matchAll(/[a-z]+/g)) {
    const word = m[0]
    if (word.length < 2 || STOPWORDS.has(word)) continue
    const stem = stemOf(word)
    if (STOPWORDS.has(stem)) continue
    out.push({ stem, index: m.index, end: m.index + word.length })
  }
  return out
}

const stemSet = (text: string) => new Set(contentTokens(text).map((t) => t.stem))

/**
 * Raíces que identifican cada columna: las de su nombre ("hours_per_week" → hour, week) y las de su
 * descripción en el diccionario de datos ("Horas de juego por semana" → hora, juego, semana).
 * Las raíces que comparten 3 o más columnas no identifican ninguna.
 */
function buildLexicon(columns: string[], variables: ContextVariable[]): Map<string, Set<string>> {
  const lexicon = new Map<string, Set<string>>()
  for (const c of columns) {
    const stems = stemSet(identifierPhrase(c))
    const v = variables.find((x) => x.name === c) ?? variables.find((x) => x.name.toLowerCase() === c.toLowerCase())
    if (v?.description) for (const s of stemSet(v.description)) stems.add(s)
    lexicon.set(c, stems)
  }
  const freq = new Map<string, number>()
  for (const stems of lexicon.values()) for (const s of stems) freq.set(s, (freq.get(s) ?? 0) + 1)
  for (const stems of lexicon.values()) for (const s of [...stems]) if ((freq.get(s) ?? 0) >= 3) stems.delete(s)
  return lexicon
}

// --- Regla de evidencia positiva: ¿a qué cantidad se refiere el número? ---
//
// Un número solo se da por contradicho si la afirmación nombra claramente una cantidad que los datos
// o los scripts calculan (misma estadística, misma variable, mismo subgrupo) y el valor calculado
// difiere más allá del redondeo. Ante cualquier ambigüedad no hay cantidad y el número queda sin evaluar.
// Para darlo por verificado basta una descripción parcial, pero el candidato debe ser compatible con todo
// lo que el texto sí dice (estadística, variable y población).

export type QuantityStat = Exclude<StatKind, 'rows'>

export type Quantity = {
  stat: QuantityStat
  /** Variable numérica (media, DE...) o columna categórica (recuento/porcentaje de un nivel). */
  column: string
  /** Nivel de `column` para recuentos y porcentajes ("female"; "1" en variables 0/1). */
  level: string | null
  /** Subgrupo ("group" = "treatment"); null = toda la muestra. */
  group: { by: string; level: string } | null
  /** Correlación: segunda variable y método (null = cualquiera). */
  column2?: string
  method?: 'pearson' | 'spearman' | null
}

export type QuantityContext = {
  /** Columnas numéricas de los datos. */
  numericColumns: string[]
  /** Columnas categóricas con sus niveles. */
  categorical: Map<string, string[]>
  variables: ContextVariable[]
  /** Columnas codificadas 0/1 (su media es una proporción). */
  binary: Set<string>
  /** Raíces de palabras que identifican cada columna (nombre + diccionario de datos). */
  lexicon: Map<string, Set<string>>
}

const MEAN_LIKE = new Set<StatKind>(['mean', 'sd', 'median', 'min', 'max'])

/** Variables numéricas y niveles de las categóricas, a partir de las estadísticas de los datos. */
export function quantityContext(candidates: StatCandidate[], variables: ContextVariable[] = []): QuantityContext {
  const numeric = new Set<string>()
  const categorical = new Map<string, Set<string>>()
  const addLevel = (column: string, level: string) => {
    if (!categorical.has(column)) categorical.set(column, new Set())
    categorical.get(column)!.add(level)
  }
  for (const c of candidates) {
    if (c.difference || !c.column || c.stat === 'correlation') continue
    if (c.level !== undefined) addLevel(c.column, c.level)
    if (c.group) addLevel(c.group.by, c.group.level)
    if (MEAN_LIKE.has(c.stat) && c.level === undefined) numeric.add(c.column)
  }
  const levels = new Map([...categorical].map(([k, v]) => [k, [...v]]))
  const binary = new Set([...levels].filter(([k, v]) => numeric.has(k) && v.length === 2 && v.includes('0') && v.includes('1')).map(([k]) => k))
  const lexicon = buildLexicon([...new Set([...numeric, ...levels.keys()])], variables)
  return { numericColumns: [...numeric], categorical: levels, variables, binary, lexicon }
}

/** Calificativos que indican otra cantidad (ajustada, modelo, anterior...): no se compara con estadísticas simples. */
const QUALIFIERS =
  /\b(?:adjusted|adjusting|controll?ing|estimated|estimates?|predicted|least[- ]squares?|marginal|weighted|geometric|trimmed|imputed|log|logged|baseline|ratio|odds|hazard|risk|effect|coefficient|slope|variance|per[- ]protocol|model\w*|previous(?:ly)?|prior|earlier|et al|ajustad\w*|estimad\w*|predich\w*|ponderad\w*|geom[ée]tric\w*|imputad\w*|basal|raz[óo]n|riesgo\w*|efecto\w*|coeficiente\w*|pendiente\w*|varianza|modelo\w*|previo\w*|anterior\w*|R2|R²)\b/i
/** Diferencias o cambios: solo se comparan con diferencias calculadas. */
const DIFFERENCE =
  /\b(?:difference|differ\w*|change[sd]?|reduc\w*|increas\w*|decreas\w*|improv\w*|gap|diferencia\w*|cambi\w*|redu[cj]\w*|aument\w*|disminu\w*|mejor[oó]|mejora\w*|brecha)/i
/** Comparativos: el número es una diferencia si los sigue ("5.2 points higher") o va tras "higher by". */
const COMPARATIVE = /\b(?:higher|lower|greater|fewer|more|less|larger|smaller|mayor(?:es)?|menor(?:es)?|m[aá]s|menos|superior(?:es)?|inferior(?:es)?)(?![\p{L}])/iu
const COMPARATIVE_BY = /\b(?:higher|lower|greater|more|less|larger|smaller)\s+by\s*$/i
const CORRELATION_WORDS = /\b(?:correlat\w*|correlaci[oó]n\w*|correlacionad\w*|pearson|spearman|rho)\b|ρ|\br\s*[=:]\s*$/i
const PERCENT_WORDS = /\b(?:percent\w*|proportion\w*|rate|share|porcentaje\w*|proporci[oó]n\w*|tasa)\b/i
/** Palabras que indican un subgrupo sin decir cuál (si no se reconoce un nivel de los datos, no hay cantidad). */
const SUBGROUP =
  /\b(?:groups?|arms?|subgroups?|cohorts?|among|treated|untreated|exposed|unexposed|women|men|boys|girls|subsets?|strat(?:um|a)|sites?|regions?|conditions?|those (?:with|who|in)|grupos?|subgrupos?|brazos?|cohortes?|quienes|los que|las que|aquell[oa]s|tratad[oa]s|expuest[oa]s|mujeres|hombres|niñ[oa]s|estratos?|regiones?|condiciones?)\b/i
/** El número se refiere a toda la muestra aunque otras partes de la frase hablen de subgrupos. */
const WHOLE_SAMPLE = /\b(?:overall|whole sample|full sample|all participants|in total|global(?:mente)?|en total|en conjunto|toda la muestra|todos los participantes)\b/i

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** ¿Se puede nombrar el nivel en un texto? Solo palabras de ≥3 letras ("treatment", "Acción"; no "A" ni "1"). */
const mentionable = (level: string) => /^\p{L}[\p{L} ._-]{2,}$/u.test(level)

const levelPattern = (level: string) => `${escapeRegex(level)}(?:s|es)?`

type LevelMention = { column: string; level: string; index: number; end: number; start?: number }

function levelMentions(text: string, qc: QuantityContext): LevelMention[] {
  const out: LevelMention[] = []
  for (const [column, levels] of qc.categorical) {
    for (const level of levels) {
      if (!mentionable(level)) continue
      for (const m of text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_-])${levelPattern(level)}(?![\\p{L}\\p{N}_-])`, 'giu'))) {
        out.push({ column, level, index: m.index, end: m.index + m[0].length })
      }
    }
  }
  return out.sort((a, b) => a.index - b.index)
}

const GROUP_BEFORE =
  /\b(?:in|among|for|within|of|vs\.?|versus|than|en|entre|para|de|del|frente a|que)\s+(?:the\s+|all\s+|those\s+in\s+(?:the\s+)?|el\s+|la\s+|los\s+|las\s+|quienes\s+(?:prefieren|preferían|eligieron|juegan(?:\s+(?:a|en))?)\s+)?(?:[\p{L}-]+\s+){0,2}$/iu
const GROUP_AFTER =
  /^[\s-]*(?:group|arm|condition|cohort|sample|patients|participants|subjects|individuals|plots|sites|animals|mice|women|men|players|users|grupo|brazo|condici[oó]n|cohorte|muestra|pacientes|participantes|sujetos|individuos|jugador(?:es|as)|usuari[oa]s)(?![\p{L}\p{N}])/iu

/** Nivel usado como subgrupo: "in the treatment group", "among controls", "en el grupo Aventura", "female participants". */
function isGroupConstruction(text: string, m: LevelMention): boolean {
  const before = text.slice(Math.max(0, m.index - 40), m.index)
  const after = text.slice(m.end, m.end + 30)
  return GROUP_BEFORE.test(before) || GROUP_AFTER.test(after)
}

const GROUP_LEAD_AT = new RegExp(`^${GROUP_BEFORE.source}`, 'iu')

/** Inicio de la introducción más cercana del subgrupo ("in the " de "outcome in the treatment group"). */
function groupLeadStart(text: string, index: number): number {
  const from = Math.max(0, index - 40)
  const before = text.slice(from, index)
  for (let i = before.length - 1; i >= 0; i--) {
    if (i > 0 && /[\p{L}\p{N}]/u.test(before[i - 1]!)) continue
    if (GROUP_LEAD_AT.test(before.slice(i))) return from + i
  }
  return index
}

/** Introducción de un subgrupo antes de una variable 0/1: "entre quienes indicaron jugar en multijugador", "among multiplayer". */
const CODED_GROUP_LEAD =
  /(?:\b(?:entre|among|amongst|within|in|en|para|for)\s+(?:(?:the|los|las|el|la)\s+)?(?:(?:quienes|those|aquell[oa]s|participants?|participantes|jugador(?:es|as)|players?|usuari[oa]s|users?|personas|people|encuestad[oa]s|respondents?)\b[^.;,]{0,40}?)?)$/iu
const NEGATION = /\b(?:no|not|non|sin|without|never|nunca|did not|do not|didn't|don't)\b/i
/** "62.3% entre quienes no", "and 40% among those who did not", "el resto", "the rest". */
const NEGATED_GROUP =
  /^\s*(?:(?:entre|en|para|among|for|in)\s+(?:quienes|los que|las que|aquell[oa]s que|those who|those that|(?:participants|people|players|users) who)\s+(?:no|not|did not|do not|didn't|don't|were not|was not)\b|(?:en|entre|in|among|for)?\s*(?:el resto|los dem[aá]s|las dem[aá]s|the rest|the others|the remaining\b[^.;,]*))\s*$/i

const SENTENCE_BREAK = /;|\.\s|\n/g
const AFTER_BREAK =
  /[;()[\]]|[.,:](?:\s|$)|\s(?:y|e|o|u|and|or|but|pero|while|whereas|mientras|vs\.?|versus|frente|compared|comparad[oa]|than|que|respectively|respectivamente)(?=\s)/i
const CONNECTOR = /\b(?:and|y|e|or|o|vs\.?|versus|compared (?:with|to)|frente a|comparad[oa] con|while|whereas|mientras(?: que)?|than|que)\b/i

function sentenceStart(text: string, index: number): number {
  const head = text.slice(0, index)
  const m = [...head.matchAll(SENTENCE_BREAK)].at(-1)
  return m ? m.index + m[0].length : 0
}

/** Fin del contexto que sigue al número (sus unidades: "11.3 horas semanales"), hasta una conjunción o signo. */
function afterEnd(text: string, n: ClaimNumber, numbers: ClaimNumber[]): number {
  const from = n.index + n.raw.length
  const next = numbers.find((x) => x.index > n.index)
  const limit = Math.min(next ? next.index : text.length, from + 80)
  const tail = text.slice(from, limit)
  const cut = tail.search(AFTER_BREAK)
  return cut >= 0 ? from + cut : limit
}

type Segment = {
  start: number
  end: number
  before: string
  after: string
  prev: ClaimNumber | undefined
  /** Unido al número anterior por una conjunción ("30.1 ... and 25.0"), sin ';' ni punto en medio. */
  joined: boolean
  /** Unido al anterior por conjunción o paréntesis ("45.9 years (SD 9.7)"). */
  connected: boolean
}

function segmentOf(text: string, n: ClaimNumber, numbers: ClaimNumber[]): Segment {
  const prev = numbers.filter((x) => x.index < n.index).at(-1)
  const sentence = sentenceStart(text, n.index)
  let start = sentence
  if (prev && prev.index >= sentence) start = Math.max(start, afterEnd(text, prev, numbers))
  const end = afterEnd(text, n, numbers)
  let joined = false
  let connected = false
  if (prev && prev.index >= sentence) {
    const between = text.slice(prev.index + prev.raw.length, n.index)
    if (between.length <= 60 && !/;|\.\s/.test(between)) {
      joined = CONNECTOR.test(between)
      connected = joined || /[(,]/.test(between)
    }
  }
  return { start, end, before: text.slice(start, n.index), after: text.slice(n.index + n.raw.length, end), prev, joined, connected }
}

/** Estadística que nombra el texto para este número; null si no lo dice claramente. */
export function quantityStat(text: string, n: ClaimNumber, numbers: ClaimNumber[]): QuantityStat | null {
  if (n.threshold) return null
  const seg = segmentOf(text, n, numbers)
  const sentence = text.slice(sentenceStart(text, n.index), n.index)
  if (n.percent) return 'percent'
  const near = text.slice(Math.max(0, n.index - 14), n.index)
  if (/\b(?:sd|s\.d\.|standard deviation|desviaci[oó]n (?:est[aá]ndar|t[ií]pica))\b[\s=:,]*$|±\s*$/i.test(near) || /\bDE\b[\s=:,]*$/.test(near)) return 'sd'
  if (n.count) return 'count'
  if (CORRELATION_WORDS.test(seg.before)) return 'correlation'
  const clause = seg.before.toLowerCase()
  if (/\b(?:median|mediana)\b/.test(clause)) return 'median'
  if (/\b(?:mean|average|averaged|media|promedio|medio)\b/.test(clause)) return 'mean'
  if (/\b(?:minimum|lowest|m[ií]nimo)\b/.test(clause)) return 'min'
  if (/\b(?:maximum|highest|m[áa]ximo)\b/.test(clause)) return 'max'
  if (PERCENT_WORDS.test(clause)) return 'percent'
  if (CORRELATION_WORDS.test(sentence)) return 'correlation'
  // "30.1 in the control group and 25.0 in the treatment group": hereda la estadística del número anterior.
  if (seg.prev && seg.joined) {
    const s = quantityStat(text, seg.prev, numbers)
    if (s === 'mean' || s === 'median' || s === 'percent' || s === 'correlation') return s
  }
  return null
}

/** Lo que el texto dice del número: estadística, variable(s), nivel, población y calificativos. */
export type NumberDescriptor = {
  stat: QuantityStat | null
  method: 'pearson' | 'spearman' | null
  /** Variables medidas (dos para una correlación). Varias = ambiguo. */
  columns: string[]
  /** Nivel de la variable para recuentos/porcentajes ("female"; "1" en variables 0/1). */
  level: string | null
  /** Población: subgrupo nombrado; null = toda la muestra. */
  group: { by: string; level: string } | null
  /** Habla de un subgrupo que no se reconoce (o de una tabla cruzada): no se compara con los datos. */
  groupUnclear: boolean
  difference: boolean
  qualified: boolean
  /** Raíces de las palabras junto al número (para comparar con etiquetas de salidas). */
  words: Set<string>
  /** Texto de la afirmación (para niveles comparados en diferencias). */
  text: string
}

type ColumnMention = { column: string; stem: string; index: number; end: number }

function columnMentionsIn(text: string, qc: QuantityContext): ColumnMention[] {
  const out: ColumnMention[] = []
  for (const t of contentTokens(text)) {
    for (const [column, stems] of qc.lexicon) if (stems.has(t.stem)) out.push({ column, stem: t.stem, index: t.index, end: t.end })
  }
  return out
}

/** Columnas por número de raíces distintas mencionadas (y, a igualdad, la mencionada más tarde). */
function rankColumns(mentions: ColumnMention[]): { column: string; score: number; last: number }[] {
  const by = new Map<string, { stems: Set<string>; last: number }>()
  for (const m of mentions) {
    const e = by.get(m.column) ?? { stems: new Set<string>(), last: -1 }
    e.stems.add(m.stem)
    e.last = Math.max(e.last, m.index)
    by.set(m.column, e)
  }
  return [...by]
    .map(([column, e]) => ({ column, score: e.stems.size, last: e.last }))
    .sort((a, b) => b.score - a.score || b.last - a.last)
}

/** ¿El texto (etiqueta, cabecera o código) nombra la columna, por su nombre o por su vocabulario? */
export function mentionsColumn(text: string, column: string, qc: QuantityContext): boolean {
  if (wordIn(text, column)) return true
  const stems = qc.lexicon.get(column)
  if (!stems || stems.size === 0) return false
  return contentTokens(text).some((t) => stems.has(t.stem))
}

type Population = { by: string; level: string; start: number; index: number; end: number }

/** Subgrupos que nombra el texto: niveles con nombre ("in the treatment group") y variables 0/1 ("entre quienes juegan en multijugador"). */
function populationMentions(text: string, qc: QuantityContext): Population[] {
  const out: Population[] = []
  for (const m of levelMentions(text, qc)) {
    if (isGroupConstruction(text, m)) out.push({ by: m.column, level: m.level, start: groupLeadStart(text, m.index), index: m.index, end: m.end })
  }
  const seen = new Set<string>()
  for (const m of columnMentionsIn(text, qc)) {
    if (!qc.binary.has(m.column)) continue
    const windowStart = Math.max(sentenceStart(text, m.index), m.index - 60)
    const lead = CODED_GROUP_LEAD.exec(text.slice(windowStart, m.index))
    if (!lead || lead[0].trim() === '') continue
    const key = `${m.column}@${windowStart + lead.index}`
    if (seen.has(key)) continue
    seen.add(key)
    const level = NEGATION.test(lead[0]) ? '0' : '1'
    out.push({ by: m.column, level, start: windowStart + lead.index, index: m.index, end: m.end })
  }
  return out.sort((a, b) => a.index - b.index)
}

const otherLevel = (qc: QuantityContext, by: string, level: string) => {
  const levels = qc.categorical.get(by) ?? []
  return levels.length === 2 ? (levels.find((l) => l !== level) ?? null) : null
}

/** Describe la cantidad a la que se refiere el número `n` de `text`. */
export function describeNumber(text: string, n: ClaimNumber, numbers: ClaimNumber[], qc: QuantityContext): NumberDescriptor {
  const seg = segmentOf(text, n, numbers)
  const local = `${seg.before} ${seg.after}`
  const stat = quantityStat(text, n, numbers)
  const d: NumberDescriptor = {
    stat,
    method: null,
    columns: [],
    level: null,
    group: null,
    groupUnclear: false,
    difference: DIFFERENCE.test(local) || COMPARATIVE.test(seg.after) || COMPARATIVE_BY.test(seg.before),
    qualified: QUALIFIERS.test(local),
    words: stemSet(local),
    text,
  }
  const prevDescriptor = () => (seg.prev ? describeNumber(text, seg.prev, numbers, qc) : null)
  const pops = populationMentions(text, qc)
  const inSeg = (i: number) => i >= seg.start && i < seg.end
  const insidePop = (i: number) => pops.some((p) => i >= p.start && i < p.end)

  // Población: subgrupos dentro del propio tramo; si no, "quienes no" / heredado del número anterior.
  const own = pops.filter((p) => inSeg(p.index))
  if (own.length > 0) {
    const distinct = new Set(own.map((p) => `${p.by}\u0000${p.level.toLowerCase()}`))
    const chosen = distinct.size === 1 ? own[0]! : (own.find((p) => p.index >= n.index) ?? own.filter((p) => p.index < n.index).at(-1)!)
    d.group = { by: chosen.by, level: chosen.level }
  } else if (NEGATED_GROUP.test(seg.after) && seg.prev) {
    const prev = prevDescriptor()
    const flipped = prev?.group ? otherLevel(qc, prev.group.by, prev.group.level) : null
    if (prev?.group && flipped !== null) d.group = { by: prev.group.by, level: flipped }
    else d.groupUnclear = true
  } else if (seg.connected && seg.prev) {
    d.group = prevDescriptor()?.group ?? null
  }

  if (stat === 'correlation') {
    const sentence = sentenceStart(text, n.index)
    const ranked = rankColumns(columnMentionsIn(text, qc).filter((m) => m.index >= sentence && m.index < seg.end && !insidePop(m.index)))
    if (ranked.length >= 2 && (ranked.length === 2 || ranked[2]!.score < ranked[1]!.score)) d.columns = [ranked[0]!.column, ranked[1]!.column]
    const methodText = text.slice(sentence, seg.end)
    d.method = /spearman|\brho\b|ρ/i.test(methodText) ? 'spearman' : /pearson/i.test(methodText) ? 'pearson' : null
    if (d.columns.length === 0 && seg.prev && seg.joined) {
      const prev = prevDescriptor()
      if (prev?.stat === 'correlation') {
        d.columns = prev.columns
        d.method = prev.method
      }
    }
    // "correlación entre A y B": el "entre" no es un subgrupo.
    if (!d.group && !d.groupUnclear && own.length === 0 && pops.length > 0 && !WHOLE_SAMPLE.test(local)) d.groupUnclear = true
    return d
  }

  // Recuentos y porcentajes de un nivel con nombre pegado al número ("53.3% were female", "control (n = 60)").
  const levels = levelMentions(text, qc)
  if (stat === 'percent' || stat === 'count') {
    const after = text.slice(n.index + n.raw.length, n.index + n.raw.length + 50)
    const before = text.slice(Math.max(0, n.index - 40), n.index)
    const adjacent = levels.filter((m) => {
      const lv = levelPattern(m.level)
      return (
        new RegExp(
          `^\\s*%?\\s*\\)?\\s*(?:(?:of|de)\\s+(?:the\\s+|l[oa]s\\s+)?(?:\\p{L}+\\s+){0,2}?)?(?:(?:were|was|are|is|eran|era|fueron|fue|son|es|prefer[ií]an|prefer[ií]a|eligieron|eligi[oó])\\s+)?${lv}(?![\\p{L}\\p{N}_-])`,
          'iu',
        ).test(after) || new RegExp(`(?<![\\p{L}\\p{N}_-])${lv}\\s*(?:\\(|:|=|,)?\\s*(?:n\\s*=\\s*)?$`, 'iu').test(before)
      )
    })
    const targets = [...new Map(adjacent.map((m) => [`${m.column}\u0000${m.level.toLowerCase()}`, m])).values()]
    if (targets.length === 1) {
      const t = targets[0]!
      d.columns = [t.column]
      d.level = t.level
      d.group = null
      // Niveles de otra variable en el mismo tramo (tabla cruzada) o un subgrupo sin nombre: ambiguo.
      const segText = text.slice(seg.start, seg.end)
      if (levels.some((m) => m.column !== t.column && inSeg(m.index))) d.groupUnclear = true
      let rest = segText
      for (const m of [...levels].filter((x) => inSeg(x.index)).reverse()) rest = `${rest.slice(0, m.index - seg.start)} ${rest.slice(m.end - seg.start)}`
      if (SUBGROUP.test(rest)) d.groupUnclear = true
      return d
    }
    if (targets.length > 1) {
      d.groupUnclear = true
      return d
    }
  }

  // Variable medida: menciones en el tramo del número que no forman parte de un subgrupo.
  const mentions = columnMentionsIn(text, qc).filter((m) => inSeg(m.index) && !insidePop(m.index) && m.column !== d.group?.by)
  const units = rankColumns(mentions.filter((m) => m.index >= n.index))
  const ranked = units.length > 0 ? units : rankColumns(mentions)
  if (ranked.length > 0) {
    // Empate entre variables: ambiguo (varias columnas → sin cantidad ni evidencia).
    d.columns = ranked.filter((r) => r.score === ranked[0]!.score).map((r) => r.column)
  } else if (seg.connected && seg.prev && stat !== 'count') {
    const prev = prevDescriptor()
    if (prev && prev.stat !== 'correlation') {
      d.columns = prev.columns
      d.level = prev.level
    }
  }

  if (stat === 'percent' && d.columns.length === 1 && qc.binary.has(d.columns[0]!) && d.level === null) {
    // Porcentaje de una variable 0/1 ("proporción de satisfacción 65.0%"): el nivel 1, o el 0 si va negada.
    const m = mentions.find((x) => x.column === d.columns[0])
    const negated = m ? /\b(?:no|not|non|un)\s*-?\s*$/i.test(text.slice(Math.max(seg.start, m.index - 12), m.index)) : false
    d.level = negated ? '0' : '1'
  } else if ((stat === 'percent' || stat === 'count') && d.columns.length === 0 && d.group && qc.binary.has(d.group.by)) {
    // "52.5% jugaba en multijugador": porcentaje (o recuento) del propio nivel en toda la muestra.
    d.columns = [d.group.by]
    d.level = d.group.level
    d.group = null
  }

  // Sin subgrupo propio: si la frase habla de subgrupos (de otros números o sin nombre), no se sabe la población.
  if (!d.group && !WHOLE_SAMPLE.test(local)) {
    let masked = text
    for (const p of pops) masked = `${masked.slice(0, p.start)}${' '.repeat(p.end - p.start)}${masked.slice(p.end)}`
    const segMasked = masked.slice(seg.start, seg.end)
    if (SUBGROUP.test(segMasked)) d.groupUnclear = true
    else if (!seg.connected && pops.some((p) => !inSeg(p.index)) && stat !== 'count') d.groupUnclear = true
    else if (!seg.connected && SUBGROUP.test(masked) && stat !== 'count') d.groupUnclear = true
  }
  return d
}

/** Cantidad completa (para poder contradecir); null si falta algo o es ambigua. */
export function quantityOf(d: NumberDescriptor, qc: QuantityContext): Quantity | null {
  if (!d.stat || d.qualified || d.difference || d.groupUnclear) return null
  if (d.stat === 'correlation') {
    if (d.columns.length !== 2 || d.group) return null
    const q: Quantity = { stat: 'correlation', column: d.columns[0]!, column2: d.columns[1]!, level: null, group: null }
    if (d.method) q.method = d.method
    return q
  }
  if (d.columns.length !== 1) return null
  const column = d.columns[0]!
  if (d.stat === 'count' || d.stat === 'percent') {
    if (d.level === null) return null
    // Tabla cruzada de niveles con nombre (porcentaje de "female" en "treatment"): denominador ambiguo.
    if (d.group && !qc.binary.has(column)) return null
    return { stat: d.stat, column, level: d.level, group: d.group }
  }
  if (!qc.numericColumns.includes(column)) return null
  return { stat: d.stat, column, level: null, group: d.group }
}

/**
 * Cantidad a la que se refiere el número `n` de `text` (null si no está clara):
 * - recuento/porcentaje de un nivel pegado al número ("53.3% were female", "control (n = 60)"),
 *   o porcentaje de una variable 0/1 ("la proporción de satisfacción fue 65.0%");
 * - media/DE/mediana/mín/máx de una variable mencionada, de toda la muestra o de un subgrupo
 *   nombrado como tal ("in the treatment group", "entre quienes juegan en multijugador");
 * - correlación entre dos variables mencionadas.
 */
export function describeQuantity(text: string, n: ClaimNumber, numbers: ClaimNumber[], qc: QuantityContext): Quantity | null {
  return quantityOf(describeNumber(text, n, numbers, qc), qc)
}

const sameText = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase()
const sameFolded = (a: string, b: string) => fold(a).trim() === fold(b).trim()

/** Estadísticas de los datos que miden exactamente esa cantidad. */
export function comparableStats(q: Quantity, candidates: StatCandidate[]): StatCandidate[] {
  if (q.stat === 'correlation') {
    return candidates.filter(
      (c) =>
        c.stat === 'correlation' &&
        !q.group &&
        ((sameText(c.column, q.column) && sameText(c.column2, q.column2)) || (sameText(c.column, q.column2) && sameText(c.column2, q.column))) &&
        (!q.method || c.method === q.method),
    )
  }
  return candidates.filter(
    (c) =>
      !c.difference &&
      c.stat === q.stat &&
      sameText(c.column, q.column) &&
      sameText(c.level ?? null, q.level) &&
      (q.group ? c.group !== undefined && sameText(c.group.by, q.group.by) && sameText(c.group.level, q.group.level) : c.group === undefined),
  )
}

/** Palabras completas con límites Unicode ("\b" de JS trata "ó" como separador: "Satisfacción" acabaría en la palabra "n"). */
const words = (alternatives: string, extra = '') =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])${extra ? `|${extra}` : ''}`, 'iu')

const STAT_WORDS: Record<QuantityStat, RegExp> = {
  mean: words('mean|means|average|avg|media|medias|promedio|promedios'),
  sd: words('sd|std|stdev|standard deviation|desviaci[oó]n (?:est[aá]ndar|t[ií]pica)'),
  median: words('median|mediana'),
  percent: words(
    'percent\\p{L}*|pct|proportions?|rates?|share|porcentajes?|proporci[oó]n|proporciones|tasas?',
    '%|prop\\.table|normalize\\s*=\\s*True|\\*\\s*100(?![\\p{N}])',
  ),
  count: words('n|count|counts|nrow|length|len|size|table|value_counts|frequency|freq|recuento|frecuencia|n[uú]mero|registros|observaciones|participantes'),
  min: words('min|minimum|m[ií]nimo'),
  max: words('max|maximum|m[áa]ximo'),
  correlation: words('cor|corr|correlation|correlations|correlaci[oó]n|correlaciones|pearson|spearman|rho|cor\\.test|corrcoef', 'ρ'),
}

/** Estadísticas que nombra un texto (código o etiqueta). Un porcentaje no cuenta además como recuento. */
export function statsNamed(text: string): QuantityStat[] {
  const t = text.replace(/[_.]/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2')
  const found = (Object.keys(STAT_WORDS) as QuantityStat[]).filter((s) => STAT_WORDS[s].test(t) || ((s === 'percent' || s === 'correlation') && STAT_WORDS[s].test(text)))
  if (/\bDE\b/.test(text) && !found.includes('sd')) found.push('sd')
  return found.includes('percent') ? found.filter((s) => s !== 'count') : found
}

const wordIn = (text: string, word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(word)}(?![\\p{L}\\p{N}])`, 'iu').test(text)
const GROUPING_CODE = /groupby|group_by|aggregate|tapply|\bby\s*=|\bby\(|split\(|pivot|crosstab|xtabs|table\([^)]*,/i

export type Comparable = {
  value: number
  /** Número tal como se imprimió (salidas y tablas). */
  raw?: string
  decimals?: number
  evidence: Evidence
}

/** ¿Una estadística nombrada en una salida mide lo que pide la cantidad? La media de una 0/1 es una proporción. */
function statFits(named: QuantityStat, wanted: QuantityStat, columns: string[], level: string | null, qc: QuantityContext): boolean {
  if (named === wanted) return true
  return wanted === 'percent' && named === 'mean' && columns.length === 1 && qc.binary.has(columns[0]!) && (level ?? '1') === '1'
}

type Target = {
  stat: QuantityStat | null
  columns: string[]
  level: string | null
  group: { by: string; level: string } | null
  method?: 'pearson' | 'spearman' | null
}

const targetOf = (q: Quantity): Target => ({
  stat: q.stat,
  columns: q.column2 ? [q.column, q.column2] : [q.column],
  level: q.level,
  group: q.group,
  method: q.method ?? null,
})

/** ¿La etiqueta nombra el nivel? Los niveles con nombre se buscan como palabra; los códigos ("1") junto a su variable. */
function levelNamed(label: string, code: string, column: string, level: string, qc: QuantityContext): boolean {
  if (mentionable(level)) return wordIn(label, level)
  return (mentionsColumn(label, column, qc) || wordIn(code, column)) && (wordIn(label, level) || new RegExp(`${escapeRegex(column)}\\s*={1,2}\\s*${escapeRegex(level)}\\b`).test(code))
}

/** ¿Las etiquetas (texto de una línea o fila) identifican el subgrupo/nivel de la cantidad y ningún otro? */
function labelsFit(t: Target, label: string, qc: QuantityContext, code = ''): boolean {
  if (t.group) {
    const g = t.group
    if (!levelNamed(label, code, g.by, g.level, qc)) return false
    return !(qc.categorical.get(g.by) ?? []).some((l) => !sameText(l, g.level) && mentionable(l) && wordIn(label, l))
  }
  if (t.level && t.stat !== 'percent' && t.stat !== 'count') return false
  if (t.level && mentionable(t.level)) {
    if (!wordIn(label, t.level)) return false
    return !(qc.categorical.get(t.columns[0]!) ?? []).some((l) => !sameText(l, t.level) && mentionable(l) && wordIn(label, l))
  }
  // Cantidad de toda la muestra: la etiqueta no debe nombrar ningún nivel.
  return ![...qc.categorical.values()].some((levels) => levels.some((l) => mentionable(l) && wordIn(label, l)))
}

/** ¿La línea de salida mide lo mismo que pide `t`? `strict`: una sola estadística nombrada y un solo número. */
function lineFits(t: Target, l: OutputLine, qc: QuantityContext, strict: boolean, words?: Set<string>): boolean {
  const code = l.scriptCode ?? ''
  const lineStats = statsNamed(l.text)
  const stats = lineStats.length > 0 ? lineStats : statsNamed(code)
  if (t.stat) {
    if (strict ? stats.length !== 1 || !statFits(stats[0]!, t.stat, t.columns, t.level, qc) : !stats.some((s) => statFits(s, t.stat!, t.columns, t.level, qc))) return false
  }
  const both = `${l.text}\n${code}`
  if (t.columns.length > 0) {
    // Para un nivel con nombre basta la variable en el código ("female: 52" impreso por value_counts de sex).
    const named = (c: string) => mentionsColumn(both, c, qc) || (t.level !== null && mentionable(t.level) && wordIn(l.text, t.level) && wordIn(code, c))
    if (!t.columns.every(named)) return false
  } else if (t.stat !== 'count') {
    // Sin variable reconocida: la etiqueta debe compartir alguna palabra con la afirmación.
    if (!words || ![...stemSet(l.text)].some((s) => words.has(s))) return false
  }
  if (!labelsFit(t, l.text, qc, code)) return false
  if (!t.group && !(t.level && mentionable(t.level)) && GROUPING_CODE.test(code)) return false
  return true
}

/**
 * Líneas de salida de los scripts que dan esa cantidad: la línea (o, si no lo dice, la sentencia que
 * la imprimió) nombra la misma estadística y ninguna otra, la variable aparece en la línea o en el
 * código, las etiquetas identifican el mismo subgrupo, y la línea tiene un único valor.
 */
export function comparableOutputLines(q: Quantity, lines: OutputLine[], qc: QuantityContext): Comparable[] {
  const t = targetOf(q)
  const out: Comparable[] = []
  for (const l of lines) {
    if (!lineFits(t, l, qc, true)) continue
    const numbers = outputNumbers(l.text)
    if (numbers.length !== 1) continue
    const v = numbers[0]!
    if (q.stat === 'count' && (v.decimals > 0 || v.percent)) continue
    out.push({ value: v.value, raw: v.raw, decimals: v.decimals, evidence: outputEvidence(l) })
  }
  return out
}

/** Celdas de tablas escritas por los scripts que miden lo que pide `t` (columna "mean_outcome", fila "treatment"). */
function tableCells(t: Target, tables: ResultTable[], qc: QuantityContext): Comparable[][] {
  const out: Comparable[][] = []
  for (const rt of tables) {
    const { table } = rt
    const columns = columnsOf(table)
    const file = (table.path.split('/').at(-1) ?? table.path).replace(/\.[^.]+$/, '').replace(/[_.]/g, ' ')
    const statColumns = columns.filter((c) => {
      if (c.type !== 'numeric') return false
      const s = statsNamed(c.name)
      return t.stat ? s.length === 1 && statFits(s[0]!, t.stat, t.columns, t.level, qc) : s.length <= 1
    })
    if (statColumns.length === 0) continue
    const hits: Comparable[] = []
    for (let r = 0; r < table.rows.length; r++) {
      const row = table.rows[r]!
      const texts = columns.filter((c) => c.type === 'text').map((c) => String(row[c.index] ?? '').trim())
      const label = texts.join(' ')
      if (!labelsFit(t, label, qc)) continue
      if (!t.group && !(t.level && mentionable(t.level)) && table.rows.length !== 1) continue
      for (const c of statColumns) {
        if (t.columns.length === 0) continue
        // La variable: en la cabecera ("mean_outcome"), en una celda de la fila (formato largo), en el nombre del
        // archivo, o es la columna de la fila ("favorite_genre" = "Acción" para el recuento de ese nivel).
        const header = c.name.replace(/[_.]/g, ' ')
        const variableOk = t.columns.every((v) => {
          if (mentionsColumn(header, v, qc) || texts.some((x) => sameText(x, v)) || mentionsColumn(file, v, qc)) return true
          const own = columns.find((x) => sameText(x.name, v))
          return t.level !== null && own !== undefined && sameFolded(String(row[own.index] ?? ''), t.level)
        })
        if (!variableOk) continue
        // Una cabecera de otra variable ("mean_hours" para la valoración) no vale.
        if (!t.stat && !t.columns.some((v) => mentionsColumn(header, v, qc))) continue
        const cell = row[c.index]
        const value = c.numbers[r]
        if (value === null || value === undefined) continue
        const raw = typeof cell === 'string' ? cell.trim() : String(cell)
        const decimals = typeof cell === 'string' ? (extractNumbers(cell)[0]?.decimals ?? 0) : undefined
        hits.push({ value, raw, ...(decimals !== undefined ? { decimals } : {}), evidence: cellEvidence(rt, r, c.name) })
      }
    }
    out.push(hits)
  }
  return out
}

/** Celdas de tablas escritas por los scripts (p. ej. columna "mean_outcome", fila "treatment"). */
export function comparableTableCells(q: Quantity, tables: ResultTable[], qc: QuantityContext): Comparable[] {
  const out: Comparable[] = []
  for (const hits of tableCells(targetOf(q), tables, qc)) {
    // Varias filas o columnas con valores distintos para la misma cantidad: ambiguo.
    if (hits.length > 0 && new Set(hits.map((h) => h.value)).size === 1) out.push(hits[0]!)
  }
  return out
}

export type NumberAssessment =
  | { status: 'reproduced'; evidence: Evidence; quantity: Quantity | null }
  | { status: 'contradicted'; quantity: Quantity | null; computed: Comparable[]; description?: string }
  | { status: 'not_found'; quantity: Quantity | null }

export type MatchInputs = {
  outputLines: OutputLine[]
  resultTables: ResultTable[]
  stats: StatCandidate[]
  /** Variables mencionadas en la afirmación (informativo). */
  mentions: string[]
  quantities: QuantityContext
  /** false para afirmaciones de fondo o citadas: no se buscan contradicciones. */
  allowContradiction: boolean
}

function statComparable(c: StatCandidate): Comparable {
  return { value: c.value, raw: fmt(c.value), evidence: statEvidence(c) }
}

/** ¿El valor calculado es el número reportado? Un porcentaje sin "%" ("proporción 0.65") se compara también en escala 0–100. */
function quantityMatches(n: ClaimNumber, stat: QuantityStat | null, c: { value: number; decimals?: number }, signed: boolean): boolean {
  if (valueMatches(n, c.value, c.decimals, { signed })) return true
  if (stat === 'percent' && !n.percent && Math.abs(n.value) <= 1) {
    const asPercent: ClaimNumber = { ...n, value: n.value * 100, decimals: Math.max(0, n.decimals - 2), percent: true }
    return valueMatches(asPercent, c.value, c.decimals, { signed })
  }
  return false
}

/** ¿La estadística de los datos es compatible con lo que dice el texto (descripción parcial)? */
function statCandidateFits(c: StatCandidate, d: NumberDescriptor, n: ClaimNumber, qc: QuantityContext): boolean {
  if (d.groupUnclear) return false
  if (c.stat === 'correlation' || d.stat === 'correlation') return false // solo con la cantidad completa
  if (d.difference !== Boolean(c.difference)) return false
  if (c.difference) {
    if (!c.contrast || !c.column || !d.columns.includes(c.column) || (d.stat !== null && d.stat !== 'mean')) return false
    // Los dos niveles comparados deben aparecer en la afirmación (o la variable, si solo tiene dos niveles).
    const levels = qc.categorical.get(c.contrast.by) ?? []
    const named = [c.contrast.a, c.contrast.b].every((l) => (mentionable(l) ? wordIn(d.text, l) : false))
    return named || (levels.length === 2 && mentionsColumn(d.text, c.contrast.by, qc))
  }
  if (d.qualified) return false
  const groupOk = d.group ? c.group !== undefined && sameText(c.group.by, d.group.by) && sameText(c.group.level, d.group.level) : c.group === undefined
  if (d.columns.length === 0) {
    // Recuentos sin variable: número de filas (toda la muestra) o tamaño del subgrupo nombrado.
    if (!n.count && d.stat !== 'count') return false
    if (d.group) return c.stat === 'count' && !c.group && sameText(c.column, d.group.by) && sameText(c.level ?? null, d.group.level)
    return c.stat === 'rows'
  }
  if (!groupOk || !c.column || !d.columns.includes(c.column)) return false
  if (d.stat === 'percent' || d.stat === 'count') return c.stat === d.stat && d.level !== null && sameText(c.level ?? null, d.level)
  if (c.level !== undefined) return false
  if (d.stat) return c.stat === d.stat
  // Sin estadística escrita: media o mediana de esa variable en esa población.
  return (c.stat === 'mean' || c.stat === 'median') && !n.count
}

/** Evidencia compatible con una descripción parcial del número (salidas, tablas de resultados y datos). */
function compatibleEvidence(n: ClaimNumber, d: NumberDescriptor, inputs: MatchInputs): Evidence | null {
  if (d.groupUnclear) return null
  const qc = inputs.quantities
  const t: Target = { stat: d.stat, columns: d.columns, level: d.level, group: d.group, method: d.method }
  const signed = !d.difference
  for (const l of inputs.outputLines) {
    if (n.threshold) {
      if (!P_CONTEXT.test(l.text)) continue
      const both = `${l.text}\n${l.scriptCode ?? ''}`
      if (d.columns.length > 0 ? !d.columns.some((c) => mentionsColumn(both, c, qc)) : ![...stemSet(both)].some((s) => d.words.has(s))) continue
    } else {
      if (d.columns.length > 1) continue // variable ambigua
      if (d.difference && !/diff|differen|diferenc|delta|change|cambio|effect|efecto|estimate|coef/i.test(`${l.text} ${l.scriptCode ?? ''}`)) continue
      if (!lineFits(t, l, qc, false, d.words)) continue
    }
    for (const c of outputNumbers(l.text)) if (quantityMatches(n, d.stat, c, signed)) return outputEvidence(l)
  }
  if (!n.threshold && d.columns.length === 1 && !d.difference) {
    for (const hits of tableCells(t, inputs.resultTables, qc)) {
      const hit = hits.find((h) => quantityMatches(n, d.stat, h, signed))
      if (hit) return hit.evidence
    }
  }
  if (n.threshold || d.columns.length > 1) return null
  const fits = inputs.stats.filter((c) => statCandidateFits(c, d, n, qc))
  // "25.0" no es un recuento: con decimales solo valen estadísticas continuas.
  const hit = fits.find((c) => quantityMatches(n, d.stat, c, signed) && !(n.decimals > 0 && (c.stat === 'count' || c.stat === 'rows')))
  return hit ? statEvidence(hit) : null
}

/** Compara el número con todo lo que mide exactamente la cantidad `q`. */
function assessQuantity(n: ClaimNumber, q: Quantity, inputs: MatchInputs): NumberAssessment {
  const qc = inputs.quantities
  const fromOutputs = [...comparableOutputLines(q, inputs.outputLines, qc), ...comparableTableCells(q, inputs.resultTables, qc)]
  const fromStats = comparableStats(q, inputs.stats).map(statComparable)
  const match = [...fromOutputs, ...fromStats].find((c) => quantityMatches(n, q.stat, c, true))
  if (match) return { status: 'reproduced', evidence: match.evidence, quantity: q }
  if (inputs.allowContradiction && fromOutputs.length > 0) return { status: 'contradicted', quantity: q, computed: [...fromOutputs, ...fromStats] }
  if (inputs.allowContradiction && fromStats.length > 0) return { status: 'contradicted', quantity: q, computed: fromStats }
  return { status: 'not_found', quantity: q }
}

/**
 * Veredicto de un número de una afirmación:
 * 1. Si la cantidad está completa (estadística, variable y población claras), lo que la mide decide:
 *    algún valor coincide → reproducido; si hay valores comparables y ninguno coincide → contradicho.
 * 2. Si no, solo se da por reproducido con un candidato compatible con todo lo que el texto sí dice
 *    (nunca un subgrupo para una afirmación de toda la muestra, ni otra estadística o variable).
 * 3. En cualquier otro caso queda sin evaluar.
 */
export function assessNumber(n: ClaimNumber, text: string, numbers: ClaimNumber[], inputs: MatchInputs): NumberAssessment {
  const d = describeNumber(text, n, numbers, inputs.quantities)
  const q = n.threshold ? null : quantityOf(d, inputs.quantities)
  if (q) {
    const result = assessQuantity(n, q, inputs)
    return result.status === 'not_found' ? (assessByOutputLabel(n, text, inputs) ?? result) : result
  }
  const evidence = compatibleEvidence(n, d, inputs)
  if (evidence) return { status: 'reproduced', evidence, quantity: null }
  return assessByOutputLabel(n, text, inputs) ?? { status: 'not_found', quantity: null }
}

// --- Líneas de salida etiquetadas ("Etiqueta = valor") ---
//
// Los scripts suelen imprimir resultados con una etiqueta ("PSQI difference (app - control) = -2.6",
// "Group x sex interaction p = 0.48"). Cuando el número no se puede atribuir a una cantidad de los datos
// (variables derivadas, p-valores, diferencias), se compara con las líneas cuya etiqueta comparte los
// términos de la afirmación. Verificar exige la misma cifra (con redondeo; una diferencia escrita sin
// signo vale por su valor negativo). Contradecir exige más: una única línea claramente mejor, con un solo
// valor, el mismo símbolo estadístico (p, r, IC) y al menos dos términos de contenido en común.

type LabeledLine = { line: OutputLine; label: string; values: ExtractedNumber[]; stems: Set<string>; symbols: Set<string> }

/** Términos de la etiqueta sin peso para identificar la cantidad. */
const GENERIC_LABEL_STEMS = new Set(['mean', 'media', 'value', 'valor', 'result', 'total', 'score', 'puntuac'])

function statSymbols(text: string): Set<string> {
  const out = new Set<string>()
  if (/(?:^|[^\p{L}])p(?:[-\s.]?value)?\s*(?:[=<>≤≥]|$)/iu.test(text) || /p-?value/i.test(text)) out.add('p')
  if (/(?:^|[^\p{L}])r\s*(?:[=]|$)/u.test(text) || /correla/i.test(text)) out.add('r')
  if (/\bCI\b|confidence interval|intervalo de confianza|\bIC\b/.test(text)) out.add('ci')
  if (/differen|diferenc|\bvs\.?\b|\bversus\b|\b(?:more|less|greater|higher|lower|fewer)\b[^.;]{0,60}\bthan\b|\bm[aá]s\b[^.;]{0,60}\bque\b|\bminus\b/i.test(text)) out.add('diff')
  return out
}

function labeledLines(lines: OutputLine[]): LabeledLine[] {
  const out: LabeledLine[] = []
  for (const line of lines) {
    const m = line.text.match(/^\s*([^=:]{3,160}?)\s*[=:]\s*(.+)$/)
    if (!m) continue
    const values = extractNumbers(m[2]!).filter((v) => !v.likelyYear || /\d\.\d/.test(v.raw))
    if (values.length === 0) continue
    const label = m[1]!.trim()
    out.push({ line, label, values, stems: stemSet(label), symbols: statSymbols(label) })
  }
  return out
}

/** Ventana de la afirmación alrededor del número (su proposición). */
function claimWindow(text: string, n: ClaimNumber): string {
  const start = Math.max(0, n.index - 90)
  const end = Math.min(text.length, n.index + n.raw.length + 80)
  return text.slice(start, end)
}

/** Raíces de la ventana + las de las columnas que nombra (diccionario de datos: "daily use" → adherence_min). */
function windowStems(window: string, qc: QuantityContext): Set<string> {
  const stems = stemSet(window)
  for (const mention of columnMentionsIn(window, qc)) for (const s of stemSet(identifierPhrase(mention.column))) stems.add(s)
  return stems
}

function sharedContent(a: Set<string>, b: Set<string>): number {
  let n = 0
  for (const s of a) if (b.has(s) && !GENERIC_LABEL_STEMS.has(s)) n++
  return n
}

/** Símbolo inmediatamente anterior al número en la afirmación ("P = 0.48", "r = 0.41", "95% CI, 2.1 to 3.1"). */
function claimSymbols(text: string, n: ClaimNumber): Set<string> {
  const before = text.slice(Math.max(0, n.index - 24), n.index)
  const out = new Set<string>()
  if (/(?:^|[^\p{L}])p\s*[=<>≤≥]\s*$/iu.test(before)) out.add('p')
  if (/(?:^|[^\p{L}])r\s*=\s*$/u.test(before)) out.add('r')
  if (/\bCI\b[^\d]{0,12}(?:\d+(?:\.\d+)?\s*(?:to|a|–|-)\s*)?$/.test(before)) out.add('ci')
  return out
}

export function assessByOutputLabel(n: ClaimNumber, text: string, inputs: MatchInputs): NumberAssessment | null {
  const lines = labeledLines(inputs.outputLines)
  if (lines.length === 0) return null
  const window = claimWindow(text, n)
  const stems = windowStems(window, inputs.quantities)
  const symbols = claimSymbols(text, n)
  const windowSymbols = statSymbols(window)
  const precise = n.decimals >= 2 || significantDigits(n.raw) >= 3
  const scored = lines
    .map((l) => ({ l, shared: sharedContent(stems, l.stems) }))
    .filter(({ l, shared }) => {
      // Un símbolo explícito en la afirmación (p, r, IC) solo casa con líneas que lo tengan, y una línea
      // que reporta un p-valor o una correlación solo casa con afirmaciones que hablan de eso.
      for (const s of symbols) if (!l.symbols.has(s)) return false
      for (const s of ['p', 'r'] as const) if (l.symbols.has(s) && !symbols.has(s) && !windowSymbols.has(s)) return false
      return shared >= 2 || (shared >= 1 && (precise || symbols.size > 0))
    })
    .sort((a, b) => b.shared - a.shared)

  // ¿Alguna línea compatible reproduce la cifra?
  for (const { l } of scored) {
    const hit = l.values.find((v) => valueMatches(n, v.value, v.decimals))
    if (hit) return { status: 'reproduced', evidence: outputEvidence(l.line), quantity: null }
  }
  if (!inputs.allowContradiction || n.threshold || n.count) return null

  // Contradicción: una única línea claramente mejor, con un solo valor y el mismo tipo de resultado.
  const best = scored[0]
  if (!best || best.shared < 2 || (scored[1] && scored[1].shared === best.shared)) return null
  const claimDiff = statSymbols(window).has('diff')
  if (best.l.symbols.has('diff') !== claimDiff && !best.l.symbols.has('r')) return null
  for (const s of ['p', 'r', 'ci']) if (best.l.symbols.has(s) !== symbols.has(s) && !(s === 'r' && statSymbols(window).has('r'))) return null
  if (best.l.values.length !== 1) return null
  const v = best.l.values[0]!
  return {
    status: 'contradicted',
    quantity: null,
    description: `"${best.l.label}"`,
    computed: [{ value: v.value, raw: v.raw, decimals: v.decimals, evidence: outputEvidence(best.l.line) }],
  }
}

// --- Filas de tablas del artículo ---

export type TableRowInput = { labelHeader: string; label: string; cells: { header: string; value: string }[] }

export type CellAssessment = {
  header: string
  value: string
  number: ClaimNumber | null
  quantity: Quantity | null
  result: NumberAssessment
}

/** Columna categórica de la que `label` es un nivel ("Acción" → favorite_genre). */
function levelColumn(label: string, labelHeader: string, qc: QuantityContext): { column: string; level: string } | null {
  const hits: { column: string; level: string }[] = []
  for (const [column, levels] of qc.categorical) {
    const level = levels.find((l) => sameFolded(l, label))
    if (level !== undefined) hits.push({ column, level })
  }
  if (hits.length <= 1) return hits[0] ?? null
  const byHeader = hits.filter((h) => mentionsColumn(labelHeader, h.column, qc))
  return byHeader.length === 1 ? byHeader[0]! : null
}

/** Cantidad de una celda: la cabecera da la estadística y la variable; la fila, el nivel (subgrupo). */
export function tableCellQuantity(row: TableRowInput, header: string, valuePercent: boolean, qc: QuantityContext): Quantity | null {
  const where = levelColumn(row.label, row.labelHeader, qc)
  if (!where) return null
  const named = statsNamed(header)
  const stat: QuantityStat | null = named.length === 1 ? named[0]! : named.length === 0 && valuePercent ? 'percent' : null
  if (!stat || stat === 'correlation' || QUALIFIERS.test(header)) return null
  const ranked = rankColumns(columnMentionsIn(header, qc)).filter((r) => r.column !== where.column)
  const top = ranked.filter((r) => r.score === ranked[0]?.score)
  const variable = top.length === 1 ? top[0]!.column : null
  if (ranked.length > 0 && !variable) return null
  const group = { by: where.column, level: where.level }
  if (stat === 'count') return variable ? null : { stat: 'count', column: where.column, level: where.level, group: null }
  if (stat === 'percent') {
    if (!variable) return { stat: 'percent', column: where.column, level: where.level, group: null }
    return qc.binary.has(variable) ? { stat: 'percent', column: variable, level: '1', group } : null
  }
  if (!variable || !qc.numericColumns.includes(variable)) return null
  return { stat, column: variable, level: null, group }
}

/** Verifica cada celda de una fila de tabla del artículo contra la misma cantidad calculada. */
export function assessTableRow(row: TableRowInput, inputs: MatchInputs): CellAssessment[] {
  return row.cells.map((cell) => {
    const num = extractNumbers(cell.value)[0]
    if (!num) return { header: cell.header, value: cell.value, number: null, quantity: null, result: { status: 'not_found', quantity: null } }
    const q = tableCellQuantity(row, cell.header, num.percent, inputs.quantities)
    const n: ClaimNumber = { ...num, threshold: false, count: q?.stat === 'count' && num.decimals === 0 && !num.percent }
    const result: NumberAssessment = q ? assessQuantity(n, q, inputs) : { status: 'not_found', quantity: null }
    return { header: cell.header, value: cell.value, number: n, quantity: q, result }
  })
}

/** "mean of "outcome" for "group" = "treatment"", "percent of "sex" = "female"", "Pearson correlation between "a" and "b"". */
export function describeQuantityText(q: Quantity): string {
  if (q.stat === 'correlation') return `${q.method === 'spearman' ? 'Spearman' : q.method === 'pearson' ? 'Pearson' : ''} correlation between "${q.column}" and "${q.column2}"`.trim()
  const names: Record<QuantityStat, string> = { mean: 'mean', sd: 'SD', median: 'median', min: 'minimum', max: 'maximum', percent: 'percentage', count: 'count', correlation: 'correlation' }
  const what = q.level ? `${names[q.stat]} of "${q.column}" = "${q.level}"` : `${names[q.stat]} of "${q.column}"`
  return q.group ? `${what} for "${q.group.by}" = "${q.group.level}"` : what
}
