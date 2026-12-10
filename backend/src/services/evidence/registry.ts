// Capa 2: registro centralizado de evidencias con búsqueda (CONTRACT v3).
// Se construye antes de evaluar las afirmaciones a partir de todas las fuentes (ingest.ts) y las
// verificaciones le añaden lo suyo (check-evidence.ts). La búsqueda combina:
//   a) números con tolerancia de redondeo (índice numérico ordenado, búsqueda binaria),
//   b) términos relevantes compartidos (índice invertido, ponderados por IDF),
//   c) prioridad por tipo/sección (resultados, tablas y figuras antes que resumen o discusión).

import type { CheckKind, CheckResult, Finding } from '../checks/types.js'
import { addCheckEvidence as convertCheckEvidence } from './check-evidence.js'
import { contextDrafts, dataDrafts, isCorrectionDocument, paperDrafts, scriptDrafts, supplementDrafts, type EvidenceDraft } from './ingest.js'
import { matchQuality, numberWeight, parseNumbers, tolerance, type EvidenceNumber } from './numbers.js'
import { looseText, termsWithSurface, textsOverlap } from './terms.js'
import type { BuildEvidenceRegistry, Evidence, EvidenceQuery, EvidenceRegistry, ScoredEvidence } from './types.js'

export type Entry = {
  evidence: Evidence
  /** Texto laxo para comparar con citas (la fila completa en las celdas). */
  loose: string
  terms: Set<string>
  numbers: EvidenceNumber[]
  role: string
}

type NumericKey = { value: number; entry: number; n: number }

const DEFAULT_LIMIT = 8

const RESULT_WORDS =
  /\b(?:result|significan|increas|decreas|associat|higher|lower|odds|ratio|mean|median|percent|hazard|risk|statistic|correlat|predict|reclassif|improv|reduc|cases|incidence|prevalence|aument|disminu|mayor|menor|media|proporci|riesgo|asociad|casos)/i

export class Registry implements EvidenceRegistry {
  readonly items: Evidence[] = []
  readonly entries: Entry[] = []
  /** Claves de deduplicación de evidencias externas y de salidas (ref|R001, web|url, out|log|línea). */
  readonly keys = new Map<string, string>()
  /** Rutas de suplementos que son correcciones. */
  readonly correctionPaths = new Set<string>()
  private readonly byId = new Map<string, number>()
  private readonly postings = new Map<string, number[]>()
  private readonly byPlace = new Map<string, number[]>()
  private numeric: NumericKey[] = []
  private sorted = true

  constructor(readonly paperId: string) {}

  addEvidence(item: Omit<Evidence, 'id' | 'claimIds'>): Evidence {
    return this.add({ ...item, role: 'check-result' })
  }

  add(draft: EvidenceDraft): Evidence {
    const index = this.items.length
    const evidence: Evidence = {
      id: `${this.paperId}-E${String(index + 1).padStart(4, '0')}`,
      source: draft.source,
      location: draft.location,
      type: draft.type,
      text: draft.text,
      context: draft.context,
      claimIds: [],
      ...(draft.section !== undefined ? { section: draft.section } : {}),
      ...(draft.findingId ? { findingId: draft.findingId } : {}),
      ...(draft.correction ? { correction: draft.correction } : {}),
    }
    const numbers = draft.numbers ?? parseNumbers(draft.text)
    const surface = termsWithSurface(`${draft.text} ${draft.indexText ?? ''}`)
    const entry: Entry = { evidence, loose: looseText(draft.matchText ?? draft.text), terms: new Set(surface.keys()), numbers, role: draft.role ?? draft.type }
    this.items.push(evidence)
    this.entries.push(entry)
    this.byId.set(evidence.id, index)
    for (const t of entry.terms) {
      const list = this.postings.get(t)
      if (list) list.push(index)
      else this.postings.set(t, [index])
    }
    numbers.forEach((n, k) => this.numeric.push({ value: Math.abs(n.value), entry: index, n: k }))
    this.sorted = false
    const place = placeKey(evidence)
    if (place) {
      const list = this.byPlace.get(place)
      if (list) list.push(index)
      else this.byPlace.set(place, [index])
    }
    return evidence
  }

  get(id: string): Evidence | undefined {
    const i = this.byId.get(id)
    return i === undefined ? undefined : this.items[i]
  }

  entry(id: string): Entry | undefined {
    const i = this.byId.get(id)
    return i === undefined ? undefined : this.entries[i]
  }

