import * as z from 'zod'
import { findBibliography, type BibliographyLayout } from '../lib/bibliography.js'
import { completeJson, describeLlm } from '../lib/llm.js'
import type { PdfDocument } from '../lib/pdf.js'
import { collectClaimReferences, normalizeForMatch, type References } from '../lib/references.js'
import { buildClaimsUserPrompt, CLAIMS_SYSTEM_PROMPT } from '../prompts/claims.js'
import { createCitationLinker, parseBibliography, type BibliographyEntry } from './bibliography.js'
import type { Submission } from './submission.js'

const CLAIM_TYPES = ['result', 'comparison', 'conclusion', 'method', 'hypothesis', 'background'] as const

const llmClaimSchema = z.object({
  statement: z.string().min(1),
  quote: z.string().min(1),
  type: z.enum(CLAIM_TYPES),
  importance: z.enum(['main', 'secondary']),
  section: z.string().nullable(),
  evidence: z.array(z.string()),
})

/** Tope de afirmaciones por página: acota la salida y evita bucles de generación. */
const MAX_CLAIMS_PER_PAGE = 12

const llmResponseSchema = z.object({ claims: z.array(llmClaimSchema).max(MAX_CLAIMS_PER_PAGE) })

const { $schema: _ignored, ...responseJsonSchema } = z.toJSONSchema(llmResponseSchema)

/** Páginas muy largas se recortan para no exceder el contexto del modelo local. */
const MAX_PAGE_CHARS = 12_000
const MIN_PAGE_CHARS = 80
const MAX_ATTEMPTS = 2

export type QuoteMatch = 'exact' | 'approximate' | 'not_found'

export type Claim = {
  id: string
  paperId: string
  page: number
  section: string | null
  location: string
  type: (typeof CLAIM_TYPES)[number]
  importance: 'main' | 'secondary'
  statement: string
  quote: string
  /** Si la cita textual se encontró en el texto de la página (trazabilidad). */
  quoteMatch: QuoteMatch
  references: References
  /** IDs de las entradas de la bibliografía que cita (ver `ClaimsReport.bibliography`). */
  citedReferences: string[]
}

export type DiscardedClaim = { page: number; statement: string; quote: string; reason: string }

export type PageReport = {
  page: number
  status: 'analyzed' | 'skipped' | 'failed' | 'bibliography'
  reason?: string
  claims: number
  /** Entradas de la bibliografía que empiezan en esta página. */
  bibliographyEntries?: number
  durationMs?: number
}

export type ClaimsReport = {
  paperId: string
  fileName: string
  title: string | null
  totalPages: number
  llm: ReturnType<typeof describeLlm>
  durationMs: number
  submission: Submission
  bibliography: BibliographyEntry[]
  claims: Claim[]
  discardedClaims: DiscardedClaim[]
  pages: PageReport[]
  warnings: string[]
}

export type ClaimsProgress =
  | { type: 'start'; paperId: string; totalPages: number; pagesToAnalyze: number; submission: Submission }
  | { type: 'bibliography'; entries: BibliographyEntry[] }
  | { type: 'page-start'; page: number }
  | { type: 'page-done'; report: PageReport; claims: Claim[] }

export type ExtractClaimsParams = {
  paperId: string
  fileName: string
  pdf: PdfDocument
  submission: Submission
  /** Avisos previos al análisis (p. ej. del envío) que se añaden al reporte. */
  warnings?: string[]
  /** Cancela el análisis (p. ej. si el cliente cierra la conexión). */
  signal?: AbortSignal
  onProgress?: (event: ClaimsProgress) => void | Promise<void>
}

