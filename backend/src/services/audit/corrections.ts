// Correcciones / fe de erratas publicadas (prevalecen sobre el original). Se leen sus instrucciones
// ("In Table 2 … for rs864745, the value under Published P Value should read 4.6×10−5", "In Figure 1,
// Panel A, the curves are incorrect") y se aplican a las subafirmaciones de esa celda o de ese panel:
// - el valor de la afirmación difiere del corregido → `corrected` (cuenta como contradicción);
// - coincide con el corregido → `consistent` (la afirmación ya refleja la corrección);
// - figura/panel declarado incorrecto → `corrected` para lo que se lee de ese panel.

import type { Claim } from '../claims.js'
import type { Evidence } from '../evidence/types.js'
import { tableLabelOf } from './atomize.js'
import { figureKey, salientTerms, tableKey, type IndexedEvidence } from './evidence-index.js'
import { extractAuditNumbers, looseKey, sameValue, type AuditNumber } from './numbers.js'
import type { SubWork } from './paper-level.js'

export type CorrectionDirective = {
  evidence: Evidence
  /** Fragmento literal de la corrección. */
  quote: string
  table: string | null
  figure: string | null
  panel: string | null
  /** Identificadores de la fila corregida (p. ej. "rs864745"). */
  rowKeys: string[]
  /** Columna corregida ("Published P Value"). */
  column: string | null
  newValue: AuditNumber | null
  /** El elemento se declara incorrecto sin dar el valor correcto. */
  incorrect: boolean
}

const TABLE_REF = /\b((?:Supplementary\s+)?Table\s+S?\d+[A-Za-z]?)\b/i
const FIGURE_REF = /\b((?:Supplementary\s+)?(?:Figure|Fig\.?)\s*S?(\d+))\s*([A-Z])?\b/
const PANEL = /\bPanels?\s+([A-Z])\b/
const NEW_VALUE = /\b(?:should\s+(?:read|be|have\s+been|have\s+read)|now\s+reads?|(?:is|was|has\s+been)\s+corrected\s+to|is\s+changed\s+to)\s+["“]?(.+?)["”]?(?=[,;]\s|\.\s|\.$|$)/i
const INCORRECT = /\b(?:is|are|was|were)\s+(?:incorrect|wrong|in\s+error|erroneous|mislabell?ed|inaccurate|reversed|transposed)\b/i
const ROW_FOR = /\b(?:data|row|values?|entry|results?)\s+(?:for|of)\s+([A-Za-z0-9][\w\-–/., ]{0,40}?)(?=,|;|\s+(?:the|should|is|was|were|are)\b)/i
const COLUMN = /\b(?:under|in\s+the\s+column|column)\s+(?:the\s+)?(?:column\s+)?["“]?([A-Z][^,;."”]{1,48}?)["”]?(?=\s+(?:column|should|is|was|were|are)\b|[,;.]|$)/

/** Frases y cláusulas ("…, and in the data for X, …") de una corrección. */
function clauses(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z])|;\s+|,\s+and\s+(?=(?:in|on|under|for|the)\s)/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/** Instrucción ya estructurada por el registro (`evidence.correction`). */
function fromStructured(e: Evidence): CorrectionDirective | null {
  const c = e.correction
  if (!c) return null
  const text = e.text
  const rowKeys = new Set<string>()
  if (c.row && !/^(?:the|this|that)$/i.test(c.row.trim())) rowKeys.add(c.row.trim())
  for (const m of text.matchAll(/\b(?:rs|ss)\d{3,}\b/gi)) rowKeys.add(m[0])
  const newValue = c.newValue ? (extractAuditNumbers(c.newValue)[0] ?? null) : null
  const figure = c.figure ? `Figure ${figureKey(c.figure)?.split(':')[1] ?? ''}`.trim() : null
  const panel = c.target.match(PANEL)?.[1] ?? text.match(PANEL)?.[1] ?? c.figure?.match(/\d([A-Z])\b/)?.[1] ?? null
  const incorrect = INCORRECT.test(text)
  if (!newValue && !figure && rowKeys.size === 0) return null
  if (!newValue && !incorrect && rowKeys.size === 0) return null
  return { evidence: e, quote: text, table: c.table ?? null, figure: c.table ? null : figure, panel, rowKeys: [...rowKeys], column: c.column ?? null, newValue, incorrect }
}

