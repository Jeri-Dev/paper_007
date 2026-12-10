// Verificación 1: consistencia interna.
// (a) Apoyo dentro del artículo: localiza las tablas/figuras/ecuaciones/material suplementario que cita
//     cada afirmación y comprueba sus números en el texto cercano al pie (determinista; el modelo solo
//     se consulta, con tope, cuando los números no aparecen).
// (b) Contradicciones: pares candidatos deterministas (mismos términos y la misma magnitud con otro valor,
//     o afirmaciones de sentido opuesto) que el modelo confirma, con tope de llamadas.
// Las afirmaciones generadas a partir de filas de tabla (`claim.tableRow`) no reciben apoyo de su propia
// tabla (sería circular; las verifica la comprobación de datos) ni entran en los pares: se usan para
// contrastar los números del texto con la fila y columna que nombran (determinista).

import * as z from 'zod'
import { createLlmAsker, verifyQuote, type LlmAsker } from '../../lib/llm-ask.js'
import { locateQuoteLine } from '../../lib/markdown-paper.js'
import { extractNumbers, numbersMatch, type ExtractedNumber } from '../../lib/numbers.js'
import { normalizeForMatch } from '../../lib/references.js'
import { contentTerms, foldText, intersectionSize, jaccard, termSet } from '../../lib/text-similarity.js'
import {
  buildContradictionUserPrompt,
  buildQuantityUserPrompt,
  buildSupportUserPrompt,
  CONTRADICTION_SYSTEM_PROMPT,
  QUANTITY_SYSTEM_PROMPT,
  SUPPORT_SYSTEM_PROMPT,
} from '../../prompts/internal.js'
import type { Claim } from '../claims.js'
import type { Check, CheckContext, CheckResult, InternalArtifacts, NewFinding, Severity, SourceLocation } from './types.js'

/** Topes de llamadas al modelo por artículo. */
const MAX_SUPPORT_LLM_CALLS = 20
const MAX_PAIR_LLM_CALLS = 15
/** Líneas alrededor del pie de una tabla/figura que se consideran "su" región. */
const REGION_LINES_BEFORE = 30
const REGION_LINES_AFTER = 45
const MAX_REGION_PROMPT_CHARS = 3500
const MAX_QUOTE_CHARS = 220

export type InternalCheckOptions = {
  maxSupportLlmCalls?: number
  maxPairLlmCalls?: number
  /** Para pruebas: sustituye al modelo. */
  ask?: LlmAsker
}

export const runInternalCheck: Check<InternalArtifacts> = (ctx) => internalCheck(ctx)

export function createInternalCheck(options: InternalCheckOptions): Check<InternalArtifacts> {
  return (ctx) => internalCheck(ctx, options)
}

// --- Documento: páginas del artículo y de los suplementos ---

/** `startLine`: solo artículos en Markdown, línea (1-based) del .md donde empieza la página (ver lib/markdown-paper.ts). */
export type DocPage = { origin: 'paper' | 'supplement'; path?: string; page: number; lines: string[]; startLine?: number }

export type Caption = {
  /** Clave de búsqueda, p. ej. "table:2", "sfigure:1", "equation:3", "appendix:A". */
  key: string
  /** Etiqueta legible: "Table 2". */
  label: string
  doc: DocPage
  line: number
  strength: 'strict' | 'weak'
}

export function buildDocPages(ctx: Pick<CheckContext, 'pdf' | 'supplements'>): DocPage[] {
  const pages: DocPage[] = ctx.pdf.pages.map((p) => ({
    origin: 'paper',
    page: p.page,
    lines: p.text.split('\n'),
    ...(typeof p.startLine === 'number' ? { startLine: p.startLine } : {}),
  }))
  for (const s of ctx.supplements) {
    for (const p of s.pdf.pages) pages.push({ origin: 'supplement', path: s.path, page: p.page, lines: p.text.split('\n') })
  }
  return pages
}

const CAPTION_START =
  /^(?:(Supplementary|Supplemental|Extended\s+Data)\s+)?(Table|TABLE|Figure|FIGURE|Fig\.?|FIG\.?)\s*(S?\d+)([a-z])?\s*([:.|–—-])?\s*(.?)/
const CAPTION_INLINE = /\b(?:(Supplementary|Supplemental|Extended\s+Data)\s+)?(Table|Figure|Fig\.)\s*(S?\d+)\s*[:|]/g

function kindOf(word: string): 'table' | 'figure' {
  return /^tab/i.test(word) ? 'table' : 'figure'
}

function captionKey(kind: string, id: string, supplementary: boolean): string {
  const clean = id.toUpperCase()
  const isSupp = supplementary || /^S\d/.test(clean)
  return `${isSupp ? 's' : ''}${kind}:${clean.replace(/^S(?=\d)/, '')}`
}

/** Pies de tabla/figura, ecuaciones numeradas y apéndices de todas las páginas. */
export function findCaptions(pages: DocPage[]): Caption[] {
  const captions: Caption[] = []
  for (const doc of pages) {
    const inSupplement = doc.origin === 'supplement'
    doc.lines.forEach((raw, line) => {
      const text = raw.trim()
      const m = text.match(CAPTION_START)
      if (m) {
        const [, prefix, word, id, , sep, next] = m
        const kind = kindOf(word!)
        // "Table 2: ..." es un pie; "Table 2 summarizes ..." es una mención (salvo que siga mayúscula).
        const strength = sep ? 'strict' : next && /[A-Z(]/.test(next) ? 'weak' : null
        if (strength) {
          const supp = Boolean(prefix) || inSupplement
          const label = `${prefix ? `${prefix.replace(/\s+/g, ' ')} ` : ''}${kind === 'table' ? 'Table' : 'Figure'} ${id!.toUpperCase()}`
          captions.push({ key: captionKey(kind, id!, supp), label, doc, line, strength })
          return
        }
      }
      for (const inline of text.matchAll(CAPTION_INLINE)) {
        const [, prefix, word, id] = inline
        const kind = kindOf(word!)
        const label = `${prefix ? `${prefix} ` : ''}${kind === 'table' ? 'Table' : 'Figure'} ${id!.toUpperCase()}`
        captions.push({ key: captionKey(kind, id!, Boolean(prefix) || inSupplement), label, doc, line, strength: 'weak' })
      }
      const eq = text.match(/\((\d{1,3})\)\s*$/)
      if (eq && doc.origin === 'paper' && /[=≤≥<>∑]/.test(text)) {
        captions.push({ key: `equation:${eq[1]}`, label: `Equation ${eq[1]}`, doc, line, strength: 'strict' })
      }
      const app = text.match(/^(?:Appendix|APPENDIX)\s+([A-Z]|\d+)\b/)
      if (app) captions.push({ key: `appendix:${app[1]}`, label: `Appendix ${app[1]}`, doc, line, strength: 'strict' })
    })
  }
  return captions
}

/** Convierte una referencia canónica de `References` ("Table 2", "Supplementary Table S1", "Figure 3b") en clave. */
export function referenceKey(ref: string): { key: string; kind: 'table' | 'figure' | 'equation' | 'appendix' | 'other' } {
  let m = ref.match(/^Equation (\d+)$/)
  if (m) return { key: `equation:${m[1]}`, kind: 'equation' }
  m = ref.match(/^(?:(Supplementary|Supplemental|Extended Data)\s+)?(Table|Figure)\s+(S?\d+)[a-zA-Z]?$/i)
  if (m) {
    const kind = kindOf(m[2]!)
    return { key: captionKey(kind, m[3]!, Boolean(m[1])), kind }
  }
  m = ref.match(/^Appendix\s+([A-Z]|\d+)$/i)
  if (m) return { key: `appendix:${m[1]!.toUpperCase()}`, kind: 'appendix' }
  return { key: `other:${ref}`, kind: 'other' }
}

function itemRefsOf(claim: Claim): string[] {
  const r = claim.references
  return [...r.tables, ...r.figures, ...r.supplementary, ...r.equations]
}

/** Texto del pie: su línea y las dos siguientes (los pies largos ocupan varias líneas). */
function captionText(c: Caption): string {
  return c.doc.lines.slice(c.line, c.line + 3).join(' ')
}

/** Pie completo: desde su línea hasta una línea vacía o una fila de tabla (máx. 6 líneas). */
function captionBlock(c: Caption): string[] {
  const block: string[] = []
  for (const line of c.doc.lines.slice(c.line, c.line + 6)) {
    if (!line.trim() || (block.length > 0 && isTableLike(line))) break
    block.push(line)
  }
  return block
}

function locate(captions: Caption[], key: string): Caption | null {
  const matches = captions.filter((c) => c.key === key)
  return matches.find((c) => c.strength === 'strict' && c.doc.origin === 'paper') ?? matches.find((c) => c.strength === 'strict') ?? matches[0] ?? null
}

/**
 * Líneas donde buscar los valores de una afirmación, en orden de preferencia: el pie, luego el cuerpo
 * de la tabla (debajo del pie) o de la figura (encima), luego el resto de la página.
 * Se quitan los fragmentos que son la propia afirmación (suele estar escrita junto a la tabla).
 */
export function evidenceLines(c: Caption, claimQuote: string, wholePage = false): string[] {
  const { lines } = c.doc
  const from = Math.max(0, c.line - REGION_LINES_BEFORE)
  const to = Math.min(lines.length, c.line + REGION_LINES_AFTER + 1)
  const after = range(c.line + 1, to)
  const before = range(from, c.line).reverse()
  let order = [c.line, ...(c.key.includes('table:') ? [...after, ...before] : [...before, ...after])]
  if (wholePage) order = [...order, ...range(0, from), ...range(to, lines.length)]
  const quote = normalizeForMatch(claimQuote)
  return order.flatMap((i) => withoutQuote(lines[i]!, quote)).filter((l) => l.trim().length > 0)
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i)
}

