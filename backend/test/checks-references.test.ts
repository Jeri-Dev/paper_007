import { describe, expect, it } from 'vitest'
import { emptyReferences } from '../src/lib/references.js'
import { surnameKey, titleInText, titleSimilarity, titlesMatch } from '../src/lib/text-similarity.js'
import { WebSearchError, type SearchOptions, type SearchResult, type WebSearcher } from '../src/lib/web-search.js'
import type { BibliographyEntry } from '../src/services/bibliography.js'
import type { Claim } from '../src/services/claims.js'
import {
  abstractExcerpt,
  assessResult,
  buildReferenceQuery,
  closestSentence,
  compareMetadata,
  createReferencesCheck,
  guessTitle,
  isScholarlyUrl,
  readAuthors,
  readDoi,
  readYear,
  resolveEntry,
  resultTitleParts,
  reviewAttribution,
  runReferencesCheck,
} from '../src/services/checks/references.js'
import type { CheckContext } from '../src/services/checks/types.js'

function entry(partial: Partial<BibliographyEntry> & { id: string; raw: string }): BibliographyEntry {
  return { key: `[${partial.id}]`, number: null, page: 10, authors: [], title: null, year: null, venue: null, doi: null, url: null, arxivId: null, citedBy: [], ...partial }
}

function result(partial: Partial<SearchResult> & { url: string }): SearchResult {
  return { title: '', snippet: '', score: 0.5, ...partial }
}

/** Tavily falso: respuestas por subcadena de la consulta; guarda las consultas y opciones recibidas. */
function fakeTavily(responses: Record<string, SearchResult[] | Error>) {
  const calls: { query: string; opts?: SearchOptions }[] = []
  const search: WebSearcher = async (query, opts) => {
    calls.push({ query, opts })
    for (const [needle, response] of Object.entries(responses)) {
      if (query.toLowerCase().includes(needle.toLowerCase())) {
        if (response instanceof Error) throw response
        return response
      }
    }
    return []
  }
  return { search, calls }
}

describe('title similarity', () => {
  it('matches titles despite case, punctuation and subtitles', () => {
    expect(titlesMatch('Layer normalization', 'Layer Normalization')).toBe(true)
    expect(titlesMatch('Xception: Deep learning with depthwise separable convolutions', 'Xception: Deep Learning with Depthwise Separable Convolutions')).toBe(true)
    expect(titlesMatch('Long short-term memory', 'Long Short-Term Memory-Networks for Machine Reading')).toBe(false)
    expect(titlesMatch('Neural machine translation in linear time', 'Neural machine translation of rare words with subword units')).toBe(false)
    expect(titleSimilarity('Long short-term memory', 'Long Short-Term Memory')).toBe(1)
  })

  it('finds a title inside a raw entry and normalizes surnames', () => {
    const raw = '[40] Muhua Zhu, Yue Zhang. Fast and accurate shift-reduce constituent parsing. In ACL, 2013.'
    expect(titleInText('Fast and Accurate Shift-Reduce Constituent Parsing', raw)).toBe(true)
    expect(titleInText('Accurate parsing of everything', raw)).toBe(false)
    expect(surnameKey('Çaglar Gülçehre')).toBe('gulcehre')
    expect(surnameKey('Smith, J. A.')).toBe('smith')
    expect(surnameKey('D.P. Kingma')).toBe('kingma')
  })

  it('guesses the title of an entry without one', () => {
    expect(guessTitle('[40] Muhua Zhu, Yue Zhang, and Jingbo Zhu. Fast and accurate shift-reduce constituent parsing. In Proceedings of ACL, 2013.')).toBe(
      'Fast and accurate shift-reduce constituent parsing',
    )
    expect(guessTitle('Smith, J. A., & Lee, K. (2020). Deep models of soil carbon. Nature Geoscience, 13(4), 1-9.')).toBe('Deep models of soil carbon')
  })
})