  /** Evidencias en un lugar (fuente + archivo + página, o archivo + línea). */
  at(place: string): Entry[] {
    return (this.byPlace.get(place) ?? []).map((i) => this.entries[i]!)
  }

  link(evidenceId: string, claimId: string): void {
    const e = this.get(evidenceId)
    if (e && !e.claimIds.includes(claimId)) e.claimIds.push(claimId)
  }

  addCheckEvidence(kind: CheckKind, result: CheckResult, findings: Finding[]): Map<string, string[]> {
    return convertCheckEvidence(this, kind, result, findings)
  }

  search(query: EvidenceQuery): ScoredEvidence[] {
    const limit = query.limit ?? DEFAULT_LIMIT
    if (limit <= 0 || this.entries.length === 0) return []
    this.sortNumeric()

    // Números de la consulta (con su forma original si se dieron explícitamente).
    const qNumbers: { n: EvidenceNumber; raw: string; w: number }[] = []
    if (query.numbers && query.numbers.length > 0) {
      for (const raw of query.numbers) {
        const parsed = parseNumbers(raw)
        for (const n of parsed) qNumbers.push({ n, raw: parsed.length === 1 ? raw.trim() : n.raw, w: numberWeight(n) })
      }
    } else {
      for (const n of parseNumbers(query.text)) qNumbers.push({ n, raw: n.raw, w: numberWeight(n) })
    }
    // El "95%" de un "95% CI" no identifica ninguna evidencia.
    for (let k = qNumbers.length - 1; k >= 0; k--) if (qNumbers[k]!.n.ciLevel) qNumbers.splice(k, 1)
    const totalWeight = qNumbers.reduce((a, q) => a + q.w, 0)

    // a) Coincidencias numéricas por evidencia.
    const numHits = new Map<number, Map<number, { found: string; quality: number }>>()
    qNumbers.forEach((q, qi) => {
      const v = Math.abs(q.n.value)
      const tol = tolerance(q.n)
      const ranges: [number, number][] = [[v - tol, v + tol], [(v - tol) * 100, (v + tol) * 100]]
      if (q.n.percent) ranges.push([(v - tol) / 100, (v + tol) / 100])
      for (const [lo, hi] of ranges) {
        for (let k = this.lowerBound(lo); k < this.numeric.length && this.numeric[k]!.value <= hi; k++) {
          const key = this.numeric[k]!
          const candidate = this.entries[key.entry]!.numbers[key.n]!
          const quality = matchQuality(q.n, candidate)
          if (quality === 0) continue
          let m = numHits.get(key.entry)
          if (!m) numHits.set(key.entry, (m = new Map()))
          const previous = m.get(qi)
          if (!previous || previous.quality < quality) m.set(qi, { found: candidate.raw, quality })
        }
      }
    })

    // b) Términos compartidos (IDF).
    const qTerms = termsWithSurface(query.text)
    const N = this.entries.length
    const termHits = new Map<number, number>()
    let termTotal = 0
    for (const root of qTerms.keys()) {
      const list = this.postings.get(root)
      if (!list) continue
      const idf = Math.log(1 + N / list.length)
      termTotal += idf
      for (const i of list) termHits.set(i, (termHits.get(i) ?? 0) + idf)
    }

    const salientQuery = qNumbers.some((q) => q.w >= 1)
    const resultLike = salientQuery || RESULT_WORDS.test(query.text)
    const qLoose = looseText(query.text)
    const exclude = query.exclude ? { page: query.exclude.page, loose: looseText(query.exclude.quote) } : null
    const kinds = query.kinds && query.kinds.length > 0 ? new Set(query.kinds) : null
    const types = query.types && query.types.length > 0 ? new Set(query.types) : null

    const candidates = new Set<number>([...numHits.keys(), ...termHits.keys()])
    const scored: { i: number; score: number }[] = []
    for (const i of candidates) {
      const entry = this.entries[i]!
      const e = entry.evidence
      if (kinds && !kinds.has(e.source.kind)) continue
      if (types && !types.has(e.type)) continue
      if (exclude && e.source.kind === 'paper' && e.location.type === 'paper' && e.location.page === exclude.page && textsOverlap(entry.loose, exclude.loose)) continue

      const hits = numHits.get(i)
      let matchedWeight = 0
      if (hits) for (const [qi, hit] of hits) matchedWeight += qNumbers[qi]!.w * hit.quality
      const numFrac = totalWeight > 0 ? matchedWeight / totalWeight : 0
      const termFrac = termTotal > 0 ? (termHits.get(i) ?? 0) / termTotal : 0
      const phrase = qLoose.length >= 15 && entry.loose.length >= 3 && (entry.loose.includes(qLoose) || (entry.loose.length >= 15 && qLoose.includes(entry.loose)))

      const relevant = phrase || (salientQuery ? numFrac > 0 && (matchedWeight >= 1 || termFrac >= 0.2) : false) || termFrac >= (salientQuery ? 0.35 : 0.2)
      if (!relevant) continue

      let score = 10 * numFrac + 4 * termFrac + (phrase ? 2 : 0)
      score += priority(entry, resultLike)
      scored.push({ i, score })
    }
    scored.sort((a, b) => b.score - a.score || a.i - b.i)

    return scored.slice(0, limit).map(({ i, score }) => {
      const hits = numHits.get(i)
      return {
        evidence: this.entries[i]!.evidence,
        score: Math.round(score * 1000) / 1000,
        matchedNumbers: hits ? [...hits].sort((a, b) => a[0] - b[0]).map(([qi, hit]) => ({ query: qNumbers[qi]!.raw, found: hit.found })) : [],
        sharedTerms: [...new Set([...qTerms].filter(([root]) => this.entries[i]!.terms.has(root)).map(([, surface]) => surface))],
      }
    })
  }

