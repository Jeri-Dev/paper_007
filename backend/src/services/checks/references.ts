// Verificación 2: referencias bibliográficas (CONTRACT v2.8: sin APIs académicas, solo Tavily + el modelo).
// (a) Busca cada entrada en la web con Tavily (título + primer autor + año) y empareja los resultados de forma
//     determinista (título parecido, año y primer autor cuando se ven); solo si el emparejamiento es dudoso
//     pregunta al modelo cuál de los resultados es el trabajo citado. Compara año, título y primer autor.
// (b) Para las afirmaciones que citan un trabajo encontrado, pregunta al modelo si el texto encontrado en la web
//     (resumen o extracto de la página) respalda lo que se le atribuye; la cita se valida literalmente.

import * as z from 'zod'
import { firstAuthorSurnameFromRaw, stripLabel, surnameOf } from '../../lib/bibliography.js'
import { envInt } from '../../config.js'
import { createLlmAsker, verifyQuote, type LlmAsker } from '../../lib/llm-ask.js'
import { normalizeForMatch } from '../../lib/references.js'
import { intersectionSize, surnameKey, termSet, titleContained, titleInText, titleSimilarity, titlesMatch, tokenize } from '../../lib/text-similarity.js'
import { createWebSearcher, unavailableReason, WebSearchError, webSearchConfig, type SearchResult, type WebSearcher } from '../../lib/web-search.js'
import {
  ATTRIBUTION_SYSTEM_PROMPT,
  buildAttributionUserPrompt,
  buildConfirmContradictionUserPrompt,
  buildReferenceMatchUserPrompt,
  CONFIRM_CONTRADICTION_SYSTEM_PROMPT,
  REFERENCE_MATCH_SYSTEM_PROMPT,
} from '../../prompts/references.js'
import type { BibliographyEntry } from '../bibliography.js'
import type { Claim } from '../claims.js'
import type { Check, CheckContext, CheckResult, NewFinding, ReferenceLookup, ReferencesArtifacts, Severity, SourceLocation, Verdict } from './types.js'

/** Tope de llamadas al modelo para atribuciones por artículo. */
const MAX_ATTRIBUTION_LLM_CALLS = 25
/** Tope de llamadas al modelo para decidir emparejamientos dudosos por artículo. */
const MAX_MATCH_LLM_CALLS = 10
const MAX_ABSTRACT_CHARS = 1500
const MAX_ABSTRACT_PROMPT_CHARS = 2000
/** Resultados pedidos a Tavily por entrada (1 crédito por búsqueda básica, da igual cuántos). */
const RESULTS_PER_LOOKUP = 5
/** Resultados dudosos que ve el modelo y texto de cada uno. */
const MAX_MATCH_PROMPT_RESULTS = 4
const MATCH_PROMPT_TEXT_CHARS = 400
/** Parte del texto completo de la página que se mira para metadatos (al final suele estar la bibliografía). */
const HEAD_CHARS = 3000

export type ReferencesCheckOptions = {
  maxLookups?: number
  maxAttributionLlmCalls?: number
  maxMatchLlmCalls?: number
  /** Para pruebas: sustituyen al modelo y a Tavily. */
  ask?: LlmAsker
  search?: WebSearcher
}

export const runReferencesCheck: Check<ReferencesArtifacts> = (ctx) => referencesCheck(ctx)

export function createReferencesCheck(options: ReferencesCheckOptions): Check<ReferencesArtifacts> {
  return (ctx) => referencesCheck(ctx, options)
}

/** Lo que se pudo leer de la página encontrada (forma de `ReferenceLookup.matched`). */
export type WebRecord = NonNullable<ReferenceLookup['matched']>

// --- Consulta ---

/**
 * Título probable de una entrada sin título extraído: el segundo tramo entre puntos
 * ("Autores. Título. Revista, año."). Solo se usa como consulta y para emparejar de forma laxa.
 */
export function guessTitle(raw: string): string | null {
  const text = stripLabel(raw)
  // APA: "Autores (2020). Título. Revista..."
  const apa = text.match(/\((?:19|20)\d{2}[a-z]?\)\.\s+(.+?)(?<=[\p{Ll}\d)?!])\.(?:\s|$)/u)
  // Numérico: "Autores. Título. Revista..." (los puntos de las iniciales no cortan: exigen minúscula antes).
  const candidate = apa?.[1] ?? text.split(/(?<=[\p{Ll}\d)?!]{2})\.\s+/u).map((s) => s.trim())[1]
  if (!candidate || candidate.split(/\s+/).length < 3) return null
  if (/^(in|proceedings|arxiv|journal|advances|pages|vol)\b/i.test(candidate)) return null
  return candidate.replace(/[.,]$/, '')
}

/** Apellido del primer autor tal como se escribe ("Vaswani"), de los autores extraídos o del inicio de la entrada. */
export function firstSurname(entry: Pick<BibliographyEntry, 'authors' | 'raw'>): string | null {
  const surname = entry.authors[0] ? surnameOf(entry.authors[0]) : firstAuthorSurnameFromRaw(entry.raw)
  return surname && surname.length >= 2 ? surname : null
}

