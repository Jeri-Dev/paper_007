// Clientes de las APIs académicas (Crossref, arXiv, OpenAlex, Semantic Scholar) con caché en disco,
// una cola por servidor (peticiones secuenciales con pausa) y reintentos ante 429/503.
// Nunca se inventa nada: si la API no devuelve un campo, queda en null.

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { config, env, envInt } from '../config.js'

export type ScholarlySource = 'crossref' | 'arxiv' | 'openalex' | 'semantic_scholar'

export type ScholarlyRecord = {
  source: ScholarlySource
  title: string | null
  year: number | null
  authors: string[]
  venue: string | null
  doi: string | null
  url: string | null
  abstract: string | null
}

/** Fallo de red, tiempo agotado o servidor saturado: no significa "no existe". */
export class ScholarlyError extends Error {}

type CachedResponse = { url: string; status: number; body: string; fetchedAt: string }

export type ScholarlyClientOptions = {
  cacheDir?: string
  fetch?: typeof fetch
  timeoutMs?: number
  /** Pausa mínima entre peticiones al mismo servidor (ms). */
  minDelayMs?: Record<string, number>
  maxRetries?: number
  /** Espera base de los reintentos (se duplica en cada intento). */
  backoffMs?: number
}

const DEFAULT_DELAYS: Record<string, number> = {
  'api.crossref.org': 200,
  'api.openalex.org': 150,
  // arXiv pide 3 s entre peticiones.
  'export.arxiv.org': 3100,
  'api.semanticscholar.org': 1100,
}

/** Tras agotar los reintentos por 429 se deja de consultar ese servidor durante un rato. */
const HOST_COOLDOWN_MS = 3 * 60_000
const MAX_RETRY_AFTER_MS = 15_000

