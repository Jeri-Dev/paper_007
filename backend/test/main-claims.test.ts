import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Sin modelo real: cada llamada a completeJson devuelve la siguiente respuesta guionizada (o lanza el error).
const llm = vi.hoisted(() => ({ responses: [] as (string | Error)[], requests: [] as { messages: { role: string; content: string }[] }[] }))
vi.mock('../src/lib/llm.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/llm.js')>()),
  completeJson: async (request: { messages: { role: string; content: string }[] }) => {
    llm.requests.push(request)
    const next = llm.responses.shift()
    if (next === undefined) throw new Error('no scripted response')
    if (next instanceof Error) throw next
    return next
  },
}))

const { readMarkdownPaper } = await import('../src/lib/markdown-paper.js')
const { extractMainClaims, extractMainClaimsWith, mainClaimsMax, parseResponse } = await import('../src/services/main-claims/extract.js')
const { countWords, limitWords } = await import('../src/services/main-claims/summary.js')
const { fixturePdf } = await import('./evidence-helpers.js')
type LlmConfig = import('../src/config.js').LlmConfig
type BibliographyEntry = import('../src/services/bibliography.js').BibliographyEntry
type PdfDocument = import('../src/lib/pdf.js').PdfDocument
type PaperDigest = import('../src/services/main-claims/digest.js').PaperDigest

const OLLAMA: LlmConfig = { provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'llama3.2:3b', numCtx: 8192, numPredict: 3072, timeoutMs: 1000 }
const API: LlmConfig = { provider: 'anthropic', baseUrl: 'https://example.invalid/v1', model: 'stub', apiKey: 'k', timeoutMs: 1000 }

// Artículo en Markdown con números de línea conocidos (comentario = línea del archivo).
const SLEEP_PAPER = [
  '# Sleep and Memory in Students', // 1
  '', // 2
  '## Abstract', // 3
  '', // 4
  'Background: Sleep may support memory.', // 5
  'Methods: We studied 120 students over 4 weeks.', // 6
  'Results: Students who slept more than 7 hours recalled 18% more words (p = 0.01). Daytime naps had no effect on recall.', // 7
  'Conclusions: Longer sleep improves word recall in students.', // 8
  '', // 9
  '## Introduction', // 10
  '', // 11
  'Sleep is important for memory consolidation [1]. Previous studies were small and inconsistent [2].', // 12
  '', // 13
  'We aimed to test whether sleep duration predicts word recall in university students.', // 14
  '', // 15
  '## Results', // 16
  '', // 17
  'Students who slept more than 7 hours recalled 18% more words than those who slept less (p = 0.01), consistent with earlier reports [2].', // 18
  '', // 19
  'Daytime naps were not associated with recall (p = 0.62).', // 20
  '', // 21
  'Caffeine intake was similar in both groups (2.1 vs 2.3 cups per day).', // 22
  '', // 23
  '## Discussion', // 24
  '', // 25
  'In conclusion, longer sleep improves word recall in students, as suggested by earlier work [1].', // 26
  '', // 27
  '## References', // 28
  '', // 29
  '1. Smith J. Sleep and memory. J Sleep 2010;1:1-10. https://doi.org/10.1000/sleep.1', // 30
  '2. Lee K. Naps and recall. Sleep Res 2015;2:3-4.', // 31
].join('\n')

const SUMMARY = 'This study of 120 students asks whether sleep duration predicts word recall. Students who slept more than 7 hours recalled 18% more words, while naps had no effect. The authors conclude that longer sleep improves recall.'

function entry(n: number, raw: string, year: number): BibliographyEntry {
  return { id: `P001-R${String(n).padStart(3, '0')}`, key: `[${n}]`, number: n, page: 1, raw, authors: [], title: null, year, venue: null, doi: null, url: null, arxivId: null, citedBy: [] }
}

function input(pdf: PdfDocument, paperFile: string, bibliography: BibliographyEntry[] = [], signal = new AbortController().signal) {
  return { paperId: 'P001', pdf, paperFile, supplements: [], bibliography, signal, progress: vi.fn() }
}

function respond(claims: { statement: string; quote: string; type?: string; section?: string | null }[], summary = SUMMARY) {
  llm.responses.push(JSON.stringify({ claims: claims.map((c) => ({ type: 'result', section: null, ...c })), summary }))
}

