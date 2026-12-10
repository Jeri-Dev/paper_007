import { describe, expect, it } from 'vitest'
import { extractNumbers } from '../src/lib/numbers.js'
import { emptyReferences, type References } from '../src/lib/references.js'
import type { Claim } from '../src/services/claims.js'
import {
  buildCandidatePairs,
  countMentions,
  createInternalCheck,
  evidenceLines,
  findCaptions,
  findRowMismatch,
  groupClaims,
  isTableLike,
  referenceKey,
  salientNumbers,
  sameQuantity,
  derivedValue,
  type DocPage,
} from '../src/services/checks/internal.js'
import type { CheckContext } from '../src/services/checks/types.js'

const TABLE_PAGE = [
  'Table 2: The Transformer achieves better BLEU scores than previous state-of-the-art models on the',
  'English-to-German and English-to-French newstest2014 tests at a fraction of the training cost.',
  'Model BLEU Training Cost (FLOPs)',
  'EN-DE EN-FR EN-DE EN-FR',
  'ConvS2S [9] 25.16 40.46 9.6 · 1018 1.5 · 1020',
  'Transformer (base model) 27.3 38.1 3.3 · 1018',
  'Transformer (big) 28.4 41.8 2.3 · 1019',
  '6 Results',
  'On the WMT 2014 English-to-French translation task, our big model achieves a BLEU score of 41.0,',
  'outperforming all of the previously published single models.',
  'Table 2 summarizes our results and compares our translation quality.',
  'Results for the large setting are listed in Table 5.',
].join('\n')

function page(text: string, n = 1, origin: DocPage['origin'] = 'paper', path?: string): DocPage {
  return { origin, path, page: n, lines: text.split('\n') }
}

function claim(partial: Partial<Claim> & { id: string; quote: string }, refs: Partial<References> = {}): Claim {
  return {
    paperId: 'P',
    page: 1,
    section: null,
    location: 'p. 1',
    type: 'result',
    importance: 'main',
    statement: partial.quote,
    quoteMatch: 'exact',
    citedReferences: [],
    ...partial,
    references: { ...emptyReferences(), ...refs },
  }
}

describe('findCaptions / referenceKey', () => {
  it('finds strict captions and ignores in-text mentions', () => {
    const caps = findCaptions([page(TABLE_PAGE, 8), page('Figure 3. Attention maps.\nSee Figure 3 for details.', 9)])
    const keys = caps.map((c) => `${c.key}@${c.doc.page}:${c.line}:${c.strength}`)
    expect(keys).toContain('table:2@8:0:strict')
    expect(keys).toContain('figure:3@9:0:strict')
    // "Table 2 summarizes ..." (minúscula después) no es un pie.
    expect(caps.filter((c) => c.key === 'table:2')).toHaveLength(1)
  })

  it('maps supplementary captions and references to the same key', () => {
    const caps = findCaptions([
      page('Supplementary Table S1: Site list.', 1),
      page('Table 3: Extra results in the supplement.', 1, 'supplement', 'supp/si.pdf'),
    ])
    expect(caps.map((c) => c.key)).toEqual(['stable:1', 'stable:3'])
    expect(referenceKey('Supplementary Table S1').key).toBe('stable:1')
    expect(referenceKey('Table S3').key).toBe('stable:3')
    expect(referenceKey('Table 2').key).toBe('table:2')
    expect(referenceKey('Figure 3b').key).toBe('figure:3')
    expect(referenceKey('Equation 4').key).toBe('equation:4')
  })
})