describe('query building', () => {
  it('uses the title, the first author surname and the year', () => {
    const e = entry({ id: 'R1', raw: '[1] Ashish Vaswani, Noam Shazeer. Attention is all you need. NIPS 2017.', title: 'Attention is all you need', authors: ['Ashish Vaswani', 'Noam Shazeer'], year: 2017 })
    expect(buildReferenceQuery(e)).toBe('Attention is all you need Vaswani 2017')
  })

  it('guesses the title and the surname from the raw entry', () => {
    const e = entry({ id: 'R2', raw: 'Smith, J. A., & Lee, K. (2020). Deep models of soil carbon. Nature Geoscience, 13(4), 1-9.', year: 2020 })
    expect(buildReferenceQuery(e)).toBe('Deep models of soil carbon Smith 2020')
  })

  it('falls back to the DOI, then to the entry text, and rejects tiny entries', () => {
    expect(buildReferenceQuery(entry({ id: 'R3', raw: '[3] X. 1997.', doi: '10.1162/neco.1997.9.8.1735' }))).toBe('10.1162/neco.1997.9.8.1735')
    expect(buildReferenceQuery(entry({ id: 'R4', raw: '[4] Ibid.' }))).toBeNull()
  })
})

describe('reading web results', () => {
  it('cleans result titles and recognises scholarly hosts', () => {
    expect(resultTitleParts('[1706.03762] Attention Is All You Need - arXiv.org')).toContain('Attention Is All You Need')
    expect(resultTitleParts('[PDF] Layer Normalization | Semantic Scholar')).toContain('Layer Normalization')
    expect(isScholarlyUrl('https://arxiv.org/abs/1706.03762')).toBe(true)
    expect(isScholarlyUrl('https://link.springer.com/article/10.1007/x')).toBe(true)
    expect(isScholarlyUrl('https://www.ncbi.nlm.nih.gov/pmc/articles/PMC1/')).toBe(true)
    expect(isScholarlyUrl('https://medium.com/some-blog')).toBe(false)
  })

  it('reads the year from a labelled date, the arXiv id or a single visible year', () => {
    expect(readYear(result({ url: 'https://arxiv.org/abs/1610.10099', rawContent: 'Neural Machine Translation in Linear Time\nSubmitted on 31 Oct 2016' }))).toBe(2016)
    expect(readYear(result({ url: 'https://arxiv.org/abs/1610.10099' }))).toBe(2016)
    expect(readYear(result({ url: 'https://x.org/a', title: 'Layer Normalization (2016)', snippet: 'We propose layer normalization.' }))).toBe(2016)
    expect(readYear(result({ url: 'https://x.org/a', snippet: 'Compared with 2014 and 2015 models.' }))).toBeNull()
  })

  it('reads labelled authors and DOIs', () => {
    expect(readAuthors(result({ url: 'https://x.org', rawContent: 'Title\nAuthors: Ashish Vaswani, Noam Shazeer and Niki Parmar\nAbstract: ...' }))).toEqual([
      'Ashish Vaswani',
      'Noam Shazeer',
      'Niki Parmar',
    ])
    expect(readAuthors(result({ url: 'https://x.org', snippet: 'No author label here.' }))).toEqual([])
    expect(readDoi(result({ url: 'https://doi.org/10.1162/neco.1997.9.8.1735' }), null)).toBe('10.1162/neco.1997.9.8.1735')
    expect(readDoi(result({ url: 'https://dl.acm.org/doi/10.5555/3295222.3295349/abstract' }), null)).toBe('10.5555/3295222.3295349')
    expect(readDoi(result({ url: 'https://x.org', snippet: 'DOI: 10.1038/nature14539.' }), null)).toBe('10.1038/nature14539')
  })

  it('extracts an abstract-like excerpt from the raw content or the snippet', () => {
    const body = 'The dominant sequence transduction models are based on complex recurrent or convolutional neural networks. '.repeat(4)
    const raw = `Attention Is All You Need\nAuthors: Ashish Vaswani\nAbstract: ${body}\n1 Introduction\nRecurrent neural networks...`
    const excerpt = abstractExcerpt(result({ url: 'https://arxiv.org/abs/1706.03762', snippet: 'short', rawContent: raw }))!
    expect(excerpt.startsWith('The dominant sequence transduction models')).toBe(true)
    expect(excerpt).not.toContain('Introduction')
    expect(excerpt.length).toBeLessThanOrEqual(1500)
    const snippet = 'We propose a new simple network architecture, the Transformer, based solely on attention mechanisms, dispensing with recurrence.'
    expect(abstractExcerpt(result({ url: 'https://x.org', snippet }))).toBe(snippet)
    expect(abstractExcerpt(result({ url: 'https://x.org', snippet: 'x'.repeat(3000) }))!.length).toBeLessThanOrEqual(1501)
  })
})

