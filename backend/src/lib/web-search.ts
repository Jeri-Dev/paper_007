// Búsqueda web con Tavily (único proveedor, CONTRACT v2.8) y descarga de páginas como texto,
// con caché en disco para no repetir consultas (ni gastar créditos) entre ejecuciones.

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { config, env, envInt } from '../config.js'
import { decodeEntities, htmlTitle, htmlToText } from './html-text.js'
import { readPdf } from './pdf.js'

export type SearchResult = {
  title: string
  url: string
  /** Fragmento de Tavily (`content`): el texto de la página más relacionado con la consulta. */
  snippet: string
  /** Relevancia que da Tavily (0..1), si viene. */
  score: number | null
  /** Texto completo limpio de la página (`raw_content`), solo si se pidió; recortado. */
  rawContent?: string | null
}

export type SearchOptions = {
  maxResults?: number
  /** `basic` cuesta 1 crédito, `advanced` 2: por defecto `basic`. */
  searchDepth?: 'basic' | 'advanced'
  /** Pide `raw_content` en texto plano (no cuesta créditos extra, pero tarda más). */
  includeRawContent?: boolean
  signal?: AbortSignal
}

/** Lo que usan las verificaciones: una función de búsqueda (en pruebas, un Tavily falso). */
export type WebSearcher = (query: string, opts?: SearchOptions) => Promise<SearchResult[]>

export type WebPage = { url: string; title: string | null; text: string; contentType: string }

export type WebSearchConfig = {
  apiKey: string
  timeoutMs: number
  maxClaims: number
  cacheDir: string
  /** Para pruebas: sustituye a `fetch` global. */
  fetch?: typeof fetch
}

export class WebSearchError extends Error {
  constructor(
    message: string,
    readonly kind: 'rate-limited' | 'auth' | 'http' | 'network' | 'config',
  ) {
    super(message)
  }
}

export const TAVILY_SEARCH_URL = 'https://api.tavily.com/search'
/** Agente identificable (no se suplanta a un navegador). */
const USER_AGENT = 'Mozilla/5.0 (compatible; Paper007/1.0; local scientific-review tool)'
const MAX_HTML_BYTES = 2 * 1024 * 1024
const MAX_PDF_BYTES = 5 * 1024 * 1024
/** `raw_content` puede ser un artículo entero: se guarda recortado (caché y memoria). */
const MAX_RAW_CONTENT_CHARS = 20_000
/** Tavily rechaza consultas muy largas: se recortan. */
const MAX_QUERY_CHARS = 380

/** Motivo exacto (CONTRACT v2.8) cuando falta la clave de Tavily. */
export const TAVILY_KEY_MISSING = 'Set TAVILY_API_KEY in backend/.env to enable web lookups'

/** Clave de Tavily: TAVILY_API_KEY, o la antigua WEB_SEARCH_API_KEY como respaldo. */
export function tavilyKey(): string {
  return env('TAVILY_API_KEY') || env('WEB_SEARCH_API_KEY')
}

export function webSearchConfig(): WebSearchConfig {
  return {
    apiKey: tavilyKey(),
    timeoutMs: envInt('HTTP_TIMEOUT_MS', 20_000),
    maxClaims: envInt('WEB_SEARCH_MAX_CLAIMS', 5),
    // = config.cacheDir/web
    cacheDir: join(config.dataDir, 'cache', 'web'),
  }
}

/** Motivo (en inglés) por el que no se puede buscar con esta configuración, o null. */
export function unavailableReason(cfg: Pick<WebSearchConfig, 'apiKey'>): string | null {
  return cfg.apiKey ? null : TAVILY_KEY_MISSING
}

/** Buscador con la configuración dada (con caché). */
export function createWebSearcher(cfg: WebSearchConfig): WebSearcher {
  return (query, opts) => searchWeb(query, cfg, opts)
}

export async function searchWeb(query: string, cfg: WebSearchConfig, opts: SearchOptions = {}): Promise<SearchResult[]> {
  if (!cfg.apiKey) throw new WebSearchError(TAVILY_KEY_MISSING, 'config')
  const body = tavilyRequestBody(query, opts)
  const key = hash(`tavily|${JSON.stringify(body)}`)
  const cached = await readCache<SearchResult[]>(cfg.cacheDir, 'search', key)
  if (cached) return cached

  const results = await searchTavily(body, cfg, opts.signal)
  await writeCache(cfg.cacheDir, 'search', key, results)
  return results
}

