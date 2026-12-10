// Capa 3 (CONTRACT v3.1): afirmaciones → subafirmaciones atómicas (determinista).
// - Fila de tabla (`claim.tableRow`): una subafirmación por celda ("Table 1 — Age (yr), Period 1: 35±9.1").
// - Texto: se separa por frases, ";" y conjunciones ("and", "but", "while", "whereas") o listas de resultados
//   solo cuando ambos lados llevan sus propios datos; los paréntesis nunca se parten, así que cada estimación
//   conserva su IC y su valor p. Con "respectively" no se parte (las listas emparejadas van juntas).
// - Cada subafirmación lleva su fragmento literal de la cita original; la afirmación original no se modifica.

import { contentTerms } from '../../lib/text-similarity.js'
import type { Claim } from '../claims.js'
import { dataNumbers, evidenceNumbers, extractAuditNumbers, sameValue, type AuditNumber } from './numbers.js'

export type Atom = {
  id: string
  text: string
  quote: string
  numbers: string[]
  /** Celda de tabla de la que procede (filas de tabla). */
  cell?: { table: string; tableLabel: string; row: string; column: string; value: string }
}

type Range = { start: number; end: number }

/** Profundidad de paréntesis/corchetes en cada posición. */
function depths(text: string): number[] {
  const out: number[] = []
  let d = 0
  for (const ch of text) {
    if (ch === '(' || ch === '[') d++
    out.push(d)
    if ((ch === ')' || ch === ']') && d > 0) d--
  }
  return out
}

/** Separadores de primer nivel (fuera de paréntesis) que cumplen `re`. */
function topLevelMatches(text: string, re: RegExp): { index: number; length: number }[] {
  const depth = depths(text)
  const result: { index: number; length: number }[] = []
  for (const m of text.matchAll(re)) if (depth[m.index] === 0) result.push({ index: m.index, length: m[0].length })
  return result
}

function trimRange(text: string, r: Range): Range {
  let { start, end } = r
  while (start < end && /[\s,;]/.test(text[start]!)) start++
  while (end > start && /[\s,;]/.test(text[end - 1]!)) end--
  return { start, end }
}

function splitAt(text: string, range: Range, re: RegExp, accept: (left: string, right: string) => boolean = () => true): Range[] {
  const slice = text.slice(range.start, range.end)
  const parts: Range[] = []
  let from = 0
  for (const sep of topLevelMatches(slice, re)) {
    const left = slice.slice(from, sep.index)
    const right = slice.slice(sep.index + sep.length)
    if (!accept(left, right)) continue
    parts.push({ start: range.start + from, end: range.start + sep.index })
    from = sep.index + sep.length
  }
  parts.push({ start: range.start + from, end: range.end })
  return parts.map((p) => trimRange(text, p)).filter((p) => p.end > p.start)
}