// Casos sacados de respuestas reales de Tavily (dic. 2026), recortados.
describe('live-derived cases', () => {
  it('splits "·" and "by Author" titles and strips any bracketed prefix', () => {
    expect(resultTitleParts('[PDF] Long Short-Term Memory by Sepp Hochreiter, Jürgen Schmidhuber · 10.1162/neco.1997.9.8.1735 · OA.mg')).toContain('Long Short-Term Memory')
    expect(resultTitleParts('[논문 리뷰] Effective Approaches to Attention-based Neural Machine Translation - Luong Attention')).toContain(
      'Effective Approaches to Attention-based Neural Machine Translation',
    )
  })

  it('matches a title whose hyphen was lost in the PDF ("attentionbased")', () => {
    const luong = entry({ id: 'R24', raw: '[24] Minh-Thang Luong, Hieu Pham, and Christopher D Manning. Effective approaches to attentionbased neural machine translation. arXiv preprint arXiv:1508.04025, 2015.', year: 2015 })
    expect(assessResult(luong, result({ url: 'https://example.org/luong', title: 'Effective Approaches to Attention-Based Neural Machine Translation' })).strength).toBe('strong')
  })

  it('prefers the DOI page over a topic overview page with the same title', async () => {
    const lstm = entry({ id: 'R13', raw: '[13] Sepp Hochreiter and Jürgen Schmidhuber. Long short-term memory. Neural computation, 9(8):1735–1780, 1997.', title: 'Long short-term memory', authors: ['Sepp Hochreiter'], year: 1997 })
    const { search } = fakeTavily({
      'long short-term memory': [
        result({ url: 'https://www.sciencedirect.com/topics/chemical-engineering/long-short-term-memory', title: 'Long Short-Term Memory - an overview', snippet: 'LSTM (Hochreiter and Schmidhuber, 1997) is a recurrent network.', score: 0.81 }),
        result({
          url: 'https://oa.mg/work/10.1162/neco.1997.9.8.1735',
          title: '[PDF] Long Short-Term Memory by Sepp Hochreiter, Jürgen Schmidhuber · 10.1162/neco.1997.9.8.1735 · OA.mg',
          snippet: 'Neural Computation\nLearning to store information over extended time intervals by recurrent backpropagation takes a very long time, mostly because of insufficient, decaying error backflow.',
          score: 0.77,
        }),
      ],
    })
    const res = await resolveEntry(lstm, { search })
    expect(res.status).toBe('found')
    expect(res.record).toMatchObject({ url: 'https://oa.mg/work/10.1162/neco.1997.9.8.1735', doi: '10.1162/neco.1997.9.8.1735' })
  })

  it('reads the arXiv "> Abstract:" section and drops BibTeX-only or non-English excerpts', () => {
    const raw = 'Computer Science > Computation and Language\n[Submitted on 31 Oct 2016 (\nv1), last revised 15 Mar 2017 (this version, v2)]\nTitle:Neural Machine Translation in Linear Time\nView PDF\n> Abstract:We present a novel neural network for processing sequences. The ByteNet is a one-dimensional convolutional neural network that is composed of two parts, one to encode the source sequence and the other to decode the target sequence.\nSubjects: Computation and Language'
    expect(abstractExcerpt(result({ url: 'https://arxiv.org/abs/1610.10099', rawContent: raw }))).toMatch(/^We present a novel neural network .* target sequence\.$/)
    const bibtex = 'Ankur Parikh, Oscar Täckström\n@inproceedings{parikh-etal-2016-decomposable, title = "A Decomposable Attention Model for Natural Language Inference", author = {Parikh, Ankur and Das, Dipanjan}, year = "2016" }'
    expect(abstractExcerpt(result({ url: 'https://aclweb.org/anthology/D16-1244', snippet: bibtex, rawContent: bibtex }))).toBeNull()
    expect(abstractExcerpt(result({ url: 'https://gbdai.tistory.com/45', snippet: 'Local Attention 논문에서는 target word마다 모든 source를 참고하는 Global Attention의 특징은 길이가 긴 문장에서 문제를 제기 한다. 이러한 문제를 해결하기 위해 다음과 같은 방법을 제안한다.' }))).toBeNull()
  })
})

