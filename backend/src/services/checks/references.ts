// Verificación 2: referencias bibliográficas.
// (a) Busca cada entrada en bases académicas (DOI → Crossref/OpenAlex, arXiv → API de arXiv, si no por
//     título en OpenAlex → Semantic Scholar → Crossref) y compara año, título y primer autor.
// (b) Para las afirmaciones que citan un trabajo encontrado con resumen, pregunta al modelo si el resumen
//     respalda lo que se le atribuye; la cita del resumen se valida literalmente.

import * as z from 'zod'
import { stripLabel } from '../../lib/bibliography.js'
import { envInt } from '../../config.js'
import { createLlmAsker, verifyQuote, type LlmAsker } from '../../lib/llm-ask.js'
import { normalizeForMatch } from '../../lib/references.js'
import { ScholarlyError, scholarlyClient, type ScholarlyClient, type ScholarlyRecord, type ScholarlySource } from '../../lib/scholarly.js'
import { intersectionSize, surnameKey, termSet, titleContained, titleInText, titlesMatch, tokenize } from '../../lib/text-similarity.js'
import {
  ATTRIBUTION_SYSTEM_PROMPT,
  buildAttributionUserPrompt,
  buildConfirmContradictionUserPrompt,
  CONFIRM_CONTRADICTION_SYSTEM_PROMPT,
} from '../../prompts/references.js'
import type { BibliographyEntry } from '../bibliography.js'
import type { Claim } from '../claims.js'
import type { Check, CheckContext, CheckResult, NewFinding, ReferenceLookup, ReferencesArtifacts, Severity, SourceLocation, Verdict } from './types.js'

/** Tope de llamadas al modelo para atribuciones por artículo. */
const MAX_ATTRIBUTION_LLM_CALLS = 25
const MAX_ABSTRACT_ARTIFACT_CHARS = 1500
const MAX_ABSTRACT_PROMPT_CHARS = 2000

export type ReferencesCheckOptions = {
  maxLookups?: number
  maxAttributionLlmCalls?: number
  /** Para pruebas: sustituyen al modelo y a las APIs. */
  ask?: LlmAsker
  client?: ScholarlyClient
}

export const runReferencesCheck: Check<ReferencesArtifacts> = (ctx) => referencesCheck(ctx)

export function createReferencesCheck(options: ReferencesCheckOptions): Check<ReferencesArtifacts> {
  return (ctx) => referencesCheck(ctx, options)
}

const SOURCE_NAMES: Record<ScholarlySource, string> = {
  crossref: 'Crossref',
  arxiv: 'arXiv',
  openalex: 'OpenAlex',
  semantic_scholar: 'Semantic Scholar',
}

// --- Resolución de una entrada ---

export type Resolution = {
  status: 'found' | 'mismatch' | 'not_found' | 'error'
  record: ScholarlyRecord | null
  mismatches: string[]
  /** Fuentes consultadas (para explicar un "no encontrado"). */
  searched: ScholarlySource[]
  errors: string[]
}

/** ¿Es este registro la entrada de la bibliografía? Título parecido y año a ±1 si ambos se conocen. */
export function candidateMatches(entry: Pick<BibliographyEntry, 'title' | 'raw' | 'year'>, record: ScholarlyRecord): boolean {
  if (!record.title) return false
  const yearOk = !(entry.year && record.year && Math.abs(entry.year - record.year) > 1)
  if (!yearOk) return false
  if (entry.title ? titlesMatch(entry.title, record.title) : titleInText(record.title, stripLabel(entry.raw))) return true
  // Título abreviado: solo con año conocido y el primer autor del registro presente en la entrada.
  return Boolean(entry.title && entry.year && record.year && titleContained(entry.title, record.title) && firstAuthorInRaw(record, entry.raw))
}

function firstAuthorInRaw(record: ScholarlyRecord, raw: string): boolean {
  const first = record.authors[0]
  if (!first) return false
  const surname = surnameKey(first)
  return surname.length >= 2 && (new Set(tokenize(raw)).has(surname) || tokenize(raw).join('').includes(surname))
}

