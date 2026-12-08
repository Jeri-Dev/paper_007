// Búsqueda web (DuckDuckGo HTML sin clave, Brave o Tavily con clave) y descarga de páginas como texto,
// con caché en disco para no repetir consultas entre ejecuciones.

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { config, env, envInt } from '../config.js'
import { htmlTitle, htmlToText, stripTags } from './html-text.js'
import { readPdf } from './pdf.js'

export type SearchProvider = 'duckduckgo' | 'brave' | 'tavily' | 'none'

export type SearchResult = { title: string; url: string; snippet: string }

export type WebPage = { url: string; title: string | null; text: string; contentType: string }

export type WebSearchConfig = { provider: SearchProvider; apiKey: string; timeoutMs: number; maxClaims: number; cacheDir: string }

export class WebSearchError extends Error {
  constructor(
    message: string,
    readonly kind: 'rate-limited' | 'http' | 'network' | 'config',
  ) {
    super(message)
  }
}

/** Agente identificable (no se suplanta a un navegador). */
const USER_AGENT = 'Mozilla/5.0 (compatible; Paper007/1.0; local scientific-review tool)'
const MAX_HTML_BYTES = 2 * 1024 * 1024
const MAX_PDF_BYTES = 5 * 1024 * 1024
/** Pausa mínima entre consultas a DuckDuckGo: más rápido provoca el captcha. */
const DDG_INTERVAL_MS = 2_000

export function webSearchConfig(): WebSearchConfig {
  const raw = env('WEB_SEARCH_PROVIDER', 'duckduckgo').toLowerCase()
  const provider: SearchProvider = raw === 'brave' || raw === 'tavily' || raw === 'none' ? raw : 'duckduckgo'
  if (!['duckduckgo', 'brave', 'tavily', 'none'].includes(raw)) console.warn(`[web] WEB_SEARCH_PROVIDER=${raw} no reconocido; se usa duckduckgo`)
  return {
    provider,
    apiKey: env('WEB_SEARCH_API_KEY'),
    timeoutMs: envInt('HTTP_TIMEOUT_MS', 20_000),
    maxClaims: envInt('WEB_SEARCH_MAX_CLAIMS', 5),
    cacheDir: join(config.dataDir, 'cache', 'web'),
  }
}

/** Motivo (en inglés) por el que no se puede buscar con esta configuración, o null. */
export function unavailableReason(cfg: WebSearchConfig): string | null {
  if (cfg.provider === 'none') return 'Web search is disabled (WEB_SEARCH_PROVIDER=none)'
  if ((cfg.provider === 'brave' || cfg.provider === 'tavily') && !cfg.apiKey) {
    return `WEB_SEARCH_API_KEY is required for the ${cfg.provider} search provider`
  }
  return null
}

export async function searchWeb(
  query: string,
  cfg: WebSearchConfig,
  opts: { maxResults?: number; signal?: AbortSignal } = {},
): Promise<SearchResult[]> {
  const maxResults = opts.maxResults ?? 6
  const key = hash(`${cfg.provider}|${maxResults}|${query}`)
  const cached = await readCache<SearchResult[]>(cfg.cacheDir, 'search', key)
  if (cached) return cached

  let results: SearchResult[]
  if (cfg.provider === 'brave') results = await searchBrave(query, cfg, maxResults, opts.signal)
  else if (cfg.provider === 'tavily') results = await searchTavily(query, cfg, maxResults, opts.signal)
  else if (cfg.provider === 'duckduckgo') results = await searchDuckDuckGo(query, cfg, maxResults, opts.signal)
  else throw new WebSearchError('web search is disabled', 'config')

  await writeCache(cfg.cacheDir, 'search', key, results)
  return results
}

// --- DuckDuckGo (HTML, sin clave) ---

let lastDdgRequest = 0

async function searchDuckDuckGo(query: string, cfg: WebSearchConfig, maxResults: number, signal?: AbortSignal): Promise<SearchResult[]> {
  const wait = lastDdgRequest + DDG_INTERVAL_MS - Date.now()
  if (wait > 0) await sleep(wait, signal)
  lastDdgRequest = Date.now()

  const res = await request('https://html.duckduckgo.com/html/', cfg.timeoutMs, signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': USER_AGENT, Accept: 'text/html' },
    body: new URLSearchParams({ q: query, kl: 'wt-wt' }).toString(),
  })
  const html = await res.text()
  if (isDuckDuckGoBlocked(res.status, html)) {
    throw new WebSearchError('DuckDuckGo is rate-limiting automated searches (captcha); try again later or set WEB_SEARCH_PROVIDER=brave/tavily', 'rate-limited')
  }
  if (!res.ok) throw new WebSearchError(`DuckDuckGo answered ${res.status}`, 'http')
  return parseDuckDuckGoHtml(html).slice(0, maxResults)
}