const sleep = () => readMarkdownPaper(SLEEP_PAPER)

beforeEach(() => {
  llm.responses = []
  llm.requests = []
})

describe('extractMainClaims · quote validation', () => {
  it('keeps quotes found in the full text and rejects invented ones', async () => {
    respond([
      { statement: 'Longer sleep improves word recall in students.', quote: 'Longer sleep improves word recall in students.', type: 'conclusion', section: 'Abstract' },
      { statement: 'Sleep doubled recall in women.', quote: 'Women who slept more recalled twice as many words (p < 0.001).' },
      { statement: 'Naps were not associated with recall.', quote: 'Daytime naps were not associated with recall (p = 0.62).', section: 'Results' },
    ])
    const result = await extractMainClaimsWith(input(sleep(), 'paper.md'), { llm: OLLAMA, maxClaims: 8 })
    expect(result.mainClaims.map((c) => c.quote)).toEqual(['Longer sleep improves word recall in students.', 'Daytime naps were not associated with recall (p = 0.62).'])
    expect(result.mainClaims.every((c) => c.importance === 'main' && c.quoteMatch === 'exact')).toBe(true)
    expect(result.warnings.some((w) => /1 proposed claim\(s\) discarded/.test(w))).toBe(true)
    expect(llm.requests).toHaveLength(1)
  })

  it('replaces a slightly paraphrased quote by the literal sentence (approximate) but rejects a changed number', async () => {
    respond([
      { statement: 'Long sleepers recalled more words.', quote: 'Students who slept more than 7 hours recalled 18% more words than those who slept less (p = 0.01) consistent with reports [2]' },
      { statement: 'Naps mattered.', quote: 'Daytime naps were not associated with recall (p = 0.26).' },
      { statement: 'Caffeine was similar.', quote: 'Caffeine intake was similar in both groups (2.1 vs 2.3 cups per day).' },
    ])
    const result = await extractMainClaimsWith(input(sleep(), 'paper.md'), { llm: OLLAMA })
    const quotes = result.mainClaims.map((c) => c.quote)
    expect(quotes[0]).toBe('Students who slept more than 7 hours recalled 18% more words than those who slept less (p = 0.01), consistent with earlier reports [2].')
    expect(result.mainClaims[0]!.quoteMatch).toBe('approximate')
    expect(quotes.some((q) => q.includes('0.26') || q.includes('0.62'))).toBe(false)
    expect(quotes).toContain('Caffeine intake was similar in both groups (2.1 vs 2.3 cups per day).')
  })

  it('asks once more when most quotes are not in the paper', async () => {
    respond([
      { statement: 'A', quote: 'Sleep deprivation destroyed every memory of the participants.' },
      { statement: 'B', quote: 'All students forgot their passwords after the exam period.' },
    ])
    respond([{ statement: 'Longer sleep improves recall.', quote: 'Longer sleep improves word recall in students.', type: 'conclusion' }])
    const result = await extractMainClaimsWith(input(sleep(), 'paper.md'), { llm: OLLAMA })
    expect(llm.requests).toHaveLength(2)
    expect(llm.requests[1]!.messages.at(-1)!.content).toMatch(/do NOT appear in <paper>/)
    expect(result.mainClaims).toHaveLength(1)
    expect(result.mainClaims[0]!.type).toBe('conclusion')
  })

  it('validates quotes against the full PDF text (pages, sections, line breaks)', async () => {
    const pdf = fixturePdf('article-pages.txt')
    respond([
      { statement: 'High-dose statins reduced events by 22%.', quote: 'High-dose statins reduced events by 22% in older adults.', type: 'conclusion', section: 'Abstract' },
      { statement: '169 events among 1,562 participants.', quote: 'During follow-up, 169 events occurred among the 1,562 participants (10.8%).', section: 'Results' },
      { statement: 'HR 0.87.', quote: 'The hazard ratio for high versus low dose was 0.87 (95% CI, 0.65 to 0.94).' },
    ])
    const result = await extractMainClaimsWith(input(pdf, 'paper.pdf'), { llm: OLLAMA })
    expect(result.mainClaims).toHaveLength(2)
    const [first, second] = result.mainClaims
    expect(first!.page).toBe(1)
    expect(first!.section).toMatch(/^Abstract/)
    expect(second!.page).toBe(3)
    expect(second!.section).toMatch(/^Results/)
    expect(second!.quote).toBe('During follow-up, 169 events occurred among the 1,562 participants (10.8%).')
    expect(second!.location).toMatch(/^p\. 3, § Results/)
    expect(second!.line).toBeUndefined()
  })
})