/** Diferencias entre la entrada y el registro encontrado ("year 2016 vs 2017"...). */
export function compareMetadata(entry: Pick<BibliographyEntry, 'title' | 'raw' | 'year' | 'authors'>, record: ScholarlyRecord): string[] {
  const mismatches: string[] = []
  if (entry.year && record.year && entry.year !== record.year) mismatches.push(`year ${entry.year} vs ${record.year}`)
  if (entry.title && record.title && !titlesMatch(entry.title, record.title) && !titleContained(entry.title, record.title)) mismatches.push(`title "${entry.title}" vs "${record.title}"`)
  const first = record.authors[0]
  if (first && surnameKey(first).length >= 2 && !firstAuthorInRaw(record, entry.raw)) {
    mismatches.push(`first author ${entry.authors[0] ?? 'unknown'} vs ${first}`)
  }
  return mismatches
}

/**
 * Título probable de una entrada sin título extraído: el segundo tramo entre puntos
 * ("Autores. Título. Revista, año."). Solo se usa como consulta; la aceptación sigue exigiendo
 * que el título encontrado aparezca literalmente en la entrada.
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

export async function resolveEntry(entry: BibliographyEntry, client: ScholarlyClient, signal?: AbortSignal): Promise<Resolution> {
  const searched: ScholarlySource[] = []
  const errors: string[] = []
  let responded = false

  const attempt = async <T>(source: ScholarlySource, task: () => Promise<T>): Promise<T | null> => {
    if (!searched.includes(source)) searched.push(source)
    try {
      const result = await task()
      responded = true
      return result
    } catch (error) {
      if (signal?.aborted) throw error
      errors.push(error instanceof ScholarlyError || error instanceof Error ? error.message : String(error))
      return null
    }
  }

  /** Completa el resumen con OpenAlex (consulta por DOI, gratuita) si la fuente no lo trae. */
  const withAbstract = async (record: ScholarlyRecord): Promise<ScholarlyRecord> => {
    if (record.abstract || !record.doi || record.source === 'openalex') return record
    const oa = await attempt('openalex', () => client.openAlexByDoi(record.doi!, signal))
    return oa?.abstract ? { ...record, abstract: oa.abstract } : record
  }

  const done = async (record: ScholarlyRecord): Promise<Resolution> => {
    const full = await withAbstract(record)
    const mismatches = compareMetadata(entry, full)
    return { status: mismatches.length > 0 ? 'mismatch' : 'found', record: full, mismatches, searched, errors }
  }

  // 1) Identificadores: autoritativos aunque el título no coincida (eso se informa como discrepancia).
  if (entry.doi) {
    const record =
      (await attempt('crossref', () => client.crossrefByDoi(entry.doi!, signal))) ??
      (await attempt('openalex', () => client.openAlexByDoi(entry.doi!, signal)))
    if (record) return done(record)
  }
  if (entry.arxivId) {
    const record =
      (await attempt('arxiv', () => client.arxivById(entry.arxivId!, signal))) ??
      (await attempt('openalex', () => client.openAlexByDoi(`10.48550/arXiv.${entry.arxivId}`, signal)))
    if (record) return done(record)
  }

  // 2) Búsqueda por título (o por la entrada completa si no hay título).
  const title = entry.title ?? guessTitle(entry.raw)
  const query = title ?? stripLabel(entry.raw).slice(0, 300)
  if (query.trim().length >= 8) {
    const searches: [ScholarlySource, () => Promise<ScholarlyRecord[]>][] = [
      ['openalex', () => client.openAlexSearch(query, signal)],
      ['semantic_scholar', () => client.semanticScholarSearch(query, signal)],
      ['crossref', () => client.crossrefSearch(query, signal)],
    ]
    // arXiv busca por título: solo si hay título (con la entrada completa no tiene sentido).
    if (title) searches.push(['arxiv', () => client.arxivSearch(title, signal)])
    let answered = 0
    for (const [source, search] of searches) {
      const results = await attempt(source, search)
      if (results) answered++
      const match = results?.find((r) => candidateMatches(entry, r))
      if (match) return done(match)
    }
    // "No encontrado" solo si al menos dos fuentes respondieron; si casi todas fallaron, es un error de red.
    return { status: answered >= 2 ? 'not_found' : 'error', record: null, mismatches: [], searched, errors }
  }

  return { status: responded ? 'not_found' : 'error', record: null, mismatches: [], searched, errors }
}

// --- Verificación ---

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
 * del resumen, se usa esa frase (literal) como cita.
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

/**
 * Valida la respuesta del modelo: la cita debe estar literalmente en el resumen y tratar el mismo tema
 * que la afirmación (comparte términos); "unsupported" que solo dice "no lo menciona" pasa a "unverifiable".
 */
