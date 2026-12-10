// Verificación 4: búsqueda web (Tavily, CONTRACT v2.8). Para las afirmaciones principales que las verificaciones
// anteriores no resolvieron, busca fuentes independientes (excluyendo el propio artículo) y pide al modelo un
// veredicto con una cita literal que se valida contra el texto descargado.

import * as z from 'zod'
import { claimNumbers } from '../../lib/data-match.js'
import { completeJson } from '../../lib/llm.js'
import { extractNumbers, numbersMatch } from '../../lib/numbers.js'
import { normalizeForMatch } from '../../lib/references.js'
import {
  createWebSearcher,
  fetchPage,
  unavailableReason,
  webSearchConfig,
  WebSearchError,
  type SearchResult,
  type WebPage,
  type WebSearcher,
} from '../../lib/web-search.js'
import { buildWebJudgePrompt, buildWebQueryPrompt, WEB_JUDGE_SYSTEM_PROMPT, WEB_QUERY_SYSTEM_PROMPT } from '../../prompts/web.js'
import type { Claim } from '../claims.js'
import type { Check, CheckContext, CheckResult, NewFinding, SourceLocation, WebArtifacts } from './types.js'

const WEB_TYPES = new Set<Claim['type']>(['result', 'comparison', 'conclusion', 'background'])
/** Páginas descargadas por afirmación (además de los fragmentos del buscador). */
const PAGES_PER_CLAIM = 3
/** Texto por fuente que ve el modelo (el modelo local tiene poco contexto). */
const SOURCE_CHARS = 1_400
const MIN_QUOTE_CHARS = 20

const PROVIDER = 'tavily'

/** Dependencias externas de la verificación (en pruebas: Tavily, páginas y modelo falsos). */
export type WebCheckOptions = {
  search?: WebSearcher
  getPage?: (url: string, signal: AbortSignal) => Promise<WebPage | null>
  complete?: typeof completeJson
  maxClaims?: number
}

export const runWebCheck: Check<WebArtifacts> = (ctx) => webCheck(ctx)

export function createWebCheck(options: WebCheckOptions): Check<WebArtifacts> {
  return (ctx) => webCheck(ctx, options)
}

async function webCheck(ctx: CheckContext, options: WebCheckOptions = {}): Promise<CheckResult<WebArtifacts>> {
  const cfg = webSearchConfig()
  let search = options.search
  if (!search) {
    const unavailable = unavailableReason(cfg)
    if (unavailable) return { status: 'skipped', reason: unavailable, findings: [] }
    search = createWebSearcher(cfg)
  }
  const getPage = options.getPage ?? ((url: string, signal: AbortSignal) => fetchPage(url, cfg, signal))
  const complete = options.complete ?? completeJson

  const claims = selectClaims(ctx.claims, ctx.priorFindings, options.maxClaims ?? cfg.maxClaims)
  if (claims.length === 0) {
    return { status: 'skipped', reason: 'No main claims left without supporting or contradicting evidence', findings: [], artifacts: { provider: PROVIDER, queries: [] } }
  }

  ctx.progress({ message: `Writing search queries for ${claims.length} claims` })
  const queries = await buildQueries(ctx, claims, complete)
  const identity = paperIdentity(ctx)
  const artifacts: WebArtifacts = { provider: PROVIDER, queries: [] }
  const findings: NewFinding[] = []
  const errors: string[] = []
  let okSearches = 0

  for (const [i, claim] of claims.entries()) {
    ctx.signal.throwIfAborted()
    ctx.progress({ message: `Searching the web for ${i + 1} of ${claims.length} claims`, done: i, total: claims.length })
    const query = queries.get(claim.id) ?? keyTerms(claim.statement)
    let results: SearchResult[]
    try {
      // raw_content no cuesta créditos extra y evita descargar páginas que bloquean a los robots.
      results = await search(query, { maxResults: 8, includeRawContent: true, signal: ctx.signal })
    } catch (error) {
      if (ctx.signal.aborted) throw error
      const message = (error as Error).message
      errors.push(message)
      console.warn(`[${ctx.paperId}] web: búsqueda fallida para ${claim.id}: ${message}`)
      artifacts.queries.push({ claimId: claim.id, query, results: [] })
      // Con límite de uso o clave rechazada, las siguientes consultas también fallarían.
      if (error instanceof WebSearchError && (error.kind === 'rate-limited' || error.kind === 'auth' || error.kind === 'config')) break
      continue
    }
    okSearches++
    artifacts.queries.push({ claimId: claim.id, query, results: results.map(({ title, url, snippet }) => ({ title, url, snippet })) })

    const independent = results.filter((r) => !isSelfResult(r, identity))
    const sources = await gatherSources(independent, claim, getPage, ctx.signal)
    const finding = await judgeClaim(claim, sources, complete, ctx.signal)
    if (finding) findings.push(finding)
  }
  ctx.progress({ done: claims.length, total: claims.length })

  if (errors.length > 0 && okSearches === 0) {
    return { status: 'failed', reason: errors[0], findings, artifacts }
  }
  console.log(`[${ctx.paperId}] web (${PROVIDER}): ${artifacts.queries.length} búsqueda(s), ${findings.length} hallazgo(s), ${errors.length} error(es)`)
  return { status: 'completed', findings, artifacts }
}