describe('extractMainClaims · numbering, limits and duplicates', () => {
  it('numbers claims 1..n in the model order and caps them at the maximum', async () => {
    respond([
      { statement: 'Recall', quote: 'Students who slept more than 7 hours recalled 18% more words than those who slept less (p = 0.01), consistent with earlier reports [2].' },
      { statement: 'Naps', quote: 'Daytime naps were not associated with recall (p = 0.62).' },
      { statement: 'Caffeine', quote: 'Caffeine intake was similar in both groups (2.1 vs 2.3 cups per day).' },
      { statement: 'Aim', quote: 'We aimed to test whether sleep duration predicts word recall in university students.' },
      { statement: 'Small', quote: 'Previous studies were small and inconsistent [2].' },
    ])
    const result = await extractMainClaimsWith(input(sleep(), 'paper.md'), { llm: OLLAMA, maxClaims: 3 })
    expect(result.mainClaims.map((c) => c.number)).toEqual([1, 2, 3])
    expect(result.mainClaims.map((c) => c.id)).toEqual(['P001-M01', 'P001-M02', 'P001-M03'])
    expect(result.mainClaims.map((c) => c.statement)).toEqual(['Recall', 'Naps', 'Caffeine'])
    // El prompt dice el máximo.
    expect(llm.requests[0]!.messages[0]!.content).toMatch(/Never return more than 3 claims/)
  })

  it('reads MAIN_CLAIMS_MAX (default 8)', () => {
    const previous = process.env.MAIN_CLAIMS_MAX
    try {
      delete process.env.MAIN_CLAIMS_MAX
      expect(mainClaimsMax()).toBe(8)
      process.env.MAIN_CLAIMS_MAX = '5'
      expect(mainClaimsMax()).toBe(5)
    } finally {
      if (previous === undefined) delete process.env.MAIN_CLAIMS_MAX
      else process.env.MAIN_CLAIMS_MAX = previous
    }
  })

  it('keeps one claim when the abstract and the conclusion restate the same finding', async () => {
    respond([
      { statement: 'Longer sleep improves word recall in students.', quote: 'Longer sleep improves word recall in students.', type: 'conclusion', section: 'Abstract' },
      { statement: 'Naps were not associated with recall.', quote: 'Daytime naps were not associated with recall (p = 0.62).' },
      { statement: 'Longer sleep improves word recall in students.', quote: 'In conclusion, longer sleep improves word recall in students, as suggested by earlier work [1].', type: 'conclusion', section: 'Discussion' },
    ])
    const result = await extractMainClaimsWith(input(sleep(), 'paper.md'), { llm: OLLAMA })
    expect(result.mainClaims).toHaveLength(2)
    expect(result.mainClaims[0]!.quote).toBe('Longer sleep improves word recall in students.')
    expect(result.mainClaims[0]!.line).toBe(8)
  })

  it('prefers the more specific (numeric) version of a duplicated finding, in the place of the first', async () => {
    respond([
      { statement: 'Longer sleep improves word recall in students.', quote: 'Longer sleep improves word recall in students.', type: 'conclusion' },
      { statement: 'Naps were not associated with recall.', quote: 'Daytime naps were not associated with recall (p = 0.62).' },
      { statement: 'Longer sleep (more than 7 hours) improves word recall in students by 18%.', quote: 'Students who slept more than 7 hours recalled 18% more words than those who slept less (p = 0.01), consistent with earlier reports [2].' },
    ])
    const result = await extractMainClaimsWith(input(sleep(), 'paper.md'), { llm: OLLAMA })
    expect(result.mainClaims).toHaveLength(2)
    expect(result.mainClaims[0]!.number).toBe(1)
    expect(result.mainClaims[0]!.quote).toMatch(/^Students who slept more than 7 hours/)
    expect(result.mainClaims[1]!.quote).toMatch(/^Daytime naps/)
  })

  it('does not merge findings that are worded alike but report different numbers (PDF abstract)', async () => {
    const pdf = fixturePdf('article-pages.txt')
    respond([
      { statement: 'Statins reduced events by 22%.', quote: 'High-dose statins reduced events by 22% in older adults.', type: 'conclusion' },
      { statement: 'Statins reduced events by 22% in this cohort.', quote: 'High-dose statins reduced cardiovascular events by 22% in this cohort of older adults.', type: 'conclusion' },
      { statement: 'There were 169 events.', quote: 'There were 169 cardiovascular events.' },
      { statement: 'HR 0.78.', quote: 'The hazard ratio was 0.78 (95% CI 0.65 to 0.94; P = 0.008).' },
    ])
    const result = await extractMainClaimsWith(input(pdf, 'paper.pdf'), { llm: OLLAMA })
    // La conclusión del resumen y la de la discusión son la misma: queda una.
    expect(result.mainClaims.map((c) => c.statement)).toEqual(['Statins reduced events by 22%.', 'There were 169 events.', 'HR 0.78.'])
  })
})

