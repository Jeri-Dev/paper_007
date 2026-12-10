// Índice de las evidencias del registro para la auditoría: números y términos precalculados por evidencia,
// agrupación por "contenedor" (misma tabla, misma figura, mismo texto de una página) y descripción legible
// de ubicaciones. Se construye una vez por artículo, después de que las verificaciones añadan su evidencia.

import { contentTerms } from '../../lib/text-similarity.js'
import type { Evidence, EvidenceRegistry, EvidenceSourceKind } from '../evidence/types.js'
import { evidenceNumbers, looseKey, type AuditNumber } from './numbers.js'

export type IndexedEvidence = {
  evidence: Evidence
  /** Posición en el registro (orden del documento). */
  order: number
  /** Números del texto de la evidencia (no del contexto). */
  numbers: AuditNumber[]
  /** Términos del texto. */
  textTerms: Set<string>
  /** Términos que identifican la magnitud: texto + contexto en tablas/figuras/datos; solo texto en frases. */
  terms: Set<string>
  key: string
  container: string
  isTable: boolean
  isFigure: boolean
  page: number | null
  section: string | null
  /** En un resumen o interpretación (Abstract, Introduction, Discussion, Conclusion). */
  summary: boolean
}

export type EvidenceIndex = {
  all: IndexedEvidence[]
  byId: Map<string, IndexedEvidence>
  /** Artículo, suplementos y correcciones: dónde se decide el nivel 1. */
  corpus: IndexedEvidence[]
  corrections: IndexedEvidence[]
  context: IndexedEvidence[]
  /** Qué se ha buscado (para justificar NOT_LOCATED). */
  scope: { pages: number; tables: number; figures: number; supplements: number; corrections: number }
}

export const CORPUS_KINDS: EvidenceSourceKind[] = ['paper', 'supplement', 'correction']

export const SUMMARY_SECTION = /\b(abstract|summary|introduction|background|discussion|conclusions?|highlights|significance|key\s+points|perspectives?|outlook|limitations|interpretation)\b/i

/** Términos genéricos que no identifican una magnitud. */
const GENERIC = new Set(['table', 'figure', 'fig', 'panel', 'value', 'result', 'data', 'paper', 'report', 'reported', 'total', 'continued', 'supplementary', 'appendix'])

/** Comparativos y superlativos frecuentes: "highest" y "higher" cuentan como "high". */
const DEGREE: Record<string, string> = {
  highest: 'high', higher: 'high', lowest: 'low', lower: 'low', largest: 'large', larger: 'large',
  smallest: 'small', smaller: 'small', greatest: 'great', greater: 'great', strongest: 'strong', stronger: 'strong',
  weakest: 'weak', weaker: 'weak', youngest: 'young', younger: 'young', oldest: 'old', older: 'old',
}

export function salientTerms(text: string): Set<string> {
  // Palabras partidas por guion de fin de línea ("dia- betes", "sig-\nnificantly"): también unidas.
  const joined = text.replace(/([a-z])-\s+([a-z])/gi, '$1$2')
  const terms = contentTerms(joined === text ? text : `${text} ${joined}`)
  return new Set(terms.map((t) => DEGREE[t] ?? t).filter((t) => !GENERIC.has(t)))
}

export function pageOf(e: Evidence): number | null {
  const loc = e.location
  return loc.type === 'paper' || loc.type === 'supplement' ? loc.page : null
}

export function tableOf(e: Evidence): string | null {
  return e.location.table ?? null
}

export function figureOf(e: Evidence): string | null {
  return e.location.figure ?? null
}

/** "Table 3", "Table 3. (Continued.)", "Supplementary Table S2" → "table:3" / "stable:2". */
export function tableKey(label: string | null | undefined): string | null {
  if (!label) return null
  const m = label.match(/\b(supplementary\s+|supplemental\s+)?(?:table|tabla|tab\.)\s*(s)?\s*(\d+|[ivxl]+)\b/i)
  if (!m) return null
  return `${m[1] || m[2] ? 's' : ''}table:${m[3]!.toLowerCase()}`
}

/** "Figure 1", "Fig. 1A" → "figure:1". */
export function figureKey(label: string | null | undefined): string | null {
  if (!label) return null
  const m = label.match(/\b(supplementary\s+|supplemental\s+)?(?:figure|fig\.?)\s*(s)?\s*(\d+)/i)
  if (!m) return null
  return `${m[1] || m[2] ? 's' : ''}figure:${m[3]}`
}

/** Marcas de ejes o listas de números sin palabras ("0 42 106 8 12 14 16 18 …"): no son datos citables. */
function numericNoise(text: string): boolean {
  const tokens = text.split(/\s+/).filter(Boolean)
  const numeric = tokens.filter((t) => /^[-−–]?\d[\d.,%]*$/.test(t)).length
  return numeric >= 6 && numeric / tokens.length >= 0.6
}

