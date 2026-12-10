// Afirmaciones principales del artículo + resumen (CONTRACT v4, etapa "claims").
//
// 1) Digest del artículo según el modelo (ver digest.ts): compacto para Ollama, texto completo para APIs.
// 2) UNA llamada al modelo: afirmaciones principales (enunciado + cita literal) y resumen en inglés.
// 3) Cada cita se valida contra el texto COMPLETO del artículo (quotes.ts); las que no aparecen se
//    descartan y, si quedan pocas, se pide una segunda vez indicando las citas rechazadas.
// 4) Duplicados (resumen y conclusiones que repiten un hallazgo) fuera; se queda la versión con números.
// 5) Numeración: 1..n en el orden de importancia que da el modelo (la más central primero); en la
//    alternativa determinista, primero las conclusiones del resumen y luego sus resultados.
// 6) Si el modelo falla o no deja ninguna afirmación válida: selección determinista del resumen (fallback.ts).
//
// Los suplementos no se usan aquí: las afirmaciones principales son las del artículo; los suplementos
// sirven después como evidencia.

import * as z from 'zod'
import { config, envInt, type LlmConfig } from '../../config.js'
import { completeJson, type JsonCompletionRequest } from '../../lib/llm.js'
import { jsonSchemaOf, verifyQuote } from '../../lib/llm-ask.js'
import { extractNumbers } from '../../lib/numbers.js'
import { contentTokens } from '../../lib/data-match.js'
import { collectClaimReferences } from '../../lib/references.js'
import { buildMainClaimsRetryPrompt, buildMainClaimsUserPrompt, mainClaimsSystemPrompt } from '../../prompts/main-claims.js'
import { createCitationLinker } from '../bibliography.js'
import { formatLocation, type Claim } from '../claims.js'
import type { ExtractMainClaims } from '../review-dossier/interfaces.js'
import type { MainClaim } from '../review-dossier/types.js'
import { dedupeClaims } from './dedupe.js'
import { buildDigestFor, digestLimitFor, type PaperDigest } from './digest.js'
import { fallbackCandidates, fallbackSummary } from './fallback.js'
import { createQuoteLocator, isRejection, type QuoteLocation } from './quotes.js'
import { partOf, readStructure, type PaperStructure } from './sections.js'
import { countWords, limitWords, SUMMARY_MAX_WORDS } from './summary.js'

export const DEFAULT_MAIN_CLAIMS_MAX = 8
const MAX_ATTEMPTS = 2
/** Con menos afirmaciones válidas que esto (y citas rechazadas) se pregunta otra vez. */
const MIN_VALID_BEFORE_RETRY = 3
/** Un resumen más corto que esto no se considera un resumen. */
const MIN_SUMMARY_WORDS = 15
const MAX_SECTION_IN_LOCATION = 80

const CLAIM_TYPES = ['result', 'comparison', 'conclusion', 'method', 'hypothesis', 'background'] as const satisfies readonly Claim['type'][]

/** Esquema que se pide al modelo (la validación real es por elemento, más tolerante). */
function responseSchema(max: number) {
  return z.object({
    claims: z
      .array(
        z.object({
          statement: z.string(),
          quote: z.string(),
          type: z.enum(CLAIM_TYPES),
          section: z.string().nullable(),
        }),
      )
      .max(max + 2),
    summary: z.string(),
    title: z.string(),
  })
}

const itemSchema = z.object({
  statement: z.string().trim().min(1),
  quote: z.string().trim().min(1),
  type: z.string().nullish(),
  section: z.string().nullish(),
})

type LlmClaim = { statement: string; quote: string; type: Claim['type']; section: string | null }

export type MainClaimsDeps = {
  /** Llamada al modelo (por defecto `completeJson`). */
  complete?: (request: JsonCompletionRequest, llm: LlmConfig) => Promise<string>
  /** Modelo configurado (por defecto `config.llm`): decide el tamaño del digest. */
  llm?: LlmConfig
  /** Máximo de afirmaciones (por defecto MAIN_CLAIMS_MAX, 8). */
  maxClaims?: number
  /** Tamaño máximo del digest en caracteres (por defecto 12.000 con Ollama y 60.000 con una API). */
  digestChars?: number
  /** Para registros y pruebas: el digest enviado al modelo. */
  onDigest?: (digest: PaperDigest) => void
}

export function mainClaimsMax(): number {
  const n = envInt('MAIN_CLAIMS_MAX', DEFAULT_MAIN_CLAIMS_MAX)
  return Math.min(Math.max(n, 1), 20)
}

export const extractMainClaims: ExtractMainClaims = (input) => extractMainClaimsWith(input, input.maxClaims ? { maxClaims: input.maxClaims } : {})