const SENTENCE = /(?<=[.!?])\s+(?=[A-Z(])/g
const SEMICOLON = /;\s*/g
const CONJUNCTION = /,?\s+(?:and|but|while|whereas)\s+(?:also\s+)?/g
const LIST_COMMA = /,\s+(?=[-−]?\d)/g

/** Términos de contenido antes del primer número. */
function leadingTerms(text: string): number {
  const first = dataNumbers(text)[0]
  return contentTerms(first ? text.slice(0, first.index) : text).length
}

function startsWithNumber(text: string): boolean {
  return /^(?:approximately\s+|about\s+|nearly\s+|only\s+)?[-−]?\d/i.test(text.trim())
}

/** ¿Es una frontera entre dos proposiciones con datos propios? */
function independentParts(left: string, right: string): boolean {
  if (dataNumbers(left).length === 0 || dataNumbers(right).length === 0) return false
  // "24.9%, 64.2% and 11.0% of …": la parte izquierda no es una proposición (solo números).
  if (contentTerms(left).length === 0) return false
  // "between 28 and 62", "from 0.53 to 0.58": es un rango, no dos datos.
  if (/\b(?:between|from)\s+[-−]?[\d.,]+\s*%?\s*$/i.test(left.trim())) return false
  if (startsWithNumber(right)) return contentTerms(right).length >= 1
  // Enumeración de nombres ("in GCK, IL6 and TCF7L2 had …"): el último elemento no es una proposición nueva.
  const tail = left.slice(left.lastIndexOf(',') + 1).trim()
  if (left.includes(',') && tail.split(/\s+/).length <= 2 && dataNumbers(tail).length === 0) return false
  return leadingTerms(right) >= 2
}

/** Rangos de las proposiciones de un texto (frases, ";", conjunciones y listas de resultados). */
export function propositionRanges(text: string): Range[] {
  const whole: Range = trimRange(text, { start: 0, end: text.length })
  if (/\brespectively\b/i.test(text)) {
    return splitAt(text, whole, SENTENCE).flatMap((s) => splitAt(text, s, SEMICOLON))
  }
  const out: Range[] = []
  for (const sentence of splitAt(text, whole, SENTENCE)) {
    for (const clause of splitAt(text, sentence, SEMICOLON)) {
      for (const part of splitAt(text, clause, CONJUNCTION, independentParts)) {
        const slice = text.slice(part.start, part.end)
        // Lista de resultados "0.60 for X, 0.78 for Y" (la última ya se separó por "and").
        const isList = topLevelMatches(slice, LIST_COMMA).length > 0 && dataNumbers(slice).length >= 2
        const pieces = isList ? splitAt(text, part, LIST_COMMA, (l, r) => independentParts(l, r) && startsWithNumber(r)) : [part]
        for (const piece of pieces) out.push(...numberGroupRanges(text, piece))
      }
    }
  }
  return out
}

/** Números del mismo grupo: "17.7±2.7", "1.07 to 1.17", "28–62", listas "1, 2". */
const SAME_GAP = /^\s*(?:±|\+\/-|to|–|—|-|,|and|or)?\s*$/i
/** Comparación: los dos valores forman una sola proposición ("17.7 … than … 17.1", "X vs Y"). */
const COMPARE_GAP = /\b(?:than|versus|vs\.?|compared|relative\s+to|as\s+opposed\s+to)\b/i
/** Cociente o recuento con su base: "41 cases among 605", "99.5% from 254 duplicates", "3 of 10". */
const LINK_GAP = /^\s*%?\)?\s*(?:[\p{L}-]+\s+){0,2}(?:among|of|out\s+of|in|from|per|over)\s+(?:the\s+|a\s+)?$|^\s*\/\s*$/iu
/** Dónde cortar entre dos grupos: antes de una preposición o tras una coma (último corte del hueco). */
const GROUP_CUT = /,\s+|\s+(?=(?:during|over|after|for|in|within|with|at|from|among|across|throughout|which|who|whose|including)\s)/gi

/**
 * Divide una proposición en grupos de números independientes ("There were 255 new cases of diabetes |
 * during 28 years of follow-up"). Una estimación conserva su IC, su DE y su valor p (paréntesis, "to",
 * "±", "P ="), una comparación sus dos valores y un recuento su base ("41 cases among 605").
 */
function numberGroupRanges(text: string, range: Range): Range[] {
  const slice = text.slice(range.start, range.end)
  if (/\brespectively\b/i.test(slice)) return [range]
  const depth = depths(slice)
  const nums = evidenceNumbers(slice)
  const cuts: number[] = []
  for (let i = 1; i < nums.length; i++) {
    const prev = nums[i - 1]!
    const next = nums[i]!
    const gapStart = prev.index + prev.raw.length
    const gap = slice.slice(gapStart, next.index)
    if (SAME_GAP.test(gap) || COMPARE_GAP.test(gap) || /\bP\s*[=<>≤≥]/i.test(gap) || LINK_GAP.test(gap)) continue
    // Dentro de un paréntesis abierto en el hueco (IC, DE, porcentaje del recuento) o del mismo paréntesis.
    if (depth[next.index]! > 0) continue
    // Umbral de una categoría ("in the ≥8% category", "<50 years"): describe el grupo, no es otro dato.
    if (/[<>≤≥]\s*$/.test(gap)) continue
    let cut: number | null = null
    for (const m of gap.matchAll(GROUP_CUT)) {
      const at = gapStart + m.index
      if (depth[at] !== 0) continue
      const rest = slice.slice(at, next.index)
      if (m[0].startsWith(',')) {
        // Enumeración de nombres ("in GCK, IL6 and TCF7L2 had …"): no es una proposición nueva.
        if (/^,\s+[\w-]+(?:\s+[\w-]+)?\s+(?:and|or)\s/i.test(rest)) continue
      } else if (contentTerms(rest).length === 0 && !/^\s+(?:during|over|after|within|throughout)\s/i.test(rest)) {
        // "ranging from 1.05", "with 6130 …": la preposición introduce el dato de la misma proposición.
        continue
      }
      cut = at
    }
    if (cut === null) continue
    const from = cuts.at(-1) ?? 0
    const left = slice.slice(from, cut)
    const right = slice.slice(cut)
    if (contentTerms(left).length === 0 || contentTerms(right).length === 0) continue
    if (dataNumbers(left).length === 0) continue
    cuts.push(cut)
  }
  if (cuts.length === 0) return [range]
  const bounds = [0, ...cuts, slice.length]
  return bounds
    .slice(1)
    .map((end, i) => trimRange(text, { start: range.start + bounds[i]!, end: range.start + end }))
    .filter((r) => r.end > r.start)
}