export function parseCorrections(items: IndexedEvidence[]): CorrectionDirective[] {
  const out: CorrectionDirective[] = []
  for (const item of items) {
    if (item.evidence.correction) {
      const d = fromStructured(item.evidence)
      if (d) out.push(d)
      continue
    }
    let table: string | null = null
    let figure: string | null = null
    let panel: string | null = null
    for (const clause of clauses(item.evidence.text)) {
      const t = clause.match(TABLE_REF)
      const f = clause.match(FIGURE_REF)
      if (t) {
        table = t[1]!
        figure = null
        panel = null
      }
      if (f && (!t || f.index! < t.index!)) {
        figure = `Figure ${f[2]}`
        panel = clause.match(PANEL)?.[1] ?? f[3] ?? null
        if (!t) table = null
      }
      const nv = clause.match(NEW_VALUE)
      const incorrect = INCORRECT.test(clause)
      if (!nv && !incorrect) continue
      const newValue = nv ? (extractAuditNumbers(nv[1]!)[0] ?? null) : null
      const rowKeys = new Set<string>()
      for (const m of clause.matchAll(/\b(?:rs|ss)\d{3,}\b/gi)) rowKeys.add(m[0])
      const rowFor = clause.match(ROW_FOR)?.[1]?.trim()
      if (rowFor && !/^(?:the|this|that)$/i.test(rowFor)) rowKeys.add(rowFor)
      for (const m of clause.matchAll(/["“]([^"”]{2,40})["”]/g)) if (!nv || !nv[1]!.includes(m[1]!)) rowKeys.add(m[1]!)
      const column = clause.match(COLUMN)?.[1]?.trim() ?? null
      // Sin destino concreto (fila/columna/valor o panel) no se puede aplicar a ninguna afirmación.
      if (!newValue && !figure && rowKeys.size === 0) continue
      out.push({ evidence: item.evidence, quote: clause, table, figure, panel, rowKeys: [...rowKeys], column, newValue, incorrect })
    }
  }
  return out
}

/**
 * - corrected: la subafirmación da un valor distinto del corregido (cuenta como contradicción);
 * - consistent: da el valor corregido (el PDF entregado ya es la versión corregida);
 * - noted: la corrección afecta a lo que se afirma pero no da un valor con el que comparar (p. ej. "the curves
 *   are incorrect"): se menciona en la justificación sin cambiar la coherencia, porque no hay prueba de que
 *   los valores del artículo entregado difieran.
 */
export type CorrectionOutcome = { directive: CorrectionDirective; outcome: 'corrected' | 'consistent' | 'noted' }

function mentionsTable(claim: Claim, sub: SubWork, key: string): boolean {
  if (claim.tableRow && tableKey(tableLabelOf(claim.tableRow.table)) === key) return true
  if (claim.references.tables.some((t) => tableKey(t) === key)) return true
  if (tableKey(claim.section) === key) return true
  return tableKey(sub.atom.text) === key || tableKey(claim.quote) === key
}

function mentionsPanel(claim: Claim, sub: SubWork, figure: string, panel: string | null): boolean {
  const key = figureKey(figure)
  const n = key?.split(':')[1]
  if (!n) return false
  const texts = [sub.atom.text, sub.atom.quote]
  const direct = new RegExp(`\\b(?:figure|fig\\.?)\\s*${n}\\s*,?\\s*(?:panel\\s*)?${panel ?? ''}\\b`, 'i')
  if (panel) {
    if (texts.some((t) => direct.test(t))) return true
    if (claim.references.figures.some((f) => new RegExp(`^(?:figure|fig\\.?)\\s*${n}${panel}$`, 'i').test(f.replace(/\s+/g, ' ')))) return true
    const citesFigure = claim.references.figures.some((f) => figureKey(f) === key) || texts.some((t) => figureKey(t) === key) || figureKey(claim.quote) === key
    return citesFigure && texts.some((t) => new RegExp(`\\bpanel\\s+${panel}\\b`, 'i').test(t))
  }
  return claim.references.figures.some((f) => figureKey(f) === key) && sub.nums.length > 0
}

/** Corrección publicada que afecta a esta subafirmación, si la hay (las definitivas antes que las "noted"). */
export function correctionFor(claim: Claim, sub: SubWork, directives: CorrectionDirective[]): CorrectionOutcome | null {
  let noted: CorrectionOutcome | null = null
  const byValue = (d: CorrectionDirective): CorrectionOutcome | null => {
    if (!d.newValue || sub.nums.length === 0) return null
    return { directive: d, outcome: sub.nums.some((n) => sameValue(n, d.newValue!)) ? 'consistent' : 'corrected' }
  }
  for (const d of directives) {
    if (d.figure && !d.table) {
      if (!mentionsPanel(claim, sub, d.figure, d.panel)) continue
      const outcome = byValue(d)
      if (outcome) return outcome
      noted ??= { directive: d, outcome: 'noted' }
      continue
    }
    if (d.rowKeys.length === 0) continue
    const haystack = looseKey([sub.atom.text, sub.atom.quote, claim.tableRow?.label ?? '', sub.atom.cell ? '' : claim.quote].join(' '))
    const rowHit = d.rowKeys.some((k) => looseKey(k).length >= 3 && haystack.includes(looseKey(k)))
    if (!rowHit) continue
    // Un identificador único (rs…) basta; un nombre de fila genérico exige además la misma tabla.
    const unique = d.rowKeys.some((k) => /^(?:rs|ss)\d+$/i.test(k) && haystack.includes(looseKey(k)))
    const tKey = tableKey(d.table)
    if (!unique && !(tKey && mentionsTable(claim, sub, tKey))) continue
    if (d.newValue && sub.nums.some((n) => sameValue(n, d.newValue!))) return { directive: d, outcome: 'consistent' }
    if (d.column) {
      // Otra columna de la misma fila: no le afecta.
      const colTerms = salientTerms(d.column)
      const target = sub.atom.cell ? salientTerms(sub.atom.cell.column) : salientTerms(sub.atom.text)
      const shared = [...colTerms].filter((t) => target.has(t)).length
      if (colTerms.size > 0 && shared / colTerms.size < 0.5) continue
    }
    const outcome = byValue(d)
    if (outcome) return outcome
    noted ??= { directive: d, outcome: 'noted' }
  }
  return noted
}