/** Consulta web de una entrada: título (o el adivinado) + apellido del primer autor + año; sin título, DOI/arXiv o el texto. */
export function buildReferenceQuery(entry: Pick<BibliographyEntry, 'title' | 'raw' | 'year' | 'authors' | 'doi' | 'arxivId'>): string | null {
  const title = entry.title ?? guessTitle(entry.raw)
  let parts: (string | number | null)[]
  if (title) parts = [title, firstSurname(entry), entry.year]
  else if (entry.doi) parts = [entry.doi]
  else if (entry.arxivId) parts = [`arXiv ${entry.arxivId}`]
  else parts = [stripLabel(entry.raw).slice(0, 250)]
  const query = parts
    .filter((p) => p !== null && p !== '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return query.length >= 8 ? query : null
}

// --- Lectura de los resultados ---

const SCHOLARLY_HOSTS =
  /(?:^|\.)(?:doi\.org|arxiv\.org|acm\.org|ieee\.org|springer\.com|springeropen\.com|link\.springer\.com|nature\.com|sciencedirect\.com|elsevier\.com|cell\.com|science\.org|ncbi\.nlm\.nih\.gov|pubmed\.gov|europepmc\.org|aclanthology\.org|aclweb\.org|oa\.mg|alphaxiv\.org|openreview\.net|semanticscholar\.org|wiley\.com|tandfonline\.com|sagepub\.com|jstor\.org|plos\.org|biorxiv\.org|medrxiv\.org|neurips\.cc|nips\.cc|mlr\.press|aaai\.org|oup\.com|cambridge\.org|frontiersin\.org|mdpi\.com|bmj\.com|thelancet\.com|nejm\.org|jamanetwork\.com|apa\.org|annualreviews\.org|iop\.org|aps\.org|acs\.org|rsc\.org|researchgate\.net|ssrn\.com|cvf\.com|thecvf\.com|usenix\.org|dblp\.org|scholar\.archive\.org|hal\.science|zenodo\.org)$/i

export function isScholarlyUrl(url: string): boolean {
  try {
    return SCHOLARLY_HOSTS.test(new URL(url).hostname)
  } catch {
    return false
  }
}

function hostOf(url: string | null): string {
  if (!url) return 'the web'
  try {
    return new URL(url).hostname.replace(/^www\./, '')
  } catch {
    return 'the web'
  }
}

/**
 * Título del resultado sin prefijos ("[PDF]", "[1706.03762]", "[논문 리뷰]") y sus tramos separados por
 * " | ", " - ", " — ", " · ", más el tramo anterior a " by Autor" ("Long Short-Term Memory by Sepp Hochreiter").
 */
export function resultTitleParts(title: string): string[] {
  const clean = title
    .replace(/^\s*(?:\[[^\]]{1,30}\]|\((?:pdf|html)\))\s*/i, '')
    .trim()
  const parts = clean.split(/\s+[|–—·-]\s+|\s*[|·]\s*/).map((s) => s.trim()).filter((s) => s.length > 0)
  const beforeBy = parts.map((p) => p.split(/\s+by\s+(?=\p{Lu})/u)[0]!.trim()).filter((p) => tokenize(p).length >= 2)
  return [...new Set([clean, ...parts, ...beforeBy])].filter(Boolean)
}

/** Tokens pegados: "attentionbased" (guion perdido al extraer el PDF) = "Attention-Based". */
function squash(text: string): string {
  return tokenize(text).join('')
}

/** Páginas de tema o enciclopedia (ScienceDirect Topics...): hablan del concepto, no del trabajo citado. */
function isOverviewPage(result: SearchResult): boolean {
  return /\ban overview\b/i.test(result.title) || /\/topics\//i.test(result.url)
}

