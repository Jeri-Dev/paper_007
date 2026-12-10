// Capa 1: frases, párrafos, secciones, tablas y figuras con su ubicación exacta.

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readMarkdownPaper } from '../src/lib/markdown-paper.js'
import { readPdf, type PdfDocument } from '../src/lib/pdf.js'
import { normalizeForMatch } from '../src/lib/references.js'
import { contextDrafts, paperDrafts } from '../src/services/evidence/ingest.js'
import { documentUnits, splitSentences } from '../src/services/evidence/layout.js'
import { createRegistry } from '../src/services/evidence/registry.js'
import { findEvidence, fixturePdf } from './evidence-helpers.js'

const lines = (text: string) => text.split('\n').map((t, index) => ({ page: 1, index, text: t }))

describe('sentence splitting', () => {
  it('keeps abbreviations, initials, decimals and caption labels inside the sentence', () => {
    const s = splitSentences(lines('Smith et al. found 2.6 times more cases (Fig. 1). Dr. Lee and J.B. Meigs agreed.\nTable 1. Characteristics of the sample. Then it ended.'))
    expect(s.map((x) => x.text)).toEqual([
      'Smith et al. found 2.6 times more cases (Fig. 1).',
      'Dr. Lee and J.B. Meigs agreed.',
      'Table 1. Characteristics of the sample.',
      'Then it ended.',
    ])
    expect(s[2]!.lineIndex).toBe(1)
  })

  it('cuts after superscript citations and keeps literal line breaks', () => {
    const s = splitSentences(lines('Statins are widely prescribed.1 Their benefit is\nuncertain.2,3 We studied a cohort.'))
    expect(s.map((x) => x.text)).toEqual(['Statins are widely prescribed.1', 'Their benefit is\nuncertain.2,3', 'We studied a cohort.'])
  })

  it('does not cut after a label that is in the middle of a sentence', () => {
    const s = splitSentences(lines('Baseline values are shown in Table 1. From 1971 to 1987 weight increased.'))
    expect(s).toHaveLength(2)
  })
})

describe('PDF-like article', () => {
  const pdf = fixturePdf('article-pages.txt')
  const items = createRegistry('P', paperDrafts(pdf, 'paper.pdf')).items

  it('drops running headers, footers and the bibliography', () => {
    for (const e of items) {
      expect(e.text).not.toMatch(/Copyright|J Test Med 12|Journal of Testing Medicine/)
      expect(e.text).not.toMatch(/Statins in the elderly|Lipid lowering after 75 years/)
    }
  })

  it('tracks sections: structured abstract, implicit introduction, letter-spaced and sub headings', () => {
    expect(findEvidence(items, 'There were 169 cardiovascular events.')).toMatchObject({ section: 'Abstract: Results', type: 'numeric', location: { type: 'paper', page: 1 } })
    expect(findEvidence(items, 'Statins are widely prescribed.1')).toMatchObject({ section: 'Introduction', type: 'textual', location: { page: 2 } })
    expect(findEvidence(items, 'We enrolled 1,562 participants')).toMatchObject({ section: 'Methods: Study Population' })
    expect(findEvidence(items, 'During follow-up, 169 events occurred')).toMatchObject({ section: 'Results: Events', location: { page: 3 } })
    expect(findEvidence(items, 'High-dose statins reduced cardiovascular events by 22% in')).toMatchObject({ section: 'Discussion' })
  })

  it('gives each sentence its full paragraph as context', () => {
    const e = findEvidence(items, 'The hazard ratio for high versus low')!
    expect(e.context).toContain('During follow-up, 169 events occurred among the 1,562 participants (10.8%).')
    expect(e.text).not.toContain('During follow-up')
  })

  it('resumes paragraphs interrupted by a table, its footnotes, a page break or a figure', () => {
    const hosmer = items.find((e) => normalizeForMatch(e.text).includes('the hosmer'))!
    expect(normalizeForMatch(hosmer.text)).toContain('the hosmer-lemeshow test showed good calibration')
    expect(hosmer).toMatchObject({ section: 'Methods: Statistical Analysis', location: { page: 2 } })
    const incidence = items.find((e) => normalizeForMatch(e.text).includes('the cumulative incidence curves'))!
    expect(incidence.text).toContain('diverged after 2 years')
    expect(incidence.location).not.toHaveProperty('figure')
  })

  it('rebuilds an undetected table from its caption: rows, header and footnote', () => {
    const caption = findEvidence(items, 'Table 1. Events According to Statin Dose.')!
    expect(caption).toMatchObject({ type: 'tabular', location: { table: 'Table 1' } })
    const row = findEvidence(items, 'Medium dose 690 83 0.81 (0.70–0.95)')!
    expect(row).toMatchObject({ type: 'tabular', location: { page: 2, table: 'Table 1', row: 'Medium dose' } })
    expect(row.context).toContain('Header: Dose Group Participants Events Hazard Ratio (95% CI)')
    expect(items.some((e) => e.text.startsWith('Dose Group'))).toBe(false)
    expect(findEvidence(items, '* Hazard ratios were adjusted for age and sex.')).toMatchObject({ location: { table: 'Table 1' } })
  })

  it('reads figure captions and the text printed in the figure', () => {
    const caption = findEvidence(items, 'Figure 1. Event-free Survival According to Statin Dose.')!
    expect(caption).toMatchObject({ type: 'figure', location: { page: 3, figure: 'Figure 1' } })
    expect(caption.context).toContain('Text in figure: 100 | 80 | Percent Event-free')
    const inner = findEvidence(items, 'Percent Event-free')!
    expect(inner).toMatchObject({ type: 'figure', location: { figure: 'Figure 1' } })
    expect(inner.text).toContain('Years')
    expect(findEvidence(items, 'The high-dose group had 45 events among 267')).toMatchObject({ type: 'figure', location: { figure: 'Figure 1' } })
  })
})

