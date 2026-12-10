import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { readMarkdownPaper } from '../src/lib/markdown-paper.js'
import { findPdfTables, findRowQuote, isNumericCell, parseCaption, type PositionedText } from '../src/lib/paper-tables.js'
import { readPdf } from '../src/lib/pdf.js'
import { normalizeForMatch } from '../src/lib/references.js'

/** El caso del usuario: tabla bajo un encabezado, sin pie numerado. */
const GENRE_PAPER = [
  '# Hábitos de juego y satisfacción declarada',
  '',
  '## Resultados',
  '',
  'La muestra contiene 240 registros. La proporción de satisfacción fue 65.0%.',
  '',
  '### Satisfacción por género favorito',
  '',
  '| Género | n | Proporción satisfecha | Valoración media |',
  '|---|---:|---:|---:|',
  '| Acción | 57 | 64.9% | 5.44 |',
  '| Aventura | 64 | 57.8% | 5.25 |',
  '| Deportes | 55 | 63.6% | 5.20 |',
  '| Estrategia | 30 | 73.3% | 4.90 |',
  '| Simulación | 34 | 73.5% | 5.50 |',
  '',
  '## Discusión',
  '',
  'Las diferencias observadas entre grupos forman parte del conjunto artificial.',
].join('\n')

/** El texto de la página tal como lo compara el pipeline (cita exacta = incluida tras normalizar). */
function inPage(pageText: string, quote: string): boolean {
  return normalizeForMatch(pageText).includes(normalizeForMatch(quote))
}

describe('Markdown tables', () => {
  it('turns the user pipe table into rows with headers, the heading as title and exact quotes', () => {
    const doc = readMarkdownPaper(GENRE_PAPER)
    expect(doc.tables).toHaveLength(1)
    const table = doc.tables![0]!
    expect(table).toMatchObject({
      title: 'Satisfacción por género favorito',
      label: null,
      labelHeader: 'Género',
      headers: ['n', 'Proporción satisfecha', 'Valoración media'],
    })
    expect(table.rows.map((r) => r.label)).toEqual(['Acción', 'Aventura', 'Deportes', 'Estrategia', 'Simulación'])
    expect(table.rows[1]).toEqual({
      label: 'Aventura',
      cells: [
        { header: 'n', value: '64' },
        { header: 'Proporción satisfecha', value: '57.8%' },
        { header: 'Valoración media', value: '5.25' },
      ],
      quote: 'Aventura 64 57.8% 5.25',
      line: 12,
    })
    const page = doc.pages.find((p) => p.page === table.page)!
    for (const row of table.rows) {
      expect(inPage(page.text, row.quote)).toBe(true)
      // La línea de la fila en el .md es la de su texto en la página.
      expect(doc.lines[row.line! - 1]).toBe(row.quote)
    }
  })

  it('uses a "Table N" caption above or a Pandoc caption below, and cleans inline syntax in cells', () => {
    const above = readMarkdownPaper(
      ['# P', '', '## Results', '', '**Table 2.** Mean outcome by group', '', '| Group | Mean (SD) |', '|---|---|', '| **Control** | 30.1 (4.2) |', '| Treatment | 25.0 (3.9) |'].join('\n'),
    ).tables!
    expect(above[0]).toMatchObject({ title: 'Table 2. Mean outcome by group', label: 'Table 2', labelHeader: 'Group', headers: ['Mean (SD)'] })
    expect(above[0]!.rows[0]).toMatchObject({ label: 'Control', quote: 'Control 30.1 (4.2)' })

    const below = readMarkdownPaper(['# P', '', '| Arm | n |', '|---|---|', '| A | 12 |', '| B | 14 |', '', 'Table: Participants per arm'].join('\n')).tables!
    expect(below[0]).toMatchObject({ title: 'Participants per arm', label: null })

    const tabla = readMarkdownPaper(['# P', '', 'Tabla 1: Edad media', '', '| Grupo | Edad |', '|---|---|', '| A | 34.5 |'].join('\n')).tables!
    expect(tabla[0]).toMatchObject({ title: 'Tabla 1: Edad media', label: 'Table 1' })
  })

  it('ignores text tables, tables in code blocks and pipes without a separator row', () => {
    const doc = readMarkdownPaper(
      [
        '# P',
        '',
        '| Variable | Description |',
        '|---|---|',
        '| age | Age in years |',
        '| genre | Favourite genre |',
        '',
        '```',
        '| Group | n |',
        '|---|---|',
        '| A | 12 |',
        '```',
        '',
        'a | b | 12',
        'c | d | 14',
      ].join('\n'),
    )
    expect(doc.tables).toEqual([])
  })
})

