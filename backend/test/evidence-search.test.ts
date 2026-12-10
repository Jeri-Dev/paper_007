// Capa 2: búsqueda en el registro (números con redondeo, términos, prioridad, exclusión de la propia frase).

import { describe, expect, it } from 'vitest'
import type { EvidenceDraft } from '../src/services/evidence/ingest.js'
import { paperDrafts, supplementDrafts } from '../src/services/evidence/ingest.js'
import { createRegistry } from '../src/services/evidence/registry.js'
import { findEvidence, fixturePdf } from './evidence-helpers.js'

function sentence(text: string, page: number, section: string | null = 'Results'): EvidenceDraft {
  return { source: { kind: 'paper', path: 'paper.pdf' }, location: { type: 'paper', page, section, quote: text }, type: 'numeric', text, context: text, section }
}

describe('search ranking', () => {
  it('ranks a number match above plain term overlap', () => {
    const registry = createRegistry('P', [
      sentence('Response rates in the control group were described with response rate figures for each control group.', 2),
      sentence('Overall, 41.7% of participants responded.', 3),
    ])
    const [first, second] = registry.search({ text: 'The response rate in the control group was 41.7%.' })
    expect(first!.evidence.text).toBe('Overall, 41.7% of participants responded.')
    expect(first!.matchedNumbers).toEqual([{ query: '41.7%', found: '41.7%' }])
    expect(second!.matchedNumbers).toEqual([])
    expect(second!.sharedTerms).toEqual(expect.arrayContaining(['response', 'rate', 'control', 'group']))
  })

  it('is rounding-aware and parses scientific notation and CIs in queries and evidence', () => {
    const registry = createRegistry('P', [
      sentence('rs864745 JAZF1 7 Intron 1 T 1.10 4.6×10−5 Zeggini et al.13', 3, 'Methods'),
      sentence('rs9472138 VEGFA 6 3’ of gene T 1.06 4.1×10−5 Zeggini et al.13', 3, 'Methods'),
      sentence('The odds ratio was 1.34 (95% CI, 1.12 to 1.61).', 4),
      sentence('The C statistic was 0.534 without the score.', 5),
    ])
    for (const n of ['4.6×10−5', '4.6 x 10^-5', '4.6e-5', '0.000046']) {
      const hits = registry.search({ text: 'published P value', numbers: [n] })
      expect(hits[0]!.evidence.text, n).toContain('rs864745')
      expect(hits[0]!.matchedNumbers).toEqual([{ query: n, found: '4.6×10−5' }])
    }
    const ci = registry.search({ text: 'odds ratio per risk allele (95% CI 1.12–1.61)' })[0]!
    expect(ci.evidence.text).toContain('1.34')
    expect(ci.matchedNumbers.map((m) => m.found)).toEqual(['1.12', '1.61'])
    expect(registry.search({ text: 'C statistic', numbers: ['0.53'] })[0]!.evidence.text).toContain('0.534')
    expect(registry.search({ text: 'discrimination', numbers: ['0.535'] })).toEqual([])
  })

  it('excludes the claim’s own sentence (same page and overlapping text) but keeps repetitions elsewhere', () => {
    const own = 'There were 255 new cases of diabetes during 28 years of follow-up.'
    const registry = createRegistry('P', [sentence(own, 1, 'Abstract'), sentence('Through the end of follow-up, 255 cases of diabetes accumulated.', 5), sentence(own, 9, 'Discussion')])
    const hits = registry.search({ text: own, exclude: { page: 1, quote: own } })
    expect(hits.map((h) => h.evidence.location)).toEqual([expect.objectContaining({ page: 9 }), expect.objectContaining({ page: 5 })])
    // Sin exclusión, las frases literales (coincidencia de frase completa) van primero.
    expect(registry.search({ text: own }).map((h) => (h.evidence.location as { page: number }).page).slice(0, 2).sort()).toEqual([1, 9])
    // La exclusión también funciona con la cita partida por guiones de fin de línea.
    expect(registry.search({ text: own, exclude: { page: 1, quote: 'There were 255 new cases of dia-\nbetes during 28 years of follow-up.' } })[0]!.evidence.location).toMatchObject({ page: 9 })
  })

  it('prefers results, tables and figures over the abstract and discussion for result queries', () => {
    const text = 'The hazard ratio was 0.78.'
    const registry = createRegistry('P', [sentence(text, 1, 'Abstract: Results'), sentence(text, 9, 'Discussion'), sentence(text, 4, 'Results')])
    expect(registry.search({ text: 'hazard ratio 0.78' }).map((h) => h.evidence.section)).toEqual(['Results', 'Discussion', 'Abstract: Results'])
  })

  it('honours kinds, types and limit', () => {
    const pdf = fixturePdf('article-pages.txt')
    const registry = createRegistry('P', [...paperDrafts(pdf, 'paper.pdf'), ...supplementDrafts({ path: 'supplements/correction.pdf', pdf: fixturePdf('correction.txt') })])
    const query = { text: 'Medium dose hazard ratio', numbers: ['0.81'] }
    expect(registry.search({ ...query, types: ['tabular'] }).every((h) => h.evidence.type === 'tabular')).toBe(true)
    expect(registry.search({ ...query, kinds: ['correction'] }).every((h) => h.evidence.source.kind === 'correction')).toBe(true)
    expect(registry.search({ ...query, limit: 2 })).toHaveLength(2)
    expect(registry.search({ text: 'Medium dose hazard ratio' }).length).toBeLessThanOrEqual(8)
    // La corrección del valor aparece al buscar la fila corregida.
    const hits = registry.search({ text: 'Medium dose Hazard Ratio (95% CI) 0.81 (0.70–0.95)', limit: 5 })
    expect(hits[0]!.evidence.location).toMatchObject({ table: 'Table 1', row: 'Medium dose' })
    expect(hits.some((h) => h.evidence.source.kind === 'correction' && h.evidence.correction?.row === 'Medium dose')).toBe(true)
  })

  it('finds summary claims in the primary results of the article', () => {
    const registry = createRegistry('P', paperDrafts(fixturePdf('article-pages.txt'), 'paper.pdf'))
    const claim = findEvidence(registry.items, 'There were 169 cardiovascular events.')!
    const hits = registry.search({ text: claim.text, exclude: { page: 1, quote: claim.text }, limit: 3 })
    expect(hits[0]!.evidence.section).toBe('Results: Events')
    expect(hits[0]!.evidence.text).toContain('169 events occurred')
    expect(hits.map((h) => h.evidence.id)).not.toContain(claim.id)
  })

  it('is fast enough for ~3,000 items and ~300 queries', () => {
    const drafts: EvidenceDraft[] = []
    const words = ['glucose', 'insulin', 'statin', 'cohort', 'risk', 'allele', 'score', 'ratio', 'hazard', 'incidence', 'mortality', 'diabetes']
    for (let i = 0; i < 3000; i++) {
      const w = (k: number) => words[(i * 7 + k * 3) % words.length]
      drafts.push(sentence(`The ${w(1)} ${w(2)} of the ${w(3)} group was ${(i / 7).toFixed(2)} (95% CI ${(i / 9).toFixed(2)}–${(i / 5).toFixed(2)}; n = ${i * 3}).`, 1 + (i % 40)))
    }
    const registry = createRegistry('P', drafts)
    const started = performance.now()
    for (let q = 0; q < 300; q++) registry.search({ text: `the ${words[q % words.length]} ${words[(q + 5) % words.length]} was ${(q * 3.1).toFixed(1)} in ${q * 2} patients`, exclude: { page: 3, quote: 'x' } })
    // ~0.5 s en solitario; margen amplio porque la suite completa corre en paralelo.
    expect(performance.now() - started).toBeLessThan(8000)
  })
})