describe('numbers near captions', () => {
  it('skips years and small integers', () => {
    expect(salientNumbers('In 2014 we used 8 GPUs to reach 28.4 BLEU on 4.5 million pairs').map((n) => n.raw)).toEqual(['28.4', '4.5'])
  })

  it('removes the claim itself from the evidence lines and prefers the table body', () => {
    const [cap] = findCaptions([page(TABLE_PAGE, 8)]).filter((c) => c.key === 'table:2')
    const quote = 'On the WMT 2014 English-to-French translation task, our big model achieves a BLEU score of 41.0, outperforming all of the previously published single models.'
    const lines = evidenceLines(cap!, quote)
    expect(lines.join('\n')).not.toContain('41.0')
    expect(lines[0]).toMatch(/^Table 2:/)
    expect(lines).toContain('Transformer (big) 28.4 41.8 2.3 · 1019')
    expect(isTableLike('Transformer (big) 28.4 41.8 2.3 · 1019')).toBe(true)
    expect(isTableLike('3.5 Positional Encoding')).toBe(false)
  })

  it('detects a value that differs from the matching table row', () => {
    const quote = 'our big model achieves a BLEU score of 41.0'
    const [n] = extractNumbers(quote)
    const mismatch = findRowMismatch(quote, n!, TABLE_PAGE.split('\n'))
    expect(mismatch?.value.raw).toBe('41.8')
    // Si la fila tiene el valor, no hay discrepancia.
    const [ok] = extractNumbers('our big model reaches 41.8')
    expect(findRowMismatch('our big model reaches 41.8', ok!, TABLE_PAGE.split('\n'))).toBeNull()
  })
})

describe('derived values', () => {
  it('recognizes relative changes and differences of two found numbers', () => {
    const [a, b] = extractNumbers('4.51 and 4.01')
    const [pct] = extractNumbers('12.4%')
    expect(derivedValue(pct!, [a!, b!])).toBe('the relative change from 4.01 to 4.51')
    const [x, y] = extractNumbers('22.1% and 19.8%')
    const [pp] = extractNumbers('2.3 points')
    expect(derivedValue(pp!, [x!, y!])).toBe('the difference between 22.1% and 19.8%')
    const [other] = extractNumbers('17.5%')
    expect(derivedValue(other!, [a!, b!])).toBeNull()
    expect(derivedValue(pct!, [a!])).toBeNull()
  })
})