describe('numeric cells and captions', () => {
  it('recognizes numbers, percentages, intervals and p-values but not words', () => {
    for (const v of ['57', '64.9%', '5.3 (1.2)', '0.12 [0.05, 0.20]', '1.02–1.68', 'p < .001', '7.9±0.5', '2.3 · 1019', '80.6/80.1', '392k']) {
      expect(isNumericCell(v), v).toBe(true)
    }
    for (const v of ['Model 1', 'Acción', 'O(n2 · d)', '—', '', 'Age in years']) expect(isNumericCell(v), v).toBe(false)
  })

  it('accepts captions but not in-text mentions', () => {
    expect(parseCaption('Table 3: Results')).toEqual({ title: 'Table 3: Results', label: 'Table 3' })
    expect(parseCaption('TABLE 1. Characteristics')?.label).toBe('Table 1')
    expect(parseCaption('Table 2 shows that the effect was large.')).toBeNull()
  })

  it('finds a row in the page text with or without spaces between cells', () => {
    expect(findRowQuote('x\nAcción5764.9% 5.44\ny', ['Acción', '57', '64.9%', '5.44'])?.quote).toBe('Acción5764.9% 5.44')
    expect(findRowQuote('Acción 57 64.9% 5.44', ['Aventura', '64'])).toBeNull()
  })
})

/** Textos posicionados de una línea: [x, texto] con el mismo tamaño y anchura aproximada. */
function row(y: number, cells: [number, string][], fontSize = 9): PositionedText[] {
  return cells.map(([x, str]) => ({ str, x, y, width: str.length * fontSize * 0.5, fontSize, dir: 'ltr' }))
}