/** Captcha/"anomaly" de DuckDuckGo (suele llegar con estado 202 o 403). */
export function isDuckDuckGoBlocked(status: number, html: string): boolean {
  if (status === 202 || status === 403 || status === 429) return true
  return /anomaly-modal|challenge-form|bots use DuckDuckGo|unusual (?:traffic|activity)/i.test(html)
}

/** Resultados orgánicos de la página HTML de DuckDuckGo (sin anuncios). */
export function parseDuckDuckGoHtml(html: string): SearchResult[] {
  const results: SearchResult[] = []
  const starts = [...html.matchAll(/<div[^>]+class="([^"]*\bresult\b[^"]*)"/gi)]
  for (const [i, start] of starts.entries()) {
    const block = html.slice(start.index, starts[i + 1]?.index ?? html.length)
    if (/\bresult--ad\b/.test(start[1]!)) continue
    const link = /<a[^>]+class="[^"]*\bresult__a\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(block)
      ?? /<a[^>]+href="([^"]+)"[^>]*class="[^"]*\bresult__a\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i.exec(block)
    if (!link) continue
    const url = decodeDuckDuckGoUrl(link[1]!)
    if (!url || /duckduckgo\.com\/y\.js/.test(url)) continue
    const title = stripTags(link[2]!.replace(/<span[^>]*class="[^"]*result__type[^"]*"[^>]*>[\s\S]*?<\/span>/i, ''))
    const snippetMatch = /<(?:a|div|td)[^>]+class="[^"]*\bresult__snippet\b[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/i.exec(block)
    const snippet = snippetMatch ? stripTags(snippetMatch[1]!) : ''
    if (results.some((r) => r.url === url)) continue
    results.push({ title, url, snippet })
  }
  return results
}

/** Enlaces de redirección "//duckduckgo.com/l/?uddg=<url>&rut=..." → URL real. */
export function decodeDuckDuckGoUrl(href: string): string | null {
  const decoded = href.replace(/&amp;/g, '&')
  try {
    const u = new URL(decoded, 'https://duckduckgo.com')
    const target = u.searchParams.get('uddg')
    if (target) return target
    if (u.hostname.endsWith('duckduckgo.com')) return null
    return u.toString()
  } catch {
    return null
  }
}

// --- Brave Search API ---

async function searchBrave(query: string, cfg: WebSearchConfig, maxResults: number, signal?: AbortSignal): Promise<SearchResult[]> {
  const url = `https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: query, count: String(maxResults), extra_snippets: 'true' })}`
  const res = await request(url, cfg.timeoutMs, signal, { headers: { Accept: 'application/json', 'X-Subscription-Token': cfg.apiKey } })
  if (res.status === 429) throw new WebSearchError('Brave Search rate limit exceeded', 'rate-limited')
  if (!res.ok) throw new WebSearchError(`Brave Search answered ${res.status}: ${(await res.text()).slice(0, 200)}`, 'http')
  const data = (await res.json()) as { web?: { results?: { title?: string; url?: string; description?: string; extra_snippets?: string[] }[] } }
  return (data.web?.results ?? [])
    .filter((r) => r.url)
    .map((r) => ({
      title: stripTags(r.title ?? ''),
      url: r.url!,
      snippet: stripTags([r.description ?? '', ...(r.extra_snippets ?? [])].join(' … ')),
    }))
}

// --- Tavily ---

async function searchTavily(query: string, cfg: WebSearchConfig, maxResults: number, signal?: AbortSignal): Promise<SearchResult[]> {
  const res = await request('https://api.tavily.com/search', cfg.timeoutMs, signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({ query, max_results: maxResults, search_depth: 'basic', include_answer: false }),
  })
  if (res.status === 429 || res.status === 432 || res.status === 433) throw new WebSearchError(`Tavily limit exceeded (${res.status})`, 'rate-limited')
  if (!res.ok) throw new WebSearchError(`Tavily answered ${res.status}: ${(await res.text()).slice(0, 200)}`, 'http')
  const data = (await res.json()) as { results?: { title?: string; url?: string; content?: string }[] }
  return (data.results ?? []).filter((r) => r.url).map((r) => ({ title: r.title ?? '', url: r.url!, snippet: (r.content ?? '').trim() }))
}

