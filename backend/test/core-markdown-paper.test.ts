import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { findBibliography } from '../src/lib/bibliography.js'
import { cleanInline, locateQuoteLine, MAX_CHUNK_CHARS, quoteLineInPage, readMarkdownPaper } from '../src/lib/markdown-paper.js'
import { emptyReferences } from '../src/lib/references.js'
import { formatLocation, type Claim } from '../src/services/claims.js'
import { buildDocPages, createInternalCheck, findCaptions, isTableLike } from '../src/services/checks/internal.js'
import type { CheckContext } from '../src/services/checks/types.js'

const SOURCE = readFileSync(new URL('./fixtures/markdown-paper.md', import.meta.url), 'utf8')
const RAW_LINES = SOURCE.replace(/\r\n?/g, '\n').split('\n')
/** Línea (1-based) del fixture que empieza por `prefix`. */
const lineOf = (prefix: string) => RAW_LINES.findIndex((l) => l.startsWith(prefix)) + 1

describe('readMarkdownPaper', () => {
  const doc = readMarkdownPaper(SOURCE)

  it('takes the title from the front matter, else from the first # heading', () => {
    expect(doc.title).toBe('Mulching Increases Soil Moisture in Semi-Arid Vineyards')
    expect(readMarkdownPaper('# A *small* study of things\n\nText.').title).toBe('A small study of things')
    expect(readMarkdownPaper('## Only a subsection\n\nText.').title).toBeNull()
  })

  it('keeps exactly one text line per file line, so page line i = startLine + i', () => {
    expect(doc.lines).toHaveLength(RAW_LINES.at(-1) === '' ? RAW_LINES.length - 1 : RAW_LINES.length)
    expect(doc.totalPages).toBe(doc.pages.length)
    for (const page of doc.pages) {
      const lines = page.text.split('\n')
      lines.forEach((text, i) => expect(doc.lines[page.startLine! - 1 + i]).toBe(text))
    }
    // Primer tramo: empieza en el título (el front matter queda en blanco y se salta).
    expect(doc.pages[0]!.startLine).toBe(lineOf('# Mulching'))
    expect(doc.pages[0]!.text.startsWith('Mulching increases soil moisture in semi-arid vineyards\n')).toBe(true)
  })

  it('splits at headings without leaving tiny chunks, and keeps chunks under ~3,000 characters', () => {
    expect(doc.pages.map((p) => p.text.split('\n')[0])).toEqual(['Mulching increases soil moisture in semi-arid vineyards', '1. Introduction', '3. Results', '4. Discussion'])
    const long = Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} ${'lorem ipsum dolor sit amet '.repeat(8)}\n`).join('\n')
    const big = readMarkdownPaper(`# Big\n\n${long}`)
    expect(big.pages.length).toBeGreaterThan(2)
    for (const p of big.pages) expect(p.text.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS)
    // Cortes en párrafos completos: ningún tramo empieza a mitad de un párrafo.
    for (const p of big.pages.slice(1)) expect(p.text).toMatch(/^Paragraph \d+/)
  })

  it('cleans Markdown syntax: headings, emphasis, links, tables and bullets', () => {
    expect(cleanInline('**Bold** and *italic* and `code` and [a link](https://x.org) and snake_case_name')).toBe('Bold and italic and code and a link and snake_case_name')
    expect(cleanInline('See [doi](https://doi.org/10.1/x).')).toBe('See doi (https://doi.org/10.1/x).')
    const results = doc.pages[2]!.text
    expect(results).toContain('Table 1: Mean soil moisture and yield by treatment (both seasons pooled).')
    expect(results).toContain('\nMulch 22.1 4.51 24\n')
    expect(isTableLike('Mulch 22.1 4.51 24')).toBe(true)
    expect(results).not.toContain('|')
    const bullets = readMarkdownPaper('# T\n\n## References\n\n- Smith, J. (2020). A title. *Journal*, 1, 1-2.\n- Lee, K. (2019). Another. *J*, 2, 3-4.')
    expect(bullets.pages[0]!.text).toContain('\nSmith, J. (2020). A title. Journal, 1, 1-2.\nLee, K. (2019).')
  })

  it('renumbers lazy ordered lists ("1." everywhere)', () => {
    const lazy = readMarkdownPaper('# T\n\n## References\n\n1. Smith J. One. 2020.\n1. Lee K. Two. 2019.\n1. Wu L. Three. 2018.')
    expect(lazy.pages[0]!.text).toContain('1. Smith J. One. 2020.\n2. Lee K. Two. 2019.\n3. Wu L. Three. 2018.')
  })
})

describe('bibliography of a Markdown paper', () => {
  it('finds a "## References" section with numbered entries', () => {
    const layout = findBibliography(readMarkdownPaper(SOURCE).pages)
    expect(layout.style).toBe('numbered')
    expect(layout.entries.map((e) => e.number)).toEqual([1, 2, 3, 4])
    expect(layout.entries[0]!.raw).toContain('doi:10.1016/j.agwat.2018.01.001')
    expect(layout.warnings).toEqual([])
    // El cuerpo de la página conserva la discusión (sin la bibliografía).
    const last = layout.pages.at(-1)!
    expect(last.body).toContain('Longer trials are needed')
    expect(last.body).not.toContain('Zhang Y')
  })

  it('finds author-year entries in a bulleted references list', () => {
    const md = [
      '# A paper',
      '',
      'Body text that is long enough to be a page of the paper and mentions results (Smith et al., 2020).',
      '',
      '## References',
      '',
      '- Smith, J., Brown, K., & Lee, P. (2020). Deep models of soil carbon. *Nature Geoscience*, 13(4), 1-9.',
      '- Lee, K. (2019). Soil water under mulch. *Soil Use and Management*, 35(2), 210-219.',
    ].join('\n')
    const layout = findBibliography(readMarkdownPaper(md).pages)
    expect(layout.style).toBe('author-year')
    expect(layout.entries.map((e) => e.raw.slice(0, 10))).toEqual(['Smith, J.,', 'Lee, K. (2'])
  })
})

