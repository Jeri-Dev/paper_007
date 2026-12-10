// Niveles 1 (explícito en el artículo) y 2 (coherencia) deterministas.
// - Ubicación primaria (Results/Methods, tabla, pie de figura): la propia ubicación documenta la afirmación.
// - Resumen o interpretación (Abstract/Introduction/Discussion/Conclusion): hace falta evidencia en otra
//   parte del artículo (nunca su propia frase, ni otro resumen).
// - Apoyo determinista: una unidad de evidencia (celdas cercanas de una tabla, frases contiguas) contiene
//   los mismos números (con redondeo) y comparte los términos de la magnitud; parcial si solo algunos.
// - Coherencia: la misma magnitud en otra ubicación con el mismo valor → consistent. Las discrepancias
//   ("inconsistent") solo las declara el juez con cita validada: aquí no se puede demostrar que dos
//   números distintos sean la misma magnitud (mismo modelo, población y análisis).

import type { Claim } from '../claims.js'
import type { PaperLevel } from './types.js'
import type { Atom } from './atomize.js'
import { tableLabelOf } from './atomize.js'
import {
  salientTerms,
  SUMMARY_SECTION,
  tableKey,
  tableOf,
  windowOf,
  type EvidenceIndex,
  type IndexedEvidence,
} from './evidence-index.js'
import { dataNumbers, extractAuditNumbers, looseKey, numberStrength, sameValue, type AuditNumber } from './numbers.js'

export type ClaimRole = 'primary' | 'summary'

export type Unit = {
  items: IndexedEvidence[]
  /** Índices de los números de la subafirmación encontrados. */
  covered: Set<number>
  shared: Set<string>
}

export type SubWork = {
  atom: Atom
  nums: AuditNumber[]
  /** Términos que identifican la magnitud. */
  terms: Set<string>
}

export type PaperDecision = {
  status: PaperLevel | 'unresolved'
  evidence: IndexedEvidence[]
  own: boolean
  note: string
}

// --- Propia ubicación y papel de la afirmación ---

function rowLabelKeys(label: string): { full: string; last: string } {
  const parts = label.split('›').map((p) => p.trim()).filter(Boolean)
  return { full: looseKey(label), last: looseKey(parts.at(-1) ?? label) }
}

function rowMatches(locRow: string | undefined, context: string, label: string): boolean {
  const { full, last } = rowLabelKeys(label)
  if (locRow) {
    const r = looseKey(locRow)
    if (!r) return false
    return r === full || r === last || full.endsWith(r) || r.endsWith(last) || (r.length >= 8 && full.includes(r))
  }
  return last.length >= 4 && looseKey(context).includes(last)
}

function isTableClaim(claim: Claim): boolean {
  return Boolean(claim.tableRow) || /^\s*(?:supplementary\s+)?table\b/i.test(claim.section ?? '')
}

/** Evidencias del registro que son la propia ubicación de la afirmación. */
export function ownItems(claim: Claim, index: EvidenceIndex): IndexedEvidence[] {
  const nearPage = (e: IndexedEvidence) => e.page !== null && e.page >= claim.page - 1 && e.page <= claim.page + 1
  const paper = index.corpus.filter((e) => e.evidence.source.kind === 'paper' && nearPage(e))
  if (claim.tableRow) {
    const row = claim.tableRow
    const key = tableKey(tableLabelOf(row.table))
    return paper.filter(
      (e) =>
        e.isTable &&
        (key === null || tableKey(tableOf(e.evidence)) === key || tableKey(e.evidence.context) === key) &&
        rowMatches(e.evidence.location.row, e.evidence.context, row.label),
    )
  }
  const q = looseKey(claim.quote)
  if (q.length < 8) return []
  const tableLike = isTableClaim(claim)
  return paper.filter((e) => {
    if (e.page !== claim.page && e.page !== claim.page + 1) return false
    const k = e.key
    if (!k) return false
    if (k.length >= 15 && q.includes(k)) return true
    if (k.length >= 15 && k.includes(q)) return true
    // La cita empieza o acaba en esta evidencia (cita que cruza dos frases).
    if (k.length >= 15 && q.length >= 30 && (k.includes(q.slice(0, 30)) || k.includes(q.slice(-30)))) return true
    // Celdas cortas de la tabla que la afirmación transcribe.
    return tableLike && e.isTable && k.length >= 2 && q.includes(k) && e.page === claim.page
  })
}