export function createScholarlyClient(options: ScholarlyClientOptions = {}) {
  const cacheDir = options.cacheDir ?? path.join(config.dataDir, 'cache', 'scholarly')
  const doFetch = options.fetch ?? fetch
  const timeoutMs = options.timeoutMs ?? envInt('HTTP_TIMEOUT_MS', 20_000)
  const maxRetries = options.maxRetries ?? 3
  const backoffMs = options.backoffMs ?? 2000
  const s2Key = env('SEMANTIC_SCHOLAR_API_KEY')
  const openAlexKey = env('OPENALEX_API_KEY')
  const mailto = env('SCHOLARLY_MAILTO')
  const delays: Record<string, number> = { ...DEFAULT_DELAYS, ...(s2Key ? { 'api.semanticscholar.org': 300 } : {}), ...options.minDelayMs }
  const userAgent = `paper-007/0.1${mailto ? ` (mailto:${mailto})` : ''}`

  const hosts = new Map<string, { chain: Promise<unknown>; last: number; blockedUntil: number; failures: number }>()
  let cacheReady: Promise<unknown> | null = null

  const cacheFile = (url: string) => path.join(cacheDir, `${createHash('sha1').update(url).digest('hex')}.json`)

  async function readCache(url: string): Promise<CachedResponse | null> {
    try {
      const cached = JSON.parse(await readFile(cacheFile(url), 'utf8')) as CachedResponse
      return cached.url === url ? cached : null
    } catch {
      return null
    }
  }

  async function writeCache(entry: CachedResponse) {
    try {
      cacheReady ??= mkdir(cacheDir, { recursive: true })
      await cacheReady
      await writeFile(cacheFile(entry.url), JSON.stringify(entry))
    } catch (error) {
      console.warn(`[scholarly] no se pudo guardar la caché: ${error instanceof Error ? error.message : error}`)
    }
  }

  /** Ejecuta `task` en la cola del servidor respetando la pausa mínima. */
  function enqueue<T>(host: string, task: () => Promise<T>): Promise<T> {
    const state = hosts.get(host) ?? { chain: Promise.resolve(), last: 0, blockedUntil: 0, failures: 0 }
    hosts.set(host, state)
    const run = state.chain.then(async () => {
      const wait = state.last + (delays[host] ?? 500) - Date.now()
      if (wait > 0) await sleep(wait)
      try {
        return await task()
      } finally {
        state.last = Date.now()
      }
    })
    state.chain = run.catch(() => undefined)
    return run
  }

  /**
   * GET con caché. Devuelve `{ status, body }` para 2xx y 404/400/410 (respuestas definitivas, se guardan);
   * lanza ScholarlyError ante fallos de red, 5xx o 429 persistentes (no se guardan).
   * `cacheKey` permite excluir de la clave parámetros como la API key.
   */
  async function get(url: string, opts: { signal?: AbortSignal; headers?: Record<string, string>; cacheKey?: string } = {}) {
    const key = opts.cacheKey ?? url
    const cached = await readCache(key)
    if (cached) return { status: cached.status, body: cached.body }

    const host = new URL(url).host
    const state = hosts.get(host)
    if (state && state.blockedUntil > Date.now()) throw new ScholarlyError(`${host} is unavailable or rate limiting requests`)

    return enqueue(host, async () => {
      const st = hosts.get(host)!
      if (st.blockedUntil > Date.now()) throw new ScholarlyError(`${host} is unavailable or rate limiting requests`)
      let lastError = ''
      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        opts.signal?.throwIfAborted()
        let res: Response
        try {
          const timeout = AbortSignal.timeout(timeoutMs)
          res = await doFetch(url, {
            headers: { 'User-Agent': userAgent, Accept: 'application/json', ...opts.headers },
            signal: opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout,
          })
        } catch (error) {
          if (opts.signal?.aborted) throw error
          lastError = error instanceof Error ? error.message : String(error)
          if (attempt < maxRetries) await sleep(backoffMs * 2 ** attempt)
          continue
        }

        if (res.ok || res.status === 404 || res.status === 400 || res.status === 410) {
          const body = await res.text()
          await writeCache({ url: key, status: res.status, body, fetchedAt: new Date().toISOString() })
          st.failures = 0
          return { status: res.status, body }
        }

        lastError = `HTTP ${res.status}`
        if (res.status === 429 && attempt === 0) console.warn(`[scholarly] ${host} respondió 429 (retry-after: ${res.headers.get('retry-after') ?? '-'})`)
        await res.body?.cancel().catch(() => undefined)
        const retryable = res.status === 429 || res.status >= 500
        if (!retryable) break
        if (attempt < maxRetries) {
          const retryAfter = Number(res.headers.get('retry-after')) * 1000
          const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter, MAX_RETRY_AFTER_MS) : backoffMs * 2 ** attempt
          await sleep(wait)
        } else if (res.status === 429) {
          st.blockedUntil = Date.now() + HOST_COOLDOWN_MS
          console.warn(`[scholarly] ${host} limita las peticiones (429): se pausa ${HOST_COOLDOWN_MS / 60_000} min`)
        }
      }
      // Dos fallos definitivos seguidos (sin red, servidor caído): se deja de insistir un rato.
      if (++st.failures >= 2 && st.blockedUntil <= Date.now()) {
        st.blockedUntil = Date.now() + HOST_COOLDOWN_MS
        console.warn(`[scholarly] ${host} no responde (${lastError}): se pausa ${HOST_COOLDOWN_MS / 60_000} min`)
      }
      throw new ScholarlyError(`${host}: ${lastError}`)
    })
  }

  async function getJson<T>(url: string, opts: Parameters<typeof get>[1] = {}): Promise<T | null> {
    const { status, body } = await get(url, opts)
    if (status < 200 || status >= 300) return null
    try {
      return JSON.parse(body) as T
    } catch {
      throw new ScholarlyError(`${new URL(url).host}: invalid JSON response`)
    }
  }

  // --- Crossref ---

  async function crossrefByDoi(doi: string, signal?: AbortSignal): Promise<ScholarlyRecord | null> {
    const data = await getJson<{ message?: CrossrefWork }>(`https://api.crossref.org/works/${encodeDoi(doi)}`, { signal })
    return data?.message ? parseCrossrefWork(data.message) : null
  }

  async function crossrefSearch(query: string, signal?: AbortSignal): Promise<ScholarlyRecord[]> {
    const params = new URLSearchParams({
      'query.bibliographic': query.slice(0, 300),
      rows: '5',
      select: 'DOI,title,author,issued,published-print,published-online,container-title,URL,abstract',
    })
    const data = await getJson<{ message?: { items?: CrossrefWork[] } }>(`https://api.crossref.org/works?${params}`, { signal })
    return (data?.message?.items ?? []).map(parseCrossrefWork)
  }

  // --- OpenAlex ---

  function openAlexUrl(pathAndQuery: string) {
    const sep = pathAndQuery.includes('?') ? '&' : '?'
    const url = `https://api.openalex.org/${pathAndQuery}`
    return { url: openAlexKey ? `${url}${sep}api_key=${encodeURIComponent(openAlexKey)}` : url, cacheKey: url }
  }

  async function openAlexByDoi(doi: string, signal?: AbortSignal): Promise<ScholarlyRecord | null> {
    const { url, cacheKey } = openAlexUrl(`works/doi:${encodeDoi(doi)}`)
    const data = await getJson<OpenAlexWork>(url, { signal, cacheKey })
    return data?.id ? parseOpenAlexWork(data) : null
  }

  async function openAlexSearch(query: string, signal?: AbortSignal): Promise<ScholarlyRecord[]> {
    const params = new URLSearchParams({ search: query.slice(0, 300), 'per-page': '5' })
    const { url, cacheKey } = openAlexUrl(`works?${params}`)
    const data = await getJson<{ results?: OpenAlexWork[] }>(url, { signal, cacheKey })
    return (data?.results ?? []).map(parseOpenAlexWork)
  }

  // --- arXiv ---

  async function arxivById(id: string, signal?: AbortSignal): Promise<ScholarlyRecord | null> {
    const url = `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`
    const { status, body } = await get(url, { signal, headers: { Accept: 'application/atom+xml' } })
    if (status !== 200) return null
    return parseArxivAtom(body)[0] ?? null
  }

  /** Búsqueda por título en arXiv (gratuita; útil para preprints y artículos de congresos sin DOI). */
  async function arxivSearch(title: string, signal?: AbortSignal): Promise<ScholarlyRecord[]> {
    const phrase = title.replace(/[^\p{L}\p{N}\s-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!phrase) return []
    const params = new URLSearchParams({ search_query: `ti:"${phrase}"`, max_results: '5' })
    const { status, body } = await get(`https://export.arxiv.org/api/query?${params}`, { signal, headers: { Accept: 'application/atom+xml' } })
    return status === 200 ? parseArxivAtom(body) : []
  }

  // --- Semantic Scholar ---

  const S2_FIELDS = 'title,year,authors,venue,abstract,externalIds,url'

  function s2Headers(): Record<string, string> {
    return s2Key ? { 'x-api-key': s2Key } : {}
  }

  async function semanticScholarSearch(query: string, signal?: AbortSignal): Promise<ScholarlyRecord[]> {
    const params = new URLSearchParams({ query: query.slice(0, 300), limit: '5', fields: S2_FIELDS })
    const data = await getJson<{ data?: SemanticScholarPaper[] }>(`https://api.semanticscholar.org/graph/v1/paper/search?${params}`, {
      signal,
      headers: s2Headers(),
    })
    return (data?.data ?? []).map(parseSemanticScholarPaper)
  }

  async function semanticScholarById(id: string, signal?: AbortSignal): Promise<ScholarlyRecord | null> {
    const url = `https://api.semanticscholar.org/graph/v1/paper/${encodeURIComponent(id)}?fields=${S2_FIELDS}`
    const data = await getJson<SemanticScholarPaper>(url, { signal, headers: s2Headers() })
    return data?.title ? parseSemanticScholarPaper(data) : null
  }

  return {
    get,
    crossrefByDoi,
    crossrefSearch,
    openAlexByDoi,
    openAlexSearch,
    arxivById,
    arxivSearch,
    semanticScholarSearch,
    /** `id` como lo espera la API: "DOI:10.1/x", "arXiv:1706.03762". */
    semanticScholarById,
  }
}