// --- Páginas ---

/** Descarga una página y devuelve su texto (HTML o PDF pequeño). null si no es legible o es demasiado grande. */
export async function fetchPage(url: string, cfg: WebSearchConfig, signal?: AbortSignal): Promise<WebPage | null> {
  const key = hash(`page|${url}`)
  const cached = await readCache<WebPage | { failed: true }>(cfg.cacheDir, 'pages', key)
  if (cached) return 'failed' in cached ? null : cached

  try {
    const page = await downloadPage(url, cfg, signal)
    // Solo se guarda en caché lo definitivo (página leída o formato no legible), no los fallos de red.
    await writeCache(cfg.cacheDir, 'pages', key, page ?? { failed: true })
    return page
  } catch (error) {
    if (signal?.aborted) throw error
    console.warn(`[web] no se pudo descargar ${url}: ${(error as Error).message}`)
    return null
  }
}

async function downloadPage(url: string, cfg: WebSearchConfig, signal?: AbortSignal): Promise<WebPage | null> {
  if (!/^https?:\/\//i.test(url)) return null
  const res = await request(url, cfg.timeoutMs, signal, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5' },
  })
  if (!res.ok) {
    // Errores transitorios: sin caché, para reintentar en otra ejecución.
    if (res.status >= 500 || res.status === 429) throw new WebSearchError(`${new URL(url).hostname} answered ${res.status}`, 'http')
    return null
  }
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
  const isPdfType = contentType.includes('application/pdf') || /\.pdf(?:$|[?#])/i.test(new URL(res.url || url).pathname)
  const declared = Number(res.headers.get('content-length') ?? 0)
  if (isPdfType) {
    if (declared > MAX_PDF_BYTES) return null
    const bytes = await readLimited(res, MAX_PDF_BYTES, false)
    if (!bytes) return null
    const pdf = await readPdf(bytes)
    return { url, title: pdf.title, text: pdf.pages.map((p) => p.text).join('\n'), contentType: 'application/pdf' }
  }
  if (contentType && !/html|text\/plain|xml/.test(contentType)) return null
  const bytes = await readLimited(res, MAX_HTML_BYTES, true)
  if (!bytes) return null
  const html = new TextDecoder('utf-8').decode(bytes)
  if (contentType.includes('text/plain')) return { url, title: null, text: html, contentType }
  return { url, title: htmlTitle(html), text: htmlToText(html), contentType: contentType || 'text/html' }
}

/** Lee el cuerpo hasta `max` bytes: si se pasa, recorta (`truncate`) o devuelve null. */
async function readLimited(res: Response, max: number, truncate: boolean): Promise<Uint8Array | null> {
  if (!res.body) return new Uint8Array(await res.arrayBuffer())
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => {})
      if (!truncate) return null
      break
    }
  }
  const out = new Uint8Array(Math.min(size, max))
  let offset = 0
  for (const c of chunks) {
    const part = c.subarray(0, Math.min(c.byteLength, out.byteLength - offset))
    out.set(part, offset)
    offset += part.byteLength
    if (offset >= out.byteLength) break
  }
  return out
}

// --- Utilidades ---

async function request(url: string, timeoutMs: number, signal: AbortSignal | undefined, init: RequestInit = {}): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs)
  try {
    return await fetch(url, { ...init, redirect: 'follow', signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  } catch (error) {
    if (signal?.aborted) throw error
    const reason = timeout.aborted ? `timed out after ${Math.round(timeoutMs / 1000)} s` : (error as Error).message
    throw new WebSearchError(`request to ${new URL(url).hostname} failed: ${reason}`, 'network')
  }
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(t)
        reject(signal.reason)
      },
      { once: true },
    )
  })
}

function hash(text: string): string {
  return createHash('sha1').update(text).digest('hex')
}

async function readCache<T>(dir: string, kind: string, key: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(join(dir, kind, `${key}.json`), 'utf8')) as T
  } catch {
    return null
  }
}

async function writeCache(dir: string, kind: string, key: string, value: unknown) {
  try {
    await mkdir(join(dir, kind), { recursive: true })
    await writeFile(join(dir, kind, `${key}.json`), JSON.stringify(value), 'utf8')
  } catch (error) {
    console.warn(`[web] no se pudo escribir la caché: ${(error as Error).message}`)
  }
}