describe('Markdown paper', () => {
  const source = readFileSync(new URL('./fixtures/markdown-paper.md', import.meta.url), 'utf8')
  const fileLines = source.replace(/\r\n/g, '\n').split('\n')
  const items = createRegistry('M', paperDrafts(readMarkdownPaper(source), 'paper.md')).items

  it('locates every sentence at its line of the .md', () => {
    for (const e of items.filter((x) => x.location.type === 'paper' && !x.location.table)) {
      const loc = e.location as { line?: number }
      expect(loc.line, e.text).toBeTypeOf('number')
      const first = e.text.split('\n')[0]!.slice(0, 25)
      expect(fileLines[loc.line! - 1], e.text).toContain(first.replace(/\*\*/g, ''))
    }
    expect(findEvidence(items, 'Grape yield was 4.51 kg per vine')).toMatchObject({ section: 'Results', location: { line: 42 } })
    expect(findEvidence(items, 'Water scarcity limits grape yields')).toMatchObject({ section: 'Abstract', location: { line: 12 } })
    expect(items.some((e) => /Zhang Y, Li X/.test(e.text))).toBe(false)
  })

  it('turns pipe tables into row and cell evidence with header and line', () => {
    const row = items.find((e) => e.type === 'tabular' && e.location.row === 'Mulch' && !e.location.column)!
    expect(row).toMatchObject({ location: { line: 39, table: 'Table 1' } })
    const cell = items.find((e) => e.location.row === 'Mulch' && e.location.column === 'Yield (kg/vine)')!
    expect(cell).toMatchObject({ text: '4.51', type: 'tabular', location: { line: 39 } })
    expect(cell.context).toContain('Table 1: Mean soil moisture and yield by treatment')
    expect(cell.context).toContain('Treatment | Soil moisture (%) | Yield (kg/vine) | Plots')
  })

  it('uses the section heading as table title when there is no caption (videojuegos style)', () => {
    const md = [
      '# Hábitos de juego',
      '',
      '## Resultados',
      '',
      'La muestra contiene 240 registros.',
      '',
      '### Satisfacción por género favorito',
      '',
      '| Género | n | Proporción satisfecha | Valoración media |',
      '|---|---:|---:|---:|',
      '| Acción | 57 | 64.9% | 5.44 |',
      '| Aventura | 64 | 57.8% | 5.25 |',
      '',
      '## Discusión',
      '',
      'Las diferencias son pequeñas.',
    ].join('\n')
    const doc = readMarkdownPaper(md)
    const its = createRegistry('V', paperDrafts(doc, 'paper.md')).items
    const cell = its.find((e) => e.location.row === 'Aventura' && e.location.column === 'Proporción satisfecha')!
    expect(cell).toMatchObject({ text: '57.8%', section: 'Results: Satisfacción por género favorito', location: { line: 12, table: 'Satisfacción por género favorito' } })
    expect(findEvidence(its, 'La muestra contiene 240 registros.')).toMatchObject({ section: 'Results', location: { line: 5 } })
    expect(findEvidence(its, 'Las diferencias son pequeñas.')).toMatchObject({ section: 'Discussion' })
    // El encabezado de la tabla no es una frase.
    expect(its.some((e) => e.text.startsWith('Género n'))).toBe(false)
  })

  it('reads README context docs with file + line', () => {
    const items2 = createRegistry('C', contextDrafts({ path: 'README.md', text: '# Data\n\nThe CSV has 240 rows.\nIt was generated with seed 42.\n' })).items
    expect(findEvidence(items2, 'It was generated with seed 42.')).toMatchObject({ source: { kind: 'context', path: 'README.md' }, type: 'textual', location: { type: 'file', path: 'README.md', line: 4 } })
  })
})