describe('contradiction candidates', () => {
  const abstract = claim({ id: 'C1', page: 1, section: 'Abstract', quote: 'On the WMT 2014 English-to-French translation task, our model establishes a new single-model state-of-the-art BLEU score of 41.8.' })
  const results = claim({ id: 'C2', page: 8, section: '6 Results', quote: 'On the WMT 2014 English-to-French translation task, our big model achieves a BLEU score of 41.0, outperforming all previous single models.' }, { tables: ['Table 2'] })
  const duplicate = claim({ id: 'C3', page: 1, section: 'Abstract', quote: abstract.quote })
  const unrelated = claim({ id: 'C4', page: 7, section: 'Training', quote: 'Sentences were encoded using byte-pair encoding with a vocabulary of about 37000 tokens.' })

  it('pairs claims with the same terms and close but different numbers', () => {
    const groups = groupClaims([abstract, results, duplicate, unrelated])
    expect(groups).toHaveLength(3)
    expect(groups[0]!.ids).toEqual(['C1', 'C3'])
    const pairs = buildCandidatePairs(groups)
    expect(pairs).toHaveLength(1)
    expect(pairs[0]!.reason).toBe('numeric')
    expect(pairs[0]!.numbers).toEqual(['41.8', '41.0'])
  })

  it('pairs opposite qualitative statements', () => {
    const a = claim({ id: 'A', quote: 'Soil carbon increased in the treated plots compared with control plots after two years.' })
    const b = claim({ id: 'B', page: 5, quote: 'Soil carbon decreased in the treated plots compared with control plots over the study.' })
    const pairs = buildCandidatePairs(groupClaims([a, b]))
    expect(pairs.map((p) => p.reason)).toEqual(['polarity'])
  })

  it('compares model descriptions of two numbers', () => {
    const x = { quantity: 'BLEU score', dataset: 'WMT 2014 English-to-French translation task', subject: 'our model' }
    expect(sameQuantity(x, { ...x, subject: 'our big model' })).toBe(true)
    expect(sameQuantity(x, { ...x, dataset: 'WMT 2014 English-to-German translation task' })).toBe(false)
    expect(sameQuantity(x, { ...x, subject: 'ConvS2S' })).toBe(true)
    expect(sameQuantity({ ...x, subject: 'Transformer base' }, { ...x, subject: 'ConvS2S' })).toBe(false)
    expect(sameQuantity({ quantity: 'vocabulary size', dataset: '', subject: '' }, { quantity: 'word-piece vocabulary size', dataset: 'WMT', subject: '' })).toBe(false)
  })

  it('tolerates generic wording of the 3B model without opening false positives (bench/datasets/contradiction.json)', () => {
    const q = (quantity: string, dataset: string, subject: string) => ({ quantity, dataset, subject })
    // Contradicciones reales (descripciones literales de llama3.2:3b).
    expect(sameQuantity(q('number of participants', 'population of participants', 'group'), q('number of participants', 'trial participants', 'groups'))).toBe(true)
    expect(sameQuantity(q('test score', 'GLUE', 'BERT-Large'), q('overall score', 'GLUE test set', 'BERT-Large'))).toBe(true)
    expect(sameQuantity(q('mean symptom score', 'control group', 'app'), q('mean symptom score', 'control group', 'app'))).toBe(true)
    // No contradicciones: otro modelo, otro sistema, otro subgrupo, otro conjunto de datos.
    expect(sameQuantity(q('BLEU score', 'WMT 2014 English-to-German translation task', 'Our model'), q('BLEU score', 'newstest2014', 'Transformer (base model)'))).toBe(false)
    expect(sameQuantity(q('BLEU score', 'WMT 2014 English-to-German translation task', 'big transformer model'), q('BLEU score', 'WMT 2014 English-to-German translation task', 'ConvS2S Ensemble'))).toBe(false)
    expect(sameQuantity(q('mean age', 'participants', 'none'), q('mean age', 'treatment group', 'treatment group'))).toBe(false)
    expect(sameQuantity(q('F1 score', 'SQuAD v1.1', 'BERT'), q('Test F1 score', 'SQuAD v2.0', 'BERT'))).toBe(false)
    // Sujetos con "contenedores" distintos de la misma condición; los calificativos siguen distinguiendo.
    expect(sameQuantity(q('volumetric soil moisture', 'soil moisture data', 'plots with mulch'), q('soil moisture', 'soil moisture data', 'soil under mulch'))).toBe(true)
    expect(sameQuantity(q('mean age', 'trial', 'treatment group'), q('mean age', 'trial', 'control group'))).toBe(false)
    // Solo palabras genéricas en una de las dos: no basta.
    expect(sameQuantity(q('score', 'GLUE', 'BERT'), q('accuracy', 'GLUE', 'BERT'))).toBe(false)
    expect(sameQuantity(q('accuracy', 'test set', 'BERT'), q('accuracy', 'WMT', 'BERT'))).toBe(false)
  })
})