/**
 * Quita de una línea los fragmentos (separados por puntuación) que forman parte de la cita.
 * Devuelve tramos contiguos del texto original, para que sigan siendo citas literales.
 */
function withoutQuote(line: string, normalizedQuote: string): string[] {
  if (!normalizedQuote) return [line]
  const fragments = line.split(/(?<=[.;:,)])\s+/)
  const runs: string[][] = [[]]
  for (const frag of fragments) {
    const f = normalizeForMatch(frag)
    if (f.length >= 20 && f.split(" ").length >= 3 && normalizedQuote.includes(f)) runs.push([])
    else runs.at(-1)!.push(frag)
  }
  return runs.filter((r) => r.length > 0).map((r) => r.join(' '))
}

function clip(text: string, max = MAX_QUOTE_CHARS): string {
  const t = text.trim()
  return t.length <= max ? t : t.slice(0, max).trimEnd()
}

function docSource(doc: DocPage, quote: string, label?: string, section?: string | null): SourceLocation {
  if (doc.origin === 'supplement') return { type: 'supplement', path: doc.path!, page: doc.page, quote: clip(quote) }
  const src: SourceLocation = { type: 'paper', page: doc.page, quote: clip(quote) }
  const line = docLine(doc, quote)
  if (line !== null) src.line = line
  if (section !== undefined) src.section = section
  if (label?.includes('Table')) src.table = label
  else if (label?.includes('Figure')) src.figure = label
  return src
}

/** Artículos en Markdown: línea (1-based) del .md donde está `quote` dentro de la página. */
function docLine(doc: Pick<DocPage, 'lines' | 'startLine'>, quote: string): number | null {
  if (typeof doc.startLine !== 'number') return null
  return doc.startLine + (locateQuoteLine(doc.lines, quote) ?? 0)
}

function claimSource(claim: Claim): SourceLocation {
  const src: SourceLocation = { type: 'paper', page: claim.page, section: claim.section, quote: clip(claim.quote, 400) }
  if (typeof claim.line === 'number') src.line = claim.line
  return src
}

/** "p. 3" (PDF) o "line 120" (Markdown). */
function claimWhere(claim: Claim): string {
  return typeof claim.line === 'number' ? `line ${claim.line}` : `p. ${claim.page}`
}

function docWhere(doc: DocPage, quote?: string): string {
  const line = quote !== undefined ? docLine(doc, quote) : null
  if (line !== null) return `line ${line}`
  return typeof doc.startLine === 'number' ? `line ${doc.startLine}` : `p. ${doc.page}`
}

// --- Números ---

/** Números con información: sin años, enteros pequeños (conteos, índices) ni etiquetas. */
export function salientNumbers(text: string): ExtractedNumber[] {
  return extractNumbers(text).filter((n) => !n.likelyYear && (n.decimals > 0 || n.percent || Math.abs(n.value) >= 10))
}

/** Cifras significativas: "28.4" → 3, "0.1" → 1. Los números con pocas cifras coinciden por azar. */
function significantDigits(n: ExtractedNumber): number {
  return n.raw.replace(/[^\d]/g, '').replace(/^0+/, '').length
}

/** ¿Es un número poco ambiguo (≥3 cifras significativas con decimales, o un porcentaje)? */
export function informative(n: ExtractedNumber): boolean {
  return (n.decimals > 0 && significantDigits(n) >= 3) || (n.percent && significantDigits(n) >= 2)
}

/**
 * ¿Es `n` un valor derivado de dos números encontrados (cambio relativo en %, o diferencia)? P. ej.
 * "4.51 vs 4.01 kg, an increase of 12.4%" o "22.1% vs 19.8%, a difference of 2.3 points". Tolerancia:
 * una unidad del último decimal de `n` (los autores truncan o redondean).
 */
export function derivedValue(n: ExtractedNumber, found: ExtractedNumber[]): string | null {
  const tolerance = Math.pow(10, -n.decimals) + 1e-9
  for (const a of found) {
    for (const b of found) {
      if (a === b || a.value === b.value) continue
      const relative = b.value !== 0 ? (100 * Math.abs(a.value - b.value)) / Math.abs(b.value) : NaN
      if (n.percent && Math.abs(relative - Math.abs(n.value)) <= tolerance) return `the relative change from ${b.raw} to ${a.raw}`
      if (Math.abs(Math.abs(a.value - b.value) - Math.abs(n.value)) <= tolerance && a.percent === b.percent) return `the difference between ${a.raw} and ${b.raw}`
    }
  }
  return null
}

/** Línea con aspecto de fila de tabla: al menos dos números y pocas palabras. */
export function isTableLike(line: string): boolean {
  if (/^\s*\d+(\.\d+)*\s+[A-Z][a-z]/.test(line) && extractNumbers(line).length <= 1) return false
  const nums = extractNumbers(line).length
  const words = (line.match(/[A-Za-z]{3,}/g) ?? []).length
  return nums >= 2 && nums >= words / 3
}

type NumberHit = { number: ExtractedNumber; line: string; tableLike: boolean }