/** ¿Es un resumen/interpretación (necesita evidencia en otra parte) o una ubicación primaria? */
export function claimRole(claim: Claim, own: IndexedEvidence[]): ClaimRole {
  if (isTableClaim(claim)) return 'primary'
  if (claim.section && SUMMARY_SECTION.test(claim.section)) return 'summary'
  const sections = own.filter((e) => !e.isTable && !e.isFigure && e.section).map((e) => e.section!)
  if (sections.length > 0 && sections.filter((s) => SUMMARY_SECTION.test(s)).length * 2 > sections.length) return 'summary'
  return 'primary'
}

// --- Subafirmaciones ---

export function subWork(atom: Atom): SubWork {
  const nums = atom.cell ? extractAuditNumbers(atom.cell.value) : dataNumbers(atom.text)
  const terms = atom.cell ? salientTerms(`${atom.cell.row.split('›').join(' ')} ${atom.cell.column}`) : salientTerms(atom.text)
  return { atom, nums, terms }
}

/** Número que no identifica nada por sí solo (entero pequeño, año, valor p). */
/**
 * Términos compartidos necesarios para aceptar que es la misma magnitud: pocos con un número preciso
 * (≥ 3 cifras, notación científica), más con uno de 2 cifras y la mayoría si solo hay enteros pequeños,
 * años o valores p (coinciden por casualidad).
 */
function termsNeeded(sub: SubWork, covered: Set<number>, strict: boolean, lenient = false): number {
  const s = sub.terms.size
  const strengths = [...covered].map((i) => numberStrength(sub.nums[i]!))
  // Proporción de los términos, con tope si hay un número que identifica (sin él, casi todos los términos).
  let need = strengths.includes('strong')
    ? Math.min(3, Math.max(2, Math.ceil(0.25 * s)))
    : strengths.includes('medium')
      ? Math.min(4, Math.max(3, Math.ceil(0.4 * s)))
      : lenient
        ? Math.min(4, Math.max(3, Math.ceil(0.6 * s)))
        : Math.max(3, Math.ceil(0.6 * s))
  if (strict) need = Math.max(need, 3)
  return Math.min(need, s)
}

/** ¿Comparten bastantes términos para ser la misma magnitud? */
export function termsOk(sub: SubWork, unit: Unit, strict = false, lenient = false): boolean {
  if (sub.terms.size === 0) return !strict
  return unit.shared.size >= termsNeeded(sub, unit.covered, strict, lenient)
}

type UnitOptions = { targets?: Set<number>; requireTerms?: boolean; strict?: boolean; lenient?: boolean }

/** ¿El número `m` de la evidencia `e` documenta el número `n` de la subafirmación? */
function matches(n: AuditNumber, m: AuditNumber, e: IndexedEvidence): boolean {
  if (!sameValue(n, m)) return false
  if (m.percent !== n.percent && !e.isTable) return false
  return !(m.decimals === 0 && n.decimals > 0 && !m.scientific && !n.scientific)
}

/**
 * Mejor unidad de evidencia (celdas cercanas de una tabla, frases contiguas) para los números de la
 * subafirmación (o solo `targets`) dentro de `pool`; con `requireTerms`, solo unidades con términos suficientes.
 */
export function bestUnit(sub: SubWork, pool: IndexedEvidence[], options: UnitOptions = {}): Unit | null {
  const targets = options.targets ?? new Set(sub.nums.map((_, i) => i))
  if (targets.size === 0) return null
  const hits = new Map<IndexedEvidence, Set<number>>()
  for (const e of pool) {
    const found = new Set<number>()
    // "%" frente a un número sin "%" solo en tablas (la unidad suele ir en la cabecera).
    // Un entero en la evidencia no documenta un decimal de la afirmación ("18 risk loci" no es "17.7").
    for (const i of targets) if (e.numbers.some((m) => matches(sub.nums[i]!, m, e))) found.add(i)
    if (found.size > 0) hits.set(e, found)
  }
  if (hits.size === 0) return null
  const byContainer = new Map<string, IndexedEvidence[]>()
  for (const e of hits.keys()) byContainer.set(e.container, [...(byContainer.get(e.container) ?? []), e])
  let best: (Unit & { score: number }) | null = null
  for (const [e] of hits) {
    const w = windowOf(e)
    const items = byContainer.get(e.container)!.filter((x) => Math.abs(x.order - e.order) <= w)
    const covered = new Set<number>()
    const terms = new Set<string>()
    for (const x of items) {
      for (const i of hits.get(x)!) covered.add(i)
      for (const t of x.terms) terms.add(t)
    }
    const shared = new Set([...sub.terms].filter((t) => terms.has(t)))
    const unit: Unit = { items: items.sort((a, b) => a.order - b.order), covered, shared }
    if (options.requireTerms && !termsOk(sub, unit, options.strict, options.lenient)) continue
    // Más números cubiertos, luego más términos, luego menos piezas; el artículo antes que suplementos/correcciones.
    // La misma forma ("4.1%" para "4%") pesa como 5 términos.
    const sameForm = [...covered].filter((i) => items.some((x) => x.numbers.some((m) => matches(sub.nums[i]!, m, x) && m.percent === sub.nums[i]!.percent))).length
    const score = covered.size * 1000 + sameForm * 50 + shared.size * 10 - items.length + (e.evidence.source.kind === 'paper' ? 1 : 0)
    if (!best || score > best.score) best = { ...unit, score }
  }
  return best ? { items: best.items, covered: best.covered, shared: best.shared } : null
}