export async function extractClaims(params: ExtractClaimsParams): Promise<ClaimsReport> {
  const { paperId, fileName, pdf, submission, signal, onProgress } = params
  const started = Date.now()
  const claims: Claim[] = []
  const discarded: DiscardedClaim[] = []
  const pageReports: PageReport[] = []
  const warnings: string[] = [...(params.warnings ?? [])]
  const seen = new Set<string>()
  let previousSection: string | null = null

  // 1) Localizar la bibliografía (determinista) para saber qué páginas pasan por el modelo.
  const layout = findBibliography(pdf.pages)
  warnings.push(...layout.warnings)
  const plan = planPages(layout)
  await onProgress?.({
    type: 'start',
    paperId,
    totalPages: pdf.totalPages,
    pagesToAnalyze: plan.filter((p) => p.status === 'analyze').length,
    submission,
  })

  // 2) Estructurar la bibliografía antes de las afirmaciones, para enlazarlas al crearlas.
  const bibliography = await parseBibliography({ paperId, layout, signal })
  warnings.push(...bibliography.warnings)
  await onProgress?.({ type: 'bibliography', entries: bibliography.entries })
  const linkCitations = createCitationLinker(bibliography.entries)
  console.log(`[${paperId}] bibliografía: ${bibliography.entries.length} entradas (${layout.style ?? 'sin estilo'})`)

  const finishPage = async (report: PageReport, pageClaims: Claim[] = []) => {
    pageReports.push(report)
    await onProgress?.({ type: 'page-done', report, claims: pageClaims })
  }

  // 3) Afirmaciones página a página.
  for (const { page, text, status, reason, bibliographyEntries } of plan) {
    signal?.throwIfAborted()
    if (status === 'bibliography') {
      await finishPage({ page, status: 'bibliography', reason, claims: 0, bibliographyEntries })
      continue
    }
    if (status === 'skipped') {
      await finishPage({ page, status: 'skipped', reason, claims: 0 })
      continue
    }
    const entriesOnPage = bibliographyEntries > 0 ? { bibliographyEntries } : {}

    let pageText = text
    if (pageText.length > MAX_PAGE_CHARS) {
      warnings.push(`Page ${page}: text truncated from ${pageText.length} to ${MAX_PAGE_CHARS} characters`)
      pageText = pageText.slice(0, MAX_PAGE_CHARS)
    }

    const pageStarted = Date.now()
    console.log(`[${paperId}] analizando página ${page}/${pdf.totalPages}...`)
    await onProgress?.({ type: 'page-start', page })

    let llmClaims: z.infer<typeof llmClaimSchema>[]
    try {
      const result = await requestPageClaims(
        { title: pdf.title, page, totalPages: pdf.totalPages, previousSection, text: pageText },
        signal,
      )
      llmClaims = result.claims
      if (result.discarded > 0) warnings.push(`Page ${page}: ${result.discarded} malformed claim(s) discarded`)
    } catch (error) {
      if (signal?.aborted) throw error
      const reason = error instanceof Error ? error.message : String(error)
      warnings.push(`Page ${page}: ${reason}`)
      await finishPage({ page, status: 'failed', reason, claims: 0, ...entriesOnPage, durationMs: Date.now() - pageStarted })
      continue
    }

    const pageClaims: Claim[] = []
    for (const raw of llmClaims) {
      const key = normalizeForMatch(raw.statement)
      if (seen.has(key)) continue
      seen.add(key)

      // Sin cita localizable no hay trazabilidad: suele ser una alucinación del modelo.
      const quoteMatch = matchQuote(raw.quote, text)
      if (quoteMatch === 'not_found') {
        discarded.push({ page, statement: raw.statement.trim(), quote: raw.quote.trim(), reason: 'quote not found in the page text' })
        continue
      }

      const section = raw.section?.trim() || previousSection
      const references = collectClaimReferences(raw.quote, raw.evidence, text)
      const id = `${paperId}-C${String(claims.length + 1).padStart(3, '0')}`
      const claim: Claim = {
        id,
        paperId,
        page,
        section,
        location: formatLocation(page, section, references),
        type: raw.type,
        importance: raw.importance,
        statement: raw.statement.trim(),
        quote: raw.quote.trim(),
        quoteMatch,
        references,
        citedReferences: linkCitations(id, raw.quote, references),
      }
      claims.push(claim)
      pageClaims.push(claim)
    }

    const lastSection = llmClaims.findLast((c) => c.section?.trim())?.section?.trim()
    if (lastSection) previousSection = lastSection

    const durationMs = Date.now() - pageStarted
    await finishPage({ page, status: 'analyzed', claims: pageClaims.length, ...entriesOnPage, durationMs }, pageClaims)
    console.log(`[${paperId}] página ${page}: ${pageClaims.length} afirmaciones (${(durationMs / 1000).toFixed(1)}s)`)
  }

  const analyzed = pageReports.filter((p) => p.status === 'analyzed' || p.status === 'failed')
  if (analyzed.length > 0 && analyzed.every((p) => p.status === 'failed')) {
    throw new LlmUnavailableError(`No page could be analyzed. Last error: ${analyzed.at(-1)?.reason}`)
  }

  if (discarded.length > 0) {
    warnings.push(`${discarded.length} claim(s) discarded because their quote does not appear on the page (see discardedClaims)`)
  }

  return {
    paperId,
    fileName,
    title: pdf.title,
    totalPages: pdf.totalPages,
    llm: describeLlm(),
    durationMs: Date.now() - started,
    submission,
    bibliography: bibliography.entries,
    claims,
    discardedClaims: discarded,
    pages: pageReports,
    warnings,
  }
}