describe('PDF tables (positioned text)', () => {
  it('reads the fixture: caption or heading as title, multi-word headers, exact quotes, no tables from lists or references', async () => {
    const bytes = new Uint8Array(readFileSync(new URL('./fixtures/tables/positioned-tables.pdf', import.meta.url)))
    const doc = await readPdf(bytes)
    expect(doc.tables).toHaveLength(2)
    const [t1, t2] = doc.tables!
    expect(t1).toMatchObject({
      page: 1,
      title: 'Table 1: Mean outcome by group at 12 weeks',
      label: 'Table 1',
      labelHeader: 'Group',
      headers: ['n', 'Mean outcome', 'Responders (%)'],
    })
    expect(t1!.rows.map((r) => r.quote)).toEqual(['Control 60 30.1 41.7%', 'Treatment 60 25.0 58.3%', 'Overall 120 27.6 50.0%'])
    expect(t1!.rows[1]!.cells).toEqual([
      { header: 'n', value: '60' },
      { header: 'Mean outcome', value: '25.0' },
      { header: 'Responders (%)', value: '58.3%' },
    ])
    expect(t2).toMatchObject({ page: 2, title: '2 Satisfaction by genre', label: null, labelHeader: 'Genre', headers: ['n', 'Satisfied', 'Mean rating'] })
    expect(t2!.rows.map((r) => r.label)).toEqual(['Action', 'Adventure', 'Strategy'])
    for (const t of doc.tables!) {
      const text = doc.pages[t.page - 1]!.text
      for (const r of t.rows) expect(inPage(text, r.quote), r.quote).toBe(true)
    }
  })

  it('handles spanning headers, superscripts and values centred across two columns', () => {
    const items = [
      ...row(700, [[60, 'Table 2: BLEU and cost']], 10),
      ...row(686, [[300, 'BLEU score'], [383, 'Training Cost (FLOPs)']]),
      ...row(678, [[137, 'Model']]),
      ...row(670, [[289, 'EN-DE'], [331, 'EN-FR'], [387, 'EN-DE'], [440, 'EN-FR']]),
      ...row(659, [[137, 'ByteNet'], [292, '23.75']]),
      ...row(648, [[137, 'GNMT'], [295, '24.6'], [334, '39.92'], [383, '2.3 · 10'], [435, '1.4 · 10']]),
      { str: '19', x: 383 + 8 * 4.5, y: 651.6, width: 7, fontSize: 7, dir: 'ltr' },
      ...row(637, [[137, 'ConvS2S'], [292, '25.16'], [334, '40.46'], [383, '9.6'], [435, '1.5']]),
      // Valor centrado entre las dos columnas de coste: cuenta para ambas.
      ...row(626, [[137, 'Transformer'], [295, '27.3'], [336, '38.1'], [407, '3.3 · 10 18']]),
    ]
    const pageText = 'Table 2: BLEU and cost\nBLEU score Training Cost (FLOPs)\nModel\nEN-DE EN-FR EN-DE EN-FR\nByteNet 23.75\nGNMT 24.6 39.92 2.3 · 1019 1.4 · 10\nConvS2S 25.16 40.46 9.6 1.5\nTransformer 27.3 38.1 3.3 · 10 18'
    const [table] = findPdfTables([items], [pageText])
    expect(table).toMatchObject({
      title: 'Table 2: BLEU and cost',
      label: 'Table 2',
      labelHeader: 'Model',
      headers: ['BLEU score EN-DE', 'BLEU score EN-FR', 'Training Cost (FLOPs) EN-DE', 'Training Cost (FLOPs) EN-FR'],
    })
    expect(table!.rows.map((r) => r.label)).toEqual(['ByteNet', 'GNMT', 'ConvS2S', 'Transformer'])
    expect(table!.rows[1]!.cells[2]).toEqual({ header: 'Training Cost (FLOPs) EN-DE', value: '2.3 · 1019' })
    expect(table!.rows[3]!.cells.map((c) => c.value)).toEqual(['27.3', '38.1', '3.3 · 10 18', '3.3 · 10 18'])
    expect(table!.rows[1]!.quote).toBe('GNMT 24.6 39.92 2.3 · 1019 1.4 · 10')
  })

  it('prefixes group lines to the row labels of hierarchical tables', () => {
    const items = [
      ...row(700, [[106, 'Model'], [380, 'Without score'], [455, 'With score']], 8),
      ...row(686, [[106, 'Model 1: adjusted for sex']], 8),
      ...row(672, [[106, 'Male vs. female']], 8),
      ...row(658, [[118, 'Odds ratio'], [388, '1.31'], [464, '1.31']], 8),
      ...row(644, [[118, '95% CI'], [379, '1.02–1.68'], [455, '1.02–1.69']], 8),
      ...row(630, [[106, 'Genotype score']], 8),
      ...row(616, [[118, 'Odds ratio'], [391, '—'], [464, '1.12']], 8),
      ...row(602, [[118, '95% CI'], [391, '—'], [455, '1.07–1.17']], 8),
    ]
    const [table] = findPdfTables([items], [''])
    expect(table!.headers).toEqual(['Without score', 'With score'])
    expect(table!.rows.map((r) => r.label)).toEqual([
      'Model 1: adjusted for sex › Male vs. female › Odds ratio',
      'Model 1: adjusted for sex › Male vs. female › 95% CI',
      'Model 1: adjusted for sex › Genotype score › Odds ratio',
      'Model 1: adjusted for sex › Genotype score › 95% CI',
    ])
  })

  it('does not build tables from prose, two-column text or rows without a header', () => {
    const prose = [
      ...row(700, [[60, 'We enrolled 120 participants and 60 were assigned to each group in 2020.']], 10),
      ...row(686, [[60, 'The mean was 30.1 in one group and 25.0 in the other one, a 5.1 point gap.']], 10),
    ]
    // Dos columnas de texto a la misma altura: las celdas "de valores" no son números.
    const twoColumns = [
      ...row(700, [[60, 'the first column talks about 12 things'], [320, 'while the second one mentions 3.5 more']], 10),
      ...row(686, [[60, 'and continues with 14 other ideas here'], [320, 'and adds 4.5 further thoughts to it']], 10),
    ]
    const headerless = [...row(700, [[60, 'Alpha'], [200, '12.1'], [260, '13.4']]), ...row(686, [[60, 'Beta'], [200, '14.2'], [260, '15.9']])]
    expect(findPdfTables([prose, twoColumns, headerless], ['', '', ''])).toEqual([])
  })
})
