// Etapa "references" del flujo v4 (CONTRACT v4.1 paso 5): solo las entradas de la bibliografía citadas por
// las afirmaciones principales, y solo por la URL que da el propio artículo (DOI → https://doi.org/<doi>,
// arXiv → https://arxiv.org/abs/<id>, si no la URL de la entrada). Sin búsqueda web ni por título: una
// entrada sin URL/DOI/arXiv queda como `no_url`.
// Descarga directa (HTML → texto, PDF hasta unos MB); si falla o la página está bloqueada y hay
// TAVILY_API_KEY, Tavily Extract. Después, un juez comprueba lo que la afirmación atribuye a ese trabajo
// (cita literal validada; contradicción solo si se confirma con una segunda pregunta).

import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { config } from '../../config.js'
import { htmlTitle, htmlToText } from '../../lib/html-text.js'
import { createLlmAsker, type LlmAsker } from '../../lib/llm-ask.js'
import { readPdf } from '../../lib/pdf.js'
import { termSet } from '../../lib/text-similarity.js'
import { buildConfirmContradictionUserPrompt, CONFIRM_CONTRADICTION_SYSTEM_PROMPT } from '../../prompts/references.js'
import { buildVerifyReferenceUserPrompt, VERIFY_REFERENCE_SYSTEM_PROMPT } from '../../prompts/verify.js'
import type { BibliographyEntry } from '../bibliography.js'
import { reviewAttribution } from '../checks/references.js'
import type { Verdict } from '../checks/types.js'
import type { CheckReferenceUrls, ReferenceJudgement } from '../review-dossier/interfaces.js'
import type { MainClaim, ReferenceLookupV4 } from '../review-dossier/types.js'
import { referenceCitation, referenceKey } from './citations.js'
import { httpTimeoutMs, tavilyApiKey, verifyLlmMaxCalls } from './settings.js'

export const TAVILY_EXTRACT_URL = 'https://api.tavily.com/extract'
/** Agente identificable (no se suplanta a un navegador). */
const USER_AGENT = 'Mozilla/5.0 (compatible; Paper007/1.0; local scientific-review tool)'
const MAX_HTML_BYTES = 3 * 1024 * 1024
const MAX_PDF_BYTES = 8 * 1024 * 1024
/** Texto guardado por referencia (caché y memoria). */
const MAX_TEXT_CHARS = 200_000
/** Texto mínimo para considerar que se leyó algo más que una página de aviso. */
const MIN_TEXT_CHARS = 200
const MAX_EXCERPT_CHARS = 6000
const DEFAULT_MAX_FETCHES = 25

/** Páginas de verificación / bloqueo (Cloudflare, captcha, "enable JavaScript"...). */
const BLOCKED =
  /\b(?:captcha|verify you are (?:a )?human|are you a robot|access denied|unusual traffic|enable javascript|javascript is (?:disabled|required)|just a moment|checking your browser|request unsuccessful|cookies? (?:are )?(?:disabled|required))\b/i

export type ReferenceText = { url: string; finalUrl: string; title: string | null; text: string; via: 'direct' | 'tavily-extract' }

export type FetchOutcome = { ok: true; page: ReferenceText } | { ok: false; reason: string }

export type ReferenceDeps = {
  /** Para pruebas: sustituye a `fetch` (descarga directa y Tavily). */
  fetch?: typeof fetch
  /** Clave de Tavily (por defecto TAVILY_API_KEY); vacía = sin respaldo. */
  tavilyKey?: string
  timeoutMs?: number
  /** Carpeta de caché (por defecto config.cacheDir/refs); null = sin caché. */
  cacheDir?: string | null
  /** Para pruebas: sustituye al modelo. */
  ask?: LlmAsker
  /** Tope de llamadas al juez (por defecto VERIFY_LLM_MAX_CALLS o 20; 0 = sin juicio). */
  maxLlmCalls?: number
  /** Tope de URLs descargadas por artículo. */
  maxFetches?: number
}

// --- URL de una entrada ---

/** Quita la puntuación final de un identificador; ")" y "]" solo si no cierran un paréntesis del propio identificador. */
function trimTrailing(id: string): string {
  let s = id
  for (;;) {
    const last = s.at(-1)
    if (last && '.,;:>}'.includes(last)) s = s.slice(0, -1)
    else if (last === ')' && (s.match(/\(/g) ?? []).length < (s.match(/\)/g) ?? []).length) s = s.slice(0, -1)
    else if (last === ']' && (s.match(/\[/g) ?? []).length < (s.match(/\]/g) ?? []).length) s = s.slice(0, -1)
    else return s
  }
}