describe('matching web results', () => {
  const kalchbrenner = entry({
    id: 'R18',
    raw: '[18] Nal Kalchbrenner, Lasse Espeholt, Karen Simonyan. Neural machine translation in linear time. arXiv preprint arXiv:1610.10099v2, 2017.',
    title: 'Neural machine translation in linear time',
    authors: ['Nal Kalchbrenner'],
    year: 2017,
  })

  it('classifies same title as strong, abbreviated or mentioned titles as weak, and unrelated as no match', () => {
    expect(assessResult(kalchbrenner, result({ url: 'https://example.org/p', title: 'Neural Machine Translation in Linear Time | Papers' })).strength).toBe('strong')
    const parikh = entry({ id: 'R27', raw: '[27] Ankur Parikh, Oscar Täckström. A decomposable attention model. In EMNLP, 2016.', title: 'A decomposable attention model', authors: ['Ankur Parikh'], year: 2016 })
    const abbreviated = assessResult(parikh, result({ url: 'https://aclanthology.org/D16-1244/', title: 'A Decomposable Attention Model for Natural Language Inference', snippet: 'Ankur Parikh, Oscar Täckström, Dipanjan Das, Jakob Uszkoreit. EMNLP 2016.' }))
    expect(abbreviated).toMatchObject({ strength: 'weak', contained: true, yearAgrees: true, authorVisible: true })
    expect(assessResult(kalchbrenner, result({ url: 'https://example.org/q', title: 'Neural machine translation of rare words with subword units' })).strength).toBeNull()
  })

  it('rejects an abbreviated title whose year is clearly different', () => {
    const lstm = entry({ id: 'R13', raw: '[13] Sepp Hochreiter and Jürgen Schmidhuber. Long short-term memory. Neural computation, 1997.', title: 'Long short-term memory', authors: ['Sepp Hochreiter'], year: 1997 })
    expect(assessResult(lstm, result({ url: 'https://aclanthology.org/D16-1053/', title: 'Long Short-Term Memory-Networks for Machine Reading (2016)', snippet: 'Jianpeng Cheng, Li Dong, Mirella Lapata.' })).strength).toBeNull()
  })

  it('treats a URL with the entry DOI or arXiv id as strong', () => {
    expect(assessResult(kalchbrenner, result({ url: 'https://arxiv.org/abs/1610.10099v2', title: 'Some other title' })).strength).toBeNull()
    const withId = { ...kalchbrenner, arxivId: '1610.10099' }
    expect(assessResult(withId, result({ url: 'https://arxiv.org/abs/1610.10099v2', title: 'arXiv page' })).strength).toBe('strong')
  })

  it('lists only visible year, title and first-author differences', () => {
    expect(compareMetadata(kalchbrenner, { title: 'Neural Machine Translation in Linear Time', year: 2016, authors: ['Nal Kalchbrenner'] })).toEqual(['year 2017 vs 2016'])
    // El año de la entrada aparece en la página (versión revisada): no hay discrepancia.
    expect(compareMetadata(kalchbrenner, { title: 'Neural Machine Translation in Linear Time', year: 2016, authors: [] }, 'last revised 15 Mar 2017')).toEqual([])
    expect(compareMetadata(kalchbrenner, { title: 'Neural machine translation in quadratic time', year: 2017, authors: ['Ada Lovelace'] })).toEqual([
      'title "Neural machine translation in linear time" vs "Neural machine translation in quadratic time"',
      'first author Nal Kalchbrenner vs Ada Lovelace',
    ])
    // Un título de página sin relación (nombre del sitio) no es otra versión del título.
    expect(compareMetadata(kalchbrenner, { title: 'ACL Anthology', year: null, authors: [] })).toEqual([])
  })
})