describe('line numbers of quotes in a Markdown paper', () => {
  const doc = readMarkdownPaper(SOURCE)

  it('locates a quote (also across lines and with typography differences)', () => {
    expect(locateQuoteLine(doc.lines, 'mean volumetric soil moisture was 24.6% under mulch versus 19.8% in bare plots')! + 1).toBe(lineOf('Mulched plots retained'))
    // Cita repartida en dos líneas del archivo: cuenta la línea donde empieza.
    expect(locateQuoteLine(doc.lines, 'Mean volumetric soil moisture was 22.1% under mulch versus 19.8% in bare plots')! + 1).toBe(lineOf('Mulched plots had higher'))
    expect(locateQuoteLine(doc.lines, 'Nothing like this appears anywhere in the text')).toBeNull()
  })

  it('maps a quote in a page to its file line and formats Markdown locations', () => {
    const results = doc.pages[2]!
    expect(quoteLineInPage(results, 'Grape yield was 4.51 kg per vine under mulch')).toBe(lineOf('Grape yield was 4.51'))
    expect(quoteLineInPage({ text: 'a', startLine: undefined }, 'a')).toBeNull()
    expect(formatLocation(3, 'Results', { ...emptyReferences(), tables: ['Table 1'] }, 120)).toBe('line 120, § Results, Table 1')
    expect(formatLocation(3, 'Results', emptyReferences())).toBe('p. 3, § Results')
  })
})

describe('internal check on a Markdown paper', () => {
  const doc = readMarkdownPaper(SOURCE)
  const claim = (id: string, quote: string, extra: Partial<Claim> = {}): Claim => {
    const page = doc.pages.find((p) => p.text.replace(/\s+/g, ' ').includes(quote.slice(0, 40)))!
    return {
      id,
      paperId: 'M',
      page: page.page,
      section: null,
      location: '',
      type: 'result',
      importance: 'main',
      statement: quote,
      quote,
      quoteMatch: 'exact',
      references: emptyReferences(),
      citedReferences: [],
      line: quoteLineInPage(page, quote)!,
      ...extra,
    }
  }
  const ctx = (claims: Claim[]): CheckContext =>
    ({
      paperId: 'M',
      pdf: doc,
      supplements: [],
      claims,
      contextDocs: [],
      priorFindings: [],
      signal: new AbortController().signal,
      progress: () => {},
    }) as unknown as CheckContext

  it('finds Markdown table captions and gives paper sources a file line', async () => {
    const captions = findCaptions(buildDocPages({ pdf: doc, supplements: [] }))
    const table = captions.find((c) => c.key === 'table:1' && c.strength === 'strict')!
    expect(table.doc.startLine! + table.line).toBe(lineOf('Table 1:'))

    const claims = [
      claim('M-C1', 'Grape yield was 4.51 kg per vine under mulch and 4.01 kg per vine in bare plots, an increase of 12.4%.', { references: { ...emptyReferences(), tables: ['Table 1'] } }),
      claim('M-C2', 'Mulched plots retained more water: mean volumetric soil moisture was 24.6% under mulch versus 19.8% in bare plots.'),
    ]
    const result = await createInternalCheck({ ask: async () => null })(ctx(claims))
    const verified = result.findings.find((f) => f.claimIds.includes('M-C1') && f.verdict === 'verified')!
    expect(verified.title).toBe('Reported values found in Table 1')
    const row = verified.sources.find((s) => s.type === 'paper' && s.table === 'Table 1')!
    expect(row).toMatchObject({ type: 'paper', line: lineOf('| Mulch'), quote: 'Mulch 22.1 4.51 24' })
    const claimSrc = verified.sources.find((s) => s.type === 'paper' && !s.table)!
    expect(claimSrc).toMatchObject({ line: lineOf('Grape yield was 4.51') })

    // El abstract: 19.8 está en la tabla pero 24.6 no → coincidencia parcial, no evaluable (no "verified").
    const partial = result.findings.filter((f) => f.claimIds.includes('M-C2'))
    expect(partial.map((f) => [f.verdict, f.title])).toEqual([['cannot_assess', 'Only some reported values found in Table 1']])
    expect(result.artifacts!.support.find((s) => s.claimId === 'M-C2')!.status).toBe('weak')
  })

  it('reports the abstract vs results contradiction with Markdown lines', async () => {
    const abstract = claim('M-C2', 'Mulched plots retained more water: mean volumetric soil moisture was 24.6% under mulch versus 19.8% in bare plots.', { section: 'Abstract' })
    const results = claim('M-C3', 'Mean volumetric soil moisture was 22.1% under mulch versus 19.8% in bare plots, a difference of 2.3 percentage points.', {
      section: 'Results',
    })
    const quantity = { quantity: 'volumetric soil moisture', dataset: 'mulched plots', subject: 'mulch' }
    const result = await createInternalCheck({ ask: async () => quantity as never })(ctx([abstract, results]))
    const contradiction = result.findings.find((f) => f.title.startsWith('Inconsistent values'))!
    expect(contradiction.verdict).toBe('contradicted')
    expect(contradiction.title).toBe('Inconsistent values within the paper (24.6% vs 22.1%)')
    expect(contradiction.detail).toContain(`line ${lineOf('Mulched plots retained')}, Abstract says`)
    expect(contradiction.sources.map((s) => (s.type === 'paper' ? s.line : null))).toEqual([lineOf('Mulched plots retained'), lineOf('Mulched plots had higher')])
  })
})