export function cleanDoi(doi: string): string {
  return trimTrailing(
    doi
      .trim()
      .replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i, '')
      .replace(/^doi:\s*/i, ''),
  )
}

export function cleanArxivId(id: string): string {
  return id
    .trim()
    .replace(/^(?:https?:\/\/)?arxiv\.org\/(?:abs|pdf)\//i, '')
    .replace(/^arxiv:\s*/i, '')
    .replace(/\.pdf$/i, '')
    .replace(/[.,;:)\]}>]+$/, '')
    .trim()
}

/** URL a consultar según la bibliografía: DOI → doi.org, arXiv → arxiv.org/abs, si no la URL de la entrada; null si no hay. */
export function referenceUrl(entry: Pick<BibliographyEntry, 'doi' | 'arxivId' | 'url'>): string | null {
  if (entry.doi?.trim()) {
    const doi = cleanDoi(entry.doi)
    if (/^10\.\d{4,}\//.test(doi)) return `https://doi.org/${doi.split('/').map(encodeURIComponent).join('/')}`
  }
  if (entry.arxivId?.trim()) {
    const id = cleanArxivId(entry.arxivId)
    if (id) return `https://arxiv.org/abs/${id}`
  }
  const url = entry.url ? trimTrailing(entry.url.trim()) : ''
  return url && /^https?:\/\/[^\s]+$/i.test(url) ? url : null
}

// --- Descarga ---

function hash(text: string): string {
  return createHash('sha1').update(text).digest('hex')
}

async function readCached(dir: string | null, url: string): Promise<ReferenceText | null> {
  if (!dir) return null
  try {
    return JSON.parse(await readFile(join(dir, `${hash(url)}.json`), 'utf8')) as ReferenceText
  } catch {
    return null
  }
}

async function writeCached(dir: string | null, page: ReferenceText): Promise<void> {
  if (!dir) return
  try {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, `${hash(page.url)}.json`), JSON.stringify(page), 'utf8')
  } catch (error) {
    console.warn(`[referencias] no se pudo escribir la caché: ${(error as Error).message}`)
  }
}

async function request(fetchImpl: typeof fetch, url: string, init: RequestInit, timeoutMs: number, signal: AbortSignal): Promise<Response> {
  const timeout = AbortSignal.timeout(timeoutMs)
  try {
    return await fetchImpl(url, { ...init, redirect: 'follow', signal: AbortSignal.any([signal, timeout]) })
  } catch (error) {
    if (signal.aborted) throw error
    throw new Error(timeout.aborted ? `timed out after ${Math.round(timeoutMs / 1000)} s` : (error as Error).message)
  }
}