export function buildIndex(registry: EvidenceRegistry): EvidenceIndex {
  const all: IndexedEvidence[] = registry.items.map((evidence, order) => {
    const table = tableOf(evidence)
    const figure = figureOf(evidence)
    const isTable = evidence.type === 'tabular' || Boolean(table)
    const isFigure = !isTable && (evidence.type === 'figure' || Boolean(figure))
    const page = pageOf(evidence)
    const section = evidence.section ?? (evidence.location.type === 'paper' ? (evidence.location.section ?? null) : null)
    const container = [evidence.source.kind, evidence.source.path, page ?? '', isTable ? `T:${tableKey(table) ?? table ?? ''}` : isFigure ? `F:${figureKey(figure) ?? figure ?? ''}` : 'text'].join('|')
    return {
      evidence,
      order,
      numbers: numericNoise(evidence.text) ? [] : evidenceNumbers(evidence.text),
      textTerms: salientTerms(evidence.text),
      // Tablas, figuras y datos necesitan su contexto (fila, columna, título); una frase, no (su contexto es el párrafo).
      terms: isTable || isFigure || !CORPUS_KINDS.includes(evidence.source.kind) ? salientTerms(`${evidence.text} ${evidence.context}`) : salientTerms(evidence.text),
      key: looseKey(evidence.text),
      container,
      isTable,
      isFigure,
      page,
      section,
      summary: Boolean(section && SUMMARY_SECTION.test(section)) && !isTable && !isFigure,
    }
  })
  const corpus = all.filter((e) => CORPUS_KINDS.includes(e.evidence.source.kind))
  const paper = corpus.filter((e) => e.evidence.source.kind === 'paper')
  const tables = new Set(corpus.filter((e) => e.isTable).map((e) => `${e.evidence.source.path}|${tableKey(tableOf(e.evidence)) ?? e.page}`))
  const figures = new Set(corpus.filter((e) => e.isFigure).map((e) => `${e.evidence.source.path}|${figureKey(figureOf(e.evidence)) ?? e.page}`))
  return {
    all,
    byId: new Map(all.map((e) => [e.evidence.id, e])),
    corpus,
    corrections: all.filter((e) => e.evidence.source.kind === 'correction'),
    context: all.filter((e) => e.evidence.source.kind === 'context'),
    scope: {
      pages: new Set(paper.map((e) => e.page)).size,
      tables: tables.size,
      figures: figures.size,
      supplements: new Set(corpus.filter((e) => e.evidence.source.kind === 'supplement').map((e) => e.evidence.source.path)).size,
      corrections: new Set(corpus.filter((e) => e.evidence.source.kind === 'correction').map((e) => e.evidence.source.path)).size,
    },
  }
}

/** Ventana de vecinas que forman una unidad (filas cercanas de una tabla, frases contiguas). */
export function windowOf(e: IndexedEvidence): number {
  return e.isTable ? 12 : e.isFigure ? 6 : 2
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/** Ubicación legible: "Table 3 (p. 7), row "Odds ratio", column "With Genotype Score"". */
export function describeLocation(e: Evidence): string {
  const loc = e.location
  const kind = e.source.kind
  switch (loc.type) {
    case 'paper': {
      const where = loc.line ? `line ${loc.line}` : `p. ${loc.page}`
      if (loc.table || e.type === 'tabular') {
        const parts = [`${loc.table ?? 'table'} (${where})`]
        if (e.location.row) parts.push(`row "${clip(e.location.row, 80)}"`)
        if (e.location.column) parts.push(`column "${clip(e.location.column, 60)}"`)
        return parts.join(', ')
      }
      if (loc.figure || e.type === 'figure') return `${loc.figure ?? 'figure'} (${where})`
      return `${where}${loc.section ?? e.section ? `, § ${clip(loc.section ?? e.section ?? '', 60)}` : ''}`
    }
    case 'supplement':
      return `${kind === 'correction' ? 'published correction' : 'supplement'} ${loc.path}, p. ${loc.page}`
    case 'file':
      return `${kind === 'context' ? 'author notes ' : ''}${loc.path}${loc.line ? `, line ${loc.line}` : ''}${loc.sheet ? ` [${loc.sheet}]` : ''}${loc.column ? `, column ${loc.column}` : ''}`
    case 'reference':
      return `cited work ${loc.key}${loc.url ? ` (${loc.url})` : ''}`
    case 'web':
      return `web: ${loc.title ? `${clip(loc.title, 60)} ` : ''}(${loc.url})`
  }
}

/** Texto corto de la evidencia para justificaciones. */
export function snippet(e: Evidence, max = 160): string {
  return clip(e.text, max)
}