export function reviewAttribution(
  answer: { verdict: 'supported' | 'unsupported' | 'unverifiable'; quote: string; explanation: string },
  abstract: string,
  claimText: string,
): { verdict: Verdict; quote: string | null; explanation: string } {
  let explanation = answer.explanation.trim().slice(0, 400)
  if (answer.verdict === 'unverifiable') return { verdict: 'unverifiable', quote: null, explanation }
  const quote = verifyQuote(answer.quote, abstract, 15) ?? closestSentence(answer.quote, abstract)
  if (!quote) {
    explanation = `The model's evidence could not be found verbatim in the abstract. ${explanation}`.trim()
    return { verdict: 'unverifiable', quote: null, explanation }
  }
  // "supported" exige que la cita comparta al menos dos términos con la afirmación (si no, el modelo divaga).
  if (intersectionSize(termSet(quote), termSet(claimText)) < (answer.verdict === 'supported' ? 2 : 1)) {
    return { verdict: 'unverifiable', quote: null, explanation: `The quoted part of the abstract is not about the cited statement. ${explanation}`.trim() }
  }
  if (answer.verdict === 'unsupported' && NOT_MENTIONED.test(explanation)) {
    return { verdict: 'unverifiable', quote: null, explanation }
  }
  return { verdict: answer.verdict, quote, explanation }
}

function referenceSource(entry: BibliographyEntry, record: ScholarlyRecord | null, quote?: string): SourceLocation {
  const src: SourceLocation = {
    type: 'reference',
    entryId: entry.id,
    key: entry.key,
    url: record?.url ?? entry.url ?? (entry.doi ? `https://doi.org/${entry.doi}` : null),
    title: record?.title ?? entry.title,
  }
  if (quote) src.quote = quote
  return src
}

function claimSource(claim: Claim): SourceLocation {
  return { type: 'paper', page: claim.page, section: claim.section, quote: claim.quote.trim().slice(0, 400) }
}

function truncate(text: string | null, max: number): string | null {
  if (!text) return null
  return text.length <= max ? text : `${text.slice(0, max).trimEnd()}…`
}

/** Etiqueta para el prompt: "[13]" o "Vaswani et al., 2017". */
function citationLabel(entry: BibliographyEntry): string {
  return entry.key || (entry.number ? `[${entry.number}]` : entry.title ?? entry.id)
}