/** Lee el cuerpo hasta `max` bytes: si se pasa, recorta (`truncate`) o devuelve null. */
async function readLimited(res: Response, max: number, truncate: boolean): Promise<Uint8Array | null> {
  if (!res.body) {
    const all = new Uint8Array(await res.arrayBuffer())
    return all.byteLength > max ? (truncate ? all.subarray(0, max) : null) : all
  }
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

function tidy(text: string): string {
  return text.replace(/\r/g, '').replace(/[^\S\n]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_TEXT_CHARS)
}

/** Descarga directa: HTML → texto, PDF (hasta MAX_PDF_BYTES) → texto, texto plano tal cual. */
export async function fetchDirect(url: string, deps: { fetch: typeof fetch; timeoutMs: number }, signal: AbortSignal): Promise<FetchOutcome> {
  let res: Response
  try {
    res = await request(deps.fetch, url, { headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml,application/pdf;q=0.9,text/plain;q=0.8,*/*;q=0.5' } }, deps.timeoutMs, signal)
  } catch (error) {
    if (signal.aborted) throw error
    return { ok: false, reason: `direct fetch failed: ${(error as Error).message}` }
  }
  if (!res.ok) return { ok: false, reason: `direct fetch answered HTTP ${res.status}` }
  const finalUrl = res.url || url
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
  let pathname = ''
  try {
    pathname = new URL(finalUrl).pathname
  } catch {
    // URL rara: solo cuenta el tipo de contenido.
  }
  try {
    if (contentType.includes('application/pdf') || /\.pdf$/i.test(pathname)) {
      const declared = Number(res.headers.get('content-length') ?? 0)
      if (declared > MAX_PDF_BYTES) return { ok: false, reason: `PDF larger than ${MAX_PDF_BYTES / 1024 / 1024} MB` }
      const bytes = await readLimited(res, MAX_PDF_BYTES, false)
      if (!bytes) return { ok: false, reason: `PDF larger than ${MAX_PDF_BYTES / 1024 / 1024} MB` }
      const pdf = await readPdf(bytes)
      const text = tidy(pdf.pages.map((p) => p.text).join('\n\n'))
      if (text.length < MIN_TEXT_CHARS) return { ok: false, reason: 'the PDF has no extractable text' }
      return { ok: true, page: { url, finalUrl, title: pdf.title, text, via: 'direct' } }
    }
    if (contentType && !/html|text\/plain|xml/.test(contentType)) return { ok: false, reason: `unsupported content type ${contentType.split(';')[0]}` }
    const bytes = await readLimited(res, MAX_HTML_BYTES, true)
    const raw = new TextDecoder('utf-8').decode(bytes ?? new Uint8Array())
    const plain = contentType.includes('text/plain')
    const text = tidy(plain ? raw : htmlToText(raw))
    if (text.length < MIN_TEXT_CHARS) return { ok: false, reason: 'the page has almost no text (probably rendered by JavaScript or blocked)' }
    if (text.length < 4000 && BLOCKED.test(text)) return { ok: false, reason: 'the site returned a verification/blocking page' }
    return { ok: true, page: { url, finalUrl, title: plain ? null : htmlTitle(raw), text, via: 'direct' } }
  } catch (error) {
    if (signal.aborted) throw error
    return { ok: false, reason: `could not read the response: ${(error as Error).message}` }
  }
}

/** Cuerpo de POST /extract (docs.tavily.com, verificado con Context7, dic. 2026): urls, extract_depth, format, timeout (1–60 s). */
export function tavilyExtractBody(url: string, timeoutMs: number): Record<string, unknown> {
  return { urls: [url], extract_depth: 'basic', format: 'text', timeout: Math.min(60, Math.max(1, Math.round(timeoutMs / 1000))) }
}

/** Respuesta: { results: [{ url, raw_content }], failed_results: [{ url, error }], response_time }. */
export function parseTavilyExtract(data: unknown, url: string): FetchOutcome {
  const d = (data ?? {}) as { results?: unknown; failed_results?: unknown }
  const results = Array.isArray(d.results) ? (d.results as Record<string, unknown>[]) : []
  const hit = results.find((r) => r && typeof r.raw_content === 'string' && (r.url === url || results.length === 1))
  if (hit) {
    const text = tidy(String(hit.raw_content))
    if (text.length >= MIN_TEXT_CHARS) return { ok: true, page: { url, finalUrl: typeof hit.url === 'string' ? hit.url : url, title: null, text, via: 'tavily-extract' } }
    return { ok: false, reason: 'Tavily Extract returned almost no text' }
  }
  const failed = Array.isArray(d.failed_results) ? (d.failed_results as Record<string, unknown>[]) : []
  const error = failed.find((f) => f && typeof f.error === 'string')?.error
  return { ok: false, reason: `Tavily Extract could not read it${error ? ` (${String(error).slice(0, 160)})` : ''}` }
}

export async function fetchTavilyExtract(url: string, deps: { fetch: typeof fetch; timeoutMs: number; key: string }, signal: AbortSignal): Promise<FetchOutcome> {
  let res: Response
  try {
    res = await request(
      deps.fetch,
      TAVILY_EXTRACT_URL,
      { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${deps.key}` }, body: JSON.stringify(tavilyExtractBody(url, deps.timeoutMs)) },
      // La extracción puede tardar hasta su propio `timeout`; se deja margen.
      deps.timeoutMs + 10_000,
      signal,
    )
  } catch (error) {
    if (signal.aborted) throw error
    return { ok: false, reason: `Tavily Extract request failed: ${(error as Error).message}` }
  }
  if (res.status === 401) return { ok: false, reason: 'Tavily rejected the API key (401)' }
  if ([429, 432, 433, 434].includes(res.status)) return { ok: false, reason: `Tavily usage limit reached (${res.status})` }
  if (!res.ok) return { ok: false, reason: `Tavily Extract answered HTTP ${res.status}` }
  try {
    return parseTavilyExtract(await res.json(), url)
  } catch {
    return { ok: false, reason: 'Tavily Extract returned invalid JSON' }
  }
}

/** Texto de la referencia: caché → descarga directa → Tavily Extract (solo con clave). */
export async function fetchReferenceText(url: string, deps: ReferenceDeps, signal: AbortSignal): Promise<FetchOutcome> {
  const cacheDir = deps.cacheDir === undefined ? join(config.cacheDir, 'refs') : deps.cacheDir
  const cached = await readCached(cacheDir, url)
  if (cached) return { ok: true, page: cached }
  const fetchImpl = deps.fetch ?? fetch
  const timeoutMs = deps.timeoutMs ?? httpTimeoutMs()
  const direct = await fetchDirect(url, { fetch: fetchImpl, timeoutMs }, signal)
  if (direct.ok) {
    await writeCached(cacheDir, direct.page)
    return direct
  }
  const key = deps.tavilyKey ?? tavilyApiKey()
  if (!key) return direct
  console.log(`[referencias] ${url}: ${direct.reason}; se intenta Tavily Extract`)
  const extracted = await fetchTavilyExtract(url, { fetch: fetchImpl, timeoutMs, key }, signal)
  if (extracted.ok) {
    await writeCached(cacheDir, extracted.page)
    return extracted
  }
  return { ok: false, reason: `${direct.reason}; ${extracted.reason}` }
}

// --- Fragmentos pertinentes del texto descargado ---

/**
 * Fragmentos del texto del trabajo citado más relacionados con la afirmación (ventanas de 3 frases),
 * siempre con el principio del texto (título y resumen suelen estar ahí), hasta MAX_EXCERPT_CHARS.
 */
export function selectExcerpts(text: string, claimText: string, max = MAX_EXCERPT_CHARS): string {
  if (text.length <= max) return text
  const head = text.slice(0, 1200)
  const sentences = text
    .slice(1200)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
  const terms = termSet(claimText)
  const windows: { start: number; text: string; score: number }[] = []
  for (let i = 0; i < sentences.length; i += 2) {
    const w = sentences.slice(i, i + 3).join(' ')
    const wt = termSet(w)
    let score = 0
    for (const t of terms) if (wt.has(t)) score++
    if (score > 0) windows.push({ start: i, text: w, score })
  }
  windows.sort((a, b) => b.score - a.score || a.start - b.start)
  const chosen: typeof windows = []
  let size = head.length
  for (const w of windows) {
    if (size + w.text.length + 5 > max) continue
    chosen.push(w)
    size += w.text.length + 5
  }
  chosen.sort((a, b) => a.start - b.start)
  return [head, ...chosen.map((w) => w.text)].join('\n[...]\n')
}

// --- Verificación ---

const attributionSchema = z.object({
  explanation: z.string(),
  verdict: z.enum(['supported', 'unsupported', 'unverifiable']),
  quote: z.string(),
})

const confirmSchema = z.object({ explanation: z.string(), contradicts: z.boolean() })

function sentence(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t) return ''
  return /[.!?]$/.test(t) ? t : `${t}.`
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

export const checkReferenceUrls: CheckReferenceUrls = (input) => createCheckReferenceUrls()(input)

export function createCheckReferenceUrls(deps: ReferenceDeps = {}): CheckReferenceUrls {
  return async (input) => {
    const { paperId, claims, bibliography, signal, progress } = input
    const byId = new Map(bibliography.map((e) => [e.id, e]))
    // Entradas citadas por las afirmaciones principales (en orden de primera cita).
    const cited = new Map<string, MainClaim[]>()
    for (const claim of claims) {
      for (const entryId of claim.citedReferences ?? []) {
        if (!byId.has(entryId)) continue
        const list = cited.get(entryId) ?? []
        if (!list.includes(claim)) list.push(claim)
        cited.set(entryId, list)
      }
    }
    const lookups: ReferenceLookupV4[] = []
    const judgements: ReferenceJudgement[] = []
    if (cited.size === 0) {
      progress({ message: 'No main claim cites a reference', done: 0, total: 0 })
      return { lookups, judgements }
    }
    const maxCalls = deps.maxLlmCalls ?? verifyLlmMaxCalls()
    const ask = maxCalls > 0 ? (deps.ask ?? createLlmAsker({ label: 'verify-references' }).ask) : null
    const maxFetches = deps.maxFetches ?? DEFAULT_MAX_FETCHES
    let calls = 0
    let fetches = 0
    const total = cited.size
    let done = 0
    for (const [entryId, entryClaims] of cited) {
      signal.throwIfAborted()
      const entry = byId.get(entryId)!
      const key = referenceKey(entry)
      const claimIds = entryClaims.map((c) => c.id)
      progress({ message: `Checking reference ${done + 1} of ${total} (${key})`, done, total })
      done++
      const url = referenceUrl(entry)
      if (!url) {
        lookups.push({ entryId, key: entry.key, url: null, status: 'no_url', claimIds, note: 'The bibliography entry gives no URL, DOI or arXiv id.' })
        continue
      }
      if (fetches >= maxFetches) {
        lookups.push({ entryId, key: entry.key, url, status: 'failed', claimIds, note: `Not fetched: limit of ${maxFetches} reference URLs per paper reached.` })
        continue
      }
      fetches++
      const outcome = await fetchReferenceText(url, deps, signal)
      if (!outcome.ok) {
        console.warn(`[${paperId}] referencia ${key} (${url}): ${outcome.reason}`)
        lookups.push({ entryId, key: entry.key, url, status: 'failed', claimIds, note: outcome.reason })
        continue
      }
      const page = outcome.page
      lookups.push({ entryId, key: entry.key, url, status: 'fetched', claimIds, ...(page.via === 'tavily-extract' ? { note: 'Text obtained with Tavily Extract (the direct fetch failed).' } : {}) })
      if (!ask) continue
      for (const claim of entryClaims) {
        if (calls >= maxCalls) break
        signal.throwIfAborted()
        const claimText = `${claim.quote} ${claim.statement}`
        const excerpts = selectExcerpts(page.text, claimText)
        calls++
        const answer = await ask({
          system: VERIFY_REFERENCE_SYSTEM_PROMPT,
          user: buildVerifyReferenceUserPrompt({ sentence: claim.quote, key, title: page.title ?? entry.title, url, excerpts }),
          schema: attributionSchema,
          signal,
        })
        if (!answer) continue
        let { verdict, quote, explanation } = reviewAttribution(answer, excerpts, claimText)
        // "contradicted" es una acusación: se confirma con una pregunta más simple sobre la cita validada.
        if (verdict === 'contradicted' && quote) {
          let confirmed = false
          if (calls < maxCalls) {
            calls++
            const check = await ask({
              system: CONFIRM_CONTRADICTION_SYSTEM_PROMPT,
              user: buildConfirmContradictionUserPrompt({ sentence: claim.quote, key, passage: quote }),
              schema: confirmSchema,
              signal,
            })
            confirmed = check?.contradicts === true
          }
          if (!confirmed) {
            verdict = 'cannot_assess'
            quote = null
            explanation = `Not confirmed as a contradiction on a second check. ${explanation}`
          }
        }
        judgements.push({ claimId: claim.id, entryId, verdict, rationale: rationaleFor(verdict, key, url, quote, explanation), citations: [referenceCitation(paperId, entry, url, quote)] })
      }
    }
    progress({ message: 'Reference check finished', done: total, total })
    const counts = lookups.reduce<Record<string, number>>((acc, l) => ({ ...acc, [l.status]: (acc[l.status] ?? 0) + 1 }), {})
    console.log(`[${paperId}] referencias (URL): ${JSON.stringify(counts)}, ${judgements.length} juicio(s), ${calls} llamada(s) al modelo`)
    return { lookups, judgements }
  }
}

function rationaleFor(verdict: Verdict, key: string, url: string, quote: string | null, explanation: string): string {
  const q = quote ? `: "${clip(quote, 160)}"` : ''
  if (verdict === 'verified') return `The cited work ${key} states what the claim attributes to it${q}.`
  if (verdict === 'contradicted') return `The cited work ${key} states the opposite of what the claim attributes to it${q}. ${sentence(explanation)}`.trim()
  return `The text of ${key} fetched from ${url} does not establish what the claim attributes to it. ${sentence(explanation)}`.trim()
}