describe('resolveEntry', () => {
  const vaswani = entry({ id: 'R1', raw: '[1] Ashish Vaswani, Noam Shazeer. Attention is all you need. NIPS 2017.', title: 'Attention is all you need', authors: ['Ashish Vaswani'], year: 2017 })

  it('prefers the scholarly result among several matches and fills the record', async () => {
    const { search, calls } = fakeTavily({
      attention: [
        result({ url: 'https://medium.com/x', title: 'Attention Is All You Need', snippet: 'A blog post about the Transformer, 2017, Vaswani.', score: 0.9 }),
        result({
          url: 'https://arxiv.org/abs/1706.03762',
          title: '[1706.03762] Attention Is All You Need - arXiv',
          snippet: 'The dominant sequence transduction models are based on complex recurrent or convolutional neural networks in an encoder-decoder configuration.',
          score: 0.8,
          rawContent: 'Authors: Ashish Vaswani, Noam Shazeer\nSubmitted on 12 Jun 2017\nAbstract: The dominant sequence transduction models are based on complex recurrent or convolutional neural networks that include an encoder and a decoder. We propose a new simple network architecture, the Transformer, based solely on attention mechanisms.\nComments: 15 pages',
        }),
      ],
    })
    const res = await resolveEntry(vaswani, { search })
    expect(calls[0]).toMatchObject({ query: 'Attention is all you need Vaswani 2017', opts: { maxResults: 5, searchDepth: 'basic', includeRawContent: true } })
    expect(res.status).toBe('found')
    expect(res.record).toMatchObject({ title: 'Attention Is All You Need', year: 2017, authors: ['Ashish Vaswani', 'Noam Shazeer'], venue: 'arXiv', url: 'https://arxiv.org/abs/1706.03762' })
    expect(res.record!.abstract).toMatch(/^The dominant sequence transduction models .* attention mechanisms\.$/)
    expect(res.usedLlm).toBe(false)
  })

  it('reports not found, mismatch and Tavily errors', async () => {
    const { search } = fakeTavily({
      attention: [result({ url: 'https://x.org/a', title: 'Something unrelated' })],
      'linear time': [result({ url: 'https://arxiv.org/abs/1610.10099', title: 'Neural Machine Translation in Linear Time', snippet: 'Nal Kalchbrenner et al. Submitted on 31 Oct 2016.' })],
      broken: new WebSearchError('Tavily usage limit reached (432): plan limit', 'rate-limited'),
    })
    expect((await resolveEntry(vaswani, { search })).status).toBe('not_found')
    const k = entry({ id: 'R18', raw: '[18] Nal Kalchbrenner. Neural machine translation in linear time. 2018.', title: 'Neural machine translation in linear time', authors: ['Nal Kalchbrenner'], year: 2018 })
    const mismatch = await resolveEntry(k, { search })
    expect(mismatch.status).toBe('mismatch')
    expect(mismatch.mismatches).toEqual(['year 2018 vs 2016'])
    const err = await resolveEntry(entry({ id: 'R9', raw: '[9] A broken lookup entry. 2020.', title: 'A broken lookup entry' }), { search })
    expect(err.status).toBe('error')
    expect(err.error).toBeInstanceOf(WebSearchError)
  })

  it('asks the model only for ambiguous results, within budget', async () => {
    const parikh = entry({ id: 'R27', raw: '[27] Ankur Parikh. A decomposable attention model. In EMNLP, 2016.', title: 'A decomposable attention model', authors: ['Ankur Parikh'], year: 2016 })
    // Título abreviado sin autor visible: dudoso.
    const { search } = fakeTavily({ decomposable: [result({ url: 'https://aclanthology.org/D16-1244/', title: 'A Decomposable Attention Model for Natural Language Inference', snippet: 'EMNLP 2016.' })] })
    const prompts: string[] = []
    const ask = (async (params: { user: string }) => {
      prompts.push(params.user)
      return { explanation: 'Same paper.', result: 1 }
    }) as never
    const res = await resolveEntry(parikh, { search, ask })
    expect(res).toMatchObject({ status: 'found', usedLlm: true })
    expect(prompts[0]).toContain('[1] A Decomposable Attention Model for Natural Language Inference')
    // Sin presupuesto: no se pregunta y queda como no encontrado.
    const noBudget = await resolveEntry(parikh, { search, ask, canAsk: () => false })
    expect(noBudget.status).toBe('not_found')
    expect(prompts).toHaveLength(1)
    // El modelo dice que ninguno es el trabajo.
    const none = await resolveEntry(parikh, { search, ask: (async () => ({ explanation: 'No.', result: 0 })) as never })
    expect(none.status).toBe('not_found')
  })

  it('accepts an abbreviated title with year and first author visible without asking the model', async () => {
    const parikh = entry({ id: 'R27', raw: '[27] Ankur Parikh. A decomposable attention model. In EMNLP, 2016.', title: 'A decomposable attention model', authors: ['Ankur Parikh'], year: 2016 })
    const { search } = fakeTavily({
      decomposable: [result({ url: 'https://aclanthology.org/D16-1244/', title: 'A Decomposable Attention Model for Natural Language Inference', snippet: 'Ankur Parikh, Oscar Täckström. EMNLP 2016.' })],
    })
    const ask = (async () => {
      throw new Error('should not be called')
    }) as never
    expect(await resolveEntry(parikh, { search, ask })).toMatchObject({ status: 'found', usedLlm: false })
  })
})