// --- Selección y consultas ---

/** Afirmaciones principales sin hallazgo de apoyo o contradicción en las verificaciones anteriores. */
export function selectClaims(claims: Claim[], prior: NewFinding[], max: number): Claim[] {
  const settled = new Set(prior.filter((f) => f.verdict === 'verified' || f.verdict === 'contradicted').flatMap((f) => f.claimIds))
  return claims.filter((c) => c.importance === 'main' && WEB_TYPES.has(c.type) && !settled.has(c.id)).slice(0, Math.max(0, max))
}

const STOPWORDS = new Set(
  `a an the and or but of in on at to for from by with without into than then that this these those is are was were be been being has have had
  do does did not no we our us they their it its as such can could may might will would should also both either more most less very much many
  which who whom whose what when where while there here over under between among about after before during using used use based show shows
  shown showed find found results result suggest suggests indicate indicates paper study work approach method proposed propose new compared`.split(/\s+/),
)

/** Consulta determinista: términos clave de la afirmación (nombres propios y siglas primero, en orden). */
export function keyTerms(statement: string, max = 8): string {
  const words = statement
    .replace(/[“”"()[\]{},;:]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[^\w%]+|[^\w%]+$/g, ''))
    .filter((w) => w.length > 1 && !STOPWORDS.has(w.toLowerCase()))
  const unique = words.filter((w, i) => words.findIndex((x) => x.toLowerCase() === w.toLowerCase()) === i)
  const score = (w: string) => (/[A-Z]/.test(w.slice(1)) || /^[A-Z]{2,}/.test(w) ? 3 : /^[A-Z]/.test(w) ? 2 : /\d/.test(w) ? 1 : w.length >= 6 ? 1 : 0)
  const chosen = new Set(
    unique
      .map((w, i) => ({ w, i, s: score(w) }))
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .slice(0, max)
      .map((x) => x.i),
  )
  return unique.filter((_, i) => chosen.has(i)).join(' ')
}

const querySchema = z.object({
  queries: z.array(z.object({ index: z.number().int(), query: z.string() })).max(20),
})

/** Una sola llamada al modelo para todas las consultas; si falla, términos clave. */
async function buildQueries(ctx: CheckContext, claims: Claim[], complete: typeof completeJson): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  try {
    const { $schema: _ignored, ...schema } = z.toJSONSchema(querySchema.extend({ queries: querySchema.shape.queries.max(claims.length) }))
    const raw = await complete({
      messages: [
        { role: 'system', content: WEB_QUERY_SYSTEM_PROMPT },
        { role: 'user', content: buildWebQueryPrompt({ title: ctx.pdf.title, claims: claims.map((c, i) => ({ index: i + 1, statement: c.statement })) }) },
      ],
      schema,
      signal: ctx.signal,
    })
    for (const q of querySchema.parse(JSON.parse(raw)).queries) {
      const claim = claims[q.index - 1]
      const query = q.query.replace(/["']/g, '').replace(/\s+/g, ' ').trim()
      const words = query.split(' ').length
      if (claim && words >= 2 && words <= 16 && !out.has(claim.id)) out.set(claim.id, query)
    }
  } catch (error) {
    if (ctx.signal.aborted) throw error
    console.warn(`[${ctx.paperId}] web: consultas del modelo no disponibles (${(error as Error).message}); se usan términos clave`)
  }
  return out
}

// --- El propio artículo no es evidencia independiente ---

export type PaperIdentity = { titleTokens: string[]; arxivIds: string[]; dois: string[]; quotes: string[] }

const titleTokens = (text: string) =>
  normalizeForMatch(text)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t))

export function paperIdentity(ctx: Pick<CheckContext, 'pdf' | 'claims'>): PaperIdentity {
  const first = ctx.pdf.pages.slice(0, 2).map((p) => p.text).join('\n')
  const arxivIds = [...new Set([...first.matchAll(/arxiv(?:\.org\/(?:abs|pdf)\/|:\s*)(\d{4}\.\d{4,5})/gi)].map((m) => m[1]!))]
  const page1 = ctx.pdf.pages[0]?.text ?? ''
  const dois = [...new Set([...page1.matchAll(/\b(10\.\d{4,9}\/[^\s"<>]+)/g)].map((m) => m[1]!.replace(/[.,;)]+$/, '').toLowerCase()))]
  let title = ctx.pdf.title && !/^(?:microsoft word|untitled|document)\b/i.test(ctx.pdf.title) ? ctx.pdf.title : null
  if (!title) {
    // Sin metadatos: la primera línea "de título" de la primera página.
    title = page1.split('\n').find((l) => l.split(/\s+/).length >= 3 && l.length <= 200 && !/arxiv|copyright|permission|preprint|journal/i.test(l)) ?? null
  }
  const quotes = ctx.claims.map((c) => normalizeForMatch(c.quote)).filter((q) => q.length >= 40)
  return { titleTokens: title ? titleTokens(title) : [], arxivIds, dois, quotes }
}

/** ¿El resultado es el propio artículo (misma id de arXiv/DOI o el mismo título)? */
export function isSelfResult(result: { title: string; url: string; snippet?: string }, id: PaperIdentity): boolean {
  const url = decodeURIComponent(result.url).toLowerCase()
  if (id.arxivIds.some((a) => url.includes(a))) return true
  if (id.dois.some((d) => url.includes(d))) return true
  if (id.titleTokens.length >= 3) {
    const tokens = new Set(titleTokens(result.title))
    const hits = id.titleTokens.filter((t) => tokens.has(t)).length
    if (hits / id.titleTokens.length >= 0.8) return true
  }
  const snippet = normalizeForMatch(result.snippet ?? '')
  return snippet.length > 0 && id.quotes.some((q) => snippet.includes(q))
}

// --- Evidencia ---

export type WebSource = { title: string; url: string; snippet: string; page: WebPage | null; excerpt: string }

async function gatherSources(
  results: SearchResult[],
  claim: Claim,
  getPage: (url: string, signal: AbortSignal) => Promise<WebPage | null>,
  signal: AbortSignal,
): Promise<WebSource[]> {
  const quote = normalizeForMatch(claim.quote)
  const sources: WebSource[] = []
  for (const r of results.slice(0, PAGES_PER_CLAIM + 2)) {
    if (sources.length >= PAGES_PER_CLAIM) break
    const page: WebPage | null = r.rawContent
      ? { url: r.url, title: r.title || null, text: r.rawContent, contentType: 'text/plain' }
      : await getPage(r.url, signal)
    // Una copia del artículo (contiene la cita literal) tampoco es independiente.
    if (page && quote.length >= 40 && normalizeForMatch(page.text).includes(quote)) continue
    const passages = page ? relevantPassages(page.text, claim.statement, SOURCE_CHARS - r.snippet.length) : ''
    sources.push({ title: r.title || page?.title || r.url, url: r.url, snippet: r.snippet, page, excerpt: [r.snippet, passages].filter(Boolean).join('\n') })
  }
  return sources
}

/** Fragmentos de la página con más términos de la afirmación, en su orden original, hasta `budget` caracteres. */
export function relevantPassages(text: string, claim: string, budget: number): string {
  if (budget <= 0) return ''
  const terms = new Set(titleTokens(claim))
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 30 && s.length <= 600)
  const scored = sentences
    .map((s, i) => ({ s, i, score: titleTokens(s).filter((t) => terms.has(t)).length + (/\d/.test(s) && /\d/.test(claim) ? 0.5 : 0) }))
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score || a.i - b.i)
  const chosen: typeof scored = []
  let used = 0
  for (const x of scored) {
    if (used + x.s.length > budget) continue
    chosen.push(x)
    used += x.s.length + 1
  }
  return chosen
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s)
    .join(' … ')
}

/** ¿La cita está literalmente (salvo espacios/tipografía) en el texto de la fuente? */
export function quoteInSource(quote: string, source: Pick<WebSource, 'snippet' | 'page' | 'excerpt'>): boolean {
  const q = normalizeForMatch(quote).replace(/^["'“]+|["'”]+$/g, '').replace(/\s*(?:…|\.\.\.)\s*$/, '')
  if (q.length < MIN_QUOTE_CHARS) return false
  return [source.snippet, source.excerpt, source.page?.text ?? ''].some((t) => normalizeForMatch(t).includes(q))
}

/**
 * ¿La cita habla de lo mismo que la afirmación? Comparte ≥2 términos y, si la afirmación tiene
 * números, para "supported" la cita debe contener alguno (con su redondeo) y para "contradicted", algún número.
 * Evita que el modelo local apoye "41.8 BLEU" con una página que solo nombra el benchmark.
 */
export function quoteAddressesClaim(claim: string, quote: string, verdict: 'verified' | 'contradicted'): boolean {
  const claimTerms = new Set(titleTokens(claim))
  const overlap = new Set(titleTokens(quote).filter((t) => claimTerms.has(t))).size
  if (overlap < 2) return false
  const numbers = claimNumbers(claim).filter((n) => !n.threshold)
  if (numbers.length === 0) return true
  const quoted = extractNumbers(quote).filter((n) => !n.likelyYear)
  if (verdict === 'contradicted') return quoted.length > 0
  return numbers.some((n) => quoted.some((q) => numbersMatch(n, q.value)))
}

const judgeSchema = z.object({
  verdict: z.enum(['supported', 'contradicted', 'unverifiable']),
  source: z.number().int(),
  quote: z.string(),
  explanation: z.string(),
})
const { $schema: _judgeIgnored, ...judgeJsonSchema } = z.toJSONSchema(judgeSchema)

function claimSource(claim: Claim): SourceLocation {
  const source: SourceLocation = { type: 'paper', page: claim.page, section: claim.section }
  if (typeof claim.line === 'number') source.line = claim.line
  if (claim.quoteMatch === 'exact') source.quote = claim.quote
  return source
}

/** Vocabulario del modelo ("supported"/"contradicted"/"unverifiable") → veredicto de CONTRACT v2.1. */
const JUDGE_VERDICTS = { supported: 'verified', contradicted: 'contradicted' } as const

async function judgeClaim(claim: Claim, sources: WebSource[], complete: typeof completeJson, signal: AbortSignal): Promise<NewFinding | null> {
  const noEvidence = (detail: string): NewFinding => ({
    check: 'web',
    claimIds: [claim.id],
    verdict: 'cannot_assess',
    severity: 'info',
    title: 'No independent web evidence found',
    detail,
    sources: [...sources.slice(0, 3).map((s): SourceLocation => ({ type: 'web', url: s.url, title: s.title })), claimSource(claim)],
  })
  const usable = sources.filter((s) => s.excerpt.trim())
  if (usable.length === 0) return noEvidence('The web search returned no independent sources (results that are the paper itself are excluded).')

  let judged: z.infer<typeof judgeSchema>
  try {
    const raw = await complete({
      messages: [
        { role: 'system', content: WEB_JUDGE_SYSTEM_PROMPT },
        {
          role: 'user',
          content: buildWebJudgePrompt({
            claim: claim.statement,
            sources: usable.map((s, i) => ({ index: i + 1, title: s.title, url: s.url, text: s.excerpt.slice(0, SOURCE_CHARS) })),
          }),
        },
      ],
      schema: judgeJsonSchema,
      signal,
    })
    judged = judgeSchema.parse(JSON.parse(raw))
  } catch (error) {
    if (signal.aborted) throw error
    console.warn(`[web] juicio fallido para ${claim.id}: ${(error as Error).message}`)
    return noEvidence('Independent sources were found, but they could not be assessed automatically.')
  }

  if (judged.verdict === 'unverifiable') return noEvidence(`The sources found do not address the claim. ${judged.explanation}`.trim())

  // Solo hay veredicto con evidencia positiva: una cita literal de la fuente que trata la afirmación.
  const verdict = JUDGE_VERDICTS[judged.verdict]
  const proposed = verdict === 'verified' ? 'supporting' : 'contradicting'
  // La cita debe estar en la fuente elegida (o, si el modelo se equivocó de número, en otra).
  const chosen = usable[judged.source - 1]
  const source = chosen && quoteInSource(judged.quote, chosen) ? chosen : usable.find((s) => quoteInSource(judged.quote, s))
  if (!source) {
    return noEvidence(`A ${proposed} verdict was proposed but its quote could not be found verbatim in the sources, so it was discarded.`)
  }
  if (!quoteAddressesClaim(claim.statement, judged.quote, verdict)) {
    return noEvidence(`A ${proposed} verdict was proposed, but the quoted passage does not state the claim's key terms or numbers, so it was discarded.`)
  }

  const supported = verdict === 'verified'
  return {
    check: 'web',
    claimIds: [claim.id],
    verdict,
    severity: supported ? 'info' : 'major',
    title: supported ? 'Independent web source supports the claim' : 'Web source contradicts the claim',
    detail: `${judged.explanation.trim()} (Source: ${source.title})`,
    sources: [{ type: 'web', url: source.url, title: source.title, quote: judged.quote.trim() }, claimSource(claim)],
  }
}