/**
 * Cubre los números de la subafirmación con hasta 4 unidades, cada una con sus propios términos
 * compartidos (p. ej. el recuento en una tabla y la duración del seguimiento en Métodos).
 */
export function coverNumbers(sub: SubWork, pool: IndexedEvidence[], strict = false, lenient = false): { units: Unit[]; covered: Set<number>; items: IndexedEvidence[] } {
  const covered = new Set<number>()
  const units: Unit[] = []
  for (let k = 0; k < 4 && covered.size < sub.nums.length; k++) {
    const targets = new Set(sub.nums.map((_, i) => i).filter((i) => !covered.has(i)))
    const unit = bestUnit(sub, pool, { targets, requireTerms: true, strict, lenient })
    if (!unit) break
    units.push(unit)
    for (const i of unit.covered) covered.add(i)
  }
  const items = [...new Set(units.flatMap((u) => u.items))]
  return { units, covered, items }
}

/** ¿Algún número de la unidad identifica la magnitud (no solo valores p o enteros pequeños)? */
function hasStrongHit(sub: SubWork, unit: Unit): boolean {
  return [...unit.covered].some((i) => numberStrength(sub.nums[i]!) === 'strong')
}

const NEGATION = /\b(?:not|no|never|neither|nor|none|cannot|failed\s+to|did\s+not|does\s+not|was\s+not|were\s+not|unable)\b/i

/** Apoyo cualitativo determinista: casi todos los términos de la subafirmación en una misma frase, sin negación cruzada. */
export function qualitativeMatch(sub: SubWork, pool: IndexedEvidence[]): IndexedEvidence | null {
  const salient = [...sub.terms]
  if (salient.length < 4) return null
  let best: { e: IndexedEvidence; shared: number } | null = null
  for (const e of pool) {
    const shared = salient.filter((t) => e.textTerms.has(t)).length
    if (shared / salient.length < 0.8 || shared < 4) continue
    if (NEGATION.test(sub.atom.text) !== NEGATION.test(e.evidence.text)) continue
    if (!best || shared > best.shared) best = { e, shared }
  }
  return best?.e ?? null
}

function numbersInQuote(sub: SubWork): Set<number> {
  const quoteNums = extractAuditNumbers(sub.atom.quote)
  return new Set(sub.nums.flatMap((n, i) => (quoteNums.some((q) => sameValue(n, q)) ? [i] : [])))
}

/** Celdas propias de una subafirmación de fila de tabla. */
function ownCell(sub: SubWork, own: IndexedEvidence[]): IndexedEvidence[] {
  const cell = sub.atom.cell!
  const value = looseKey(cell.value)
  const sameValue = own.filter((e) => e.key === value || (sub.nums.length > 0 && sub.nums.every((n) => e.numbers.some((m) => m.raw === n.raw))))
  const col = looseKey(cell.column)
  const sameColumn = sameValue.filter((e) => {
    const c = looseKey(e.evidence.location.column ?? '')
    return c && col && (c === col || c.includes(col) || col.includes(c))
  })
  return sameColumn.length > 0 ? sameColumn : sameValue.slice(0, 1)
}

