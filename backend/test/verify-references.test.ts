// v4: referencias citadas por las afirmaciones principales, consultadas solo por su URL/DOI/arXiv.

import { describe, expect, it } from 'vitest'
import type { BibliographyEntry } from '../src/services/bibliography.js'
import {
  createCheckReferenceUrls,
  parseTavilyExtract,
  referenceUrl,
  selectExcerpts,
  TAVILY_EXTRACT_URL,
  tavilyExtractBody,
  type ReferenceDeps,
} from '../src/services/verify/references.js'
import { fakeAsker, mainClaim, noProgress, PAPER, signal } from './verify-helpers.js'

function entry(n: number, ids: Partial<Pick<BibliographyEntry, 'doi' | 'url' | 'arxivId' | 'title'>> = {}): BibliographyEntry {
  return {
    id: `${PAPER}-R${String(n).padStart(3, '0')}`,
    key: `[${n}]`,
    number: n,
    page: 11,
    raw: `Author A. Work ${n}.`,
    authors: ['Author A'],
    title: ids.title ?? `Work ${n}`,
    year: 2007,
    venue: 'Journal',
    doi: ids.doi ?? null,
    url: ids.url ?? null,
    arxivId: ids.arxivId ?? null,
    citedBy: [],
  }
}

const ABSTRACT_PAGE = `<html><head><title>TCF7L2 and diabetes</title></head><body><nav>Menu</nav>
<h1>Variants of TCF7L2 confer risk of type 2 diabetes</h1>
<p>Abstract. We found that a microsatellite in the TCF7L2 gene is associated with type 2 diabetes in Icelandic, Danish and American cohorts.
Heterozygous carriers had a relative risk of 1.45 and homozygous carriers a relative risk of 2.41 compared with non-carriers.
The association was replicated in all three cohorts and explains a substantial part of the population attributable risk.</p>
</body></html>`

type Req = { url: string; init?: RequestInit }

function fakeFetch(handler: (req: Req) => Response): { fetch: typeof fetch; requests: Req[] } {
  const requests: Req[] = []
  const f = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const req = { url, ...(init ? { init } : {}) }
    requests.push(req)
    return handler(req)
  }) as typeof fetch
  return { fetch: f, requests }
}

function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } })
}

const CLAIM_TEXT = 'Variants in TCF7L2 are associated with type 2 diabetes, with a relative risk of 1.45 in heterozygous carriers [3].'

function run(deps: ReferenceDeps, claims = [mainClaim(1, CLAIM_TEXT, { citedReferences: [`${PAPER}-R003`] })], bibliography = [entry(3, { doi: '10.1038/ng1732' })]) {
  return createCheckReferenceUrls({ cacheDir: null, timeoutMs: 1000, tavilyKey: '', maxLlmCalls: 5, ...deps })({ paperId: PAPER, claims, bibliography, signal: signal(), progress: noProgress })
}