/** Fragmentos que son solo la cita (BibTeX, RIS, MODS), sin texto del trabajo. */
function looksLikeCitationMetadata(text: string): boolean {
  return /@\w+\s*\{/.test(text) || (text.match(/\b(?:title|author|booktitle|journal|year|pages)\s*=\s*["{]/gi)?.length ?? 0) >= 2 || /%[0TA] /.test(text)
}

/** Texto en el que buscar metadatos: título, fragmento y el principio del texto completo. */
function resultHead(result: SearchResult): string {
  return [result.title, result.snippet, (result.rawContent ?? '').slice(0, HEAD_CHARS)].filter(Boolean).join('\n')
}

const CURRENT_YEAR = new Date().getFullYear()
const YEAR = /\b(1[89]\d{2}|20\d{2})\b/g

function plausibleYear(y: number): boolean {
  return y >= 1800 && y <= CURRENT_YEAR + 1
}

/** Año del trabajo si se puede leer con fiabilidad (fecha etiquetada, id de arXiv o un único año visible). */
export function readYear(result: SearchResult): number | null {
  const head = resultHead(result)
  const labeled = head.match(
    /\b(?:published(?: online)?|publication date|date of publication|issued|submitted on|first published|received|copyright|year)\b[^0-9\n]{0,25}(?:\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\.?,?\s+)?(1[89]\d{2}|20\d{2})\b/i,
  )
  if (labeled && plausibleYear(Number(labeled[1]))) return Number(labeled[1])
  const arxiv = result.url.match(/arxiv\.org\/(?:abs|pdf)\/(\d{2})(\d{2})\.\d{4,5}/i)
  if (arxiv) {
    const y = 2000 + Number(arxiv[1])
    if (Number(arxiv[2]) >= 1 && Number(arxiv[2]) <= 12 && plausibleYear(y)) return y
  }
  const visible = new Set([...`${result.title}\n${result.snippet}`.matchAll(YEAR)].map((m) => Number(m[1])).filter(plausibleYear))
  return visible.size === 1 ? [...visible][0]! : null
}

/** Autores si la página los etiqueta ("Authors: A, B and C"); si no, []. */
export function readAuthors(result: SearchResult): string[] {
  const m = resultHead(result).match(/(?:^|\n|[.;]\s)\s*(?:authors?|authored by)\s*:\s*([^\n]{3,400})/i)
  if (!m) return []
  return m[1]!
    .split(/\s*(?:,|;|\band\b|&)\s*/)
    .map((s) => s.replace(/\s+/g, ' ').replace(/[*†‡\d]+$/, '').trim())
    .filter((s) => s.length >= 3 && s.length <= 40 && !/\d/.test(s) && s.split(' ').length <= 5 && /^\p{Lu}/u.test(s))
    .slice(0, 20)
}

const DOI = /\b(10\.\d{4,9}\/[^\s"<>]+)/

function cleanDoi(doi: string): string {
  return doi.replace(/[.,;)\]]+$/, '')
}

/** DOI del trabajo: el de la URL, el de la entrada si aparece en la página, o el único visible en el fragmento. */
export function readDoi(result: SearchResult, entryDoi: string | null): string | null {
  let url = result.url
  try {
    url = decodeURIComponent(url)
  } catch {
    // URL con escapes inválidos: se usa tal cual.
  }
  const fromUrl = url.match(DOI)
  if (fromUrl) return cleanDoi(fromUrl[1]!).replace(/(?:\/(?:abstract|full|pdf|epdf|html))+$/i, '')
  if (entryDoi && resultHead(result).toLowerCase().includes(entryDoi.toLowerCase())) return entryDoi
  const inSnippet = new Set([...`${result.title}\n${result.snippet}`.matchAll(new RegExp(DOI, 'g'))].map((m) => cleanDoi(m[1]!)))
  return inSnippet.size === 1 ? [...inSnippet][0]! : null
}

/** Revista/congreso solo si la página lo etiqueta; arXiv por la URL. */
export function readVenue(result: SearchResult): string | null {
  const m = resultHead(result).match(/\b(?:published in|journal|venue|conference|proceedings)\s*:\s*([^\n;]{3,120})/i)
  if (m) return m[1]!.trim().replace(/\.$/, '')
  return /(?:^|\.)arxiv\.org$/i.test(hostOf(result.url)) ? 'arXiv' : null
}

function truncateAtSentence(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '))
  return end >= max * 0.5 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`
}

/**
 * Texto "tipo resumen" del trabajo (≤ 1500 caracteres): la sección "Abstract" del texto completo si la hay;
 * si no, el fragmento de Tavily (el texto de la página más relacionado con la consulta, que es el título).
 */
export function abstractExcerpt(result: SearchResult): string | null {
  const text = excerptOf(result)
  // Un extracto mayoritariamente en otra escritura (reseña en coreano...) no sirve al prompt en inglés.
  return text && latinShare(text) >= 0.6 ? text : null
}

function latinShare(text: string): number {
  const letters = text.match(/\p{L}/gu) ?? []
  if (letters.length === 0) return 0
  return letters.filter((c) => /\p{Script=Latin}/u.test(c)).length / letters.length
}

function excerptOf(result: SearchResult): string | null {
  const raw = result.rawContent ?? ''
  const section = abstractSection(raw)
  if (section) return truncateAtSentence(section, MAX_ABSTRACT_CHARS)
  // Sin sección: el fragmento, salvo que sea solo la cita en BibTeX/RIS (no dice nada del contenido).
  const snippet = result.snippet.replace(/<\/?chunk[^>]*>/gi, ' ').replace(/\s+/g, ' ').trim()
  if (looksLikeCitationMetadata(snippet)) return null
  if (snippet.length >= 80 || !raw) return snippet ? truncateAtSentence(snippet, MAX_ABSTRACT_CHARS) : null
  return looksLikeCitationMetadata(raw) ? null : truncateAtSentence(raw.replace(/\s+/g, ' ').trim(), MAX_ABSTRACT_CHARS)
}

/** Sección "Abstract" del texto completo de la página (arXiv: "> Abstract:We present..."), o null. */
function abstractSection(raw: string): string | null {
  // "Abstract" como encabezado (al principio de una línea o seguido de dos puntos), no la palabra suelta.
  const heading = /(?:^|\n)[#*>\s]*abstract\b[*:.\s—–-]*|\babstract\s*[:—–]\s*/i.exec(raw.slice(0, 8000))
  if (!heading) return null
  let text = raw.slice(heading.index + heading[0].length, heading.index + heading[0].length + 3000)
  const end = text.search(/\n\s*(?:(?:keywords?|index terms|\d?\.?\s*introduction|references|research areas)\b|(?:comments?|subjects?|cite as)\s*:)/i)
  if (end > 0) text = text.slice(0, end)
  text = text.replace(/\s+/g, ' ').trim()
  return text.length >= 200 && /^[\p{L}"“(]/u.test(text) ? text : null
}

// --- Emparejamiento ---

export type ResultAssessment = {
  result: SearchResult
  /** strong: es el trabajo (título igual o identificador); weak: dudoso (título abreviado o solo mencionado). */
  strength: 'strong' | 'weak' | null
  year: number | null
  /** El año de la entrada aparece en el texto del resultado o coincide (±1) con el leído. */
  yearAgrees: boolean | null
  /** El apellido del primer autor de la entrada aparece en el resultado. */
  authorVisible: boolean | null
  /** El título de la entrada está contenido en un tramo del título del resultado (abreviado). */
  contained: boolean
  rank: number
}

function textHasYear(text: string, year: number): boolean {
  return new RegExp(`\\b${year}\\b`).test(text)
}

function hasSurname(text: string, surname: string | null): boolean | null {
  const tokens = surname ? tokenize(surname) : []
  if (tokens.join('').length < 2) return null
  return ` ${tokenize(text).join(' ')} `.includes(` ${tokens.join(' ')} `)
}

/** Clasifica un resultado de búsqueda respecto de la entrada (determinista). */
export function assessResult(entry: Pick<BibliographyEntry, 'title' | 'raw' | 'year' | 'authors' | 'doi' | 'arxivId'>, result: SearchResult): ResultAssessment {
  const head = resultHead(result)
  const parts = resultTitleParts(result.title)
  const title = entry.title ?? guessTitle(entry.raw)
  const raw = stripLabel(entry.raw)
  const url = result.url.toLowerCase()

  const byId =
    Boolean(entry.doi && url.includes(entry.doi.toLowerCase())) ||
    Boolean(entry.arxivId && new RegExp(`arxiv\\.org/(?:abs|pdf)/${entry.arxivId.replace(/\./g, '\\.')}(?:v\\d+)?(?:\\.pdf)?(?:$|[?#/])`, 'i').test(url))
  // También con los tokens pegados: "attentionbased" (guion perdido en el PDF) = "Attention-Based".
  const sameTitle = Boolean(title && parts.some((p) => titlesMatch(title, p) || (squash(title).length >= 12 && squash(title) === squash(p))))
  // Sin título extraído: el título del resultado aparece literalmente en la entrada.
  const titleInEntry = !entry.title && parts.some((p) => tokenize(p).length >= 4 && (titleInText(p, raw) || squash(raw).includes(squash(p))))
  const contained = Boolean(title && parts.some((p) => titleContained(title, p)))
  const mentioned =
    Boolean(title && (titleInText(title, result.snippet) || titleInText(title, (result.rawContent ?? '').slice(0, HEAD_CHARS)))) ||
    (!entry.title && parts.some((p) => tokenize(p).length >= 3 && titleInText(p, raw)))

  const year = readYear(result)
  const yearAgrees = entry.year ? textHasYear(head, entry.year) || (year !== null && Math.abs(year - entry.year) <= 1) : null
  const authorVisible = hasSurname(head, firstSurname(entry))

  let strength: ResultAssessment['strength'] = byId || sameTitle || titleInEntry ? 'strong' : contained || mentioned ? 'weak' : null
  // Un título solo parecido con un año claramente distinto es otro trabajo ("Long short-term memory" ≠ "...-Networks", 2016).
  if (strength === 'weak' && entry.year && year !== null && Math.abs(year - entry.year) > 1 && !textHasYear(head, entry.year)) strength = null

  // Preferencias (verificadas en vivo, dic. 2026): sitios académicos, DOI en la URL, página con sección "Abstract";
  // las páginas de tema ("Long Short-Term Memory - an overview") no son el trabajo aunque el título coincida.
  const rank =
    (strength === 'strong' ? 2 : 0) +
    (isScholarlyUrl(result.url) ? 1 : 0) +
    (result.score ?? 0) +
    (yearAgrees ? 0.5 : 0) +
    (authorVisible ? 0.5 : 0) +
    (byId ? 1 : 0) +
    (DOI.test(result.url) ? 0.5 : 0) +
    (abstractSection(result.rawContent ?? '') ? 0.5 : 0) -
    (isOverviewPage(result) ? 1.5 : 0)
  return { result, strength, year, yearAgrees, authorVisible, contained, rank }
}

/** Datos del trabajo leídos del resultado elegido. */
export function recordFromResult(entry: Pick<BibliographyEntry, 'title' | 'raw' | 'doi'>, result: SearchResult, year: number | null): WebRecord {
  const parts = resultTitleParts(result.title)
  const title = entry.title ?? guessTitle(entry.raw)
  const best = title ? [...parts].sort((a, b) => titleSimilarity(title, b) - titleSimilarity(title, a))[0] : parts[0]
  return {
    title: best ?? (result.title || null),
    year,
    authors: readAuthors(result),
    venue: readVenue(result),
    doi: readDoi(result, entry.doi),
    url: result.url,
    abstract: abstractExcerpt(result),
  }
}

function firstAuthorInRaw(author: string, raw: string): boolean {
  const surname = surnameKey(author)
  if (surname.length < 2) return false
  const tokens = tokenize(raw)
  return new Set(tokens).has(surname) || tokens.join('').includes(surname)
}

/**
 * Diferencias visibles entre la entrada y la página encontrada ("year 2016 vs 2017"...). Solo se informa
 * de lo que se lee con fiabilidad: si el año de la entrada aparece en la página no hay discrepancia de año.
 */
export function compareMetadata(
  entry: Pick<BibliographyEntry, 'title' | 'raw' | 'year' | 'authors'>,
  record: Pick<WebRecord, 'title' | 'year' | 'authors'>,
  pageText = '',
): string[] {
  const mismatches: string[] = []
  if (entry.year && record.year && entry.year !== record.year && !textHasYear(pageText, entry.year)) mismatches.push(`year ${entry.year} vs ${record.year}`)
  if (entry.title && record.title && !titlesMatch(entry.title, record.title) && !titleContained(entry.title, record.title)) {
    // Un título de página totalmente distinto es el nombre del sitio, no otra versión del título.
    if (titleSimilarity(entry.title, record.title) >= 0.3) mismatches.push(`title "${entry.title}" vs "${record.title}"`)
  }
  const first = record.authors[0]
  if (first && surnameKey(first).length >= 2 && !firstAuthorInRaw(first, entry.raw)) {
    const surname = firstSurname(entry)
    const listed = surname !== null && record.authors.some((a) => surnameKey(a) === surnameKey(surname))
    if (!listed) mismatches.push(`first author ${entry.authors[0] ?? surname ?? 'unknown'} vs ${first}`)
  }
  return mismatches
}

export type Resolution = {
  status: 'found' | 'mismatch' | 'not_found' | 'error'
  query: string | null
  result: SearchResult | null
  record: WebRecord | null
  mismatches: string[]
  /** Error de Tavily (status 'error'). */
  error: Error | null
  /** Se preguntó al modelo para decidir el emparejamiento. */
  usedLlm: boolean
}

const matchSchema = z.object({ explanation: z.string(), result: z.number().int() })

export type ResolveDeps = {
  search: WebSearcher
  /** Para emparejamientos dudosos; si no hay (o se agotó el presupuesto), se decide de forma determinista. */
  ask?: LlmAsker
  canAsk?: () => boolean
  signal?: AbortSignal
}

export async function resolveEntry(entry: BibliographyEntry, deps: ResolveDeps): Promise<Resolution> {
  const query = buildReferenceQuery(entry)
  const empty = { result: null, record: null, mismatches: [], error: null, usedLlm: false }
  if (!query) return { status: 'not_found', query, ...empty }

  let results: SearchResult[]
  try {
    results = await deps.search(query, { maxResults: RESULTS_PER_LOOKUP, searchDepth: 'basic', includeRawContent: true, signal: deps.signal })
  } catch (error) {
    if (deps.signal?.aborted) throw error
    return { status: 'error', query, ...empty, error: error instanceof Error ? error : new Error(String(error)) }
  }

  const assessed = results.map((r) => assessResult(entry, r)).filter((a) => a.strength !== null)
  const byRank = (a: ResultAssessment, b: ResultAssessment) => b.rank - a.rank
  const strong = assessed.filter((a) => a.strength === 'strong').sort(byRank)
  const weak = assessed.filter((a) => a.strength === 'weak').sort(byRank)

  let chosen: ResultAssessment | null = strong[0] ?? null
  let usedLlm = false
  if (!chosen && weak.length > 0) {
    // Título abreviado con año y primer autor visibles: suficiente sin el modelo.
    chosen = weak.find((a) => a.contained && a.yearAgrees === true && a.authorVisible === true) ?? null
    if (!chosen && deps.ask && (deps.canAsk?.() ?? true)) {
      usedLlm = true
      const shown = weak.slice(0, MAX_MATCH_PROMPT_RESULTS)
      const answer = await deps.ask({
        system: REFERENCE_MATCH_SYSTEM_PROMPT,
        user: buildReferenceMatchUserPrompt({
          entry: stripLabel(entry.raw).slice(0, 600),
          results: shown.map((a, i) => ({ index: i + 1, title: a.result.title, url: a.result.url, text: a.result.snippet.slice(0, MATCH_PROMPT_TEXT_CHARS) })),
        }),
        schema: matchSchema,
        signal: deps.signal,
      })
      if (answer && answer.result >= 1 && answer.result <= shown.length) chosen = shown[answer.result - 1]!
    }
  }
  if (!chosen) return { status: 'not_found', query, ...empty, usedLlm }

  const record = recordFromResult(entry, chosen.result, chosen.year)
  const mismatches = compareMetadata(entry, record, resultHead(chosen.result))
  return { status: mismatches.length > 0 ? 'mismatch' : 'found', query, result: chosen.result, record, mismatches, error: null, usedLlm }
}

// --- Atribuciones ---

// La explicación va primero: el modelo pequeño razona antes de decidir.
const attributionSchema = z.object({
  explanation: z.string(),
  verdict: z.enum(['supported', 'unsupported', 'unverifiable']),
  quote: z.string(),
})

const confirmSchema = z.object({ explanation: z.string(), contradicts: z.boolean() })

/** El modelo pequeño suele decir "unsupported" cuando el resumen simplemente no trata el tema. */
const NOT_MENTIONED = /\b(does not|doesn't|did not|do not|no|not)\s+(explicitly\s+)?(mention|state|discuss|address|cover|say|refer|talk|provide|include|specif)|\bnot (mentioned|stated|discussed|covered|addressed)\b|\bno (mention|information|evidence)\b/i

/**
 * El modelo a veces parafrasea al "copiar": si casi todas las palabras de su cita están en una frase
 * del texto, se usa esa frase (literal) como cita.
 */
export function closestSentence(quote: string, abstract: string): string | null {
  const words = tokenize(quote)
  if (words.length < 4) return null
  let best: { sentence: string; score: number } | null = null
  for (const sentence of abstract.split(/(?<=[.!?])\s+/)) {
    const sw = new Set(tokenize(sentence))
    const score = words.filter((w) => sw.has(w)).length / words.length
    if (!best || score > best.score) best = { sentence: sentence.trim(), score }
  }
  return best && best.score >= 0.75 ? best.sentence : null
}

/** Vocabulario del modelo (se mantiene el del prompt, más fácil para el modelo local) → veredicto de CONTRACT v2.1. */
export type AttributionAnswer = { verdict: 'supported' | 'unsupported' | 'unverifiable' | Verdict; quote: string; explanation: string }

function modelVerdict(value: AttributionAnswer['verdict']): Verdict {
  if (value === 'supported' || value === 'verified') return 'verified'
  if (value === 'unsupported' || value === 'contradicted') return 'contradicted'
  return 'cannot_assess'
}

/**
 * Valida la respuesta del modelo: la cita debe estar literalmente en el texto del trabajo citado (resumen
 * o extracto web) y tratar el mismo tema que la afirmación (comparte términos). Solo hay veredicto con
 * evidencia positiva: "supported" con cita válida → verified; "unsupported" con cita válida → contradicted
 * (que el código confirma después con otra pregunta); el resto (incluido "no lo menciona") → cannot_assess.
 */
export function reviewAttribution(
  answer: AttributionAnswer,
  abstract: string,
  claimText: string,
): { verdict: Verdict; quote: string | null; explanation: string } {
  let explanation = answer.explanation.trim().slice(0, 400)
  const verdict = modelVerdict(answer.verdict)
  if (verdict === 'cannot_assess') return { verdict, quote: null, explanation }
  const quote = verifyQuote(answer.quote, abstract, 15) ?? closestSentence(answer.quote, abstract)
  if (!quote) {
    explanation = `The model's evidence could not be found verbatim in the text of the cited work. ${explanation}`.trim()
    return { verdict: 'cannot_assess', quote: null, explanation }
  }
  // "verified" exige que la cita comparta al menos dos términos con la afirmación (si no, el modelo divaga).
  if (intersectionSize(termSet(quote), termSet(claimText)) < (verdict === 'verified' ? 2 : 1)) {
    return { verdict: 'cannot_assess', quote: null, explanation: `The quoted part of the cited work's text is not about the cited statement. ${explanation}`.trim() }
  }
  if (verdict === 'contradicted' && NOT_MENTIONED.test(explanation)) {
    return { verdict: 'cannot_assess', quote: null, explanation }
  }
  return { verdict, quote, explanation }
}

function referenceSource(entry: BibliographyEntry, record: WebRecord | null, quote?: string): SourceLocation {
  const src: SourceLocation = {
    type: 'reference',
    entryId: entry.id,
    key: entry.key,
    url: record?.url ?? entry.url ?? (entry.doi ? `https://doi.org/${entry.doi}` : entry.arxivId ? `https://arxiv.org/abs/${entry.arxivId}` : null),
    title: record?.title ?? entry.title,
  }
  if (quote) src.quote = quote
  return src
}

function claimSource(claim: Claim): SourceLocation {
  const src: SourceLocation = { type: 'paper', page: claim.page, section: claim.section, quote: claim.quote.trim().slice(0, 400) }
  if (typeof claim.line === 'number') src.line = claim.line
  return src
}

/** Etiqueta para el prompt: "[13]" o "Vaswani et al., 2017". */
function citationLabel(entry: BibliographyEntry): string {
  return entry.key || (entry.number ? `[${entry.number}]` : entry.title ?? entry.id)
}

function skippedLookup(entryId: string): ReferenceLookup {
  return { entryId, status: 'skipped', source: null, matched: null, mismatches: [], attributions: [] }
}

// --- Verificación ---

async function referencesCheck(ctx: CheckContext, options: ReferencesCheckOptions = {}): Promise<CheckResult<ReferencesArtifacts>> {
  const { signal } = ctx
  const entries = ctx.bibliography
  let search = options.search
  if (!search) {
    const cfg = webSearchConfig()
    const unavailable = unavailableReason(cfg)
    if (unavailable) return { status: 'skipped', reason: unavailable, findings: [], artifacts: { lookups: entries.map((e) => skippedLookup(e.id)) } }
    search = createWebSearcher(cfg)
  }
  if (entries.length === 0) {
    return { status: 'skipped', reason: 'No bibliography entries were found in the paper', findings: [], artifacts: { lookups: [] } }
  }
  const ask = options.ask ?? createLlmAsker({ label: `${ctx.paperId} references` }).ask
  const maxLookups = options.maxLookups ?? envInt('REFERENCE_LOOKUP_MAX', 20)
  const maxCalls = options.maxAttributionLlmCalls ?? MAX_ATTRIBUTION_LLM_CALLS
  const maxMatchCalls = options.maxMatchLlmCalls ?? MAX_MATCH_LLM_CALLS

  // Primero las citadas por alguna afirmación (las más citadas antes), luego el resto.
  const ordered = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => Number(b.entry.citedBy.length > 0) - Number(a.entry.citedBy.length > 0) || b.entry.citedBy.length - a.entry.citedBy.length || a.index - b.index)
    .map((x) => x.entry)
  const toLookUp = ordered.slice(0, Math.max(0, maxLookups))

  const lookups = new Map<string, ReferenceLookup>()
  const findings: NewFinding[] = []
  const errors: string[] = []
  let answered = 0
  let matchCalls = 0
  let stopReason: string | null = null

  for (const [i, entry] of toLookUp.entries()) {
    signal.throwIfAborted()
    ctx.progress({ message: `Looking up ${i + 1} of ${toLookUp.length} references on the web`, done: i, total: toLookUp.length })
    if (stopReason) {
      // Clave rechazada o límite de uso: las siguientes búsquedas también fallarían (y gastarían tiempo).
      lookups.set(entry.id, { ...skippedLookup(entry.id), status: 'error' })
      continue
    }
    const res = await resolveEntry(entry, {
      search,
      ask,
      canAsk: () => {
        if (matchCalls >= maxMatchCalls) return false
        matchCalls++
        return true
      },
      signal,
    })
    if (res.status === 'error') {
      errors.push(res.error?.message ?? 'unknown error')
      console.warn(`[${ctx.paperId}] referencias: búsqueda fallida para ${entry.id}: ${res.error?.message}`)
      if (res.error instanceof WebSearchError && (res.error.kind === 'auth' || res.error.kind === 'rate-limited' || res.error.kind === 'config')) {
        stopReason = res.error.message
      }
    } else if (res.query) {
      answered++
    }
    lookups.set(entry.id, {
      entryId: entry.id,
      status: res.status,
      source: res.record ? 'web' : null,
      matched: res.record,
      mismatches: res.mismatches,
      attributions: [],
    })

    if (res.status === 'mismatch') {
      const onlySmallYear = res.mismatches.every((m) => {
        const y = m.match(/^year (\d{4}) vs (\d{4})$/)
        return y && Math.abs(Number(y[1]) - Number(y[2])) <= 1
      })
      // Metadatos distintos: problema de la bibliografía, no evidencia sobre ninguna afirmación.
      findings.push({
        check: 'references',
        claimIds: [],
        verdict: 'cannot_assess',
        severity: onlySmallYear ? 'info' : 'minor',
        title: `Reference ${entry.key}: details differ from the web record`,
        detail: `The bibliography entry does not fully match the page found on the web (${hostOf(res.record!.url)}): ${res.mismatches.join('; ')}.`,
        sources: [referenceSource(entry, res.record)],
      })
    } else if (res.status === 'not_found') {
      findings.push({
        check: 'references',
        claimIds: [],
        verdict: 'cannot_assess',
        // Sin título extraído la búsqueda es poco fiable: no se acusa a la referencia.
        severity: entry.title ? 'minor' : 'info',
        title: `Reference ${entry.key} not found on the web`,
        detail: res.query
          ? `A web search for "${res.query}" returned no page about this work` +
            `${entry.title ? '' : ' (the entry title could not be extracted, so the search used other parts of the entry)'}.`
          : 'The bibliography entry is too short to search for.',
        sources: [referenceSource(entry, null)],
      })
    }
  }
  for (const entry of ordered.slice(toLookUp.length)) lookups.set(entry.id, skippedLookup(entry.id))
  const statusCounts = [...lookups.values()].reduce<Record<string, number>>((acc, l) => ({ ...acc, [l.status]: (acc[l.status] ?? 0) + 1 }), {})
  console.log(`[${ctx.paperId}] referencias (web): ${JSON.stringify(statusCounts)}, ${matchCalls} consulta(s) al modelo para emparejar`)

  // Atribuciones: (afirmación, referencia encontrada con texto), priorizadas y sin repetir citas idénticas.
  const entryById = new Map(entries.map((e) => [e.id, e]))
  type Candidate = { claims: Claim[]; entry: BibliographyEntry; record: WebRecord; priority: number }
  const candidates = new Map<string, Candidate>()
  for (const claim of ctx.claims) {
    for (const entryId of claim.citedReferences) {
      const record = lookups.get(entryId)?.matched
      const entry = entryById.get(entryId)
      if (!record?.abstract || !entry) continue
      const key = `${entryId}|${normalizeForMatch(claim.quote)}`
      const existing = candidates.get(key)
      if (existing) {
        existing.claims.push(claim)
        continue
      }
      let priority = 0
      if (['background', 'method', 'comparison'].includes(claim.type)) priority += 2
      if (claim.importance === 'main') priority += 1
      if (claim.citedReferences.length === 1) priority += 2
      if (entry.key && claim.quote.includes(entry.key)) priority += 1
      candidates.set(key, { claims: [claim], entry, record, priority })
    }
  }
  const queue = [...candidates.values()].sort((a, b) => b.priority - a.priority)

  let calls = 0
  for (const [i, { claims, entry, record }] of queue.entries()) {
    if (calls >= maxCalls) break
    signal.throwIfAborted()
    ctx.progress({ message: `Checking ${i + 1} of ${queue.length} attributions`, done: i, total: queue.length })
    const claim = claims[0]!
    const abstract = record.abstract!.slice(0, MAX_ABSTRACT_PROMPT_CHARS)
    calls++
    const answer = await ask({
      system: ATTRIBUTION_SYSTEM_PROMPT,
      user: buildAttributionUserPrompt({ sentence: claim.quote, key: citationLabel(entry), title: record.title, abstract }),
      schema: attributionSchema,
      signal,
    })
    if (!answer) continue

    // Sin cita literal (y pertinente) del texto no se puede afirmar nada.
    let { verdict, quote, explanation } = reviewAttribution(answer, abstract, claim.quote)
    // "contradicted" es una acusación: se confirma con una pregunta más simple sobre la cita validada.
    if (verdict === 'contradicted' && quote) {
      let confirmed = false
      if (calls < maxCalls) {
        calls++
        const check = await ask({
          system: CONFIRM_CONTRADICTION_SYSTEM_PROMPT,
          user: buildConfirmContradictionUserPrompt({ sentence: claim.quote, key: citationLabel(entry), passage: quote }),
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
    const lookup = lookups.get(entry.id)!
    for (const c of claims) lookup.attributions.push({ claimId: c.id, verdict, explanation })
    // El texto no cubre lo atribuido: queda en los artefactos, sin hallazgo (no es evidencia).
    if (verdict === 'cannot_assess') continue

    const main = claims.some((c) => c.importance === 'main')
    const severity: Severity = verdict === 'verified' ? 'info' : main ? 'major' : 'minor'
    findings.push({
      check: 'references',
      claimIds: claims.map((c) => c.id),
      verdict,
      severity,
      title:
        verdict === 'verified'
          ? `Cited work ${entry.key} supports what the paper attributes to it`
          : `Cited work ${entry.key} states the opposite of what the paper attributes to it`,
      detail: `${explanation} (Checked against text about "${record.title ?? entry.title ?? entry.key}" found on the web at ${hostOf(record.url)}.)`,
      sources: [referenceSource(entry, record, quote!), claimSource(claim)],
    })
  }

  ctx.progress({ message: 'Reference check finished', done: toLookUp.length, total: toLookUp.length })
  const order = new Map(entries.map((e, i) => [e.id, i]))
  const sorted = [...lookups.values()].sort((a, b) => order.get(a.entryId)! - order.get(b.entryId)!)
  if (toLookUp.length > 0 && answered === 0 && errors.length > 0) {
    return { status: 'failed', reason: `Web lookups failed: ${errors[0]}`, findings, artifacts: { lookups: sorted } }
  }
  return { status: 'completed', findings, artifacts: { lookups: sorted } }
}