  private sortNumeric() {
    if (this.sorted) return
    this.numeric.sort((a, b) => a.value - b.value || a.entry - b.entry || a.n - b.n)
    this.sorted = true
  }

  private lowerBound(value: number): number {
    let lo = 0
    let hi = this.numeric.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (this.numeric[mid]!.value < value) lo = mid + 1
      else hi = mid
    }
    return lo
  }
}

/** Clave de lugar para enlazar fuentes de hallazgos con evidencias ya registradas. */
export function placeKey(e: Pick<Evidence, 'source' | 'location'>): string | null {
  const loc = e.location
  switch (loc.type) {
    case 'paper':
      return `paper|${loc.page}`
    case 'supplement':
      return `supplement|${loc.path}|${loc.page}`
    case 'file':
      return loc.line !== undefined ? `file|${loc.path}|${loc.line}` : loc.column !== undefined ? `column|${loc.path}|${loc.sheet ?? ''}|${loc.column}` : null
    default:
      return null
  }
}

/** Prioridad por tipo y sección: un resultado se busca antes en resultados, tablas y figuras. */
function priority(entry: Entry, resultLike: boolean): number {
  const e = entry.evidence
  let bonus = 0
  if (e.source.kind === 'correction') bonus += 1
  if (!resultLike) return bonus
  if (e.type === 'tabular' || e.type === 'figure') bonus += 0.5
  else if (e.type === 'computational') bonus += 0.3
  else if (e.location.table || e.location.figure) bonus += 0.3
  const top = (e.section ?? '').split(':')[0]!.trim()
  if (top === 'Results') bonus += 0.5
  else if (top === 'Methods') bonus += 0.1
  else if (top === 'Abstract') bonus -= 0.5
  else if (top === 'Introduction' || top === 'Discussion' || top === 'Conclusion') bonus -= 0.3
  return bonus
}

/** Registro a partir de borradores ya ingeridos (útil en pruebas y para la construcción completa). */
export function createRegistry(paperId: string, drafts: EvidenceDraft[]): Registry {
  const registry = new Registry(paperId)
  for (const d of drafts) {
    if (d.source.kind === 'correction') registry.correctionPaths.add(d.source.path)
    registry.add(d)
  }
  return registry
}

export const buildEvidenceRegistry: BuildEvidenceRegistry = async (input) => {
  const started = Date.now()
  const drafts: EvidenceDraft[] = [...paperDrafts(input.pdf, input.paperFile)]
  const registry = new Registry(input.paperId)
  for (const s of input.supplements) {
    if (isCorrectionDocument(s)) registry.correctionPaths.add(s.path)
    drafts.push(...supplementDrafts(s))
  }
  for (const c of input.contextDocs) drafts.push(...contextDrafts(c))
  drafts.push(...(await dataDrafts(input.filesDir, input.submission)))
  drafts.push(...(await scriptDrafts(input.filesDir, input.submission)))
  for (const d of drafts) registry.add(d)
  const corrections = registry.items.filter((e) => e.source.kind === 'correction' && e.correction).length
  console.log(`[${input.paperId}] registro de evidencias: ${registry.items.length} elementos (${corrections} correcciones) en ${Date.now() - started} ms`)
  return registry
}