describe('detected PDF tables', () => {
  it('creates row and cell evidence for lib/paper-tables tables', async () => {
    const bytes = new Uint8Array(readFileSync(new URL('./fixtures/tables/positioned-tables.pdf', import.meta.url)))
    const doc = await readPdf(bytes)
    const items = createRegistry('T', paperDrafts(doc, 'paper.pdf')).items
    const row = items.find((e) => e.location.table === 'Table 1' && e.location.row === 'Treatment' && !e.location.column)!
    expect(row).toMatchObject({ text: 'Treatment 60 25.0 58.3%', type: 'tabular', location: { type: 'paper', page: 1 } })
    const cell = items.find((e) => e.location.table === 'Table 1' && e.location.row === 'Treatment' && e.location.column === 'Responders (%)')!
    expect(cell.text).toBe('58.3%')
    expect(cell.context).toContain('Table 1: Mean outcome by group at 12 weeks')
    expect(cell.context).toContain('Group | n | Mean outcome | Responders (%)')
    // Las filas no se repiten como frases del texto.
    expect(items.filter((e) => e.text === 'Treatment 60 25.0 58.3%')).toHaveLength(1)
    const genre = items.find((e) => e.location.row === 'Strategy' && !e.location.column)
    expect(genre?.location.table).toBe('2 Satisfaction by genre')
  })

  it('keeps single-value rows that paper-tables drops ("P value for difference 0.11")', () => {
    const text = [
      'Table 3. Risk of Incident Type 2 Diabetes According to the Model.*',
      'Model Without Score With Score',
      'Model 2: adjusted for sex and family history',
      'Discriminatory capability',
      'C statistic 0.595 0.615',
      '95% CI 0.560–0.630 0.579–0.652',
      'P value for difference 0.11',
      'Accuracy of calibration',
      'Chi-square 9.57',
      '* Odds ratios were estimated with pooled logistic regression.',
    ].join('\n')
    const pdf: PdfDocument = {
      title: null,
      totalPages: 1,
      pages: [{ page: 1, text }],
      tables: [
        {
          page: 1,
          title: 'Table 3. Risk of Incident Type 2 Diabetes According to the Model.*',
          label: 'Table 3',
          labelHeader: 'Model',
          headers: ['Without Score', 'With Score'],
          rows: [
            { label: 'Model 2 › Discriminatory capability › C statistic', cells: [{ header: 'Without Score', value: '0.595' }, { header: 'With Score', value: '0.615' }], quote: 'C statistic 0.595 0.615' },
            { label: 'Model 2 › Discriminatory capability › 95% CI', cells: [{ header: 'Without Score', value: '0.560–0.630' }, { header: 'With Score', value: '0.579–0.652' }], quote: '95% CI 0.560–0.630 0.579–0.652' },
            { label: 'Model 2 › Accuracy of calibration › Chi-square', cells: [{ header: 'With Score', value: '9.57' }], quote: 'Chi-square 9.57' },
          ],
        },
      ],
    }
    const registry = createRegistry('T', paperDrafts(pdf, 'paper.pdf'))
    const label = 'Model 2 › Discriminatory capability › P value for difference'
    const row = registry.items.find((e) => e.location.row === label && !e.location.column)!
    expect(row).toMatchObject({ text: 'P value for difference 0.11', type: 'tabular', location: { table: 'Table 3', page: 1 } })
    expect(row.context).toContain('Table 3. Risk of Incident Type 2 Diabetes')
    expect(row.context).toContain('Model | Without Score | With Score')
    const cell = registry.items.find((e) => e.location.row === label && e.location.column === 'With Score')!
    expect(cell.text).toBe('0.11')
    // No se duplica como frase y es buscable con su número.
    expect(registry.items.filter((e) => e.text.includes('P value for difference'))).toHaveLength(1)
    expect(registry.search({ text: 'P value for difference', numbers: ['0.11'] })[0]!.evidence.location.row).toBe(label)
  })

  it('keeps single-value rows in tables rebuilt from their caption', () => {
    const text = [
      'Results are summarised below.',
      'Table 4. Reclassification of Risk.*',
      'Model Total at Risk',
      'Model 1: adjusted for sex',
      'P value 0.004',
      '2 to <8% risk 1 (0.4) 242 (94.9) 12 (4.7) 255',
      'Net reclassification improvement — % 4.1',
      '* Net reclassification improvement for 255 cases.',
    ].join('\n')
    const registry = createRegistry('T', paperDrafts({ title: null, totalPages: 1, pages: [{ page: 1, text }], tables: [] }, 'paper.pdf'))
    const p = registry.items.find((e) => e.location.row === 'P value' && e.location.table === 'Table 4' && e.text === '0.004')!
    expect(p).toMatchObject({ type: 'tabular' })
    expect(p.context).toContain('Table 4. Reclassification of Risk.*')
    expect(registry.items.find((e) => e.location.row === 'Net reclassification improvement — %' && e.text === '4.1')).toBeDefined()
    expect(registry.search({ text: 'net reclassification improvement', numbers: ['4.1'], types: ['tabular'] })[0]!.evidence.location.table).toBe('Table 4')
  })

  it('keeps reading order deterministic', () => {
    const pdf = fixturePdf('article-pages.txt')
    const a = documentUnits({ pages: pdf.pages, markdown: false, bibliography: true })
    const b = documentUnits({ pages: pdf.pages, markdown: false, bibliography: true })
    expect(a).toEqual(b)
    const pages = a.map((u) => u.page)
    expect([...pages].sort((x, y) => x - y)).toEqual(pages)
  })
})