/** Busca cada número en las líneas (en orden de preferencia); las filas de tabla ganan a la prosa. */
function searchNumbers(numbers: ExtractedNumber[], lines: string[], onlyTableLike = false) {
  const found: NumberHit[] = []
  const missing: ExtractedNumber[] = []
  const lineNumbers = lines
    // Encabezados de sección ("3.5 Positional Encoding") no son datos.
    .filter((line) => !/^\s*\d+(\.\d+)+\s+[A-Z][a-z]/.test(line))
    .map((line) => ({ line, nums: extractNumbers(line), tableLike: isTableLike(line) }))
  const candidates = onlyTableLike ? lineNumbers.filter((l) => l.tableLike) : [...lineNumbers.filter((l) => l.tableLike), ...lineNumbers.filter((l) => !l.tableLike)]
  for (const n of numbers) {
    const hit = candidates.find(({ nums }) => nums.some((c) => numbersMatch(n, c.value) && c.decimals >= Math.min(n.decimals, 1)))
    if (hit) found.push({ number: n, line: hit.line, tableLike: hit.tableLike })
    else missing.push(n)
  }
  return { found, missing }
}

const GENERIC_ROW_TERMS = new Set(['model', 'result', 'score', 'table', 'value', 'mean', 'total', 'average', 'baseline', 'method', 'our'])

/**
 * Para un número del texto que no está en la tabla: entre las filas que más palabras comparten con la
 * afirmación, ¿hay un valor muy parecido (≤5 %) pero distinto? Es el patrón "el texto dice 41.0, la tabla 41.8".
 */
export function findRowMismatch(claimText: string, n: ExtractedNumber, lines: string[]): { line: string; value: ExtractedNumber } | null {
  if (n.decimals === 0 && !n.percent) return null
  const claimTerms = new Set(contentTerms(claimText).filter((t) => !GENERIC_ROW_TERMS.has(t)))
  const rows = lines
    .filter(isTableLike)
    .map((line) => {
      const label = line.replace(/[\d.,·×%±()[\]+-]+/g, ' ')
      const rowTerms = new Set(contentTerms(label).filter((t) => !GENERIC_ROW_TERMS.has(t)))
      return { line, overlap: intersectionSize(rowTerms, claimTerms), nums: extractNumbers(line) }
    })
  const bestOverlap = Math.max(0, ...rows.map((r) => r.overlap))
  if (bestOverlap === 0) return null
  const bestRows = rows.filter((r) => r.overlap === bestOverlap)
  // Si alguna de esas filas tiene el valor exacto, no hay discrepancia.
  if (bestRows.some((r) => r.nums.some((c) => numbersMatch(n, c.value)))) return null
  let best: { line: string; value: ExtractedNumber; diff: number } | null = null
  for (const r of bestRows) {
    for (const c of r.nums) {
      if (c.percent !== n.percent || c.decimals !== n.decimals) continue
      const diff = relativeDiff(c.value, n.value)
      if (diff <= 0.05 && (!best || diff < best.diff)) best = { line: r.line, value: c, diff }
    }
  }
  return best ? { line: best.line, value: best.value } : null
}

/** ¿La afirmación es en sí misma un trozo de la tabla (el extractor tomó una fila como afirmación)? */
function quotedFromRegion(quote: string, c: Caption): boolean {
  const q = normalizeForMatch(quote)
  if (q.length < 6) return false
  const region = normalizeForMatch(
    c.doc.lines.slice(Math.max(0, c.line - REGION_LINES_BEFORE), c.line + REGION_LINES_AFTER + 1).join('\n'),
  )
  if (!region.includes(q)) return false
  const nums = extractNumbers(quote).length
  const words = contentTerms(quote).length
  return nums >= 2 && nums * 2 >= words
}

function relativeDiff(a: number, b: number): number {
  return Math.abs(a - b) / Math.max(Math.abs(a), Math.abs(b), 1e-9)
}

// --- Agrupación de afirmaciones repetidas ---

export type ClaimGroup = { claim: Claim; ids: string[] }

export function groupClaims(claims: Claim[]): ClaimGroup[] {
  const groups = new Map<string, ClaimGroup>()
  for (const claim of claims) {
    const key = normalizeForMatch(claim.quote)
    const g = groups.get(key)
    if (g) {
      g.ids.push(claim.id)
      // Representante: la más importante.
      if (g.claim.importance !== 'main' && claim.importance === 'main') g.claim = claim
    } else groups.set(key, { claim, ids: [claim.id] })
  }
  return [...groups.values()]
}

// --- Pares candidatos a contradicción ---

const SUMMARY_SECTION = /abstract|introduction|conclusion|discussion|summary/i
const RESULTS_SECTION = /result|experiment|evaluation|analys|finding|variation/i

type PolarDimension = { name: string; up: RegExp; down: RegExp }

const POLAR: PolarDimension[] = [
  { name: 'direction', up: /\b(increase[sd]?|increasing|rise[sn]?|rose|grew|higher)\b/i, down: /\b(decrease[sd]?|decreasing|declined?|declines|fell|lower|reduced)\b/i },
  { name: 'ranking', up: /\b(outperform(s|ed|ing)?|better than|superior)\b/i, down: /\b(underperform(s|ed|ing)?|worse than|inferior)\b/i },
  {
    name: 'significance',
    up: /\b(?<!not |no |non-|non )(statistically )?significant(ly)? (effect|difference|association|correlation|increase|decrease|improvement)\b/i,
    down: /\b(not|no|non-?)\s*(statistically\s+)?significant/i,
  },
  { name: 'sign', up: /\bpositive(ly)? (effect|association|correlation|relationship)\b/i, down: /\bnegative(ly)? (effect|association|correlation|relationship)\b/i },
]

function polarity(text: string): Map<string, 'up' | 'down'> {
  const result = new Map<string, 'up' | 'down'>()
  for (const d of POLAR) {
    const up = d.up.test(text)
    const down = d.down.test(text)
    if (up !== down) result.set(d.name, up ? 'up' : 'down')
  }
  return result
}

type PairProfile = {
  group: ClaimGroup
  terms: Set<string>
  numbers: { n: ExtractedNumber; context: Set<string> }[]
  polarity: Map<string, 'up' | 'down'>
  summary: boolean
  results: boolean
}

function profile(group: ClaimGroup): PairProfile {
  const { claim } = group
  const text = claim.quote
  const r = claim.references
  return {
    group,
    terms: termSet(text),
    numbers: salientNumbers(text).map((n) => ({
      n,
      context: termSet(text.slice(Math.max(0, n.index - 60), n.index + n.raw.length + 30)),
    })),
    polarity: polarity(text),
    summary: claim.page === 1 || SUMMARY_SECTION.test(claim.section ?? ''),
    results: RESULTS_SECTION.test(claim.section ?? '') || r.tables.length + r.figures.length > 0,
  }
}

export type CandidatePair = {
  a: ClaimGroup
  b: ClaimGroup
  reason: 'numeric' | 'polarity'
  detail: string
  /** Números en conflicto (texto literal de cada afirmación), si reason = 'numeric'. */
  numbers?: [string, string]
  score: number
}

/** Pares de afirmaciones que podrían contradecirse, ordenados por prioridad. */
export function buildCandidatePairs(groups: ClaimGroup[]): CandidatePair[] {
  const profiles = groups.map(profile)
  const pairs: CandidatePair[] = []
  for (let i = 0; i < profiles.length; i++) {
    for (let j = i + 1; j < profiles.length; j++) {
      const A = profiles[i]!
      const B = profiles[j]!
      const shared = intersectionSize(A.terms, B.terms)
      if (shared < 3) continue
      // Casi la misma frase: no es una contradicción, es una repetición.
      if (jaccard(A.terms, B.terms) >= 0.85) continue

      let reason: CandidatePair['reason'] | null = null
      let detail = ''
      const numeric = numericConflict(A, B)
      let numbers: [string, string] | undefined
      if (numeric) {
        reason = 'numeric'
        detail = `${numeric[0]} vs ${numeric[1]}`
        numbers = numeric
      } else if (shared >= 4) {
        for (const [dim, pole] of A.polarity) {
          const other = B.polarity.get(dim)
          if (other && other !== pole) {
            reason = 'polarity'
            detail = `opposite ${dim}`
            break
          }
        }
      }
      if (!reason) continue

      let score = shared + (reason === 'numeric' ? 4 : 1)
      if ((A.summary && B.results) || (B.summary && A.results)) score += 3
      if (A.group.claim.importance === 'main') score += 1
      if (B.group.claim.importance === 'main') score += 1
      const swap = A.group.claim.page > B.group.claim.page
      const [a, b] = swap ? [B.group, A.group] : [A.group, B.group]
      if (swap && numbers) numbers = [numbers[1], numbers[0]]
      detail = numbers ? `${numbers[0]} vs ${numbers[1]}` : detail
      pairs.push({ a, b, reason, detail, numbers, score })
    }
  }
  return pairs.sort((x, y) => y.score - x.score)
}