/** Nivel 1 determinista de una subafirmación. */
export function decidePaper(params: {
  claim: Claim
  sub: SubWork
  role: ClaimRole
  own: IndexedEvidence[]
  /** Corpus permitido (sin la propia ubicación; en resúmenes, sin otros resúmenes). */
  pool: IndexedEvidence[]
}): PaperDecision & { unit: Unit | null } {
  const { claim, sub, role, own, pool } = params
  // Ubicación primaria: se documenta a sí misma.
  if (role === 'primary') {
    if (sub.atom.cell) {
      const cells = ownCell(sub, own)
      return {
        status: 'supported',
        evidence: cells,
        own: true,
        note: cells.length > 0 ? 'Reported in the table cell itself.' : 'Reported in the table row the claim was generated from.',
        unit: null,
      }
    }
    const located = own.length > 0 || claim.quoteMatch !== 'not_found'
    const inQuote = numbersInQuote(sub)
    if (located && inQuote.size === sub.nums.length) {
      return { status: 'supported', evidence: own, own: true, note: 'Reported at its own location (a primary reporting section).', unit: null }
    }
    if (located && sub.nums.length > 0) {
      // La afirmación añade números que no están en su cita: hay que encontrarlos en otra parte.
      const missing = new Set(sub.nums.map((_, i) => i).filter((i) => !inQuote.has(i)))
      // La proposición ya está documentada en su sitio: para ubicar el valor que falta basta con menos términos.
      const cover = coverNumbers(sub, pool, false, true)
      const found = [...missing].filter((i) => cover.covered.has(i))
      if (found.length === missing.size) {
        const unit: Unit = { items: cover.items, covered: cover.covered, shared: new Set(cover.units.flatMap((u) => [...u.shared])) }
        return { status: 'supported', evidence: [...own, ...cover.items], own: true, note: 'Reported at its own location; the values not in its quote were found elsewhere in the paper.', unit }
      }
      if (inQuote.size > 0) {
        const absent = [...missing].filter((i) => !cover.covered.has(i)).map((i) => sub.nums[i]!.raw)
        return {
          status: 'partial',
          evidence: [...own, ...cover.items],
          own: true,
          note: `Only ${[...inQuote, ...found].map((i) => sub.nums[i]!.raw).join(', ')} are found in the paper (its quoted passage${found.length > 0 ? ' and elsewhere' : ''}); ${absent.join(', ')} not found.`,
          unit: null,
        }
      }
    }
  }

  // Resumen, o sin ubicación propia: evidencia en otra parte (cada grupo de números puede estar en una unidad distinta).
  if (sub.nums.length > 0) {
    const cover = coverNumbers(sub, pool)
    const unit: Unit | null = cover.units.length > 0 ? { items: cover.items, covered: cover.covered, shared: new Set(cover.units.flatMap((u) => [...u.shared])) } : null
    if (unit && cover.covered.size === sub.nums.length) {
      return { status: 'supported', evidence: cover.items, own: false, note: 'The same values for the same quantity are reported elsewhere in the paper.', unit }
    }
    if (unit && sub.nums.length >= 2 && hasStrongHit(sub, unit)) {
      const found = sub.nums.filter((_, i) => unit.covered.has(i)).map((n) => n.raw)
      const absent = sub.nums.filter((_, i) => !unit.covered.has(i)).map((n) => n.raw)
      return { status: 'partial', evidence: cover.items, own: false, note: `Only ${found.join(', ')} found elsewhere in the paper; ${absent.join(', ')} not found.`, unit }
    }
    // Sin resolver: la mejor unidad (aunque no comparta términos suficientes) sirve de candidata para el juez.
    return { status: 'unresolved', evidence: [], own: false, note: '', unit: unit ?? bestUnit(sub, pool) }
  }
  const match = qualitativeMatch(sub, pool)
  if (match) return { status: 'supported', evidence: [match], own: false, note: 'The same statement is made elsewhere in the paper.', unit: null }
  return { status: 'unresolved', evidence: [], own: false, note: '', unit: null }
}

/** Nivel 2 determinista: la misma magnitud con el mismo valor en otra ubicación (sin la propia ni la misma tabla). */
export function findConsistent(sub: SubWork, claim: Claim, pool: IndexedEvidence[]): Unit | null {
  if (sub.nums.length === 0) return null
  const ownTable = claim.tableRow ? tableKey(tableLabelOf(claim.tableRow.table)) : null
  const candidates = ownTable ? pool.filter((e) => !(e.isTable && tableKey(tableOf(e.evidence)) === ownTable && e.page !== null && Math.abs(e.page - claim.page) <= 1)) : pool
  const cover = coverNumbers(sub, candidates, true)
  if (cover.covered.size !== sub.nums.length) return null
  return { items: cover.items, covered: cover.covered, shared: new Set(cover.units.flatMap((u) => [...u.shared])) }
}