describe('extractMainClaims · locations and citations', () => {
  it('gives Markdown line numbers and links the citations of the quote to the bibliography', async () => {
    const bibliography = [entry(1, '1. Smith J. Sleep and memory. J Sleep 2010;1:1-10.', 2010), entry(2, '2. Lee K. Naps and recall. Sleep Res 2015;2:3-4.', 2015)]
    respond([
      { statement: 'Long sleepers recalled 18% more words.', quote: 'Students who slept more than 7 hours recalled 18% more words than those who slept less (p = 0.01), consistent with earlier reports [2].', section: 'Results' },
      { statement: 'Naps were not associated with recall.', quote: 'Daytime naps were not associated with recall (p = 0.62).', section: 'Results' },
    ])
    const result = await extractMainClaimsWith(input(sleep(), 'paper.md', bibliography), { llm: OLLAMA })
    const [recall, naps] = result.mainClaims
    expect(recall!.line).toBe(18)
    expect(recall!.section).toBe('Results')
    expect(recall!.location).toBe('line 18, § Results')
    expect(recall!.references.citations).toEqual(['[2]'])
    expect(recall!.citedReferences).toEqual(['P001-R002'])
    expect(bibliography[1]!.citedBy).toEqual(['P001-M01'])
    expect(bibliography[0]!.citedBy).toEqual([])
    expect(naps!.line).toBe(20)
    expect(naps!.citedReferences).toEqual([])
  })

  it('picks the occurrence in the section the model named when a sentence is repeated', async () => {
    const paper = [
      '# Repeated finding',
      '',
      '## Abstract',
      '',
      'The new protocol reduced waiting times by 35% across all clinics.',
      '',
      '## Introduction',
      '',
      'Waiting times are a common complaint in outpatient clinics.',
      '',
      '## Results',
      '',
      'The new protocol reduced waiting times by 35% across all clinics.',
    ].join('\n')
    respond([{ statement: 'Waiting times fell 35%.', quote: 'The new protocol reduced waiting times by 35% across all clinics.', section: 'Results' }])
    const result = await extractMainClaimsWith(input(readMarkdownPaper(paper), 'paper.md'), { llm: OLLAMA })
    expect(result.mainClaims[0]!.line).toBe(13)
    expect(result.mainClaims[0]!.section).toBe('Results')
  })
})

describe('extractMainClaims · summary', () => {
  it('keeps the summary within 150 words, cut at a sentence boundary', async () => {
    const long = Array.from({ length: 40 }, (_, i) => `Sentence number ${i + 1} adds detail here.`).join(' ')
    respond([{ statement: 'Longer sleep improves recall.', quote: 'Longer sleep improves word recall in students.' }], long)
    const result = await extractMainClaimsWith(input(sleep(), 'paper.md'), { llm: OLLAMA })
    expect(countWords(long)).toBe(240)
    expect(countWords(result.summary)).toBeLessThanOrEqual(150)
    expect(result.summary.endsWith('here.')).toBe(true)
  })

  it('limitWords cuts by words when the first sentence alone is too long', () => {
    const text = Array.from({ length: 200 }, () => 'word').join(' ')
    const cut = limitWords(text, 150)
    expect(countWords(cut)).toBe(150)
    expect(cut.endsWith('…')).toBe(true)
  })
})