export async function extractMainClaimsWith(input: Parameters<ExtractMainClaims>[0], deps: MainClaimsDeps = {}): ReturnType<ExtractMainClaims> {
  const { paperId, pdf, paperFile, bibliography, signal, progress } = input
  const complete = deps.complete ?? ((request, llm) => completeJson(request, llm))
  const llm = deps.llm ?? config.llm
  const max = deps.maxClaims ?? mainClaimsMax()
  const warnings: string[] = []
  signal.throwIfAborted()

  const structure = readStructure(pdf, paperFile)
  const locator = createQuoteLocator(pdf, structure.units, structure.markdown)
  const digest = buildDigestFor(structure, pdf.title, llm, digestLimitFor(llm, deps.digestChars ?? envInt('MAIN_CLAIMS_DIGEST_CHARS', 0)))
  deps.onDigest?.(digest)
  console.log(`[${paperId}] afirmaciones principales: digest de ${digest.chars} caracteres (${digest.mode}${digest.truncated ? ', recortado' : ''}; máx. ${digest.maxChars})`)

  // 1) Modelo.
  progress({ message: 'Identifying the main claims' })
  const system = mainClaimsSystemPrompt(max)
  const user = buildMainClaimsUserPrompt({ title: pdf.title, max, mode: digest.mode, digest: digest.text })
  let response: { claims: LlmClaim[]; summary: string; title?: string } | null = null
  let failure: string | null = null
  try {
    response = await ask(complete, llm, system, user, max, signal)
  } catch (error) {
    if (signal.aborted) throw error
    failure = error instanceof Error ? error.message : String(error)
    console.warn(`[${paperId}] afirmaciones principales: el modelo falló (${failure})`)
  }

  // 2) Validación de las citas contra el texto completo.
  progress({ message: 'Validating quotes' })
  type Candidate = LlmClaim & { loc: QuoteLocation; start: number; end: number }
  const validate = (items: LlmClaim[]) => {
    const valid: Candidate[] = []
    const rejected: string[] = []
    for (const item of items) {
      const loc = locator.locate(item.quote, item.section)
      if (isRejection(loc)) {
        rejected.push(item.quote)
        continue
      }
      // Una afirmación de la bibliografía no es una afirmación del artículo.
      if (/^(?:references|acknowledg)/i.test(loc.section ?? '')) {
        rejected.push(item.quote)
        continue
      }
      valid.push({ ...item, quote: loc.quote, loc, start: loc.start, end: loc.end })
    }
    return { valid, rejected }
  }

  let candidates: Candidate[] = []
  let summary = response?.summary ?? ''
  if (response) {
    let { valid, rejected } = validate(response.claims)
    // Se pregunta otra vez si no quedó ninguna, o si quedan pocas y la mayoría de las propuestas eran inventadas.
    const fewValid = valid.length < Math.min(MIN_VALID_BEFORE_RETRY, max) && rejected.length >= valid.length
    if (rejected.length > 0 && (valid.length === 0 || fewValid)) {
      console.warn(`[${paperId}] afirmaciones principales: ${rejected.length} cita(s) no encontradas; se pregunta otra vez`)
      try {
        signal.throwIfAborted()
        const retry = await ask(complete, llm, system, `${user}\n\n${buildMainClaimsRetryPrompt(rejected)}`, max, signal)
        const second = validate(retry.claims)
        // Primero las válidas de la primera respuesta, después las nuevas.
        valid = [...valid, ...second.valid]
        rejected = second.rejected
        if (countWords(retry.summary) >= countWords(summary)) summary = retry.summary
      } catch (error) {
        if (signal.aborted) throw error
        console.warn(`[${paperId}] afirmaciones principales: el segundo intento falló (${error instanceof Error ? error.message : error})`)
      }
    }
    if (rejected.length > 0) warnings.push(`Main claims: ${rejected.length} proposed claim(s) discarded because their quote does not appear in the paper text`)
    // Una afirmación principal es lo que el artículo presenta en el resumen o las conclusiones; los
    // Resultados son la evidencia con la que se verifica. Si el modelo citó Resultados y el resumen dice
    // lo mismo (aunque con otra cifra: "9.5" frente a "6.4"), se usa la frase del resumen.
    candidates = valid.map((c) => {
      const headline = headlineVersion(c.quote, c.loc.section, structure)
      if (!headline) return c
      const swapped = validate([{ ...c, quote: headline, statement: headline, section: 'Abstract' }]).valid[0]
      if (swapped) console.log(`[${paperId}] afirmación principal tomada del resumen en lugar de ${c.loc.section ?? 'otra sección'}`)
      return swapped ?? c
    })
    // Una cita con dos frases completas son dos afirmaciones ("…binds with high avidity. Amino acids 12-28
    // are required."): se separan para que cada una tenga su propio veredicto.
    candidates = candidates.flatMap((c) => {
      const parts = splitClaimSentences(c.quote)
      if (parts.length < 2) return [c]
      const split = validate(parts.map((p) => ({ ...c, quote: p, statement: p }))).valid
      if (split.length < 2) return [c]
      console.log(`[${paperId}] afirmación con ${split.length} frases separada en ${split.length} afirmaciones`)
      return split
    })
  }

  // 3) Duplicados y tope.
  const deduped = dedupeClaims(candidates)
  let kept = deduped.kept
  if (deduped.dropped.length > 0) console.log(`[${paperId}] afirmaciones principales: ${deduped.dropped.length} duplicada(s) eliminadas`)

  // 4) Alternativa determinista.
  let usedFallback = false
  if (kept.length === 0) {
    usedFallback = true
    const reason = failure ? `the model failed: ${failure}` : response ? 'none of the claims proposed by the model could be validated against the paper text' : 'no model response'
    const fromAbstract = validate(fallbackCandidates(structure, max).map((c) => ({ ...c })))
    kept = dedupeClaims(fromAbstract.valid).kept
    warnings.push(
      kept.length > 0
        ? `Main claims were selected deterministically from the abstract (${reason})`
        : `No main claims could be identified (${reason}; no usable abstract or conclusion sentences)`,
    )
  }
  if (kept.length > max) kept = kept.slice(0, max)

  // 5) Resumen ≤ 150 palabras.
  let finalSummary = summary.replace(/\s+/g, ' ').trim()
  if (countWords(finalSummary) < MIN_SUMMARY_WORDS) {
    const built = fallbackSummary(structure, pdf.title, kept)
    if (built) {
      warnings.push(
        failure !== null
          ? "The summary was taken from the paper's abstract because the model was unavailable (it may not be in English)"
          : "The summary was taken from the paper's abstract (the model did not provide one)",
      )
    }
    finalSummary = built
  }
  if (countWords(finalSummary) > SUMMARY_MAX_WORDS) {
    console.log(`[${paperId}] resumen recortado de ${countWords(finalSummary)} a ≤ ${SUMMARY_MAX_WORDS} palabras`)
    finalSummary = limitWords(finalSummary, SUMMARY_MAX_WORDS)
  }

  // 6) Afirmaciones finales: ubicación, referencias y enlaces a la bibliografía.
  const linkCitations = createCitationLinker(bibliography)
  const mainClaims: MainClaim[] = kept.map((c, i) => {
    const number = i + 1
    const id = `${paperId}-M${String(number).padStart(2, '0')}`
    const references = collectClaimReferences(c.loc.quote, [], c.loc.pageText)
    const section = c.loc.section
    const shortSection = section && section.length > MAX_SECTION_IN_LOCATION ? `${section.slice(0, MAX_SECTION_IN_LOCATION - 1).trimEnd()}…` : section
    return {
      id,
      paperId,
      number,
      page: c.loc.page,
      section,
      location: formatLocation(c.loc.page, shortSection, references, c.loc.line),
      type: c.type,
      importance: 'main',
      statement: c.statement.trim(),
      quote: c.loc.quote,
      quoteMatch: c.loc.quoteMatch,
      references,
      citedReferences: linkCitations(id, c.loc.quote, references),
      ...(c.loc.line !== undefined ? { line: c.loc.line } : {}),
    }
  })
  console.log(`[${paperId}] afirmaciones principales: ${mainClaims.length}${usedFallback ? ' (selección determinista)' : ''}; resumen de ${countWords(finalSummary)} palabras`)
  // Título que da el modelo, solo si está en las primeras páginas (los metadatos del PDF suelen ser genéricos).
  const firstPages = pdf.pages.slice(0, 2).map((p) => p.text).join('\n')
  // En un escaneo el OCR desordena el título: basta con que ≥ 80 % de sus palabras estén en esas páginas.
  const pageWords = new Set(firstPages.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])
  const titleWords = response?.title?.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []
  const wordsFound = titleWords.length >= 3 && titleWords.filter((w) => pageWords.has(w)).length / titleWords.length >= 0.8
  const title = response?.title && response.title.length >= 10 && (verifyQuote(response.title, firstPages, 10) || wordsFound) ? response.title : undefined
  return { summary: finalSummary, mainClaims, warnings, ...(title ? { title } : {}) }
}