export type ScholarlyClient = ReturnType<typeof createScholarlyClient>

let defaultClient: ScholarlyClient | null = null

/** Cliente compartido por todo el proceso (la cola por servidor y el bloqueo por 429 son globales). */
export function scholarlyClient(): ScholarlyClient {
  defaultClient ??= createScholarlyClient()
  return defaultClient
}

// --- Conversión de respuestas ---

type CrossrefWork = {
  DOI?: string
  title?: string[]
  author?: { given?: string; family?: string; name?: string }[]
  issued?: { 'date-parts'?: (number | null)[][] }
  'published-print'?: { 'date-parts'?: (number | null)[][] }
  'published-online'?: { 'date-parts'?: (number | null)[][] }
  'container-title'?: string[]
  URL?: string
  abstract?: string
}

export function parseCrossrefWork(w: CrossrefWork): ScholarlyRecord {
  const year = [w.issued, w['published-print'], w['published-online']]
    .map((d) => d?.['date-parts']?.[0]?.[0])
    .find((y): y is number => typeof y === 'number')
  return {
    source: 'crossref',
    title: cleanText(w.title?.[0]),
    year: year ?? null,
    authors: (w.author ?? []).map((a) => cleanText(a.name ?? [a.given, a.family].filter(Boolean).join(' '))).filter(isString),
    venue: cleanText(w['container-title']?.[0]),
    doi: w.DOI ?? null,
    url: w.URL ?? (w.DOI ? `https://doi.org/${w.DOI}` : null),
    abstract: cleanText(stripTags(w.abstract ?? '')),
  }
}

