import { describe, expect, it } from 'vitest'
import { htmlTitle, htmlToText, stripTags } from '../src/lib/html-text.js'
import { decodeDuckDuckGoUrl, isDuckDuckGoBlocked, parseDuckDuckGoHtml, unavailableReason } from '../src/lib/web-search.js'
import type { Claim } from '../src/services/claims.js'
import { isSelfResult, keyTerms, paperIdentity, quoteAddressesClaim, quoteInSource, relevantPassages, selectClaims } from '../src/services/checks/web.js'
import type { NewFinding } from '../src/services/checks/types.js'

// Fragmento real de https://html.duckduckgo.com/html/ (dic. 2026) más un anuncio y un enlace de redirección antiguo.
const DDG_SAMPLE = `
<div class="results">
  <div class="result results_links results_links_deep result--ad ">
    <div class="links_main links_deep result__body">
      <h2 class="result__title"><a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_domain=x.com&amp;u3=1">Buy GPUs</a></h2>
      <a class="result__snippet" href="https://duckduckgo.com/y.js?ad">Cheap GPUs</a>
    </div>
  </div>
                <div class="result results_links results_links_deep web-result ">
                  <div class="links_main links_deep result__body"> <!-- This is the visible part -->
                      <h2 class="result__title">
                        <a rel="nofollow" class="result__a" href="https://arxiv.org/abs/1706.03762v4">[1706.03762v4] Attention Is All You Need - arXiv.org</a>
                      </h2>
                      <div class="result__extras">
                        <div class="result__extras__url">
                          <a class="result__url" href="https://arxiv.org/abs/1706.03762v4">arxiv.org/abs/1706.03762v4</a>
                        </div>
                      </div>
                        <a class="result__snippet" href="https://arxiv.org/abs/1706.03762v4">Our model achieves 28.4 <b>BLEU</b> on the <b>WMT</b> <b>2014</b> <b>English</b>-to-<b>German</b> translation task, improving over the existing best results, including ensembles by over 2 <b>BLEU</b>.</a>
                    <div class="clear"></div>
                  </div>
                </div>
                <div class="result results_links results_links_deep web-result ">
                  <div class="links_main links_deep result__body">
                      <h2 class="result__title">
                        <a rel="nofollow" class="result__a" href="https://www.cse.iitm.ac.in/~miteshk/CS7016/WordEmbeddings/transformers.pdf"><span class="result__type">PDF</span> Attention Is All You Need - Indian Institute of Technology Madras</a>
                      </h2>
                        <a class="result__snippet" href="https://www.cse.iitm.ac.in/x.pdf">The dominant sequence transduction models are based on complex recurrent &amp; convolutional networks.</a>
                  </div>
                </div>
                <div class="result results_links results_links_deep web-result ">
                  <div class="links_main links_deep result__body">
                      <h2 class="result__title">
                        <a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fpaperswithcode.com%2Fsota%2Fmachine-translation-on-wmt2014-english-german&amp;rut=abc">WMT2014 English-German Benchmark (Machine Translation) | Papers With Code</a>
                      </h2>
                        <a class="result__snippet" href="//duckduckgo.com/l/?uddg=x">The current state-of-the-art on WMT2014 English-German is Transformer Big with 28.4 BLEU.</a>
                  </div>
                </div>
</div>`

describe('DuckDuckGo HTML', () => {
  it('parses organic results, skips ads and decodes redirects', () => {
    const results = parseDuckDuckGoHtml(DDG_SAMPLE)
    expect(results).toHaveLength(3)
    expect(results[0]).toEqual({
      title: '[1706.03762v4] Attention Is All You Need - arXiv.org',
      url: 'https://arxiv.org/abs/1706.03762v4',
      snippet:
        'Our model achieves 28.4 BLEU on the WMT 2014 English-to-German translation task, improving over the existing best results, including ensembles by over 2 BLEU.',
    })
    expect(results[1]!.title).toBe('Attention Is All You Need - Indian Institute of Technology Madras')
    expect(results[1]!.snippet).toContain('recurrent & convolutional')
    expect(results[2]!.url).toBe('https://paperswithcode.com/sota/machine-translation-on-wmt2014-english-german')
  })

  it('decodes uddg links and rejects internal ones', () => {
    expect(decodeDuckDuckGoUrl('//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.org%2Fa%3Fb%3D1&amp;rut=x')).toBe('https://example.org/a?b=1')
    expect(decodeDuckDuckGoUrl('https://duckduckgo.com/settings')).toBeNull()
  })

  it('detects the captcha / rate-limit page', () => {
    expect(isDuckDuckGoBlocked(202, '')).toBe(true)
    expect(isDuckDuckGoBlocked(200, '<div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div>')).toBe(true)
    expect(isDuckDuckGoBlocked(200, DDG_SAMPLE)).toBe(false)
  })

  it('reports why a provider cannot be used', () => {
    const cfg = { apiKey: '', timeoutMs: 1000, maxClaims: 5, cacheDir: '.' }
    expect(unavailableReason({ ...cfg, provider: 'none' })).toMatch(/disabled/)
    expect(unavailableReason({ ...cfg, provider: 'brave' })).toMatch(/WEB_SEARCH_API_KEY/)
    expect(unavailableReason({ ...cfg, provider: 'duckduckgo' })).toBeNull()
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
      { check: 'internal', claimIds: ['C1'], verdict: 'supported', severity: 'info', title: '', detail: '', sources: [] },
      { check: 'data', claimIds: ['C4'], verdict: 'unsupported', severity: 'minor', title: '', detail: '', sources: [] },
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
    expect(quoteAddressesClaim(claimText, 'This page lists WMT 2014 English->French (newstest2014) as a benchmark', 'supported')).toBe(false)
    expect(quoteAddressesClaim(claimText, 'The Transformer (big) obtains 41.8 BLEU on WMT 2014 English-French.', 'supported')).toBe(true)
    expect(quoteAddressesClaim(claimText, 'The big Transformer obtains 41.0 BLEU on WMT 2014 English-French.', 'contradicted')).toBe(true)
  })
  it('requires shared terms', () => {
    expect(quoteAddressesClaim('LSTMs are state of the art in sequence modeling', 'Cookies are used on this website for analytics', 'supported')).toBe(false)
  })
})
