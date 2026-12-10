// Recuperación de evidencias para el juez del artículo (v4): combina
//   a) la mejor unidad determinista (números con redondeo + términos de la magnitud),
//   b) una clasificación propia por términos (raíces de 6 letras, ponderadas por IDF) con la consulta
//      ampliada con términos estadísticos clave ("prediction" → C statistic, AUC, reclassification...),
//      números de la afirmación y prioridad a Resultados, tablas y figuras,
//   c) la búsqueda del registro (números y términos).
// Las celdas de una tabla se sustituyen por su fila completa (el juez ve la comparación entera).

import { salientTerms, type EvidenceIndex, type IndexedEvidence } from '../audit/evidence-index.js'
import { numberStrength, sameValue, type AuditNumber } from '../audit/numbers.js'
import type { EvidenceRegistry, EvidenceSourceKind } from '../evidence/types.js'

const ROOT_LEN = 6
/** Peso de los términos añadidos: las magnitudes con que se mide un concepto pesan como los de la afirmación. */
const MEASURE_WEIGHT = 1
const EXPANSION_WEIGHT = 0.5
const MAX_PER_CONTAINER = 4

/**
 * Ampliaciones de la consulta: conceptos de las conclusiones → magnitudes con que se informan en los resultados.
 * Son genéricas (estadística de cualquier campo), no específicas de un artículo.
 */
const EXPANSIONS: { test: RegExp; add: string; measure?: boolean }[] = [
  { test: /\bpredict|\bdiscriminat|\bprognos|\bclassif/, add: 'C statistic AUC area under curve ROC discrimination discriminatory reclassification calibration', measure: true },
  { test: /\breclassif/, add: 'reclassification reclassified category net reclassification improvement', measure: true },
  { test: /\bbetter|\bimprov|\badded value|\bincremental|\badditional value|\bslight|\bmodest|\bmarginal/, add: 'improve improvement increase difference compared' },
  { test: /\bassociat|\blinked|\brelated to/, add: 'odds ratio hazard ratio relative risk association coefficient', measure: true },
  { test: /\brisk\b/, add: 'odds ratio hazard incidence' },
  { test: /\beffect|\bimpact|\binfluenc/, add: 'estimate coefficient difference effect' },
  { test: /\bsignifican/, add: 'significant confidence interval' },
  { test: /\bincreas|\bhigher|\bgreater|\bmore\b|\brais/, add: 'increase higher greater' },
  { test: /\bdecreas|\blower|\breduc|\bless\b|\bfewer|\bdeclin/, add: 'decrease lower reduction' },
  { test: /\baccura|\bperform|\boutperform/, add: 'accuracy sensitivity specificity precision recall score', measure: true },
  { test: /\bcorrelat/, add: 'correlation coefficient', measure: true },
  { test: /\bsurviv|\bmortal|\bdeath/, add: 'survival mortality hazard ratio', measure: true },
  { test: /\bcases?\b|\bincidence|\bdevelop/, add: 'cases incidence developed incident' },
  { test: /\bfollow/, add: 'follow-up years period' },
]

const PRIMARY = /^(?:results?|findings|methods?|materials|patients|participants|study|statistical|analysis|experiment|evaluation)/i

export type Retrieval = {
  /** Raíz → peso (1 términos de la afirmación y magnitudes añadidas, 0.5 el resto de ampliaciones). */
  roots: Map<string, number>
  /** Números de la afirmación que identifican algo (no enteros pequeños, años ni valores p). */
  numbers: AuditNumber[]
  qualitative: boolean
}

export function rootOf(term: string): string {
  return term.length > ROOT_LEN ? term.slice(0, ROOT_LEN) : term
}

function rootsOf(terms: Iterable<string>): Set<string> {
  const out = new Set<string>()
  for (const t of terms) out.add(rootOf(t))
  return out
}

export function buildRetrieval(text: string, numbers: AuditNumber[]): Retrieval {
  const roots = new Map<string, number>()
  for (const r of rootsOf(salientTerms(text))) roots.set(r, 1)
  const folded = text.toLowerCase()
  for (const x of EXPANSIONS) {
    if (!x.test.test(folded)) continue
    const weight = x.measure ? MEASURE_WEIGHT : EXPANSION_WEIGHT
    for (const r of rootsOf(salientTerms(x.add))) if ((roots.get(r) ?? 0) < weight) roots.set(r, weight)
  }
  const strong = numbers.filter((n) => numberStrength(n) !== 'weak')
  return { roots, numbers: strong, qualitative: strong.length === 0 }
}

const rootCache = new WeakMap<IndexedEvidence, Set<string>>()

function evidenceRoots(e: IndexedEvidence): Set<string> {
  let r = rootCache.get(e)
  if (!r) rootCache.set(e, (r = rootsOf(e.terms)))
  return r
}

function topSection(e: IndexedEvidence): string {
  return (e.section ?? '').split(':')[0]!.trim()
}

function bonus(e: IndexedEvidence, q: Retrieval): number {
  let b = 0
  const kind = e.evidence.source.kind
  if (e.isTable || e.isFigure) b += 0.4
  const top = topSection(e)
  if (/^results?\b|^findings/i.test(top)) b += 0.4
  else if (PRIMARY.test(top)) b += 0.1
  else if (/discussion/i.test(top)) b -= 0.2
  if (kind === 'supplement') b += 0.1
  if (kind === 'correction') b += 0.3
  // Afirmaciones interpretativas: se buscan los resultados concretos (pasajes con datos).
  if (q.qualitative) b += e.numbers.some((n) => numberStrength(n) !== 'weak') ? 0.5 : -0.3
  return b
}