/** Llamada al modelo con un reintento si la respuesta no es JSON válido. */
async function ask(
  complete: NonNullable<MainClaimsDeps['complete']>,
  llm: LlmConfig,
  system: string,
  user: string,
  max: number,
  signal: AbortSignal,
): Promise<{ claims: LlmClaim[]; summary: string; title?: string }> {
  let lastError: unknown
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    signal.throwIfAborted()
    try {
      const raw = await complete(
        {
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
          schema: jsonSchemaOf(responseSchema(max)),
          temperature: 0,
          signal,
        },
        llm,
      )
      return parseResponse(raw)
    } catch (error) {
      if (signal.aborted) throw error
      lastError = error
    }
  }
  throw lastError
}

/** Valida cada afirmación por separado (una mal formada no invalida las demás). */
export function parseResponse(raw: string): { claims: LlmClaim[]; summary: string; title?: string } {
  let data: unknown
  try {
    data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))
  } catch {
    throw new Error(`The model did not return valid JSON: ${raw.slice(0, 200)}`)
  }
  const obj = (data ?? {}) as { claims?: unknown; summary?: unknown }
  if (!Array.isArray(obj.claims)) throw new Error('The model response has no "claims" field')
  const claims: LlmClaim[] = []
  for (const item of obj.claims) {
    const parsed = itemSchema.safeParse(item)
    if (!parsed.success) continue
    const type = (CLAIM_TYPES as readonly string[]).includes(parsed.data.type ?? '') ? (parsed.data.type as Claim['type']) : 'result'
    const section = parsed.data.section?.trim()
    claims.push({
      statement: parsed.data.statement,
      quote: parsed.data.quote,
      type,
      section: section && !/^(?:unknown|none|null|n\/?a|-)$/i.test(section) ? section : null,
    })
  }
  const title = typeof (obj as { title?: unknown }).title === 'string' ? ((obj as { title: string }).title.replace(/\s+/g, ' ').trim()) : ''
  return { claims, summary: typeof obj.summary === 'string' ? obj.summary : '', ...(title ? { title } : {}) }
}

