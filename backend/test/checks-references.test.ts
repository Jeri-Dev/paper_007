import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  createScholarlyClient,
  invertedIndexToText,
  parseArxivAtom,
  parseCrossrefWork,
  type ScholarlyClient,
  type ScholarlyRecord,
} from '../src/lib/scholarly.js'
import { surnameKey, titleInText, titleSimilarity, titlesMatch } from '../src/lib/text-similarity.js'
import type { BibliographyEntry } from '../src/services/bibliography.js'
import type { Claim } from '../src/services/claims.js'
import {
  candidateMatches,
  closestSentence,
  compareMetadata,
  createReferencesCheck,
  guessTitle,
  resolveEntry,
  reviewAttribution,
} from '../src/services/checks/references.js'
import type { CheckContext } from '../src/services/checks/types.js'
import { emptyReferences } from '../src/lib/references.js'

const tmp = mkdtempSync(path.join(tmpdir(), 'paper007-scholarly-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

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

describe('API parsers', () => {
  it('parses arXiv Atom entries and skips error entries', () => {
    const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom">
      <entry><id>http://arxiv.org/abs/1607.06450v1</id><published>2016-07-21T19:57:52Z</published>
        <title>Layer
          Normalization</title>
        <summary>Training state-of-the-art, deep neural networks is computationally expensive &amp; slow.</summary>
        <author><name>Jimmy Lei Ba</name></author><author><name>Geoffrey E. Hinton</name></author>
      </entry>
      <entry><id>http://arxiv.org/api/errors#incorrect_id_format_for_1234</id><title>Error</title></entry>
    </feed>`
    const records = parseArxivAtom(xml)
    expect(records).toHaveLength(1)
    expect(records[0]).toMatchObject({
      source: 'arxiv',
      title: 'Layer Normalization',
      year: 2016,
      authors: ['Jimmy Lei Ba', 'Geoffrey E. Hinton'],
      url: 'https://arxiv.org/abs/1607.06450',
      abstract: 'Training state-of-the-art, deep neural networks is computationally expensive & slow.',
    })
  })

  it('rebuilds OpenAlex abstracts from the inverted index', () => {
    expect(invertedIndexToText({ Deep: [0], learning: [1, 4], is: [2], about: [3] })).toBe('Deep learning is about learning')
  })

  it('parses Crossref works with JATS abstracts', () => {
    const r = parseCrossrefWork({
      DOI: '10.1162/neco.1997.9.8.1735',
      title: ['Long Short-Term Memory'],
      author: [{ given: 'Sepp', family: 'Hochreiter' }, { given: 'Jürgen', family: 'Schmidhuber' }],
      issued: { 'date-parts': [[1997, 11, 1]] },
      'container-title': ['Neural Computation'],
      abstract: '<jats:p>Learning to store information over extended time intervals.</jats:p>',
    })
    expect(r).toMatchObject({ year: 1997, authors: ['Sepp Hochreiter', 'Jürgen Schmidhuber'], venue: 'Neural Computation' })
    expect(r.abstract).toBe('Learning to store information over extended time intervals.')
    expect(r.url).toBe('https://doi.org/10.1162/neco.1997.9.8.1735')
  })
})

describe('scholarly client cache and retries', () => {
  it('caches 200 and 404 responses on disk and retries 429', async () => {
    const calls: string[] = []
    let flaky = 0
    const fakeFetch = (async (input: string | URL | Request) => {
      const url = String(input)
      calls.push(url)
      if (url.includes('flaky') && flaky++ === 0) return new Response('slow down', { status: 429 })
      if (url.includes('missing')) return new Response('not found', { status: 404 })
      return new Response(JSON.stringify({ ok: url }), { status: 200 })
    }) as typeof fetch
    const cacheDir = path.join(tmp, 'cache')
    const client = createScholarlyClient({ cacheDir, fetch: fakeFetch, minDelayMs: { 'example.org': 0 }, backoffMs: 1 })

    expect((await client.get('https://example.org/a')).status).toBe(200)
    expect((await client.get('https://example.org/a')).status).toBe(200)
    expect((await client.get('https://example.org/missing')).status).toBe(404)
    expect((await client.get('https://example.org/missing')).status).toBe(404)
    expect((await client.get('https://example.org/flaky')).status).toBe(200)
    expect(calls).toEqual(['https://example.org/a', 'https://example.org/missing', 'https://example.org/flaky', 'https://example.org/flaky'])
    expect(readdirSync(cacheDir)).toHaveLength(3)

    // Otro cliente (otro proceso) lee la misma caché sin red.
    const offline = createScholarlyClient({ cacheDir, fetch: (async () => { throw new Error('offline') }) as typeof fetch })
    expect((await offline.get('https://example.org/a')).body).toContain('example.org/a')
  })

  it('throws a ScholarlyError after persistent server errors', async () => {
    const client = createScholarlyClient({
      cacheDir: path.join(tmp, 'cache2'),
      fetch: (async () => new Response('down', { status: 503 })) as typeof fetch,
      minDelayMs: { 'example.net': 0 },
      backoffMs: 1,
      maxRetries: 2,
    })
    await expect(client.get('https://example.net/x')).rejects.toThrow(/503/)
  })
})

function entry(partial: Partial<BibliographyEntry> & { id: string; raw: string }): BibliographyEntry {
  return { key: `[${partial.id}]`, number: null, page: 10, authors: [], title: null, year: null, venue: null, doi: null, url: null, arxivId: null, citedBy: [], ...partial }
}

function record(partial: Partial<ScholarlyRecord>): ScholarlyRecord {
  return { source: 'openalex', title: null, year: null, authors: [], venue: null, doi: null, url: null, abstract: null, ...partial }
}

describe('matching and metadata comparison', () => {
  const kalchbrenner = entry({
    id: 'R18',
    raw: '[18] Nal Kalchbrenner, Lasse Espeholt, Karen Simonyan. Neural machine translation in linear time. arXiv preprint arXiv:1610.10099v2, 2017.',
    title: 'Neural machine translation in linear time',
    authors: ['Nal Kalchbrenner'],
    year: 2017,
  })

  it('accepts abbreviated titles only with matching year and first author', () => {
    const parikh = entry({ id: 'R27', raw: '[27] Ankur Parikh, Oscar Täckström, Dipanjan Das. A decomposable attention model. In EMNLP, 2016.', title: 'A decomposable attention model', year: 2016 })
    expect(candidateMatches(parikh, record({ title: 'A Decomposable Attention Model for Natural Language Inference', year: 2016, authors: ['Ankur P. Parikh'] }))).toBe(true)
    const lstm = entry({ id: 'R13', raw: '[13] Sepp Hochreiter and Jürgen Schmidhuber. Long short-term memory. Neural computation, 1997.', title: 'Long short-term memory', year: 1997 })
    expect(candidateMatches(lstm, record({ title: 'Long Short-Term Memory-Networks for Machine Reading', year: 2016, authors: ['Jianpeng Cheng'] }))).toBe(false)
    expect(candidateMatches(lstm, record({ title: 'Long Short-Term Memory-Networks for Machine Reading', year: 1997, authors: ['Jianpeng Cheng'] }))).toBe(false)
  })

  it('accepts candidates by title and year (±1)', () => {
    expect(candidateMatches(kalchbrenner, record({ title: 'Neural Machine Translation in Linear Time', year: 2016 }))).toBe(true)
    expect(candidateMatches(kalchbrenner, record({ title: 'Neural Machine Translation in Linear Time', year: 2012 }))).toBe(false)
    expect(candidateMatches(kalchbrenner, record({ title: 'Neural machine translation of rare words', year: 2017 }))).toBe(false)
  })

  it('lists year, title and first-author differences', () => {
    expect(compareMetadata(kalchbrenner, record({ title: 'Neural Machine Translation in Linear Time', year: 2016, authors: ['Nal Kalchbrenner'] }))).toEqual(['year 2017 vs 2016'])
    expect(compareMetadata(kalchbrenner, record({ title: 'Something else entirely', year: 2017, authors: ['Ada Lovelace'] }))).toEqual([
      'title "Neural machine translation in linear time" vs "Something else entirely"',
      'first author Nal Kalchbrenner vs Ada Lovelace',
    ])
  })
})

function fakeClient(overrides: Partial<ScholarlyClient>): ScholarlyClient {
  const none = async () => null
  const empty = async () => []
  return {
    get: async () => ({ status: 404, body: '' }),
    crossrefByDoi: none,
    crossrefSearch: empty,
    openAlexByDoi: none,
    openAlexSearch: empty,
    arxivById: none,
    arxivSearch: empty,
    semanticScholarSearch: empty,
    semanticScholarById: none,
    ...overrides,
  }
}

describe('resolveEntry', () => {
  it('uses the DOI first and completes the abstract from OpenAlex', async () => {
    const client = fakeClient({
      crossrefByDoi: async () => record({ source: 'crossref', title: 'Long Short-Term Memory', year: 1997, doi: '10.1/x', authors: ['Sepp Hochreiter'] }),
      openAlexByDoi: async () => record({ title: 'Long Short-Term Memory', abstract: 'LSTM abstract.' }),
    })
    const res = await resolveEntry(entry({ id: 'R13', raw: 'Sepp Hochreiter and Jürgen Schmidhuber. Long short-term memory. 1997.', title: 'Long short-term memory', year: 1997, doi: '10.1/x' }), client)
    expect(res.status).toBe('found')
    expect(res.record?.source).toBe('crossref')
    expect(res.record?.abstract).toBe('LSTM abstract.')
  })

  it('falls back to title search across sources', async () => {
    const client = fakeClient({
      openAlexSearch: async () => [record({ title: 'Unrelated paper', year: 2015 })],
      semanticScholarSearch: async () => {
        throw new Error('HTTP 429')
      },
      crossrefSearch: async () => [record({ source: 'crossref', title: 'Grammar as a Foreign Language', year: 2015, authors: ['Oriol Vinyals'] })],
    })
    const res = await resolveEntry(entry({ id: 'R37', raw: 'Vinyals, Kaiser, Koo. Grammar as a foreign language. NIPS 2015.', title: 'Grammar as a foreign language', year: 2015 }), client)
    expect(res.status).toBe('found')
    expect(res.record?.source).toBe('crossref')
    expect(res.errors).toEqual(['HTTP 429'])
  })

  it('distinguishes not found from network errors', async () => {
    const e = entry({ id: 'R1', raw: 'A. Author. A paper nobody wrote at all. 2020.', title: 'A paper nobody wrote at all', year: 2020 })
    expect((await resolveEntry(e, fakeClient({}))).status).toBe('not_found')
    const failing = async () => {
      throw new Error('timeout')
    }
    const down = fakeClient({ openAlexSearch: failing, semanticScholarSearch: failing, crossrefSearch: failing, arxivSearch: failing })
    expect((await resolveEntry(e, down)).status).toBe('error')
  })
})

describe('attribution review', () => {
  const abstract = 'We propose ByteNet, a convolutional network. The ByteNet runs in time that is linear in the length of the sequences. It achieves state-of-the-art results.'
  const sentence = 'ByteNet [18] uses convolutional networks that run in linear time.'

  it('downgrades answers whose quote is not in the abstract', () => {
    expect(reviewAttribution({ verdict: 'supported', quote: 'ByteNet is a recurrent model with attention', explanation: 'x' }, abstract, sentence).verdict).toBe('unverifiable')
  })

  it('replaces a paraphrased quote with the closest abstract sentence', () => {
    const r = reviewAttribution({ verdict: 'supported', quote: 'ByteNet runs in time linear in the length of sequences', explanation: 'It says so.' }, abstract, sentence)
    expect(r.verdict).toBe('supported')
    expect(r.quote).toBe('The ByteNet runs in time that is linear in the length of the sequences.')
    expect(closestSentence('completely different words here now', abstract)).toBeNull()
  })

  it('treats "does not mention" as unverifiable, not unsupported', () => {
    const r = reviewAttribution({ verdict: 'unsupported', quote: 'It achieves state-of-the-art results.', explanation: 'The abstract does not mention convolutional networks.' }, abstract, 'ByteNet [18] achieves results with convolutional networks.')
    expect(r.verdict).toBe('unverifiable')
  })
})

describe('runReferencesCheck (fake APIs and model)', () => {
  const entries = [
    entry({ id: 'R1', key: '[1]', raw: '[1] Nal Kalchbrenner. Neural machine translation in linear time. 2017.', title: 'Neural machine translation in linear time', year: 2017, arxivId: '1610.10099', citedBy: ['C1'] }),
    entry({ id: 'R2', key: '[2]', raw: '[2] Nobody. A missing paper about nothing. 2019.', title: 'A missing paper about nothing', year: 2019, citedBy: ['C2'] }),
    entry({ id: 'R3', key: '[3]', raw: '[3] Someone. Never looked up. 2010.', title: 'Never looked up', year: 2010 }),
  ]
  const claim = (id: string, cited: string[], importance: Claim['importance'] = 'secondary'): Claim => ({
    id,
    paperId: 'P',
    page: 2,
    section: 'Background',
    location: 'p. 2',
    type: 'background',
    importance,
    statement: 'ByteNet [1] runs in linear time.',
    quote: 'ByteNet [1] runs in linear time.',
    quoteMatch: 'exact',
    references: emptyReferences(),
    citedReferences: cited,
  })

  it('reports mismatches, missing entries, skipped entries and attributions', async () => {
    const client = fakeClient({
      arxivById: async () =>
        record({ source: 'arxiv', title: 'Neural Machine Translation in Linear Time', year: 2016, authors: ['Nal Kalchbrenner'], url: 'https://arxiv.org/abs/1610.10099', abstract: 'The ByteNet runs in time that is linear in the length of the sequences.' }),
    })
    const check = createReferencesCheck({
      client,
      maxLookups: 2,
      ask: async () => ({ explanation: 'The abstract says it is linear.', verdict: 'supported', quote: 'runs in time that is linear in the length of the sequences' }) as never,
    })
    const ctx = {
      paperId: 'P',
      claims: [claim('C1', ['R1'], 'main'), claim('C2', ['R2'])],
      bibliography: entries,
      signal: new AbortController().signal,
      progress: () => {},
    } as unknown as CheckContext
    const result = await check(ctx)
    const lookups = Object.fromEntries(result.artifacts!.lookups.map((l) => [l.entryId, l]))
    expect(lookups.R1!.status).toBe('mismatch')
    expect(lookups.R1!.mismatches).toEqual(['year 2017 vs 2016'])
    expect(lookups.R1!.attributions).toEqual([{ claimId: 'C1', verdict: 'supported', explanation: 'The abstract says it is linear.' }])
    expect(lookups.R2!.status).toBe('not_found')
    expect(lookups.R3!.status).toBe('skipped')

    const byTitle = Object.fromEntries(result.findings.map((f) => [f.title, f]))
    expect(byTitle['Reference [1]: details differ from arXiv']?.severity).toBe('info')
    expect(byTitle['Reference [2] not found in scholarly databases']?.severity).toBe('minor')
    const attribution = byTitle['Cited work [1] supports what the paper attributes to it']!
    expect(attribution.claimIds).toEqual(['C1'])
    expect(attribution.sources[0]).toMatchObject({ type: 'reference', entryId: 'R1', quote: 'runs in time that is linear in the length of the sequences' })
    expect(attribution.sources[1]).toMatchObject({ type: 'paper', page: 2, quote: 'ByteNet [1] runs in linear time.' })
  })
})