/** Cuerpo de POST /search (docs.tavily.com, verificado dic. 2026). */
export function tavilyRequestBody(query: string, opts: Omit<SearchOptions, 'signal'> = {}): Record<string, unknown> {
  return {
    query: query.replace(/\s+/g, ' ').trim().slice(0, MAX_QUERY_CHARS),
    topic: 'general',
    search_depth: opts.searchDepth ?? 'basic',
    max_results: Math.min(20, Math.max(1, opts.maxResults ?? 6)),
    include_answer: false,
    include_raw_content: opts.includeRawContent ? 'text' : false,
    include_images: false,
  }
}

async function searchTavily(body: Record<string, unknown>, cfg: WebSearchConfig, signal?: AbortSignal): Promise<SearchResult[]> {
  const res = await request(TAVILY_SEARCH_URL, cfg.timeoutMs, signal, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify(body),
  }, cfg.fetch)
  // Códigos de la API (docs.tavily.com, verificado dic. 2026): 401 clave, 429 límite de peticiones,
  // 432 límite del plan o de la clave, 433 límite PayGo, 434 capacidad Flex agotada.
  if (res.status === 401) throw new WebSearchError('Tavily rejected the API key (401): check TAVILY_API_KEY in backend/.env', 'auth')
  if ([429, 432, 433, 434].includes(res.status)) {
    throw new WebSearchError(`Tavily usage limit reached (${res.status}): ${await errorDetail(res)}`, 'rate-limited')
  }
  if (!res.ok) throw new WebSearchError(`Tavily answered ${res.status}: ${await errorDetail(res)}`, 'http')
  let data: unknown
  try {
    data = await res.json()
  } catch {
    throw new WebSearchError('Tavily returned an invalid JSON response', 'http')
  }
  return parseTavilyResponse(data)
}

/** Resultados de la respuesta de Tavily (`results[]` con title/url/content/score/raw_content); tolera campos ausentes. */
export function parseTavilyResponse(data: unknown): SearchResult[] {
  const results = (data as { results?: unknown } | null)?.results
  if (!Array.isArray(results)) return []
  const out: SearchResult[] = []
  for (const item of results) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    const url = typeof r.url === 'string' ? r.url.trim() : ''
    if (!/^https?:\/\//i.test(url) || out.some((x) => x.url === url)) continue
    // En vivo (dic. 2026) el texto llega a veces con entidades HTML ("Computer Science &gt; ...").
    const raw = typeof r.raw_content === 'string' ? decodeEntities(r.raw_content).trim() : ''
    out.push({
      title: typeof r.title === 'string' ? decodeEntities(r.title).replace(/\s+/g, ' ').trim() : '',
      url,
      snippet: typeof r.content === 'string' ? decodeEntities(r.content).trim() : '',
      score: typeof r.score === 'number' && Number.isFinite(r.score) ? r.score : null,
      ...(raw ? { rawContent: raw.slice(0, MAX_RAW_CONTENT_CHARS) } : {}),
    })
  }
  return out
}

/** Mensaje de error de Tavily (`{ detail: { error } }`) o el principio del cuerpo. */
async function errorDetail(res: Response): Promise<string> {
  const text = await res.text().catch(() => '')
  try {
    const json = JSON.parse(text) as { detail?: { error?: string } | string; error?: string }
    const detail = typeof json.detail === 'string' ? json.detail : json.detail?.error ?? json.error
    if (detail) return detail.slice(0, 200)
  } catch {
    // No es JSON.
  }
  return text.slice(0, 200) || res.statusText || 'no details'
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
  }, cfg.fetch)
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

async function request(
  url: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  init: RequestInit = {},
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs)
  try {
    return await fetchImpl(url, { ...init, redirect: 'follow', signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
  } catch (error) {
    if (signal?.aborted) throw error
    const reason = timeout.aborted ? `timed out after ${Math.round(timeoutMs / 1000)} s` : (error as Error).message
    throw new WebSearchError(`request to ${new URL(url).hostname} failed: ${reason}`, 'network')
  }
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