const HEADLINE_PARTS = new Set(['abstract', 'conclusion'])

/**
 * Frase del resumen o de las conclusiones que expresa el mismo hallazgo que `quote` (citada de otra
 * sección): comparten al menos 3 raíces de contenido y la mitad de las de cada frase.
 */
export function headlineVersion(quote: string, section: string | null | undefined, structure: PaperStructure): string | null {
  if (HEADLINE_PARTS.has(partOf(section ?? null))) return null
  const stems = new Set(contentTokens(quote).map((t) => t.stem))
  if (stems.size < 3) return null
  // Solo importa cuando el resumen da OTRAS cifras para el mismo hallazgo (si coinciden, no hay nada que verificar aparte).
  const quoteValues = extractNumbers(quote).filter((n) => !n.likelyYear).map((n) => n.value)
  let best: { sentence: string; shared: number } | null = null
  for (const p of structure.paragraphs) {
    if (!HEADLINE_PARTS.has(p.part)) continue
    for (const raw of p.sentences) {
      const sentence = raw.replace(/^(?:Background|Objectives?|Aims?|Methods?|Results?|Findings|Conclusions?|Interpretation)\s*:\s*/i, '')
      const values = extractNumbers(sentence).filter((n) => !n.likelyYear).map((n) => n.value)
      if (values.length === 0 || values.every((v) => quoteValues.includes(v))) continue
      const other = new Set(contentTokens(sentence).map((t) => t.stem))
      let shared = 0
      for (const s of stems) if (other.has(s)) shared++
      if (shared >= 3 && shared / Math.max(stems.size, other.size) >= 0.5 && (!best || shared > best.shared)) best = { sentence, shared }
    }
  }
  return best?.sentence ?? null
}

/** Frases completas de una cita (≥ 6 palabras cada una); las abreviaturas ("Fig. 2", "et al.") no cortan. */
export function splitClaimSentences(quote: string): string[] {
  const pieces = quote.trim().split(/(?<=[.!?])\s+(?=[A-Z])/)
  const out: string[] = []
  for (const piece of pieces) {
    const prev = out.at(-1)
    if (prev && /(?:\b(?:fig|figs|ref|refs|eq|no|vs|al|e\.g|i\.e|approx)|\b[A-Z])\.$/i.test(prev)) out[out.length - 1] = `${prev} ${piece}`
    else out.push(piece)
  }
  // Una frase que depende de la anterior ("It was lower…", "However, …") no se entiende sola: no se separa.
  const dependent = out.slice(1).some((s) => /^(?:it|its|this|these|those|they|their|such|however|moreover|furthermore|in addition|also|thus|therefore|both|the latter|the former)\b/i.test(s))
  if (dependent) return [quote.trim()]
  return out.filter((s) => s.split(/\s+/).length >= 6).length === out.length ? out : [quote.trim()]
}
