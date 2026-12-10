import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { htmlTitle, htmlToText, stripTags } from '../src/lib/html-text.js'
import {
  parseTavilyResponse,
  searchWeb,
  TAVILY_SEARCH_URL,
  tavilyKey,
  tavilyRequestBody,
  unavailableReason,
  WebSearchError,
  type SearchResult,
  type WebSearchConfig,
  type WebSearcher,
} from '../src/lib/web-search.js'
import type { Claim } from '../src/services/claims.js'
import {
  createWebCheck,
  isSelfResult,
  keyTerms,
  paperIdentity,
  quoteAddressesClaim,
  quoteInSource,
  relevantPassages,
  runWebCheck,
  selectClaims,
} from '../src/services/checks/web.js'
import type { CheckContext, NewFinding } from '../src/services/checks/types.js'

const tmp = mkdtempSync(path.join(tmpdir(), 'paper007-tavily-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const KEY_MISSING = 'Set TAVILY_API_KEY in backend/.env to enable web lookups'

function restore(name: string, value: string | undefined) {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

/** fetch falso de Tavily: devuelve las respuestas en orden y guarda las peticiones. */
function fakeFetch(responses: (Response | Error)[]) {
  const requests: { url: string; init: RequestInit }[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(input), init: init ?? {} })
    const next = responses.shift()
    if (!next) throw new Error('no more fake responses')
    if (next instanceof Error) throw next
    return next
  }) as typeof fetch
  return { fetchImpl, requests }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function cfg(over: Partial<WebSearchConfig> = {}): WebSearchConfig {
  return { apiKey: 'tvly-test', timeoutMs: 5_000, maxClaims: 5, cacheDir: mkdtempSync(path.join(tmp, 'c-')), ...over }
}

describe('Tavily client', () => {
  it('reads TAVILY_API_KEY, falling back to WEB_SEARCH_API_KEY', () => {
    const saved = { tavily: process.env.TAVILY_API_KEY, legacy: process.env.WEB_SEARCH_API_KEY }
    try {
      process.env.TAVILY_API_KEY = 'tvly-new'
      process.env.WEB_SEARCH_API_KEY = 'tvly-old'
      expect(tavilyKey()).toBe('tvly-new')
      process.env.TAVILY_API_KEY = ''
      expect(tavilyKey()).toBe('tvly-old')
      process.env.WEB_SEARCH_API_KEY = ''
      expect(tavilyKey()).toBe('')
    } finally {
      restore('TAVILY_API_KEY', saved.tavily)
      restore('WEB_SEARCH_API_KEY', saved.legacy)
    }
    expect(unavailableReason({ apiKey: '' })).toBe(KEY_MISSING)
    expect(unavailableReason({ apiKey: 'tvly-x' })).toBeNull()
  })

  it('builds the documented request body', () => {
    expect(tavilyRequestBody('  attention   is all you need ', { maxResults: 5, includeRawContent: true })).toEqual({
      query: 'attention is all you need',
      topic: 'general',
      search_depth: 'basic',
      max_results: 5,
      include_answer: false,
      include_raw_content: 'text',
      include_images: false,
    })
    expect(tavilyRequestBody('q'.repeat(1000), { maxResults: 99, searchDepth: 'advanced' })).toMatchObject({ max_results: 20, search_depth: 'advanced', include_raw_content: false })
    expect((tavilyRequestBody('q'.repeat(1000)).query as string).length).toBeLessThanOrEqual(380)
  })

  it('parses results defensively', () => {
    expect(
      parseTavilyResponse({
        query: 'x',
        results: [
          { title: 'A  title', url: 'https://a.org/1', content: ' Snippet. ', score: 0.83, raw_content: 'Full text' },
          { title: 'No url', content: 'x' },
          { title: 'Dup', url: 'https://a.org/1', content: 'y' },
          { url: 'https://b.org/2', score: 'high' },
          null,
        ],
      }),
    ).toEqual([
      { title: 'A title', url: 'https://a.org/1', snippet: 'Snippet.', score: 0.83, rawContent: 'Full text' },
      { title: '', url: 'https://b.org/2', snippet: '', score: null },
    ])
    // Forma real (dic. 2026): claves extra (id, request_id...), raw_content null si no se pidió, entidades HTML.
    expect(
      parseTavilyResponse({
        query: 'q',
        follow_up_questions: null,
        answer: null,
        images: [],
        results: [{ url: 'https://arxiv.org/abs/1610.10099', title: '[1610.10099] T', score: 0.70, content: 'Computer Science &gt; Computation', raw_content: null, id: 'x' }],
        response_time: 1.2,
        request_id: 'r',
      }),
    ).toEqual([{ title: '[1610.10099] T', url: 'https://arxiv.org/abs/1610.10099', snippet: 'Computer Science > Computation', score: 0.7 }])
    expect(parseTavilyResponse({ detail: 'nope' })).toEqual([])
    expect(parseTavilyResponse(null)).toEqual([])
  })

  it('POSTs with a Bearer key and caches the results on disk', async () => {
    const { fetchImpl, requests } = fakeFetch([json({ results: [{ title: 'T', url: 'https://x.org', content: 'c', score: 0.5 }], response_time: 1.2 })])
    const c = cfg({ fetch: fetchImpl })
    const first = await searchWeb('layer normalization', c, { maxResults: 3 })
    const second = await searchWeb('layer normalization', c, { maxResults: 3 })
    expect(first).toEqual([{ title: 'T', url: 'https://x.org', snippet: 'c', score: 0.5 }])
    expect(second).toEqual(first)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe(TAVILY_SEARCH_URL)
    expect(requests[0]!.init.method).toBe('POST')
    expect((requests[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tvly-test')
    expect(JSON.parse(requests[0]!.init.body as string)).toMatchObject({ query: 'layer normalization', max_results: 3, search_depth: 'basic' })
    expect(readdirSync(path.join(c.cacheDir, 'search'))).toHaveLength(1)
  })

  it('maps Tavily errors to typed errors and does not cache them', async () => {
    const cases: [Response | Error, WebSearchError['kind'], RegExp][] = [
      [json({ detail: { error: 'Unauthorized: missing or invalid API key.' } }, 401), 'auth', /401/],
      [json({ detail: { error: 'Your request has been blocked due to excessive requests.' } }, 429), 'rate-limited', /excessive requests/],
      [json({ detail: { error: "This request exceeds your plan's set usage limit." } }, 432), 'rate-limited', /432/],
      [json({ detail: { error: 'This request exceeds the pay-as-you-go limit.' } }, 433), 'rate-limited', /433/],
      [json({ detail: { error: 'Live content fetching is temporarily unavailable.' } }, 434), 'rate-limited', /434/],
      [new Response('oops', { status: 500 }), 'http', /500: oops/],
      [new Response('not json', { status: 200 }), 'http', /invalid JSON/],
      [new TypeError('fetch failed'), 'network', /fetch failed/],
    ]
    for (const [response, kind, message] of cases) {
      const { fetchImpl } = fakeFetch([response])
      const c = cfg({ fetch: fetchImpl })
      const error = await searchWeb('q', c).catch((e: unknown) => e)
      expect(error, `${kind} ${message}`).toBeInstanceOf(WebSearchError)
      expect((error as WebSearchError).kind).toBe(kind)
      expect((error as WebSearchError).message).toMatch(message)
    }
    await expect(searchWeb('q', cfg({ apiKey: '' }))).rejects.toMatchObject({ kind: 'config', message: KEY_MISSING })
  })
})

describe('HTML to text', () => {
  it('drops scripts, styles and navigation and decodes entities', () => {
    const html = '<html><head><title>A &amp; B</title><style>p{}</style></head><body><nav>Menu</nav><h1>Title</h1><p>First&nbsp;para &#8212; x&#x27;s</p><script>var a=1</script><p>Second</p></body></html>'
    expect(htmlTitle(html)).toBe('A & B')
    expect(htmlToText(html)).toBe("Title\nFirst para — x's\nSecond")
    expect(stripTags('<b>BLEU</b>  score')).toBe('BLEU score')
  })
})

function claim(over: Partial<Claim>): Claim {
  return {
    id: 'p-C001',
    paperId: 'p',
    page: 1,
    section: 'Abstract',
    location: 'p. 1',
    type: 'result',
    importance: 'main',
    statement: 'The Transformer achieves 28.4 BLEU on WMT 2014 English-to-German.',
    quote: 'Our model achieves 28.4 BLEU on the WMT 2014 English-to-German translation task',
    quoteMatch: 'exact',
    references: { figures: [], tables: [], equations: [], supplementary: [], citations: [], other: [] },
    citedReferences: [],
    ...over,
  }
}

describe('claim selection and queries', () => {
  it('selects main claims without supporting or contradicting findings', () => {
    const claims = [
      claim({ id: 'C1' }),
      claim({ id: 'C2', importance: 'secondary' }),
      claim({ id: 'C3', type: 'method' }),
      claim({ id: 'C4', type: 'conclusion' }),
      claim({ id: 'C5', type: 'background' }),
    ]
    const prior: NewFinding[] = [
      { check: 'internal', claimIds: ['C1'], verdict: 'verified', severity: 'info', title: '', detail: '', sources: [] },
      { check: 'data', claimIds: ['C4'], verdict: 'cannot_assess', severity: 'minor', title: '', detail: '', sources: [] },
    ]
    expect(selectClaims(claims, prior, 5).map((c) => c.id)).toEqual(['C4', 'C5'])
    expect(selectClaims(claims, prior, 1).map((c) => c.id)).toEqual(['C4'])
  })

  it('builds a deterministic keyword query', () => {
    expect(keyTerms('The Transformer achieves 28.4 BLEU on the WMT 2014 English-to-German translation task, improving over the best results')).toBe(
      'Transformer achieves 28.4 BLEU WMT 2014 English-to-German translation',
    )
  })
})

describe('self-paper exclusion', () => {
  const ctx = {
    pdf: { title: null, totalPages: 1, pages: [{ page: 1, text: 'arXiv:1706.03762v7 [cs.CL] 2 Aug 2023\nAttention Is All You Need\nAshish Vaswani Google Brain' }] },
    claims: [claim({})],
  }
  const id = paperIdentity(ctx)

  it('recognises the paper by arXiv id, title or verbatim quote', () => {
    expect(id.arxivIds).toEqual(['1706.03762'])
    expect(isSelfResult({ title: 'Something else', url: 'https://arxiv.org/pdf/1706.03762v5' }, id)).toBe(true)
    expect(isSelfResult({ title: 'Attention Is All You Need - Indian Institute of Technology Madras', url: 'https://x.edu/t.pdf' }, id)).toBe(true)
    expect(
      isSelfResult({ title: 'Mirror', url: 'https://m.org', snippet: 'Our model achieves 28.4 BLEU on the WMT 2014 English-to-German translation task, improving' }, id),
    ).toBe(true)
    expect(isSelfResult({ title: 'WMT2014 English-German Benchmark | Papers With Code', url: 'https://paperswithcode.com/sota/x' }, id)).toBe(false)
  })
})

describe('quote validation', () => {
  const source = {
    snippet: 'The current state-of-the-art on WMT2014 English-German is Transformer Big with 28.4 BLEU.',
    excerpt: '',
    page: { url: 'u', title: null, contentType: 'text/html', text: 'Leaderboard\nThe Transformer (big) model reaches 28.4 BLEU on newstest2014 — beating   all previous models.' },
  }

  it('accepts verbatim quotes modulo whitespace and typography', () => {
    expect(quoteInSource('The Transformer (big) model reaches 28.4 BLEU on newstest2014 - beating all previous models.', source)).toBe(true)
    expect(quoteInSource('"is Transformer Big with 28.4 BLEU."', source)).toBe(true)
  })

  it('rejects paraphrases and too-short quotes', () => {
    expect(quoteInSource('The Transformer gets 28.4 BLEU on newstest2014', source)).toBe(false)
    expect(quoteInSource('28.4 BLEU', source)).toBe(false)
  })

  it('picks passages that share terms with the claim', () => {
    const text = 'Cookies help us. The Transformer achieves 28.4 BLEU on WMT 2014 English-German. Unrelated sentence about weather today.'
    expect(relevantPassages(text, 'Transformer achieves 28.4 BLEU on WMT 2014', 500)).toBe('The Transformer achieves 28.4 BLEU on WMT 2014 English-German.')
  })
})

describe('judge sanity checks', () => {
  const claimText = 'On WMT 2014 English-to-French our model reaches a BLEU score of 41.8.'
  it('requires the claim number in a supporting quote', () => {
    expect(quoteAddressesClaim(claimText, 'This page lists WMT 2014 English->French (newstest2014) as a benchmark', 'verified')).toBe(false)
    expect(quoteAddressesClaim(claimText, 'The Transformer (big) obtains 41.8 BLEU on WMT 2014 English-French.', 'verified')).toBe(true)
    expect(quoteAddressesClaim(claimText, 'The big Transformer obtains 41.0 BLEU on WMT 2014 English-French.', 'contradicted')).toBe(true)
  })
  it('requires shared terms', () => {
    expect(quoteAddressesClaim('LSTMs are state of the art in sequence modeling', 'Cookies are used on this website for analytics', 'verified')).toBe(false)
  })
})

describe('web check with a fake Tavily', () => {
  const pdf = { title: 'Attention Is All You Need', totalPages: 1, pages: [{ page: 1, text: 'Attention Is All You Need\nAshish Vaswani' }] }
  const context = (claims: Claim[]) =>
    ({ paperId: 'p', pdf, claims, priorFindings: [], signal: new AbortController().signal, progress: () => {} }) as unknown as CheckContext
  const leaderboard: SearchResult = {
    title: 'WMT2014 English-German Benchmark | Papers With Code',
    url: 'https://paperswithcode.com/sota/wmt2014-en-de',
    snippet: 'The current state-of-the-art on WMT2014 English-German is Transformer Big with 28.4 BLEU.',
    score: 0.7,
    rawContent: 'Leaderboard\nThe current state-of-the-art on WMT2014 English-German is Transformer Big with 28.4 BLEU.',
  }
  const selfCopy: SearchResult = { title: 'Attention Is All You Need', url: 'https://arxiv.org/abs/1706.03762', snippet: 'Our model…', score: 0.9 }

  it('excludes the paper itself and validates the judge quote against the source', async () => {
    const queries: string[] = []
    const search: WebSearcher = async (q) => {
      queries.push(q)
      return [selfCopy, leaderboard]
    }
    const prompts: string[] = []
    const complete = (async (req: { messages: { content: string }[] }) => {
      const user = req.messages[1]!.content
      prompts.push(user)
      if (user.startsWith('Paper:')) return JSON.stringify({ queries: [{ index: 1, query: 'Transformer WMT 2014 English-German BLEU' }] })
      return JSON.stringify({ verdict: 'supported', source: 1, quote: 'is Transformer Big with 28.4 BLEU', explanation: 'The leaderboard lists 28.4 BLEU.' })
    }) as never
    const pageCalls: string[] = []
    const check = createWebCheck({
      search,
      complete,
      getPage: async (url) => {
        pageCalls.push(url)
        return null
      },
      maxClaims: 3,
    })
    const result = await check(context([claim({})]))
    expect(result.status).toBe('completed')
    expect(queries).toEqual(['Transformer WMT 2014 English-German BLEU'])
    // Con raw_content de Tavily no se descarga la página.
    expect(pageCalls).toEqual([])
    expect(result.artifacts).toMatchObject({ provider: 'tavily', queries: [{ claimId: 'p-C001', results: [{ url: selfCopy.url }, { url: leaderboard.url }] }] })
    // El juez solo ve la fuente independiente.
    expect(prompts[1]).toContain('paperswithcode.com')
    expect(prompts[1]).not.toContain('arxiv.org/abs/1706.03762')
    expect(result.findings).toHaveLength(1)
    expect(result.findings[0]).toMatchObject({ verdict: 'verified', severity: 'info' })
    expect(result.findings[0]!.sources[0]).toMatchObject({ type: 'web', url: leaderboard.url, quote: 'is Transformer Big with 28.4 BLEU' })
  })

  it('downgrades a verdict whose quote is not in the source', async () => {
    const complete = (async (req: { messages: { content: string }[] }) =>
      req.messages[1]!.content.startsWith('Paper:')
        ? JSON.stringify({ queries: [] })
        : JSON.stringify({ verdict: 'contradicted', source: 1, quote: 'The Transformer only reaches 20 BLEU on this benchmark', explanation: 'x' })) as never
    const result = await createWebCheck({ search: async () => [leaderboard], complete, getPage: async () => null })(context([claim({})]))
    expect(result.findings[0]).toMatchObject({ verdict: 'cannot_assess', title: 'No independent web evidence found' })
  })

  it('fails when every Tavily search fails, stopping after a rate limit', async () => {
    let calls = 0
    const search: WebSearcher = async () => {
      calls++
      throw new WebSearchError('Tavily usage limit reached (432): plan limit', 'rate-limited')
    }
    const complete = (async () => JSON.stringify({ queries: [] })) as never
    const result = await createWebCheck({ search, complete, getPage: async () => null })(context([claim({ id: 'C1' }), claim({ id: 'C2' })]))
    expect(calls).toBe(1)
    expect(result).toMatchObject({ status: 'failed', reason: 'Tavily usage limit reached (432): plan limit' })
  })

  it('is skipped with the exact reason without a Tavily key', async () => {
    const saved = { tavily: process.env.TAVILY_API_KEY, legacy: process.env.WEB_SEARCH_API_KEY }
    process.env.TAVILY_API_KEY = ''
    process.env.WEB_SEARCH_API_KEY = ''
    try {
      const result = await runWebCheck({ claims: [claim({})], priorFindings: [] } as unknown as CheckContext)
      expect(result).toMatchObject({ status: 'skipped', reason: KEY_MISSING, findings: [] })
    } finally {
      restore('TAVILY_API_KEY', saved.tavily)
      restore('WEB_SEARCH_API_KEY', saved.legacy)
    }
  })
})