describe('referenceUrl', () => {
  it('builds the URL from the DOI, the arXiv id or the entry URL, and nothing else', () => {
    expect(referenceUrl({ doi: '10.1056/NEJMoa0804742', arxivId: null, url: null })).toBe('https://doi.org/10.1056/NEJMoa0804742')
    expect(referenceUrl({ doi: 'doi: 10.1038/ng1732.', arxivId: null, url: 'https://example.org/x' })).toBe('https://doi.org/10.1038/ng1732')
    expect(referenceUrl({ doi: 'https://doi.org/10.1000/abc(12)', arxivId: null, url: null })).toBe('https://doi.org/10.1000/abc(12)')
    expect(referenceUrl({ doi: null, arxivId: 'arXiv:1706.03762v5', url: null })).toBe('https://arxiv.org/abs/1706.03762v5')
    expect(referenceUrl({ doi: null, arxivId: null, url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC2746946/.' })).toBe('https://pmc.ncbi.nlm.nih.gov/articles/PMC2746946/')
    expect(referenceUrl({ doi: null, arxivId: null, url: null })).toBeNull()
    expect(referenceUrl({ doi: 'not a doi', arxivId: null, url: 'ftp://x' })).toBeNull()
  })
})

describe('checkReferenceUrls', () => {
  it('only looks up entries cited by the main claims; entries without URL are no_url and never searched', async () => {
    const net = fakeFetch(() => html(ABSTRACT_PAGE))
    const claims = [mainClaim(1, CLAIM_TEXT, { citedReferences: [`${PAPER}-R003`, `${PAPER}-R004`] })]
    const bibliography = [entry(3, { doi: '10.1038/ng1732' }), entry(4), entry(5, { doi: '10.1000/uncited' })]
    const { lookups } = await run({ fetch: net.fetch, maxLlmCalls: 0 }, claims, bibliography)
    expect(lookups).toEqual([
      { entryId: `${PAPER}-R003`, key: '[3]', url: 'https://doi.org/10.1038/ng1732', status: 'fetched', claimIds: [`${PAPER}-M1`] },
      { entryId: `${PAPER}-R004`, key: '[4]', url: null, status: 'no_url', claimIds: [`${PAPER}-M1`], note: 'The bibliography entry gives no URL, DOI or arXiv id.' },
    ])
    expect(net.requests.map((r) => r.url)).toEqual(['https://doi.org/10.1038/ng1732'])
  })

  it('judges the attribution against the fetched text with a verbatim quote', async () => {
    const net = fakeFetch(() => html(ABSTRACT_PAGE))
    const fake = fakeAsker([
      { explanation: 'The abstract reports a relative risk of 1.45 for heterozygous carriers.', verdict: 'supported', quote: 'Heterozygous carriers had a relative risk of 1.45' },
    ])
    const { judgements } = await run({ fetch: net.fetch, ask: fake.ask })
    expect(fake.calls[0]!.user).toContain('https://doi.org/10.1038/ng1732')
    expect(judgements).toHaveLength(1)
    const j = judgements[0]!
    expect(j).toMatchObject({ claimId: `${PAPER}-M1`, entryId: `${PAPER}-R003`, verdict: 'verified' })
    expect(j.citations[0]!.label).toBe('P001 · ref. [3] (https://doi.org/10.1038/ng1732)')
    expect(j.citations[0]!.quote).toBe('Heterozygous carriers had a relative risk of 1.45')
  })

  it('contradiction only when confirmed; unverifiable or invented quotes are cannot_assess', async () => {
    const net = fakeFetch(() => html(ABSTRACT_PAGE))
    const unsupported = { explanation: 'The work reports 1.45, not 2.0.', verdict: 'unsupported', quote: 'Heterozygous carriers had a relative risk of 1.45' }
    const confirmed = await run({ fetch: net.fetch, ask: fakeAsker([unsupported, { explanation: 'Opposite.', contradicts: true }]).ask })
    expect(confirmed.judgements[0]!.verdict).toBe('contradicted')
    const notConfirmed = await run({ fetch: net.fetch, ask: fakeAsker([unsupported, { explanation: 'Same.', contradicts: false }]).ask })
    expect(notConfirmed.judgements[0]!.verdict).toBe('cannot_assess')
    const invented = await run({ fetch: net.fetch, ask: fakeAsker([{ explanation: 'x', verdict: 'supported', quote: 'TCF7L2 doubles the risk of diabetes in every population' }]).ask })
    expect(invented.judgements[0]!.verdict).toBe('cannot_assess')
    expect(invented.judgements[0]!.rationale).toMatch(/does not establish/)
  })

  it('a failed direct fetch falls back to Tavily Extract only when TAVILY_API_KEY is set', async () => {
    const handler = (req: Req) => {
      if (req.url === TAVILY_EXTRACT_URL) {
        return new Response(JSON.stringify({ results: [{ url: 'https://doi.org/10.1038/ng1732', raw_content: ABSTRACT_PAGE.replace(/<[^>]+>/g, ' ') }], failed_results: [], response_time: 0.5 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return html('Forbidden', 403)
    }
    const withoutKey = fakeFetch(handler)
    const a = await run({ fetch: withoutKey.fetch, maxLlmCalls: 0 })
    expect(a.lookups[0]).toMatchObject({ status: 'failed', note: 'direct fetch answered HTTP 403' })
    expect(withoutKey.requests.map((r) => r.url)).toEqual(['https://doi.org/10.1038/ng1732'])

    const withKey = fakeFetch(handler)
    const b = await run({ fetch: withKey.fetch, maxLlmCalls: 0, tavilyKey: 'tvly-test' })
    expect(b.lookups[0]).toMatchObject({ status: 'fetched', note: 'Text obtained with Tavily Extract (the direct fetch failed).' })
    const tavily = withKey.requests[1]!
    expect(tavily.url).toBe(TAVILY_EXTRACT_URL)
    expect(tavily.init?.method).toBe('POST')
    expect((tavily.init?.headers as Record<string, string>).Authorization).toBe('Bearer tvly-test')
    expect(JSON.parse(String(tavily.init?.body))).toEqual({ urls: ['https://doi.org/10.1038/ng1732'], extract_depth: 'basic', format: 'text', timeout: 1 })
  })

  it('treats verification pages as blocked (then Tavily, if configured)', async () => {
    const blocked = fakeFetch(() => html(`<html><body><h1>Just a moment...</h1><p>Checking your browser before accessing the site. Please enable JavaScript and cookies to continue. ${'x '.repeat(120)}</p></body></html>`))
    const { lookups } = await run({ fetch: blocked.fetch, maxLlmCalls: 0 })
    expect(lookups[0]).toMatchObject({ status: 'failed', note: 'the site returned a verification/blocking page' })
  })

  it('parses the Tavily Extract response and failures', () => {
    expect(tavilyExtractBody('https://x.org/a', 20_000)).toEqual({ urls: ['https://x.org/a'], extract_depth: 'basic', format: 'text', timeout: 20 })
    expect(parseTavilyExtract({ results: [], failed_results: [{ url: 'https://x.org/a', error: 'blocked' }] }, 'https://x.org/a')).toEqual({ ok: false, reason: 'Tavily Extract could not read it (blocked)' })
    const ok = parseTavilyExtract({ results: [{ url: 'https://x.org/a', raw_content: 'word '.repeat(60) }] }, 'https://x.org/a')
    expect(ok.ok && ok.page.via).toBe('tavily-extract')
  })

  it('keeps the start of long texts and the passages about the claim', () => {
    const text = `Title and abstract. ${'Filler sentence about nothing. '.repeat(400)}The relative risk for heterozygous carriers of TCF7L2 was 1.45. ${'More filler here. '.repeat(400)}`
    const excerpts = selectExcerpts(text, CLAIM_TEXT, 2000)
    expect(excerpts.startsWith('Title and abstract.')).toBe(true)
    expect(excerpts).toContain('The relative risk for heterozygous carriers of TCF7L2 was 1.45.')
    expect(excerpts.length).toBeLessThanOrEqual(2000)
  })
})