/** Clasificación propia del conjunto permitido. */
export function rankPool(pool: IndexedEvidence[], q: Retrieval): IndexedEvidence[] {
  // IDF de cada raíz en el conjunto permitido.
  const df = new Map<string, number>()
  for (const e of pool) for (const r of evidenceRoots(e)) if (q.roots.has(r)) df.set(r, (df.get(r) ?? 0) + 1)
  const N = Math.max(1, pool.length)
  const idf = (r: string) => Math.log(1 + N / (df.get(r) ?? 1))
  let total = 0
  for (const [r, w] of q.roots) total += idf(r) * w
  const scored: { e: IndexedEvidence; score: number }[] = []
  for (const e of pool) {
    const roots = evidenceRoots(e)
    let shared = 0
    let count = 0
    for (const [r, w] of q.roots) {
      if (!roots.has(r)) continue
      shared += idf(r) * w
      count++
    }
    const termScore = total > 0 ? shared / total : 0
    const matched = q.numbers.filter((n) => e.numbers.some((m) => sameValue(n, m))).length
    const numScore = q.numbers.length > 0 ? matched / q.numbers.length : 0
    // Pertinente: comparte un valor o al menos dos términos (la consulta ampliada es larga: no se exige una proporción).
    if (numScore === 0 && count < 2) continue
    scored.push({ e, score: 3 * numScore + 2 * termScore + bonus(e, q) })
  }
  return scored.sort((a, b) => b.score - a.score || a.e.order - b.e.order).map((s) => s.e)
}

function rowKey(e: IndexedEvidence): string | null {
  const loc = e.evidence.location
  if (!loc.row) return null
  return `${e.evidence.source.kind}|${e.evidence.source.path}|${e.page ?? ''}|${loc.table ?? ''}|${loc.row}`
}

/** Fila completa de cada celda de tabla (si el registro la tiene). */
export function rowIndex(index: EvidenceIndex): Map<string, IndexedEvidence> {
  const rows = new Map<string, IndexedEvidence>()
  for (const e of index.corpus) {
    const key = rowKey(e)
    if (key && !e.evidence.location.column && !rows.has(key)) rows.set(key, e)
  }
  return rows
}

export type GatherInput = {
  registry: EvidenceRegistry
  index: EvidenceIndex
  rows: Map<string, IndexedEvidence>
  /** Evidencias permitidas (sin la propia frase ni los resúmenes). */
  allowed: Set<IndexedEvidence>
  /** Textos de las partes a juzgar con sus números (para la búsqueda del registro). */
  parts: { text: string; numbers: AuditNumber[] }[]
  /** Texto completo de la afirmación (enunciado + cita). */
  claimText: string
  /** Unidades deterministas ya encontradas (prioritarias). */
  seeds: IndexedEvidence[]
  limit: number
}

const SEARCH_KINDS: EvidenceSourceKind[] = ['paper', 'supplement', 'correction']
/** Materiales de la entrega que el juez puede ver: notas de los autores, código y resultados de ejecutarlo. */
const MATERIAL_KINDS: EvidenceSourceKind[] = ['context', 'code', 'code-output']

/** Pasajes candidatos para el juez, por turnos entre las tres fuentes, sin repetir y con la fila en lugar de la celda. */
export function gatherPassages(input: GatherInput): IndexedEvidence[] {
  const { index, allowed, rows } = input
  const numbers = input.parts.flatMap((p) => p.numbers)
  const ranked = rankPool([...allowed], buildRetrieval(input.claimText, numbers))
  const searched: IndexedEvidence[] = []
  for (const part of input.parts) {
    // Sin números que identifiquen la magnitud, los enteros pequeños ("18 loci") no deben guiar la búsqueda.
    const strong = part.numbers.filter((n) => numberStrength(n) !== 'weak')
    const text = strong.length > 0 ? part.text : part.text.replace(/\d+(?:[.,]\d+)?/g, ' ')
    try {
      for (const r of input.registry.search({ text, numbers: strong.length > 0 ? part.numbers.map((n) => n.raw) : undefined, kinds: SEARCH_KINDS, limit: 12 })) {
        const e = index.byId.get(r.evidence.id)
        if (e) searched.push(e)
      }
    } catch (error) {
      console.warn(`[verificación] búsqueda en el registro fallida: ${error instanceof Error ? error.message : error}`)
    }
  }
  // Materiales (README, código, resultados de ejecución): búsqueda propia para que lleguen al juez.
  const materials: IndexedEvidence[] = []
  try {
    for (const r of input.registry.search({ text: input.claimText.replace(/\d+(?:[.,]\d+)?/g, ' '), kinds: MATERIAL_KINDS, limit: 6 })) {
      const e = index.byId.get(r.evidence.id)
      if (e) materials.push(e)
    }
  } catch (error) {
    console.warn(`[verificación] búsqueda de materiales fallida: ${error instanceof Error ? error.message : error}`)
  }
  const lists = [input.seeds, ranked, searched, materials]
  const out: IndexedEvidence[] = []
  const seen = new Set<IndexedEvidence>()
  const perContainer = new Map<string, number>()
  const take = (candidate: IndexedEvidence): void => {
    const key = rowKey(candidate)
    const row = key ? rows.get(key) : undefined
    const e = row && allowed.has(row) ? row : candidate
    if (!allowed.has(e) || seen.has(e)) return
    const used = perContainer.get(e.container) ?? 0
    if (used >= MAX_PER_CONTAINER) return
    seen.add(e)
    perContainer.set(e.container, used + 1)
    out.push(e)
  }
  const longest = Math.max(...lists.map((l) => l.length))
  for (let round = 0; round < longest && out.length < input.limit; round++) {
    for (const list of lists) {
      if (out.length >= input.limit) break
      const e = list[round]
      if (e) take(e)
    }
  }
  return out
}
