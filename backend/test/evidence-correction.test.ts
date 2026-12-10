// Correcciones / fe de erratas: detección y frases correctoras con su objetivo.

import { describe, expect, it } from 'vitest'
import { correctiveClauses, isCorrectionDocument, parseCorrective, supplementDrafts } from '../src/services/evidence/ingest.js'
import { createRegistry } from '../src/services/evidence/registry.js'
import { fixturePdf, pdfFromText } from './evidence-helpers.js'

describe('correction detection', () => {
  it('detects corrections by file name or by the first page', () => {
    const plain = pdfFromText('Supplementary Appendix\nTable S1. Baseline data.\nWe applied a correction for multiple testing.')
    expect(isCorrectionDocument({ path: 'supplements/appendix.pdf', pdf: plain })).toBe(false)
    expect(isCorrectionDocument({ path: 'supplements/erratum.pdf', pdf: plain })).toBe(true)
    expect(isCorrectionDocument({ path: 'supplements/Corrigendum_2009.pdf', pdf: plain })).toBe(true)
    expect(isCorrectionDocument({ path: 'supplements/notice.pdf', pdf: fixturePdf('correction.txt') })).toBe(true)
    expect(isCorrectionDocument({ path: 'nota.pdf', pdf: pdfFromText('Revista X\nFe de erratas\nEn la Tabla 3 ...') })).toBe(true)
  })
})

describe('corrective statements', () => {
  const items = createRegistry('P', supplementDrafts({ path: 'supplements/notice.pdf', pdf: fixturePdf('correction.txt') })).items
  const corrections = items.filter((e) => e.correction)

  it('splits a sentence into one evidence per corrective clause, inheriting the table', () => {
    const footnote = corrections.find((e) => e.text.includes('footnote symbol'))!
    expect(footnote).toMatchObject({ source: { kind: 'correction', path: 'supplements/notice.pdf' }, section: 'Correction', correction: { table: 'Table 1', column: 'Events' } })
    const value = corrections.find((e) => e.text.includes('Medium dose'))!
    expect(value.text).toMatch(/^in the data for Medium dose, the value under Hazard Ratio \(95% CI\)\nshould read 0\.83 \(0\.71–0\.97\)\.$/)
    expect(value.correction).toEqual({
      target: 'Table 1, Medium dose, Hazard Ratio (95% CI)',
      table: 'Table 1',
      row: 'Medium dose',
      column: 'Hazard Ratio (95% CI)',
      newValue: '0.83 (0.71–0.97)',
    })
    expect(value).toMatchObject({ type: 'numeric', location: { type: 'supplement', page: 1, table: 'Table 1', row: 'Medium dose', column: 'Hazard Ratio (95% CI)' } })
    expect(value.context).toContain('Target: Table 1, Medium dose, Hazard Ratio (95% CI).')
    expect(value.context).toContain('Corrected value: 0.83 (0.71–0.97).')
  })

  it('reads figure panels and old/new values', () => {
    expect(corrections.find((e) => e.text.includes('Panel B'))!.correction).toEqual({ target: 'Figure 1, Panel B', figure: 'Figure 1' })
    const abstract = corrections.find((e) => e.text.includes('should have been 0.79'))!
    expect(abstract.correction).toMatchObject({ newValue: '0.79', oldValue: '0.78' })
  })

  it('keeps the rest of the notice as correction text and drops the footer', () => {
    expect(items.every((e) => e.source.kind === 'correction')).toBe(true)
    expect(items.some((e) => e.text.includes('We re-\ngret the errors.'))).toBe(true)
    expect(items.some((e) => /Copyright/.test(e.text))).toBe(false)
  })

  it('handles the Meigs wording and Spanish errata', () => {
    const meigs =
      'In Table 2, the footnote symbol next to the P Value column head should be deleted, and in the data for rs864745,\nthe value under Published P Value should read 4.6×10−5.'
    const clauses = correctiveClauses(meigs)
    expect(clauses).toHaveLength(2)
    const first = parseCorrective(clauses[0]!)
    expect(parseCorrective(clauses[1]!, { table: first.table })).toEqual({
      target: 'Table 2, rs864745, Published P Value',
      table: 'Table 2',
      row: 'rs864745',
      column: 'Published P Value',
      newValue: '4.6×10−5',
    })
    expect(parseCorrective('En la Tabla 3, fila Acción, columna Proporción satisfecha, donde dice 64.9% debe decir 63.9%.')).toEqual({
      target: 'Table 3, Acción, Proporción satisfecha',
      table: 'Table 3',
      row: 'Acción',
      column: 'Proporción satisfecha',
      newValue: '63.9%',
      oldValue: '64.9%',
    })
  })
})