export class LlmUnavailableError extends Error {}

async function requestPageClaims(input: Parameters<typeof buildClaimsUserPrompt>[0], signal?: AbortSignal) {
  let lastError: unknown
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    signal?.throwIfAborted()
    try {
      const raw = await completeJson({
        messages: [
          { role: 'system', content: CLAIMS_SYSTEM_PROMPT },
          { role: 'user', content: buildClaimsUserPrompt(input) },
        ],
        schema: responseJsonSchema,
        signal,
      })
      return parseClaims(raw)
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

/** Valida cada afirmación por separado para no perder la página entera por una mal formada. */
function parseClaims(raw: string) {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error(`The model did not return valid JSON: ${raw.slice(0, 200)}`)
  }
  const items = (data as { claims?: unknown })?.claims
  if (!Array.isArray(items)) throw new Error('The model response has no "claims" field')

  const claims: z.infer<typeof llmClaimSchema>[] = []
  for (const item of items) {
    const parsed = llmClaimSchema.safeParse(item)
    if (parsed.success) claims.push(parsed.data)
  }
  return { claims, discarded: items.length - claims.length }
}

type PlannedPage = {
  page: number
  /** Texto sin la bibliografía: es lo que se envía al modelo. */
  text: string
  status: 'analyze' | 'skipped' | 'bibliography'
  reason?: string
  bibliographyEntries: number
}

/**
 * Decide qué hacer con cada página: la bibliografía no tiene afirmaciones, pero el resto de una
 * página mixta (y los apéndices posteriores) sí se analizan.
 */
function planPages(layout: BibliographyLayout): PlannedPage[] {
  const entriesPerPage = new Map<number, number>()
  for (const e of layout.entries) entriesPerPage.set(e.page, (entriesPerPage.get(e.page) ?? 0) + 1)

  return layout.pages.map(({ page, body, bibliography }) => {
    const bibliographyEntries = entriesPerPage.get(page) ?? 0
    if (body.trim().length >= MIN_PAGE_CHARS) return { page, text: body, status: 'analyze', bibliographyEntries }
    if (bibliography.trim()) return { page, text: body, status: 'bibliography', reason: 'bibliography', bibliographyEntries }
    return { page, text: body, status: 'skipped', reason: 'not enough text (scanned or figure-only page?)', bibliographyEntries }
  })
}

function matchQuote(quote: string, pageText: string): QuoteMatch {
  const q = normalizeForMatch(quote)
  const p = normalizeForMatch(pageText)
  if (p.includes(q)) return 'exact'

  // Tolerancia a errores de extracción del PDF: la mayoría de palabras de la cita están en la página.
  const pageWords = new Set(p.split(/\W+/).filter(Boolean))
  const quoteWords = q.split(/\W+/).filter(Boolean)
  if (quoteWords.length === 0) return 'not_found'
  const hits = quoteWords.filter((w) => pageWords.has(w)).length
  return hits / quoteWords.length >= 0.85 ? 'approximate' : 'not_found'
}

function formatLocation(page: number, section: string | null, refs: References): string {
  const parts = [`p. ${page}`]
  if (section) parts.push(`§ ${section}`)
  parts.push(...refs.figures, ...refs.tables, ...refs.supplementary)
  return parts.join(', ')
}