describe('attribution review', () => {
  const abstract = 'We propose ByteNet, a convolutional network. The ByteNet runs in time that is linear in the length of the sequences. It achieves state-of-the-art results.'
  const sentence = 'ByteNet [18] uses convolutional networks that run in linear time.'

  it('downgrades answers whose quote is not in the text', () => {
    expect(reviewAttribution({ verdict: 'supported', quote: 'ByteNet is a recurrent model with attention', explanation: 'x' }, abstract, sentence).verdict).toBe('cannot_assess')
  })

  it('replaces a paraphrased quote with the closest sentence', () => {
    const r = reviewAttribution({ verdict: 'supported', quote: 'ByteNet runs in time linear in the length of sequences', explanation: 'It says so.' }, abstract, sentence)
    expect(r.verdict).toBe('verified')
    expect(r.quote).toBe('The ByteNet runs in time that is linear in the length of the sequences.')
    expect(closestSentence('completely different words here now', abstract)).toBeNull()
  })

  it('treats "does not mention" as cannot_assess, not contradicted', () => {
    const r = reviewAttribution({ verdict: 'unsupported', quote: 'It achieves state-of-the-art results.', explanation: 'The abstract does not mention convolutional networks.' }, abstract, 'ByteNet [18] achieves results with convolutional networks.')
    expect(r.verdict).toBe('cannot_assess')
  })
})