describe('extractMainClaims · fallback', () => {
  it('selects abstract results and conclusions when the model fails', async () => {
    llm.responses.push(new Error('connect ECONNREFUSED'), new Error('connect ECONNREFUSED'))
    const progress = vi.fn()
    const result = await extractMainClaimsWith({ ...input(sleep(), 'paper.md'), progress }, { llm: OLLAMA })
    expect(result.mainClaims.map((c) => [c.type, c.quote, c.line])).toEqual([
      ['conclusion', 'Longer sleep improves word recall in students.', 8],
      ['comparison', 'Students who slept more than 7 hours recalled 18% more words (p = 0.01).', 7],
    ])
    expect(result.warnings.some((w) => /selected deterministically from the abstract/.test(w))).toBe(true)
    expect(result.summary).toMatch(/Longer sleep improves word recall/)
    expect(countWords(result.summary)).toBeLessThanOrEqual(150)
    expect(progress.mock.calls.map((c) => c[0].message)).toEqual(['Identifying the main claims', 'Validating quotes'])
  })

  it('falls back when no proposed quote can be validated (after the retry)', async () => {
    respond([{ statement: 'X', quote: 'A completely invented sentence that is not in the paper at all.' }])
    respond([{ statement: 'Y', quote: 'Another invented sentence that the paper never contains anywhere.' }])
    const result = await extractMainClaimsWith(input(sleep(), 'paper.md'), { llm: OLLAMA })
    expect(result.mainClaims.length).toBeGreaterThan(0)
    expect(result.mainClaims[0]!.quote).toBe('Longer sleep improves word recall in students.')
    expect(result.warnings.some((w) => /none of the claims proposed by the model could be validated/.test(w))).toBe(true)
    // El resumen del modelo se conserva.
    expect(result.summary).toBe(SUMMARY)
  })

  it('uses the PDF abstract (structured, with subsections) in the fallback', async () => {
    llm.responses.push(new Error('offline'), new Error('offline'))
    const result = await extractMainClaimsWith(input(fixturePdf('article-pages.txt'), 'paper.pdf'), { llm: OLLAMA })
    const quotes = result.mainClaims.map((c) => c.quote)
    expect(quotes[0]).toBe('High-dose statins reduced events by 22% in older adults.')
    expect(quotes).toContain('The hazard ratio was 0.78 (95% CI 0.65 to 0.94; P = 0.008).')
    expect(result.mainClaims.every((c) => c.page === 1)).toBe(true)
  })

  it('splits inline abstract labels in a Spanish Markdown abstract ("… quienes no. Conclusión: …")', async () => {
    const paper = [
      '# Hábitos de juego y satisfacción', // 1
      '', // 2
      '## Resumen', // 3
      '', // 4
      '**Objetivo:** explorar si el uso de videojuegos se relaciona con la satisfacción declarada.  ', // 5
      '**Métodos:** se analizaron 240 observaciones sintéticas.  ', // 6
      '**Resultados:** la proporción global de satisfacción fue 65.0%. La satisfacción fue 67.5% entre quienes jugaban en multijugador y 62.3% entre quienes no.  ', // 7
      '**Conclusión:** el conjunto permite probar un flujo de análisis reproducible, pero no permite inferencias sobre jugadores reales.', // 8
      '', // 9
      '## Introducción', // 10
      '', // 11
      'Los videojuegos ofrecen experiencias variadas.', // 12
    ].join('\n')
    llm.responses.push(new Error('offline'), new Error('offline'))
    const result = await extractMainClaimsWith(input(readMarkdownPaper(paper), 'paper.md'), { llm: OLLAMA })
    expect(result.mainClaims.map((c) => [c.type, c.statement, c.line])).toEqual([
      ['conclusion', 'El conjunto permite probar un flujo de análisis reproducible, pero no permite inferencias sobre jugadores reales.', 8],
      ['comparison', 'La satisfacción fue 67.5% entre quienes jugaban en multijugador y 62.3% entre quienes no.', 7],
      ['result', 'La proporción global de satisfacción fue 65.0%.', 7],
    ])
    // La cita es literal (sin la etiqueta, en minúscula como en el artículo).
    expect(result.mainClaims[0]!.quote).toBe('el conjunto permite probar un flujo de análisis reproducible, pero no permite inferencias sobre jugadores reales.')
    expect(result.summary).toMatch(/^Objetivo: explorar/)
  })

  it('respects the abort signal', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(extractMainClaimsWith(input(sleep(), 'paper.md', [], controller.signal), { llm: OLLAMA })).rejects.toThrow()
    expect(llm.requests).toHaveLength(0)
  })
})