type OpenAlexWork = {
  id?: string
  doi?: string | null
  title?: string | null
  display_name?: string | null
  publication_year?: number | null
  authorships?: { author?: { display_name?: string | null } }[]
  primary_location?: { source?: { display_name?: string | null } | null; landing_page_url?: string | null } | null
  abstract_inverted_index?: Record<string, number[]> | null
}

export function parseOpenAlexWork(w: OpenAlexWork): ScholarlyRecord {
  const doi = w.doi ? w.doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, '') : null
  return {
    source: 'openalex',
    title: cleanText(w.display_name ?? w.title),
    year: w.publication_year ?? null,
    authors: (w.authorships ?? []).map((a) => cleanText(a.author?.display_name)).filter(isString),
    venue: cleanText(w.primary_location?.source?.display_name),
    doi,
    url: w.doi ?? w.primary_location?.landing_page_url ?? w.id ?? null,
    abstract: w.abstract_inverted_index ? cleanText(invertedIndexToText(w.abstract_inverted_index)) : null,
  }
}

/** OpenAlex guarda el resumen como índice invertido {palabra: [posiciones]}. */
export function invertedIndexToText(index: Record<string, number[]>): string {
  const words: string[] = []
  for (const [word, positions] of Object.entries(index)) {
    for (const pos of positions) words[pos] = word
  }
  return words.filter((w) => w !== undefined).join(' ')
}

/** Atom de la API de arXiv, con expresiones regulares (el formato es estable y sencillo). */
export function parseArxivAtom(xml: string): ScholarlyRecord[] {
  const records: ScholarlyRecord[] = []
  for (const [, entry] of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const id = tag(entry!, 'id')
    // Un id inexistente devuelve una entrada "Error" con id .../api/errors#...
    if (!id || /\/api\/errors/.test(id)) continue
    const published = tag(entry!, 'published')
    const absId = id.replace(/^https?:\/\/arxiv\.org\/abs\//, '').replace(/v\d+$/, '')
    const doiTag = tag(entry!, 'arxiv:doi')
    records.push({
      source: 'arxiv',
      title: cleanText(tag(entry!, 'title')),
      year: published ? Number(published.slice(0, 4)) || null : null,
      authors: [...entry!.matchAll(/<author>\s*<name>([\s\S]*?)<\/name>/g)].map((m) => cleanText(decodeXml(m[1]!))).filter(isString),
      venue: cleanText(tag(entry!, 'arxiv:journal_ref')) ?? 'arXiv',
      doi: doiTag ? cleanText(doiTag) : null,
      url: `https://arxiv.org/abs/${absId}`,
      abstract: cleanText(tag(entry!, 'summary')),
    })
  }
  return records
}

type SemanticScholarPaper = {
  paperId?: string
  title?: string | null
  year?: number | null
  authors?: { name?: string | null }[]
  venue?: string | null
  abstract?: string | null
  externalIds?: { DOI?: string; ArXiv?: string } | null
  url?: string | null
}

export function parseSemanticScholarPaper(p: SemanticScholarPaper): ScholarlyRecord {
  return {
    source: 'semantic_scholar',
    title: cleanText(p.title),
    year: p.year ?? null,
    authors: (p.authors ?? []).map((a) => cleanText(a.name)).filter(isString),
    venue: cleanText(p.venue),
    doi: p.externalIds?.DOI ?? null,
    url: p.url ?? null,
    abstract: cleanText(p.abstract),
  }
}

// --- Utilidades ---

function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`))
  return m ? decodeXml(m[1]!) : null
}

function decodeXml(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

function stripTags(text: string): string {
  return decodeXml(text.replace(/<[^>]+>/g, ' '))
}

function cleanText(text: string | null | undefined): string | null {
  const t = text?.replace(/\s+/g, ' ').trim()
  return t ? t : null
}

function isString(x: string | null): x is string {
  return x !== null
}

function encodeDoi(doi: string): string {
  return doi.split('/').map(encodeURIComponent).join('/')
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