describe('references check (fake Tavily and model)', () => {
  const entries = [
    entry({ id: 'R1', key: '[1]', raw: '[1] Nal Kalchbrenner. Neural machine translation in linear time. 2017.', title: 'Neural machine translation in linear time', authors: ['Nal Kalchbrenner'], year: 2017, citedBy: ['C1'] }),
    entry({ id: 'R2', key: '[2]', raw: '[2] Nobody. A missing paper about nothing. 2019.', title: 'A missing paper about nothing', year: 2019, citedBy: ['C2'] }),
    entry({ id: 'R3', key: '[3]', raw: '[3] Someone. Never looked up at all. 2010.', title: 'Never looked up at all', year: 2010 }),
  ]
  const claim = (id: string, cited: string[], importance: Claim['importance'] = 'secondary', quote = 'ByteNet [1] runs in linear time.'): Claim => ({
    id,
    paperId: 'P',
    page: 2,
    section: 'Background',
    location: 'p. 2',
    type: 'background',
    importance,
    statement: quote,
    quote,
    quoteMatch: 'exact',
    references: emptyReferences(),
    citedReferences: cited,
  })
  const context = (claims: Claim[], bibliography = entries, progress: (u: { message?: string }) => void = () => {}) =>
    ({ paperId: 'P', claims, bibliography, signal: new AbortController().signal, progress }) as unknown as CheckContext
  const byteNet = result({
    url: 'https://arxiv.org/abs/1610.10099',
    title: '[1610.10099] Neural Machine Translation in Linear Time',
    snippet: 'Nal Kalchbrenner, Lasse Espeholt. Submitted on 31 Oct 2016. The ByteNet runs in time that is linear in the length of the sequences.',
    rawContent: 'Submitted on 31 Oct 2016\nAbstract: We present a novel neural network for processing sequences. The ByteNet is a one-dimensional convolutional neural network. The ByteNet runs in time that is linear in the length of the sequences and it sidesteps the need for excessive memorization.\nSubjects: Computation and Language',
  })

  it('reports mismatches, missing entries, skipped entries and attributions from the web excerpt', async () => {
    const { search, calls } = fakeTavily({ 'linear time': [byteNet] })
    const messages: string[] = []
    const check = createReferencesCheck({
      search,
      maxLookups: 2,
      ask: async () => ({ explanation: 'The excerpt says it is linear.', verdict: 'supported', quote: 'runs in time that is linear in the length of the sequences' }) as never,
    })
    const result = await check(context([claim('C1', ['R1'], 'main'), claim('C2', ['R2'])], entries, (u) => u.message && messages.push(u.message)))
    expect(result.status).toBe('completed')
    expect(calls).toHaveLength(2)
    const lookups = Object.fromEntries(result.artifacts!.lookups.map((l) => [l.entryId, l]))
    expect(lookups.R1).toMatchObject({ status: 'mismatch', source: 'web', mismatches: ['year 2017 vs 2016'] })
    expect(lookups.R1!.matched).toMatchObject({ url: 'https://arxiv.org/abs/1610.10099', year: 2016, venue: 'arXiv' })
    expect(lookups.R1!.matched!.abstract).toContain('The ByteNet runs in time that is linear')
    expect(lookups.R1!.attributions).toEqual([{ claimId: 'C1', verdict: 'verified', explanation: 'The excerpt says it is linear.' }])
    expect(lookups.R2).toMatchObject({ status: 'not_found', source: null, matched: null })
    expect(lookups.R3!.status).toBe('skipped')
    expect(messages).toContain('Looking up 1 of 2 references on the web')
    expect(messages).toContain('Checking 1 of 1 attributions')

    const byTitle = Object.fromEntries(result.findings.map((f) => [f.title, f]))
    expect(byTitle['Reference [1]: details differ from the web record']).toMatchObject({ verdict: 'cannot_assess', severity: 'info' })
    expect(byTitle['Reference [1]: details differ from the web record']!.sources[0]).toMatchObject({ type: 'reference', entryId: 'R1', url: 'https://arxiv.org/abs/1610.10099' })
    expect(byTitle['Reference [2] not found on the web']).toMatchObject({ verdict: 'cannot_assess', severity: 'minor' })
    const attribution = byTitle['Cited work [1] supports what the paper attributes to it']!
    expect(attribution).toMatchObject({ verdict: 'verified', claimIds: ['C1'] })
    expect(attribution.sources[0]).toMatchObject({ type: 'reference', entryId: 'R1', url: 'https://arxiv.org/abs/1610.10099', quote: 'runs in time that is linear in the length of the sequences' })
    expect(attribution.sources[1]).toMatchObject({ type: 'paper', page: 2, quote: 'ByteNet [1] runs in linear time.' })
  })

  it('only reports a contradiction confirmed by a second question', async () => {
    const { search } = fakeTavily({ 'linear time': [byteNet] })
    const sentence = 'ByteNet [1] runs in quadratic time in the length of the sequences.'
    const answers = (confirm: boolean) => {
      let n = 0
      return (async () =>
        n++ === 0
          ? { explanation: 'It says linear time.', verdict: 'unsupported', quote: 'The ByteNet runs in time that is linear in the length of the sequences' }
          : { explanation: 'Linear vs quadratic.', contradicts: confirm }) as never
    }
    const confirmed = await createReferencesCheck({ search, maxLookups: 1, ask: answers(true) })(context([claim('C1', ['R1'], 'main', sentence)]))
    const found = confirmed.findings.find((f) => f.claimIds.includes('C1'))!
    expect(found).toMatchObject({ verdict: 'contradicted', severity: 'major' })
    expect(found.sources[0]).toMatchObject({ type: 'reference', quote: 'The ByteNet runs in time that is linear in the length of the sequences' })

    const unconfirmed = await createReferencesCheck({ search, maxLookups: 1, ask: answers(false) })(context([claim('C1', ['R1'], 'main', sentence)]))
    expect(unconfirmed.findings.some((f) => f.claimIds.includes('C1'))).toBe(false)
    expect(unconfirmed.artifacts!.lookups.find((l) => l.entryId === 'R1')!.attributions[0]!.verdict).toBe('cannot_assess')
  })

  it('stops after a rate-limit error and fails when no lookup succeeded', async () => {
    const { search, calls } = fakeTavily({ '': new WebSearchError('Tavily usage limit reached (429): slow down', 'rate-limited') })
    const result = await createReferencesCheck({ search, maxLookups: 10, ask: (async () => null) as never })(context([claim('C1', ['R1']), claim('C2', ['R2'])]))
    expect(calls).toHaveLength(1)
    expect(result.status).toBe('failed')
    expect(result.reason).toMatch(/429/)
    expect(result.artifacts!.lookups.map((l) => l.status)).toEqual(['error', 'error', 'error'])
  })

  it('is skipped with the exact reason when there is no Tavily key', async () => {
    const saved = { tavily: process.env.TAVILY_API_KEY, legacy: process.env.WEB_SEARCH_API_KEY }
    process.env.TAVILY_API_KEY = ''
    process.env.WEB_SEARCH_API_KEY = ''
    try {
      const result = await runReferencesCheck(context([claim('C1', ['R1'])]))
      expect(result).toMatchObject({ status: 'skipped', reason: 'Set TAVILY_API_KEY in backend/.env to enable web lookups', findings: [] })
      expect(result.artifacts!.lookups.every((l) => l.status === 'skipped')).toBe(true)
    } finally {
      restore('TAVILY_API_KEY', saved.tavily)
      restore('WEB_SEARCH_API_KEY', saved.legacy)
    }
  })
})

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}