async function referencesCheck(ctx: CheckContext, options: ReferencesCheckOptions = {}): Promise<CheckResult<ReferencesArtifacts>> {
  const { signal } = ctx
  const entries = ctx.bibliography
  if (entries.length === 0) {
    return { status: 'skipped', reason: 'No bibliography entries were found in the paper', findings: [], artifacts: { lookups: [] } }
  }
  const client = options.client ?? scholarlyClient()
  const ask = options.ask ?? createLlmAsker({ label: `${ctx.paperId} references` }).ask
  const maxLookups = options.maxLookups ?? envInt('REFERENCE_LOOKUP_MAX', 40)
  const maxCalls = options.maxAttributionLlmCalls ?? MAX_ATTRIBUTION_LLM_CALLS

  // Primero las citadas por alguna afirmación (las más citadas antes), luego el resto.
  const ordered = entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => Number(b.entry.citedBy.length > 0) - Number(a.entry.citedBy.length > 0) || b.entry.citedBy.length - a.entry.citedBy.length || a.index - b.index)
    .map((x) => x.entry)
  const toLookUp = ordered.slice(0, Math.max(0, maxLookups))

  const lookups = new Map<string, ReferenceLookup>()
  const records = new Map<string, ScholarlyRecord>()
  const findings: NewFinding[] = []
  const bySource: Record<string, number> = {}

  for (const [i, entry] of toLookUp.entries()) {
    signal.throwIfAborted()
    ctx.progress({ message: `Looking up ${i + 1} of ${toLookUp.length} references`, done: i, total: toLookUp.length })
    const res = await resolveEntry(entry, client, signal)
    if (res.record) {
      records.set(entry.id, res.record)
      bySource[res.record.source] = (bySource[res.record.source] ?? 0) + 1
    }
    lookups.set(entry.id, {
      entryId: entry.id,
      status: res.status,
      source: res.record?.source ?? null,
      matched: res.record
        ? {
            title: res.record.title,
            year: res.record.year,
            authors: res.record.authors.slice(0, 20),
            venue: res.record.venue,
            doi: res.record.doi,
            url: res.record.url,
            abstract: truncate(res.record.abstract, MAX_ABSTRACT_ARTIFACT_CHARS),
          }
        : null,
      mismatches: res.mismatches,
      attributions: [],
    })

    if (res.status === 'mismatch') {
      const onlySmallYear = res.mismatches.every((m) => {
        const y = m.match(/^year (\d{4}) vs (\d{4})$/)
        return y && Math.abs(Number(y[1]) - Number(y[2])) <= 1
      })
      findings.push({
        check: 'references',
        claimIds: [],
        verdict: 'unverifiable',
        severity: onlySmallYear ? 'info' : 'minor',
        title: `Reference ${entry.key}: details differ from ${SOURCE_NAMES[res.record!.source]}`,
        detail: `The bibliography entry does not fully match the record found in ${SOURCE_NAMES[res.record!.source]}: ${res.mismatches.join('; ')}.`,
        sources: [referenceSource(entry, res.record)],
      })
    } else if (res.status === 'not_found') {
      findings.push({
        check: 'references',
        claimIds: [],
        verdict: 'unverifiable',
        // Sin título extraído la búsqueda es poco fiable: no se acusa a la referencia.
        severity: entry.title ? 'minor' : 'info',
        title: `Reference ${entry.key} not found in scholarly databases`,
        detail:
          `No matching record was found in ${res.searched.map((s) => SOURCE_NAMES[s]).join(', ')}` +
          `${entry.title ? ` for the title "${entry.title}"` : ' (the entry title could not be extracted, so the full entry text was searched)'}.` +
          (res.errors.length > 0 ? ` Some sources failed: ${res.errors.slice(0, 2).join('; ')}.` : ''),
        sources: [referenceSource(entry, null)],
      })
    }
  }
  for (const entry of ordered.slice(toLookUp.length)) {
    lookups.set(entry.id, { entryId: entry.id, status: 'skipped', source: null, matched: null, mismatches: [], attributions: [] })
  }
  const statusCounts = [...lookups.values()].reduce<Record<string, number>>((acc, l) => ({ ...acc, [l.status]: (acc[l.status] ?? 0) + 1 }), {})
  console.log(`[${ctx.paperId}] referencias: ${JSON.stringify(statusCounts)} por fuente ${JSON.stringify(bySource)}`)

  // Atribuciones: (afirmación, referencia encontrada con resumen), priorizadas y sin repetir citas idénticas.
  const entryById = new Map(entries.map((e) => [e.id, e]))
  type Candidate = { claims: Claim[]; entry: BibliographyEntry; record: ScholarlyRecord; priority: number }
  const candidates = new Map<string, Candidate>()
  for (const claim of ctx.claims) {
    for (const entryId of claim.citedReferences) {
      const record = records.get(entryId)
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

    // Sin cita literal (y pertinente) del resumen no se puede afirmar nada.
    let { verdict, quote, explanation } = reviewAttribution(answer, abstract, claim.quote)
    // "unsupported" es una acusación: se confirma con una pregunta más simple sobre la cita validada.
    if (verdict === 'unsupported' && quote) {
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
        verdict = 'unverifiable'
        quote = null
        explanation = `Not confirmed as a contradiction on a second check. ${explanation}`
      }
    }
    const lookup = lookups.get(entry.id)!
    for (const c of claims) lookup.attributions.push({ claimId: c.id, verdict, explanation })
    if (verdict === 'unverifiable') continue

    const main = claims.some((c) => c.importance === 'main')
    const severity: Severity = verdict === 'supported' ? 'info' : main ? 'major' : 'minor'
    findings.push({
      check: 'references',
      claimIds: claims.map((c) => c.id),
      verdict,
      severity,
      title:
        verdict === 'supported'
          ? `Cited work ${entry.key} supports what the paper attributes to it`
          : `Cited work ${entry.key} does not appear to support what the paper attributes to it`,
      detail: `${explanation} (Checked against the abstract of "${record.title ?? entry.title ?? entry.key}" from ${SOURCE_NAMES[record.source]}.)`,
      sources: [referenceSource(entry, record, quote!), claimSource(claim)],
    })
  }

  ctx.progress({ message: 'Reference check finished', done: toLookUp.length, total: toLookUp.length })
  const order = new Map(entries.map((e, i) => [e.id, i]))
  const sorted = [...lookups.values()].sort((a, b) => order.get(a.entryId)! - order.get(b.entryId)!)
  return { status: 'completed', findings, artifacts: { lookups: sorted } }
}
