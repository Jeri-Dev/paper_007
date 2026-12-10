import * as z from 'zod'
import { findBibliography, type BibliographyLayout } from '../lib/bibliography.js'
import { completeJson, describeLlm } from '../lib/llm.js'
import { quoteLineInPage } from '../lib/markdown-paper.js'
import type { PaperTable, PaperTableRow } from '../lib/paper-tables.js'
import type { PdfDocument, PdfPage } from '../lib/pdf.js'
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
  /** Artículos en Markdown: línea (1-based) del .md donde empieza la cita. */
  line?: number
  /** Afirmación generada a partir de una fila de una tabla del artículo (no por el modelo). */
  tableRow?: TableRow
}

/**
 * Fila de una tabla del artículo convertida en afirmación verificable. `label` es el valor de la
 * primera columna (p. ej. un nivel de una variable categórica: "Acción"); cada celda conserva su
 * cabecera, que indica la magnitud ("n", "Proporción satisfecha", "Valoración media").
 */
export type TableRow = {
  /** Título o pie de la tabla ("Table 2: …", o el encabezado de la sección que la contiene). */
  table: string
  /** Cabecera de la primera columna ("Género"). */
  labelHeader: string
  label: string
  cells: { header: string; value: string }[]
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

/**
 * Material del artículo para el flujo v4 (etapa `extract`): bibliografía estructurada y tablas,
 * SIN extraer afirmaciones página a página (las afirmaciones principales salen de la etapa `claims`).
 */
export type PaperMaterials = {
  paperId: string
  fileName: string
  title: string | null
  totalPages: number
  llm: ReturnType<typeof describeLlm>
  durationMs: number
  bibliography: BibliographyEntry[]
  /** Tablas detectadas en el artículo (las mismas de `pdf.tables`). */
  tables: number
  /** Páginas que contienen la bibliografía. */
  bibliographyPages: number[]
  warnings: string[]
}

export type ExtractMaterialsParams = Pick<ExtractClaimsParams, 'paperId' | 'fileName' | 'pdf' | 'warnings' | 'signal'> & {
  onBibliography?: (entries: BibliographyEntry[]) => void
}

/** Bibliografía (localización determinista + estructurado con el modelo, con respaldo por regex) y tablas. */
export async function extractPaperMaterials(params: ExtractMaterialsParams): Promise<PaperMaterials> {
  const { paperId, fileName, pdf, signal } = params
  const started = Date.now()
  const warnings: string[] = [...(params.warnings ?? [])]
  const layout = findBibliography(pdf.pages)
  warnings.push(...layout.warnings)
  const bibliography = await parseBibliography({ paperId, layout, signal })
  warnings.push(...bibliography.warnings)
  params.onBibliography?.(bibliography.entries)
  console.log(`[${paperId}] bibliografía: ${bibliography.entries.length} entradas (${layout.style ?? 'sin estilo'}); tablas: ${pdf.tables?.length ?? 0}`)
  const bibliographyPages = layout.pages.filter((p) => p.bibliography.trim()).map((p) => p.page)
  return {
    paperId,
    fileName,
    title: pdf.title,
    totalPages: pdf.totalPages,
    llm: describeLlm(),
    durationMs: Date.now() - started,
    bibliography: bibliography.entries,
    tables: pdf.tables?.length ?? 0,
    bibliographyPages,
    warnings,
  }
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
  const pagesByNumber = new Map(pdf.pages.map((p) => [p.page, p]))
  // Filas de las tablas del artículo, por página: cada una será una afirmación (sin modelo).
  const tableRowsByPage = new Map<number, { table: PaperTable; row: PaperTableRow }[]>()
  for (const table of pdf.tables ?? []) {
    const list = tableRowsByPage.get(table.page) ?? []
    for (const row of table.rows) list.push({ table, row })
    tableRowsByPage.set(table.page, list)
  }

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

    let llmClaims: z.infer<typeof llmClaimSchema>[] = []
    let failure: string | null = null
    try {
      const result = await requestPageClaims(
        { title: pdf.title, page, totalPages: pdf.totalPages, previousSection, text: pageText },
        signal,
      )
      llmClaims = result.claims
      if (result.discarded > 0) warnings.push(`Page ${page}: ${result.discarded} malformed claim(s) discarded`)
    } catch (error) {
      if (signal?.aborted) throw error
      failure = error instanceof Error ? error.message : String(error)
      warnings.push(`Page ${page}: ${failure}`)
    }

    // Filas de tabla de esta página cuya cita está en el texto analizado (fuera de la bibliografía).
    const tableRows = (tableRowsByPage.get(page) ?? [])
      .map((r) => ({ ...r, quoteMatch: matchQuote(r.row.quote, text), main: false }))
      .filter((r) => r.quoteMatch !== 'not_found')
    const rowsByQuote = new Map(tableRows.map((r) => [quoteKey(r.row.quote), r]))

    const pageClaims: Claim[] = []
    for (const raw of llmClaims) {
      // El modelo copió una fila de tabla: se sustituye por la afirmación (estructurada) de esa fila.
      const row = rowsByQuote.get(quoteKey(raw.quote))
      if (row) {
        if (raw.importance === 'main') row.main = true
        continue
      }
      const key = normalizeForMatch(raw.statement)
      if (seen.has(key)) continue
      seen.add(key)

      // Sin cita localizable no hay trazabilidad: suele ser una alucinación del modelo.
      const quoteMatch = matchQuote(raw.quote, text)
      if (quoteMatch === 'not_found') {
        discarded.push({ page, statement: raw.statement.trim(), quote: raw.quote.trim(), reason: 'quote not found in the page text' })
        continue
      }

      // El modelo a veces rellena la sección con "unknown"/"none": se trata como sin sección.
      const section = cleanSection(raw.section) || previousSection
      const references = collectClaimReferences(raw.quote, raw.evidence, text)
      const id = `${paperId}-C${String(claims.length + 1).padStart(3, '0')}`
      // Markdown: la línea del .md donde empieza la cita (si no se localiza, el inicio del tramo).
      const source = pagesByNumber.get(page)
      const line = typeof source?.startLine === 'number' ? (quoteLineInPage(source, raw.quote) ?? source.startLine) : undefined
      const claim: Claim = {
        id,
        paperId,
        page,
        section,
        location: formatLocation(page, section, references, line),
        type: raw.type,
        importance: raw.importance,
        statement: raw.statement.trim(),
        quote: raw.quote.trim(),
        quoteMatch,
        references,
        citedReferences: linkCitations(id, raw.quote, references),
        ...(line !== undefined ? { line } : {}),
      }
      claims.push(claim)
      pageClaims.push(claim)
    }

    // Una afirmación por fila de tabla (determinista), tras las del modelo de la misma página.
    for (const r of tableRows) {
      const id = `${paperId}-C${String(claims.length + 1).padStart(3, '0')}`
      const claim = tableRowClaim({ id, paperId, page, pageText: text, source: pagesByNumber.get(page), ...r, linkCitations })
      const key = normalizeForMatch(claim.statement)
      if (seen.has(key)) continue
      seen.add(key)
      claims.push(claim)
      pageClaims.push(claim)
    }

    const lastSection = cleanSection(llmClaims.findLast((c) => cleanSection(c.section))?.section)
    if (lastSection) previousSection = lastSection

    const durationMs = Date.now() - pageStarted
    if (failure !== null) {
      await finishPage({ page, status: 'failed', reason: failure, claims: pageClaims.length, ...entriesOnPage, durationMs }, pageClaims)
      continue
    }
    await finishPage({ page, status: 'analyzed', claims: pageClaims.length, ...entriesOnPage, durationMs }, pageClaims)
    console.log(`[${paperId}] página ${page}: ${pageClaims.length} afirmaciones (${(durationMs / 1000).toFixed(1)}s)`)
  }

  // Filas de una tabla que cita una afirmación principal ("Table 2 shows…"): también son principales.
  const mainTables = new Set(claims.filter((c) => !c.tableRow && c.importance === 'main').flatMap((c) => c.references.tables))
  for (const c of claims) {
    if (c.tableRow && c.importance !== 'main' && c.references.tables.some((t) => mainTables.has(t) && c.tableRow!.table.startsWith(t))) {
      c.importance = 'main'
    }
  }
  const fromTables = claims.filter((c) => c.tableRow).length
  if (fromTables > 0) console.log(`[${paperId}] ${fromTables} afirmaciones a partir de filas de tablas`)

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

/** Clave para comparar citas: sin mayúsculas, espacios ni puntuación final. */
function quoteKey(quote: string): string {
  return normalizeForMatch(quote).replace(/[\s.;,:]+$/, '')
}

const MAX_LOCATION_TITLE = 80

export type TableRowClaimInput = {
  id: string
  paperId: string
  page: number
  /** Texto analizado de la página (sin la bibliografía). */
  pageText: string
  source: PdfPage | undefined
  table: PaperTable
  row: PaperTableRow
  quoteMatch: QuoteMatch
  /** Una afirmación principal del modelo era esta misma fila. */
  main: boolean
  linkCitations: (claimId: string, quote: string, refs: References) => string[]
}

/**
 * Afirmación a partir de una fila de tabla: "Título — Acción: n = 57; Proporción satisfecha = 64.9%".
 * Su cita es la fila tal como aparece en la página y `tableRow` conserva la estructura (celda → cabecera)
 * para que la verificación de datos compare cada valor con su magnitud.
 */
export function tableRowClaim(input: TableRowClaimInput): Claim {
  const { id, paperId, page, pageText, source, table, row, quoteMatch } = input
  const cells = row.cells.filter((c) => c.value.trim() && !/^[-–—]$/.test(c.value.trim()))
  const references = collectClaimReferences(row.quote, [], pageText)
  if (table.label && !references.tables.includes(table.label)) references.tables.unshift(table.label)
  const line = row.line ?? (typeof source?.startLine === 'number' ? (quoteLineInPage(source, row.quote) ?? source.startLine) : undefined)
  // En la ubicación, el título (recortado) y las tablas que este no nombra ya.
  const shortTitle = table.title.length > MAX_LOCATION_TITLE ? `${table.title.slice(0, MAX_LOCATION_TITLE - 1).trimEnd()}…` : table.title
  const locationRefs = { ...references, tables: references.tables.filter((t) => !table.title.startsWith(t)) }
  return {
    id,
    paperId,
    page,
    section: table.title,
    location: formatLocation(page, shortTitle, locationRefs, line),
    type: 'result',
    importance: input.main ? 'main' : 'secondary',
    statement: `${table.title} — ${row.label}: ${cells.map((c) => `${c.header} = ${c.value}`).join('; ')}`,
    quote: row.quote,
    quoteMatch,
    references,
    citedReferences: input.linkCitations(id, row.quote, references),
    ...(line !== undefined ? { line } : {}),
    tableRow: { table: table.title, labelHeader: table.labelHeader, label: row.label, cells },
  }
}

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

function cleanSection(section: string | null | undefined): string | null {
  const s = section?.trim()
  return s && !/^(?:unknown|none|n\/?a|null|not specified|-)$/i.test(s) ? s : null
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

/** "p. 3, § Results, Table 2" (PDF) o "line 120, § Results, Table 2" (Markdown). */
export function formatLocation(page: number, section: string | null, refs: References, line?: number): string {
  const parts = [line !== undefined ? `line ${line}` : `p. ${page}`]
  if (section) parts.push(`§ ${section}`)
  parts.push(...refs.figures, ...refs.tables, ...refs.supplementary)
  return parts.join(', ')
}