function numericConflict(A: PairProfile, B: PairProfile): [string, string] | null {
  for (const x of A.numbers) {
    // Si el otro texto contiene el mismo valor, no hay conflicto para este número.
    if (B.numbers.some((y) => numbersMatch(x.n, y.n.value) || numbersMatch(y.n, x.n.value))) continue
    for (const y of B.numbers) {
      if (A.numbers.some((z) => numbersMatch(y.n, z.n.value) || numbersMatch(z.n, y.n.value))) continue
      if (x.n.percent !== y.n.percent) continue
      if ((x.n.decimals > 0) !== (y.n.decimals > 0) && Math.max(x.n.decimals, y.n.decimals) > 0 && !x.n.percent) continue
      const diff = Math.abs(x.n.value - y.n.value) / Math.max(Math.abs(x.n.value), Math.abs(y.n.value), 1e-9)
      if (diff > 0.25) continue
      if (intersectionSize(x.context, y.context) < 1) continue
      return [x.n.raw, y.n.raw]
    }
  }
  return null
}

// --- Comprobación con el modelo ---

const supportSchema = z.object({
  verdict: z.enum(['supports', 'contradicts', 'unclear']),
  quote: z.string(),
  explanation: z.string(),
})

const contradictionSchema = z.object({ contradiction: z.boolean(), explanation: z.string() })

const quantitySchema = z.object({ quantity: z.string(), dataset: z.string(), subject: z.string() })

export type QuantityDescription = z.infer<typeof quantitySchema>

/**
 * Palabras del sujeto que no distinguen nada: el propio trabajo ("our model") y los "contenedores" de una
 * condición ("plots with mulch" ≈ "mulched soil"). Los calificativos (base/big, treatment/control) siguen contando.
 */
const SUBJECT_GENERIC = new Set([
  'our', 'model', 'method', 'proposed', 'approach', 'system', 'network', 'study', 'work', 'paper', 'author',
  'plot', 'group', 'sample', 'participant', 'patient', 'individual', 'site', 'unit', 'arm', 'condition',
])
/**
 * Palabras que el modelo pequeño añade o cambia al describir la misma medida ("test score" / "overall score")
 * o el mismo conjunto de datos ("GLUE" / "GLUE test set", "trial participants" / "population of participants").
 * No incluyen nada que distinga magnitudes (mean/median, accuracy/F1) ni grupos (treatment, control, group).
 */
const QUANTITY_GENERIC = new Set(['score', 'value', 'result', 'test', 'set', 'overall', 'total', 'reported', 'final', 'measure', 'metric'])
const DATASET_GENERIC = new Set(['test', 'set', 'task', 'data', 'dataset', 'benchmark', 'population', 'trial', 'study', 'sample', 'cohort', 'split'])

/**
 * ¿Describen las dos descripciones del modelo la misma magnitud? Misma medida, mismo conjunto de datos
 * (obligatorio: sin él no se puede afirmar nada) y sujetos compatibles ("our model" ≈ "our big model").
 * Medida y conjunto de datos se comparan sin palabras genéricas, aceptando que la descripción corta esté
 * contenida en la larga; el sujeto sigue siendo estricto (base vs big, sistemas distintos → no).
 */
export function sameQuantity(x: QuantityDescription, y: QuantityDescription): boolean {
  const filled = (t: string) => t.trim() !== '' && !/^(none|empty|n\/a|null|unknown|not specified)$/i.test(t.trim())
  const tokens = (t: string) => new Set(contentTermsWithNumbers(t))
  const subset = (p: Set<string>, q: Set<string>) => [...p].every((t) => q.has(t))
  const without = (set: Set<string>, generic: Set<string>) => new Set([...set].filter((t) => !generic.has(t)))

  /** Descripciones equivalentes: núcleos (sin genéricas) iguales, uno contenido en el otro o casi iguales. */
  const equivalent = (a: string, b: string, generic: Set<string>, minJaccard: number) => {
    const ta = tokens(a)
    const tb = tokens(b)
    const ca = without(ta, generic)
    const cb = without(tb, generic)
    // Solo palabras genéricas en ambas ("test score" / "overall score"): basta con compartir alguna.
    if (ca.size === 0 && cb.size === 0) return intersectionSize(ta, tb) > 0
    // Una sin núcleo y la otra con él ("score" / "accuracy"): no se puede afirmar que sea lo mismo.
    if (ca.size === 0 || cb.size === 0) return false
    return subset(ca, cb) || subset(cb, ca) || jaccard(ca, cb) >= minJaccard
  }

  if (!filled(x.quantity) || !filled(y.quantity) || !equivalent(x.quantity, y.quantity, QUANTITY_GENERIC, 0.6)) return false
  // Conjunto de datos: uno contenido en el otro ("WMT 2014 English-French" ⊂ "... translation task") o casi iguales.
  if (!filled(x.dataset) || !filled(y.dataset) || !equivalent(x.dataset, y.dataset, DATASET_GENERIC, 0.8)) return false
  const sx = without(tokens(filled(x.subject) ? x.subject : ''), SUBJECT_GENERIC)
  const sy = without(tokens(filled(y.subject) ? y.subject : ''), SUBJECT_GENERIC)
  return subset(sx, sy) || subset(sy, sx)
}

function contentTermsWithNumbers(text: string): string[] {
  return [...contentTerms(text), ...(text.match(/\d+/g) ?? [])]
}

function where(claim: Claim): string {
  return `${claimWhere(claim)}${claim.section ? `, ${claim.section}` : ''}`
}

// --- Texto frente a filas de tabla (afirmaciones con `tableRow`) ---

export type RowComparison = { row: Claim; cell: { header: string; value: string }; number: ExtractedNumber; cellValue: string }

/** Ventana de texto tras la etiqueta de la fila en la que se buscan sus valores. */
const ROW_WINDOW_CHARS = 80
/** Diferencia relativa máxima para tratar dos valores como la misma magnitud con otro valor. */
const ROW_CONFLICT_MAX_DIFF = 0.25