describe('extractMainClaims · digest size', () => {
  // Artículo largo: 400 párrafos de resultados de ~300 caracteres.
  const bigPaper = () => {
    const lines = ['# A long paper', '', '## Abstract', '', 'We found that the treatment reduced mortality by 12% in 5,000 patients.', '', '## Results', '']
    for (let i = 0; i < 400; i++) {
      lines.push(`In cohort ${i + 1}, the measured outcome changed by ${i % 50}.${i % 10}% compared with the reference group, and the difference remained after adjustment for age, sex and baseline severity in every model.`, '')
    }
    lines.push('## Conclusion', '', 'The treatment reduces mortality in large cohorts of patients.')
    return readMarkdownPaper(lines.join('\n'))
  }

  it('caps the digest at ~12k characters for Ollama and ~300k for API providers', async () => {
    const digests: PaperDigest[] = []
    respond([{ statement: 'Mortality fell 12%.', quote: 'We found that the treatment reduced mortality by 12% in 5,000 patients.' }])
    respond([{ statement: 'Mortality fell 12%.', quote: 'We found that the treatment reduced mortality by 12% in 5,000 patients.' }])
    await extractMainClaimsWith(input(bigPaper(), 'paper.md'), { llm: OLLAMA, onDigest: (d) => digests.push(d) })
    await extractMainClaimsWith(input(bigPaper(), 'paper.md'), { llm: API, onDigest: (d) => digests.push(d) })
    const [ollama, api] = digests
    expect(ollama!.mode).toBe('lead')
    expect(ollama!.chars).toBeLessThanOrEqual(12_000)
    expect(ollama!.truncated).toBe(true)
    expect(ollama!.text).toMatch(/## Abstract\nWe found that the treatment reduced mortality/)
    expect(ollama!.text).toMatch(/## Conclusion\nThe treatment reduces mortality/)
    expect(['rich', 'full']).toContain(api!.mode)
    expect(api!.chars).toBeGreaterThan(12_000)
    expect(api!.chars).toBeLessThanOrEqual(300_000)
    // Lo que llega al modelo es ese digest.
    expect(llm.requests[0]!.messages[1]!.content.length).toBeLessThan(12_000 + 500)
  })

  it('sends the full text to API providers when it fits and a digest to Ollama', async () => {
    const digests: PaperDigest[] = []
    respond([{ statement: 'Recall', quote: 'Longer sleep improves word recall in students.' }])
    respond([{ statement: 'Recall', quote: 'Longer sleep improves word recall in students.' }])
    await extractMainClaimsWith(input(sleep(), 'paper.md'), { llm: API, onDigest: (d) => digests.push(d) })
    await extractMainClaimsWith(input(sleep(), 'paper.md'), { llm: OLLAMA, onDigest: (d) => digests.push(d) })
    expect(digests[0]!.mode).toBe('full')
    expect(digests[0]!.text).toMatch(/Caffeine intake was similar/)
    expect(digests[0]!.text).not.toMatch(/Smith J\. Sleep and memory/)
    expect(digests[1]!.mode).toBe('lead')
    expect(digests[1]!.parts).toEqual(expect.arrayContaining(['abstract', 'aims', 'results', 'discussion']))
  })
})

describe('extractMainClaims · default export and parsing', () => {
  afterEach(() => vi.restoreAllMocks())

  it('works through completeJson with the configured model', async () => {
    respond([{ statement: 'Longer sleep improves recall.', quote: 'Longer sleep improves word recall in students.', type: 'conclusion' }])
    const result = await extractMainClaims(input(sleep(), 'paper.md'))
    expect(result.mainClaims).toHaveLength(1)
    expect(result.mainClaims[0]!.paperId).toBe('P001')
    expect(result.summary).toBe(SUMMARY)
  })

  it('parses fenced JSON and skips malformed items', () => {
    const parsed = parseResponse('```json\n{"claims":[{"statement":"A","quote":"B c d e"},{"quote":1},{"statement":"C","quote":"D","type":"weird","section":"unknown"}],"summary":"S"}\n```')
    expect(parsed.claims).toEqual([
      { statement: 'A', quote: 'B c d e', type: 'result', section: null },
      { statement: 'C', quote: 'D', type: 'result', section: null },
    ])
    expect(parsed.summary).toBe('S')
    expect(() => parseResponse('not json')).toThrow(/valid JSON/)
  })
})