/**
 * Sujeto de una proposición para completar la siguiente si es elíptica: "The C statistic was 0.534 …" →
 * "The C statistic was " (para "0.581 with the score"); "Among subjects who did not develop diabetes, 65 …" →
 * "Among subjects who did not develop diabetes, " (para "79 (1.3%) to the higher category").
 */
function leadIn(text: string): string | null {
  const first = dataNumbers(text)[0]
  if (!first) return null
  const lead = text.slice(0, first.index).replace(/(?:approximately|about|nearly|only|more than|less than)\s*$/i, '')
  return contentTerms(lead).length >= 1 ? lead : null
}

/** La parte que empieza por un número tiene su propio verbo ("255 cases occurred"): no es elíptica. */
const OWN_VERB = /\b(?:was|were|is|are|had|has|have|occurred|developed|increased|decreased|improved|declined|showed|reported|remained|accumulated|reached|died|received|completed)\b/i

function tidy(text: string): string {
  const t = text.trim().replace(/^(?:and|but|while|whereas)\s+/i, '').replace(/[\s,;:]+$/, '')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export function tableLabelOf(title: string): string {
  const m = title.match(/^\s*((?:Supplementary\s+|Supplemental\s+|Extended\s+Data\s+)?(?:Table|Tabla|Tab\.)\s*S?[\dIVXL]+[a-z]?)/i)
  if (m) return m[1]!.replace(/\s+/g, ' ')
  return title.length > 60 ? `${title.slice(0, 59)}…` : title
}

function hasValue(value: string): boolean {
  return /[\p{L}\p{N}]/u.test(value) && !/^[—–\-\s.]+$/.test(value)
}

function numbersOf(text: string): string[] {
  return dataNumbers(text).map((n) => n.raw)
}

/** Fragmento de la cita que expresa una proposición (por números; si no, por términos; si no, la cita entera). */
function quoteFor(text: string, quote: string, quoteRanges: Range[]): string {
  const nums = dataNumbers(text)
  if (nums.length > 0 && quoteRanges.length > 0) {
    const quoteNums = extractAuditNumbers(quote)
    // Números de la subafirmación presentes en cada proposición de la cita.
    const found = quoteRanges.map((r) => {
      const inside = quoteNums.filter((q) => q.index >= r.start && q.index < r.end)
      return new Set(nums.flatMap((n, i) => (inside.some((q) => sameValue(n, q)) ? [i] : [])))
    })
    // Más números encontrados; a igualdad, más términos compartidos.
    const terms = new Set(contentTerms(text))
    const score = (i: number) => found[i]!.size * 100 + contentTerms(quote.slice(quoteRanges[i]!.start, quoteRanges[i]!.end)).filter((t) => terms.has(t)).length
    let best = 0
    found.forEach((_, i) => {
      if (score(i) > score(best)) best = i
    })
    if (found[best]!.size > 0) {
      // Bloque contiguo: la mejor proposición y las vecinas que aportan números aún no cubiertos.
      const covered = new Set(found[best])
      let lo = best
      let hi = best
      const adds = (i: number) => [...found[i]!].some((n) => !covered.has(n))
      while (lo > 0 && adds(lo - 1)) for (const n of found[--lo]!) covered.add(n)
      while (hi < quoteRanges.length - 1 && adds(hi + 1)) for (const n of found[++hi]!) covered.add(n)
      const block = { start: quoteRanges[lo]!.start, end: quoteRanges[hi]!.end }
      const hits = quoteNums.filter((q) => q.index >= block.start && q.index < block.end && nums.some((n) => sameValue(n, q)))
      return spanAround(quote, hits[0]!.index, hits.at(-1)!.index + hits.at(-1)!.raw.length, block)
    }
    // Números que no están en la cita (la afirmación los toma de otra parte): la cita entera.
    return quote.trim()
  }
  const terms = new Set(contentTerms(text))
  let best: { r: Range; shared: number } | null = null
  for (const r of quoteRanges) {
    const shared = contentTerms(quote.slice(r.start, r.end)).filter((t) => terms.has(t)).length
    if (shared > 0 && (!best || shared > best.shared)) best = { r, shared }
  }
  return best && best.shared >= 2 ? quote.slice(best.r.start, best.r.end).trim() : quote.trim()
}

/**
 * Tramo literal alrededor de [start, end): se amplía hasta "(", ";", ", " o ":" a la izquierda y hasta
 * ")", ";", "," o "." a la derecha, dentro de `bounds`, y se equilibran los paréntesis.
 */
function spanAround(quote: string, start: number, end: number, bounds: Range): string {
  const isOpen = (ch: string) => ch === '(' || ch === '['
  const isClose = (ch: string) => ch === ')' || ch === ']'
  // Paréntesis sin pareja dentro del tramo mínimo.
  let open = 0
  let unmatchedClose = 0
  for (const ch of quote.slice(start, end)) {
    if (isOpen(ch)) open++
    else if (isClose(ch)) {
      if (open > 0) open--
      else unmatchedClose++
    }
  }
  let s = start
  let depth = unmatchedClose
  while (s > bounds.start) {
    const ch = quote[s - 1]!
    if (isClose(ch)) depth++
    else if (isOpen(ch)) {
      if (depth === 0) break
      depth--
    } else if (depth === 0 && (ch === ';' || ((ch === ',' || ch === ':') && /\s/.test(quote[s] ?? '')))) break
    s--
  }
  let e = end
  depth = open
  while (e < bounds.end) {
    const ch = quote[e]!
    if (isOpen(ch)) depth++
    else if (isClose(ch)) {
      if (depth === 0) break
      depth--
    } else if (depth === 0 && (ch === ';' || ((ch === ',' || ch === '.') && /\s/.test(quote[e + 1] ?? ' ')))) break
    e++
  }
  const span = quote.slice(s, e).trim()
  // Un tramo sin contexto ("P<0.001", "0.534") no se entiende solo: se usa la proposición entera.
  return contentTerms(span).length >= 2 ? span : quote.slice(bounds.start, bounds.end).trim()
}

/** Subafirmaciones de una afirmación. */
export function atomize(claim: Claim): Atom[] {
  if (claim.tableRow) {
    const row = claim.tableRow
    const tableLabel = tableLabelOf(row.table)
    const atoms: Atom[] = []
    for (const cell of row.cells) {
      if (!hasValue(cell.value)) continue
      const header = cell.header.trim()
      atoms.push({
        id: `${claim.id}.${atoms.length + 1}`,
        text: `${tableLabel} — ${row.label}${header ? `, ${header}` : ''}: ${cell.value}`,
        quote: cell.value,
        numbers: extractAuditNumbers(cell.value).map((n) => n.raw),
        cell: { table: row.table, tableLabel, row: row.label, column: header, value: cell.value },
      })
    }
    if (atoms.length > 0) return atoms
    return [{ id: `${claim.id}.1`, text: claim.statement, quote: claim.quote, numbers: numbersOf(claim.statement) }]
  }

  const statement = claim.statement
  const single = (): Atom[] => [{ id: `${claim.id}.1`, text: statement, quote: claim.quote, numbers: numbersOf(statement) }]
  // Afirmación cualitativa: una sola subafirmación.
  if (dataNumbers(statement).length === 0) return single()
  const ranges = propositionRanges(statement)
  if (ranges.length <= 1) return single()

  const quoteRanges = propositionRanges(claim.quote)
  const atoms: Atom[] = []
  let previous: string | null = null
  for (const r of ranges) {
    const raw = statement.slice(r.start, r.end).trim().replace(/^(?:and|but|while|whereas)\s+/i, '')
    // Parte elíptica ("0.581 with the score"): se completa con el sujeto de la anterior.
    const prefix: string | null = previous ? leadIn(previous) : null
    const text = tidy(prefix && startsWithNumber(raw) && !OWN_VERB.test(raw) ? `${prefix}${raw}` : raw)
    previous = text
    atoms.push({ id: `${claim.id}.${atoms.length + 1}`, text, quote: quoteFor(text, claim.quote, quoteRanges), numbers: numbersOf(text) })
  }
  return atoms
}

export type { AuditNumber }