describe('runInternalCheck (with a fake model)', () => {
  const pages = [
    { page: 1, text: 'Abstract\nOn the WMT 2014 English-to-French translation task, our model establishes a new single-model state-of-the-art BLEU score of 41.8.\nThis changes everything about how forests are managed.' },
    { page: 8, text: TABLE_PAGE },
  ]
  const claims = [
    claim({ id: 'C1', page: 1, section: 'Abstract', quote: 'On the WMT 2014 English-to-French translation task, our model establishes a new single-model state-of-the-art BLEU score of 41.8.' }),
    claim({ id: 'C2', page: 8, section: '6 Results', quote: 'On the WMT 2014 English-to-French translation task, our big model achieves a BLEU score of 41.0, outperforming all of the previously published single models.' }, { tables: ['Table 2'] }),
    claim({ id: 'C3', page: 8, section: '6 Results', quote: 'Results for the large setting are listed in Table 5.' }, { tables: ['Table 5'] }),
    claim({ id: 'C4', page: 1, section: 'Abstract', type: 'conclusion', quote: 'This changes everything about how forests are managed.' }),
  ]
  const ctx = (): CheckContext => ({
    paperId: 'P',
    filesDir: '.',
    workDir: '.',
    pdf: { title: null, totalPages: 8, pages },
    supplements: [],
    claims,
    bibliography: [],
    submission: { id: 's', paperFile: 'p.pdf', files: [] } as unknown as CheckContext['submission'],
    contextDocs: [{ path: 'README.md', text: 'We sampled 48 sites in 2021.' }],
    priorFindings: [],
    signal: new AbortController().signal,
    progress: () => {},
  })

  it('reports support, missing items, table mismatches and contradictions', async () => {
    const descriptions: Record<string, unknown> = {
      '41.8': { quantity: 'BLEU score', dataset: 'WMT 2014 English-to-French translation task', subject: 'our model' },
      '41.0': { quantity: 'BLEU score', dataset: 'WMT 2014 English-to-French translation task', subject: 'our big model' },
    }
    const check = createInternalCheck({
      ask: async ({ user }) => {
        const number = user.match(/Number: (\S+)/)?.[1]
        return (number ? descriptions[number] ?? null : null) as never
      },
    })
    const result = await check(ctx())
    const titles = result.findings.map((f) => f.title)
    expect(titles).toContain('Reported values match Table 2')
    expect(titles).toContain('Table 5 is cited but not found in the paper')
    expect(titles).toContain('Value differs from Table 2: 41.0 in the text vs 41.8 in the table')
    expect(titles).toContain('No in-paper evidence cited')
    // Tres estados (CONTRACT v2.1): sin evidencia → cannot_assess; valor distinto en la tabla → contradicted.
    const verdictOf = Object.fromEntries(result.findings.map((f) => [f.title, f.verdict]))
    expect(verdictOf['Reported values match Table 2']).toBe('verified')
    expect(verdictOf['Table 5 is cited but not found in the paper']).toBe('cannot_assess')
    expect(verdictOf['No in-paper evidence cited']).toBe('cannot_assess')
    expect(verdictOf['Value differs from Table 2: 41.0 in the text vs 41.8 in the table']).toBe('contradicted')
    expect(result.findings.find((f) => f.title.startsWith('Inconsistent values'))?.verdict).toBe('contradicted')
    expect(result.findings.find((f) => f.title.startsWith('Different number of'))).toBeUndefined()
    const contradiction = result.findings.find((f) => f.title.startsWith('Inconsistent values'))
    expect(contradiction?.severity).toBe('major')
    expect(contradiction?.claimIds.sort()).toEqual(['C1', 'C2'])
    expect(result.artifacts?.comparedPairs).toBe(1)
    const support = Object.fromEntries(result.artifacts!.support.map((s) => [s.claimId, s.status]))
    expect(support).toEqual({ C1: 'supported', C2: 'weak', C3: 'none', C4: 'none' })
    // Toda fuente con cita la tiene literal en su página.
    for (const f of result.findings) {
      for (const s of f.sources) {
        if (s.type !== 'paper' || !s.quote) continue
        const text = pages.find((p) => p.page === s.page)!.text.replace(/\s+/g, ' ')
        expect(text).toContain(s.quote.replace(/\s+/g, ' '))
      }
    }
  })
})

describe('context documents', () => {
  it('counts sample sizes per noun', () => {
    expect(countMentions('We sampled 48 soil sites and 1,200 samples.').map((m) => `${m.value} ${m.noun}`)).toEqual(['48 sites', '1200 samples'])
  })
})

describe('context documents vs paper', () => {
  it('flags a README sample size that differs from the paper', async () => {
    const ctx = {
      paperId: 'P',
      pdf: { title: null, totalPages: 1, pages: [{ page: 1, text: 'Methods\nWe surveyed 52 sites across the valley.' }] },
      supplements: [],
      claims: [claim({ id: 'C1', type: 'method', importance: 'secondary', quote: 'We surveyed 52 sites across the valley.' })],
      contextDocs: [{ path: 'README.md', text: '# Data\nSoil cores from 48 sites.' }],
      signal: new AbortController().signal,
      progress: () => {},
    } as unknown as CheckContext
    const result = await createInternalCheck({ ask: async () => null })(ctx)
    const f = result.findings.find((x) => x.title.startsWith('Different number of sites'))
    expect(f?.sources).toEqual([
      { type: 'paper', page: 1, quote: 'We surveyed 52 sites across the valley.' },
      { type: 'file', path: 'README.md', line: 2, quote: 'Soil cores from 48 sites.' },
    ])
  })
})