/** Último tramo de la etiqueta ("Model 1 › Male sex › Odds ratio" → "Odds ratio"), sin acentos ni mayúsculas. */
function rowLabelKey(row: Claim): string {
  return foldText(row.tableRow!.label.split(' › ').at(-1)!).replace(/\s+/g, ' ').trim()
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Compara los números de una afirmación en prosa con las filas de tabla cuya etiqueta menciona
 * ("Aventura 60%" frente a la fila Aventura, columna "Proporción satisfecha" = 57.8%).
 * - Coincidencia: un número tras la etiqueta igual (con su redondeo) a una celda de esa fila.
 * - Conflicto: el primer número tras la etiqueta (o uno precedido por palabras de una cabecera), del
 *   mismo tipo (porcentaje o no) que una única celda candidata, distinto pero cercano (≤ 25 %).
 * Etiquetas de menos de tres letras o compartidas por filas con valores distintos se ignoran salvo
 * que la cabecera las desambigüe.
 */
export function compareWithTableRows(quote: string, rows: Claim[]): { matches: RowComparison[]; conflicts: RowComparison[] } {
  const matches: RowComparison[] = []
  const conflicts: RowComparison[] = []
  const folded = foldText(quote)
  const byLabel = new Map<string, Claim[]>()
  for (const row of rows) {
    const key = rowLabelKey(row)
    if ((key.match(/\p{L}/gu) ?? []).length < 3) continue
    byLabel.set(key, [...(byLabel.get(key) ?? []), row])
  }

  // Menciones de etiquetas (palabra completa), en orden de aparición.
  const mentions: { key: string; start: number; end: number }[] = []
  for (const key of byLabel.keys()) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(key)}(?![\\p{L}\\p{N}])`, 'gu')
    for (const m of folded.matchAll(re)) mentions.push({ key, start: m.index, end: m.index + m[0].length })
  }
  if (mentions.length === 0) return { matches, conflicts }
  mentions.sort((a, b) => a.start - b.start)
  // foldText conserva las posiciones salvo en caracteres combinados: los números se buscan en el texto plegado.
  const numbers = extractNumbers(folded).filter((n) => !n.likelyYear && !mentions.some((m) => n.index >= m.start && n.index < m.end))

  const cellNumbers = (value: string) => extractNumbers(foldText(value))
  const sameKind = (n: ExtractedNumber, value: string) => {
    const first = cellNumbers(value)[0]
    return first !== undefined && first.percent === n.percent
  }

  mentions.forEach((mention, i) => {
    const next = mentions[i + 1]?.start ?? folded.length
    const windowEnd = Math.min(next, mention.end + ROW_WINDOW_CHARS)
    let inWindow = numbers.filter((n) => n.index >= mention.end && n.index < windowEnd)
    // "60% de Aventura": sin números detrás, el último número justo delante.
    if (inWindow.length === 0) {
      const previous = mentions[i - 1]?.end ?? 0
      const before = numbers.filter((n) => n.index < mention.start && n.index >= Math.max(previous, mention.start - 40))
      inWindow = before.slice(-1)
    }
    const candidates = byLabel.get(mention.key)!
    inWindow.forEach((n, position) => {
      // ¿Coincide con alguna celda de alguna fila con esa etiqueta?
      for (const row of candidates) {
        for (const cell of row.tableRow!.cells) {
          if (cellNumbers(cell.value).some((c) => numbersMatch(n, c.value) || numbersMatch(c, n.value))) {
            matches.push({ row, cell, number: n, cellValue: cell.value })
            return
          }
        }
      }
      if (!(n.decimals > 0 || n.percent || Math.abs(n.value) >= 10)) return
      // Palabras justo antes del número (tras la etiqueta): pueden nombrar la columna.
      const context = termSet(folded.slice(Math.max(mention.end, n.index - 40), n.index))
      const options: { row: Claim; cell: { header: string; value: string } }[] = []
      for (const row of candidates) {
        const kind = row.tableRow!.cells.filter((c) => sameKind(n, c.value))
        const named = kind.filter((c) => intersectionSize(termSet(c.header), context) > 0)
        if (named.length > 0) options.push(...named.map((cell) => ({ row, cell })))
        else if (position === 0 && kind.length === 1) options.push({ row, cell: kind[0]! })
      }
      if (options.length !== 1) return
      const { row, cell } = options[0]!
      const c = cellNumbers(cell.value)[0]!
      const scale = n.percent || !c.percent ? 1 : 100
      if (relativeDiff(c.value * scale, n.value) <= ROW_CONFLICT_MAX_DIFF) conflicts.push({ row, cell, number: n, cellValue: cell.value })
    })
  })
  return { matches, conflicts }
}

/** "Table 2" si el título de la tabla empieza por su número; si no, el título entre comillas. */
function tableName(row: Claim): string {
  const label = row.references.tables.find((t) => row.tableRow!.table.startsWith(t))
  return label ?? `the table "${clip(row.tableRow!.table, 80)}"`
}

function tableRowSource(row: Claim): SourceLocation {
  const label = row.references.tables.find((t) => row.tableRow!.table.startsWith(t))
  const src: SourceLocation = { type: 'paper', page: row.page, section: row.section, quote: clip(row.quote, 400), table: label ?? row.tableRow!.table }
  if (typeof row.line === 'number') src.line = row.line
  return src
}

// --- Verificación ---

type SupportEntry = InternalArtifacts['support'][number]

/** Números no encontrados que se obtienen de dos encontrados → nota en inglés ("12.4% matches the relative change from 4.01 to 4.51"). */
function derivedNotes(missing: ExtractedNumber[], found: ExtractedNumber[]): Map<ExtractedNumber, string> {
  const notes = new Map<ExtractedNumber, string>()
  for (const n of missing) {
    const how = derivedValue(n, found)
    if (how) notes.set(n, `${n.raw} matches ${how}`)
  }
  return notes
}

/** Hallazgo de coincidencia parcial: unos valores están en la tabla y otros no (no evaluable). */
function partialMatch(
  group: ClaimGroup,
  claim: Claim,
  labels: string,
  found: ExtractedNumber[],
  missing: ExtractedNumber[],
  hitSources: SourceLocation[],
): NewFinding {
  return {
    check: 'internal',
    claimIds: group.ids,
    verdict: 'cannot_assess',
    severity: 'info',
    title: `Only some reported values found in ${labels}`,
    detail: `${found.map((n) => n.raw).join(', ')} from the claim appear in ${labels}, but ${missing.map((n) => n.raw).join(', ')} could not be found there, so the claim cannot be fully checked against it.`,
    sources: [...hitSources, claimSource(claim)],
  }
}

async function internalCheck(ctx: CheckContext, options: InternalCheckOptions = {}): Promise<CheckResult<InternalArtifacts>> {
  const maxSupportCalls = options.maxSupportLlmCalls ?? MAX_SUPPORT_LLM_CALLS
  const maxPairCalls = options.maxPairLlmCalls ?? MAX_PAIR_LLM_CALLS
  const ask = options.ask ?? createLlmAsker({ label: `${ctx.paperId} internal` }).ask
  const { signal } = ctx

  if (ctx.claims.length === 0) {
    return { status: 'skipped', reason: 'No claims were extracted from the paper', findings: [], artifacts: { support: [], comparedPairs: 0 } }
  }

  ctx.progress({ message: 'Locating tables and figures' })
  const pages = buildDocPages(ctx)
  const captions = findCaptions(pages)
  const tableCaptions = captions.filter((c) => c.key.includes('table:'))
  const findings: NewFinding[] = []
  const supportByGroup = new Map<ClaimGroup, { status: SupportEntry['status']; sources: SourceLocation[] }>()
  const allGroups = groupClaims(ctx.claims)
  // Las afirmaciones hechas a partir de una fila de tabla no se "apoyan" en su propia tabla (sería
  // circular): su verificación es la de los datos. Aquí solo sirven para contrastar el texto (paso 1b).
  const tableRowGroups = allGroups.filter((g) => g.claim.tableRow)
  for (const g of tableRowGroups) supportByGroup.set(g, { status: 'none', sources: [] })
  const groups = allGroups.filter((g) => !g.claim.tableRow)
  const missingRefs = new Map<string, { label: string; groups: ClaimGroup[] }>()
  type LlmCandidate = { group: ClaimGroup; caption: Caption; priority: number }
  const llmCandidates: LlmCandidate[] = []

  // 1) Apoyo determinista. Primero las afirmaciones que citan tablas/figuras, luego el resto
  //    (los resúmenes del abstract/conclusión se enlazan con las afirmaciones de resultados ya apoyadas).
  const withItems = groups.filter((g) => itemRefsOf(g.claim).length > 0)
  const withoutItems = groups.filter((g) => itemRefsOf(g.claim).length === 0)
  let processed = 0
  const tick = () => {
    if (processed++ % 10 === 0) ctx.progress({ message: `Checking in-paper support for ${groups.length} claims`, done: processed - 1, total: groups.length })
  }

  for (const group of withItems) {
    signal.throwIfAborted()
    tick()
    const { claim } = group
    const numbers = salientNumbers(claim.quote)
    const sources: SourceLocation[] = []
    let status: SupportEntry['status'] = 'weak'

    const located: Caption[] = []
    for (const ref of itemRefsOf(claim)) {
      const key = referenceKey(ref)
      if (key.kind === 'other') continue
      const caption = locate(captions, key.key)
      if (caption) {
        if (!located.includes(caption)) located.push(caption)
        sources.push(docSource(caption.doc, caption.doc.lines[caption.line]!, caption.label))
      } else if (key.kind === 'table' || key.kind === 'figure') {
        const entry = missingRefs.get(key.key) ?? { label: ref.replace(/(\d)[a-z]$/, '$1'), groups: [] }
        if (!entry.groups.includes(group)) entry.groups.push(group)
        missingRefs.set(key.key, entry)
      }
    }
    if (located.length === 0) {
      supportByGroup.set(group, { status: 'none', sources })
      continue
    }

    const items = located.filter((c) => c.key.includes('table:') || c.key.includes('figure:'))
    // Solo ecuaciones/apéndices: existen, que es todo lo que se puede comprobar aquí.
    if (items.length === 0) status = 'supported'
    let checked = false

    // La "afirmación" es una fila copiada de la tabla: el apoyo es la propia tabla.
    const source = items.find((c) => quotedFromRegion(claim.quote, c))
    if (source) {
      supportByGroup.set(group, { status: 'supported', sources: [docSource(source.doc, claim.quote, source.label)] })
      continue
    }

    if (numbers.length > 0 && items.length > 0) {
      const found = new Map<ExtractedNumber, NumberHit & { caption: Caption }>()
      for (const wholePage of [false, true]) {
        for (const c of items) {
          const res = searchNumbers(numbers.filter((n) => !found.has(n)), evidenceLines(c, claim.quote, wholePage))
          for (const hit of res.found) if (!found.has(hit.number)) found.set(hit.number, { ...hit, caption: c })
        }
      }
      const hits = [...found.values()]
      const derived = derivedNotes(numbers.filter((n) => !found.has(n)), hits.map((h) => h.number))
      const missing = numbers.filter((n) => !found.has(n) && !derived.has(n))

      if (hits.length > 0) {
        const hitSources = hits.map((h) => docSource(h.caption.doc, h.line, h.caption.label))
        sources.push(...hitSources)
        const inTable = hits.some((h) => h.tableLike)
        const labels = [...new Set(hits.map((h) => h.caption.label))].join(', ')
        // Verificada si aparece algún número poco ambiguo (o todos) y no falta ninguno poco ambiguo;
        // si faltan, la coincidencia es parcial y no se puede evaluar (CONTRACT v2.1).
        if ((hits.some((h) => informative(h.number)) || missing.length === 0) && !missing.some(informative)) {
          checked = true
          status = 'supported'
          findings.push({
            check: 'internal',
            claimIds: group.ids,
            verdict: 'verified',
            severity: 'info',
            title: inTable ? `Reported values found in ${labels}` : `Reported values found in the text near ${labels}`,
            detail:
              `${hits.map((h) => h.number.raw).join(', ')} from the claim appear ${inTable ? 'in' : 'on the same page as'} ${labels}.` +
              [...derived.values()].map((note) => ` ${note}.`).join('') +
              (missing.length > 0 ? ` Not found there: ${missing.map((n) => n.raw).join(', ')}.` : ''),
            sources: [...hitSources, claimSource(claim)],
          })
        } else if (hits.some((h) => informative(h.number))) {
          findings.push(partialMatch(group, claim, labels, hits.map((h) => h.number), missing, hitSources))
        }
      }

      for (const n of missing) {
        const mismatch = items
          .filter((c) => c.key.includes('table:'))
          .map((c) => ({ c, m: findRowMismatch(claim.quote, n, evidenceLines(c, claim.quote)) }))
          .find((x) => x.m)
        if (!mismatch?.m) continue
        checked = true
        const { c, m } = mismatch
        findings.push({
          check: 'internal',
          claimIds: group.ids,
          verdict: 'contradicted',
          severity: 'minor',
          title: `Value differs from ${c.label}: ${n.raw} in the text vs ${m.value.raw} in the table`,
          detail: `The claim reports ${n.raw}, but the closest matching row of ${c.label} (${docWhere(c.doc, m.line)}) shows ${m.value.raw}: "${clip(m.line, 160)}".`,
          sources: [claimSource(claim), docSource(c.doc, m.line, c.label)],
        })
      }
    }
    if (!checked && items.length > 0) {
      const priority = (claim.importance === 'main' ? 2 : 0) + (['result', 'comparison', 'conclusion'].includes(claim.type) ? 1 : 0)
      llmCandidates.push({ group, caption: items[0]!, priority })
    }
    supportByGroup.set(group, { status, sources })
  }

  const supportedBodyGroups = withItems.filter((g) => supportByGroup.get(g)?.status !== 'none')

  for (const group of withoutItems) {
    signal.throwIfAborted()
    tick()
    const { claim } = group
    const r = claim.references
    const numbers = salientNumbers(claim.quote)
    const sources: SourceLocation[] = []
    let status: SupportEntry['status'] = 'none'

    // ¿Están sus números en alguna tabla? (p. ej. el abstract repite un resultado). Gana la tabla con más coincidencias.
    if (numbers.some(informative)) {
      const best = tableCaptions
        .map((c) => ({ c, res: searchNumbers(numbers, evidenceLines(c, claim.quote), true) }))
        .filter(({ res }) => res.found.some((h) => informative(h.number)))
        .sort((x, y) => y.res.found.length - x.res.found.length)[0]
      const derived = best ? derivedNotes(best.res.missing, best.res.found.map((h) => h.number)) : new Map<ExtractedNumber, string>()
      if (best) best.res.missing = best.res.missing.filter((n) => !derived.has(n))
      if (best && best.res.missing.some(informative)) {
        // Solo una parte de los valores está en la tabla: coincidencia parcial, no evaluable.
        const { c, res } = best
        status = 'weak'
        const hitSources = res.found.map((h) => docSource(c.doc, h.line, c.label))
        sources.push(...hitSources)
        findings.push(partialMatch(group, claim, c.label, res.found.map((h) => h.number), res.missing, hitSources))
      } else if (best) {
        const { c, res } = best
        status = 'supported'
        const hitSources = res.found.map((h) => docSource(c.doc, h.line, c.label))
        sources.push(...hitSources)
        findings.push({
          check: 'internal',
          claimIds: group.ids,
          verdict: 'verified',
          severity: 'info',
          title: `Reported values match ${c.label}`,
          detail:
            `The claim does not cite a table, but ${res.found.map((h) => h.number.raw).join(', ')} appear in ${c.label} (${docWhere(c.doc, c.doc.lines[c.line] ?? '')}).` +
            [...derived.values()].map((note) => ` ${note}.`).join('') +
            (res.missing.length > 0 ? ` Not found there: ${res.missing.map((n) => n.raw).join(', ')}.` : ''),
          sources: [...hitSources, claimSource(claim)],
        })
      }
    }

    if (status === 'none') {
      const terms = termSet(claim.quote)
      const related = (overlap: number, size: number) => overlap >= 4 && overlap / Math.max(Math.min(terms.size, size), 1) >= 0.4
      // Un pie de tabla/figura que trata lo mismo ("The Transformer generalizes well to English constituency parsing").
      const caption = captions
        .filter((c) => (c.key.includes('table:') || c.key.includes('figure:')) && c.strength === 'strict')
        .map((c) => {
          const capTerms = termSet(captionText(c))
          return { c, overlap: intersectionSize(terms, capTerms), size: capTerms.size }
        })
        .filter(({ overlap, size }) => related(overlap, size))
        .sort((x, y) => y.overlap - x.overlap)[0]
      // O una afirmación de otra parte del artículo que sí apunta a una tabla/figura.
      const body = supportedBodyGroups
        .filter((g) => g.claim.page !== claim.page)
        .map((g) => {
          const t = termSet(g.claim.quote)
          return { g, overlap: intersectionSize(terms, t), size: t.size }
        })
        .filter(({ overlap, size }) => related(overlap, size))
        .sort((x, y) => y.overlap - x.overlap)[0]
      if (caption) {
        status = 'weak'
        sources.push(docSource(caption.c.doc, caption.c.doc.lines[caption.c.line]!, caption.c.label))
      }
      if (body) {
        status = 'weak'
        sources.push(claimSource(body.g.claim))
      }
      if (status === 'none' && (r.citations.length > 0 || claim.citedReferences.length > 0)) status = 'weak'
    }

    if (status === 'none' && claim.importance === 'main' && ['result', 'comparison', 'conclusion'].includes(claim.type)) {
      // Sin evidencia no hay veredicto: no se puede evaluar dentro del artículo (no es una contradicción).
      findings.push({
        check: 'internal',
        claimIds: group.ids,
        verdict: 'cannot_assess',
        severity: 'minor',
        title: 'No in-paper evidence cited',
        detail:
          'This main claim cannot be assessed within the paper: it does not point to any table, figure, supplementary item or citation, its values were not found in any table, and no related result elsewhere in the paper was identified.',
        sources: [claimSource(claim)],
      })
    }
    supportByGroup.set(group, { status, sources })
  }

  for (const { label, groups: affected } of missingRefs.values()) {
    const first = affected[0]!.claim
    findings.push({
      check: 'internal',
      claimIds: affected.flatMap((g) => g.ids),
      verdict: 'cannot_assess',
      severity: 'minor',
      title: `${label} is cited but not found in the paper`,
      detail: `No caption for ${label} was found in the extracted text of the paper${ctx.supplements.length > 0 ? ' or its supplementary PDFs' : ''}, so the claim cannot be checked against it. It may be missing, mislabeled, or rendered as an image.`,
      sources: [claimSource(first)],
    })
  }

  // 1b) Texto frente a las filas de tabla: un número del texto que no coincide con la celda de la fila
  //     que nombra es una contradicción; si todos coinciden, la tabla apoya la afirmación.
  const tableRows = tableRowGroups.map((g) => g.claim)
  const resolvedByRows = new Set<ClaimGroup>()
  if (tableRows.length > 0) {
    for (const group of groups) {
      const { claim } = group
      const { matches, conflicts } = compareWithTableRows(claim.quote, tableRows)
      const entry = supportByGroup.get(group)!
      for (const c of conflicts) {
        const name = tableName(c.row)
        // Ya señalado por la comparación con el pie de la tabla.
        if (findings.some((f) => f.verdict === 'contradicted' && f.claimIds.includes(claim.id) && f.title.includes(`${c.number.raw} in the text`))) continue
        resolvedByRows.add(group)
        findings.push({
          check: 'internal',
          claimIds: group.ids,
          verdict: 'contradicted',
          severity: claim.importance === 'main' ? 'major' : 'minor',
          title: `Value differs from ${name}: ${c.number.raw} in the text vs ${c.cellValue} in the table`,
          detail: `The claim reports ${c.number.raw} for "${c.row.tableRow!.label}", but that row of ${name} (${claimWhere(c.row)}) shows ${c.cell.header} = ${c.cellValue}: "${clip(c.row.quote, 160)}".`,
          sources: [claimSource(claim), tableRowSource(c.row)],
        })
      }
      if (conflicts.length > 0 || matches.length === 0 || entry.status === 'supported') continue
      if (!matches.some((m) => informative(m.number))) continue
      resolvedByRows.add(group)
      const rows = [...new Set(matches.map((m) => m.row))]
      entry.status = 'supported'
      entry.sources.push(...rows.map(tableRowSource))
      // Ya no falta evidencia en el artículo.
      for (let i = findings.length - 1; i >= 0; i--) {
        const f = findings[i]!
        if (f.title === 'No in-paper evidence cited' && f.claimIds.includes(claim.id)) findings.splice(i, 1)
      }
      findings.push({
        check: 'internal',
        claimIds: group.ids,
        verdict: 'verified',
        severity: 'info',
        title: `Reported values match ${tableName(rows[0]!)}`,
        detail: `${matches.map((m) => `${m.number.raw} (${m.row.tableRow!.label}, ${m.cell.header} = ${m.cellValue})`).join('; ')} appear in the corresponding row${rows.length > 1 ? 's' : ''} of ${tableName(rows[0]!)}.`,
        sources: [...rows.map(tableRowSource), claimSource(claim)],
      })
    }
  }

  // 2) Apoyo con el modelo para tablas/figuras sin números coincidentes.
  for (let i = llmCandidates.length - 1; i >= 0; i--) if (resolvedByRows.has(llmCandidates[i]!.group)) llmCandidates.splice(i, 1)
  llmCandidates.sort((a, b) => b.priority - a.priority)
  const supportBatch = llmCandidates.slice(0, maxSupportCalls)
  for (const [i, { group, caption }] of supportBatch.entries()) {
    signal.throwIfAborted()
    ctx.progress({ message: `Verifying ${i + 1} of ${supportBatch.length} table and figure passages`, done: i, total: supportBatch.length })
    const { claim } = group
    const region = evidenceLines(caption, claim.quote).join('\n').slice(0, MAX_REGION_PROMPT_CHARS)
    const answer = await ask({
      system: SUPPORT_SYSTEM_PROMPT,
      user: buildSupportUserPrompt({ claim: claim.quote, label: caption.label, passage: region }),
      schema: supportSchema,
      signal,
    })
    if (!answer) continue
    const quote = verifyQuote(answer.quote, region)
    if (!quote) continue
    const entry = supportByGroup.get(group)!
    // La cita debe salir de la tabla o del pie (no de la prosa de alrededor, que son otras afirmaciones)
    // y tratar lo mismo que la afirmación.
    const evidence = normalizeForMatch([...captionBlock(caption), ...evidenceLines(caption, claim.quote).filter(isTableLike)].join('\n'))
    const relevant =
      evidence.includes(normalizeForMatch(quote)) && (isTableLike(quote) || intersectionSize(termSet(quote), termSet(claim.quote)) >= 2)
    if (answer.verdict === 'supports' && relevant) {
      entry.status = 'supported'
      const src = docSource(caption.doc, quote, caption.label)
      entry.sources.push(src)
      findings.push({
        check: 'internal',
        claimIds: group.ids,
        verdict: 'verified',
        severity: 'info',
        title: `${caption.label} supports the claim`,
        detail: clip(answer.explanation, 400) || `${caption.label} shows what the claim states.`,
        sources: [src, claimSource(claim)],
      })
    } else if (answer.verdict === 'contradicts') {
      // Solo se acepta si la cita del modelo contiene un valor cercano pero distinto a uno de la afirmación.
      const regionNumbers = extractNumbers(region)
      const quoteNumbers = extractNumbers(quote)
      const confirmed = salientNumbers(claim.quote).some(
        (n) =>
          (n.decimals > 0 || n.percent) &&
          !regionNumbers.some((c) => numbersMatch(n, c.value)) &&
          quoteNumbers.some((c) => c.decimals === n.decimals && relativeDiff(c.value, n.value) <= 0.05),
      )
      if (!confirmed) continue
      findings.push({
        check: 'internal',
        claimIds: group.ids,
        verdict: 'contradicted',
        severity: 'minor',
        title: `${caption.label} appears to show a different value`,
        detail: clip(answer.explanation, 400),
        sources: [claimSource(claim), docSource(caption.doc, quote, caption.label)],
      })
    }
  }

  // 3) Contradicciones entre afirmaciones. Presupuesto en llamadas al modelo (no en pares): en los pares
  //    numéricos el modelo describe qué mide cada número (descripciones reutilizables) y el código compara.
  ctx.progress({ message: 'Comparing claims for contradictions' })
  const candidates = buildCandidatePairs(groups)
  const descriptions = new Map<string, QuantityDescription | null>()
  const mergedContradictions = new Map<string, NewFinding>()
  let pairCalls = 0
  let comparedPairs = 0
  const describe = async (claim: Claim, number: string) => {
    const key = `${claim.id}|${number}`
    if (!descriptions.has(key)) {
      pairCalls++
      descriptions.set(
        key,
        await ask({ system: QUANTITY_SYSTEM_PROMPT, user: buildQuantityUserPrompt({ sentence: claim.quote, number }), schema: quantitySchema, signal }),
      )
    }
    return descriptions.get(key) ?? null
  }

  for (const [i, pair] of candidates.entries()) {
    signal.throwIfAborted()
    const a = pair.a.claim
    const b = pair.b.claim
    const needed = pair.numbers
      ? [`${a.id}|${pair.numbers[0]}`, `${b.id}|${pair.numbers[1]}`].filter((k) => !descriptions.has(k)).length
      : 1
    if (pairCalls + needed > maxPairCalls) break
    ctx.progress({ message: `Checking ${i + 1} of ${Math.min(candidates.length, maxPairCalls)} possible contradictions`, done: i, total: Math.min(candidates.length, maxPairCalls) })

    let explanation: string
    if (pair.numbers) {
      const [x, y] = pair.numbers
      const dx = await describe(a, x)
      const dy = await describe(b, y)
      if (!dx || !dy) continue
      comparedPairs++
      if (!sameQuantity(dx, dy)) continue
      explanation = `Both report the ${dx.quantity}${dx.dataset.trim() ? ` on ${dx.dataset.trim()}` : ''}${dx.subject.trim() ? ` for ${dx.subject.trim()}` : ''}, but give ${x} and ${y}.`
    } else {
      pairCalls++
      const answer = await ask({
        system: CONTRADICTION_SYSTEM_PROMPT,
        user: buildContradictionUserPrompt({ a: a.quote, aWhere: where(a), b: b.quote, bWhere: where(b) }),
        schema: contradictionSchema,
        signal,
      })
      if (!answer) continue
      comparedPairs++
      if (!answer.contradiction) continue
      explanation = clip(answer.explanation, 300)
    }
    const severity: Severity = a.importance === 'main' || b.importance === 'main' ? 'major' : 'minor'
    // Varias afirmaciones (p. ej. dos frases del abstract) contra la misma: un solo hallazgo.
    const mergeKey = pair.numbers ? `${b.id}|${pair.numbers[1]}` : null
    const existing = mergeKey ? mergedContradictions.get(mergeKey) : undefined
    if (existing) {
      for (const id of pair.a.ids) if (!existing.claimIds.includes(id)) existing.claimIds.push(id)
      existing.sources.push(claimSource(a))
      if (severity === 'major') existing.severity = 'major'
      continue
    }
    const finding: NewFinding = {
      check: 'internal',
      claimIds: [...pair.a.ids, ...pair.b.ids],
      verdict: 'contradicted',
      severity,
      title:
        pair.reason === 'numeric'
          ? `Inconsistent values within the paper (${pair.detail})`
          : `Claims on ${claimWhere(a)} and ${claimWhere(b)} point in opposite directions`,
      detail: `${where(a)} says "${clip(a.quote, 200)}", while ${where(b)} says "${clip(b.quote, 200)}". ${explanation}`.trim(),
      sources: [claimSource(a), claimSource(b)],
    }
    findings.push(finding)
    if (mergeKey) mergedContradictions.set(mergeKey, finding)
  }

  // 4) Documentos de contexto (README de los autores): tamaños de muestra distintos.
  findings.push(...compareContextCounts(ctx))

  ctx.progress({ message: 'Internal consistency check finished', done: groups.length, total: groups.length })

  const support: SupportEntry[] = []
  for (const group of allGroups) {
    const s = supportByGroup.get(group)!
    for (const claimId of group.ids) support.push({ claimId, status: s.status, sources: s.sources })
  }
  const order = new Map(ctx.claims.map((c, i) => [c.id, i]))
  support.sort((x, y) => order.get(x.claimId)! - order.get(y.claimId)!)

  return { status: 'completed', findings, artifacts: { support, comparedPairs } }
}

// --- Contexto: conteos de muestra en el README frente al artículo ---

const COUNT_NOUNS = 'participants|patients|subjects|samples|sites|plots|individuals|respondents|animals|mice|households|cases|controls|trees|cores'
const COUNT_PATTERN = new RegExp(`\\b(\\d{1,3}(?:,\\d{3})+|\\d+)\\s+(?:[a-z-]+\\s+)?(${COUNT_NOUNS})\\b`, 'gi')

type CountMention = { value: number; noun: string; text: string; line: number }

export function countMentions(text: string): CountMention[] {
  const result: CountMention[] = []
  text.split('\n').forEach((lineText, line) => {
    for (const m of lineText.matchAll(COUNT_PATTERN)) {
      result.push({ value: Number(m[1]!.replace(/,/g, '')), noun: m[2]!.toLowerCase(), text: lineText, line })
    }
  })
  return result
}

function compareContextCounts(ctx: CheckContext): NewFinding[] {
  if (ctx.contextDocs.length === 0) return []
  const paper = ctx.pdf.pages.flatMap((p) => countMentions(p.text).map((m) => ({ ...m, page: p.page, startLine: p.startLine })))
  const findings: NewFinding[] = []
  const reported = new Set<string>()
  for (const doc of ctx.contextDocs) {
    for (const m of countMentions(doc.text)) {
      if (reported.has(m.noun)) continue
      const inPaper = paper.filter((p) => p.noun === m.noun)
      if (inPaper.length === 0 || inPaper.some((p) => p.value === m.value)) continue
      // Solo si el artículo da un único valor para ese sustantivo (si da varios, son subconjuntos distintos).
      const values = new Set(inPaper.map((p) => p.value))
      if (values.size !== 1) continue
      reported.add(m.noun)
      const p = inPaper[0]!
      findings.push({
        check: 'internal',
        claimIds: [],
        verdict: 'contradicted',
        severity: 'minor',
        title: `Different number of ${m.noun} in ${doc.path} and in the paper`,
        detail: `${doc.path} mentions ${m.value} ${m.noun}, but the paper reports ${p.value} ${m.noun}.`,
        sources: [
          typeof p.startLine === 'number'
            ? { type: 'paper', page: p.page, line: p.startLine + p.line, quote: clip(p.text) }
            : { type: 'paper', page: p.page, quote: clip(p.text) },
          { type: 'file', path: doc.path, line: m.line + 1, quote: clip(m.text) },
        ],
      })
    }
  }
  return findings
}
