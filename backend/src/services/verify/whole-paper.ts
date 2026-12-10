// Etapa "paper" con el artículo COMPLETO a la vista (modelos de API): el modelo lee todo el texto (página
// a página), los suplementos, las correcciones y las notas de los autores, y juzga cada afirmación
// principal. El código no juzga: valida cada cita (literal, en la página indicada, que no sea la propia
// frase de la afirmación ni un resumen que la repite) y la convierte en una ubicación exacta.
//   - verified/contradicted sin ninguna cita válida → se pregunta una vez más con los motivos del rechazo;
//     si sigue sin cita válida → cannot_assess;
//   - verified cuyas citas no contienen ninguna de las cifras de la afirmación → cannot_assess.
// Si el texto es demasiado largo o el modelo no responde, se usa la verificación por fragmentos (paper.ts).

import * as z from 'zod'
import { completeJson, type ChatMessage } from '../../lib/llm.js'
import { jsonSchemaOf, parseJsonLoose, verifyQuote } from '../../lib/llm-ask.js'
import { extractNumbers, numbersMatch, type ExtractedNumber } from '../../lib/numbers.js'
import type { PdfDocument } from '../../lib/pdf.js'
import { termSet, intersectionSize } from '../../lib/text-similarity.js'
import { buildWholePaperPrompt, buildWholePaperRetryPrompt } from '../../prompts/whole-paper.js'
import { MAX_PAPER_CHARS, paperFits, paperPrefix } from './paper-context.js'
import type { ContextDocument, SupplementDocument } from '../checks/types.js'
import type { Evidence, EvidenceRegistry } from '../evidence/types.js'
import { createQuoteLocator, isRejection, looseForm } from '../main-claims/quotes.js'
import { partOf, readStructure } from '../main-claims/sections.js'
import type { Progress } from '../review-dossier/interfaces.js'
import type { Citation, ClaimVerification, EvidenceKind, MainClaim, PaperIssue } from '../review-dossier/types.js'
import { dedupeCitations, evidenceCitation, evidenceKindOf, sourceCitation } from './citations.js'
import { claimsSubmittedTableMissing, submittedTableIds } from './submitted-tables.js'

export type VerifyWholePaperInput = {
  paperId: string
  claims: MainClaim[]
  pdf: PdfDocument
  paperFile: string
  supplements: SupplementDocument[]
  contextDocs: ContextDocument[]
  registry: EvidenceRegistry
  /** Archivos de datos y código entregados (se comprueban aparte; el modelo no debe darlos por ausentes). */
  submittedFiles?: string[]
  signal: AbortSignal
  progress: Progress
}

/** null: no se pudo (texto demasiado largo o modelo sin respuesta) → el pipeline usa la verificación por fragmentos. */
/** Para auditar: respuestas del modelo, citas rechazadas (con el motivo) y problemas descartados. */
export type WholePaperTrace = { responses: string[]; rejected: Rejected[]; droppedIssues: { text: string; reason: string }[] }

export type VerifyWholePaper = (input: VerifyWholePaperInput) => Promise<{ verification: ClaimVerification[]; issues: PaperIssue[]; trace?: WholePaperTrace } | null>

export { MAX_PAPER_CHARS }
const MAX_EXTRAS_CHARS = 120_000
const MAX_CITATIONS = 4

const EvidenceSchema = z.object({
  quote: z.string(),
  /** "paper", "supplement:<ruta>" o "file:<ruta>". */
  source: z.string(),
  page: z.number(),
  role: z.enum(['supports', 'contradicts']),
})
const ResultSchema = z.object({
  claimId: z.string(),
  verdict: z.enum(['verified', 'contradicted', 'cannot_assess']),
  rationale: z.string(),
  evidence: z.array(EvidenceSchema),
})
const IssueSchema = z.object({
  kind: z.enum(['problem', 'missing']),
  text: z.string(),
  evidence: z.array(EvidenceSchema.omit({ role: true })),
})
const ResponseSchema = z.object({ results: z.array(ResultSchema), issues: z.array(IssueSchema) })

// Lectura tolerante (con el esquema en las instrucciones el modelo a veces escribe la página como texto u
// omite un campo): lo que falta toma un valor seguro y la validación de las citas decide después.
const LenientEvidence = z.object({
  quote: z.string().catch(''),
  source: z.string().catch('paper'),
  page: z.coerce.number().catch(0),
  role: z.enum(['supports', 'contradicts']).catch('supports'),
})
const ParseSchema = z.object({
  results: z.array(
    z.object({
      claimId: z.string(),
      verdict: z.enum(['verified', 'contradicted', 'cannot_assess']).catch('cannot_assess'),
      rationale: z.string().catch(''),
      evidence: z.array(LenientEvidence).catch([]),
    }),
  ),
  /** Puede faltar (la segunda vuelta solo repite afirmaciones). */
  issues: z
    .array(z.object({ kind: z.enum(['problem', 'missing']).catch('missing'), text: z.string().catch(''), evidence: z.array(LenientEvidence).catch([]) }))
    .catch([]),
})
type ModelIssue = z.infer<typeof IssueSchema>
const MAX_PROBLEMS = 5
const MAX_MISSING = 3
type ModelResult = z.infer<typeof ResultSchema>
type ModelEvidence = z.infer<typeof EvidenceSchema>

export type Completer = (messages: ChatMessage[], schema: Record<string, unknown>, signal: AbortSignal, structured?: boolean) => Promise<string>
// El esquema va en las instrucciones: así el comienzo común (rol + artículo) se lee de la caché de prompts
// en todas las llamadas que leen el artículo, aunque cada una pida otro esquema.
const defaultCompleter: Completer = (messages, schema, signal, structured) => completeJson({ messages, schema, signal, schemaInPrompt: !structured })

type Validated = { citation: Citation; kind: EvidenceKind; role: ModelEvidence['role']; text: string }
export type Rejected = { claimId: string; quote: string; reason: string }

export function createVerifyWholePaper(complete: Completer = defaultCompleter): VerifyWholePaper {
  return async (input) => {
    const { paperId, claims, pdf, signal, progress } = input
    if (claims.length === 0) return { verification: [], issues: [] }
    if (!paperFits(pdf)) {
      console.warn(`[${paperId}] artículo demasiado largo para leerlo completo (más de ${MAX_PAPER_CHARS} caracteres): verificación por fragmentos`)
      return null
    }
    const validator = createEvidenceValidator(input)
    const prompt = buildWholePaperPrompt({
      extras: extrasText(input),
      claims: claims.map((c) => ({ id: c.id, number: c.number, text: c.quote || c.statement, location: c.location })),
    })
    const schema = jsonSchemaOf(ResponseSchema)
    // Comienzo común con el reanálisis (rol + artículo, en caché); después, la tarea.
    const messages: ChatMessage[] = [...paperPrefix(pdf), { role: 'user', content: prompt }]

    progress({ message: `Reading the whole paper and checking ${claims.length} main claim${claims.length === 1 ? '' : 's'}`, done: 0, total: claims.length })
    const first = await ask(complete, messages, schema, signal, paperId)
    if (!first) return null
    const responses = [first.raw]
    const allRejected: Rejected[] = []
    let results = indexResults(first.parsed.results, claims)

    // Validación; las que quedan sin cita válida se preguntan una vez más con los motivos.
    progress({ message: 'Validating the quoted evidence' })
    let checked = new Map(claims.map((c) => [c.id, validator.check(c, results.get(c.id))]))
    const retry = claims.filter((c) => needsRetry(results.get(c.id), checked.get(c.id)!))
    if (retry.length > 0) {
      const rejected = retry.flatMap((c) => checked.get(c.id)!.rejected)
      const second = await ask(
        complete,
        [...messages, { role: 'assistant', content: first.raw }, { role: 'user', content: buildWholePaperRetryPrompt(rejected) }],
        schema,
        signal,
        paperId,
      )
      allRejected.push(...rejected)
      if (second) {
        responses.push(second.raw)
        const again = indexResults(second.parsed.results, retry)
        for (const c of retry) {
          const r = again.get(c.id)
          if (!r) continue
          const v = validator.check(c, r)
          if (!needsRetry(r, v)) {
            results.set(c.id, r)
            checked.set(c.id, v)
          }
        }
      }
    }

    const verification = claims.map((c) => finalVerdict(c, results.get(c.id), checked.get(c.id)!))
    const dropped: WholePaperTrace['droppedIssues'] = []
    const issues = validIssues(first.parsed.issues, validator, dropped, input.submittedFiles ?? [])
    progress({ done: claims.length, total: claims.length })
    const trace: WholePaperTrace = { responses, rejected: [...allRejected, ...[...checked.values()].flatMap((c) => c.rejected)], droppedIssues: dropped }
    return { verification, issues, trace }
  }
}

export const verifyWholePaper: VerifyWholePaper = createVerifyWholePaper()

async function ask(complete: Completer, messages: ChatMessage[], schema: Record<string, unknown>, signal: AbortSignal, paperId: string) {
  // Primero con el esquema en las instrucciones (comparte la caché del artículo); si la respuesta no sirve,
  // una vez más con salida estructurada, antes de recurrir a la verificación por fragmentos.
  for (const structured of [false, true]) {
    try {
      const raw = await complete(messages, schema, signal, structured)
      const parsed = ParseSchema.safeParse(parseJsonLoose(raw))
      if (!parsed.success) {
        const issue = parsed.error.issues[0]
        throw new Error(`invalid format at ${issue?.path.join('.') || 'root'} (${issue?.message ?? 'unexpected shape'}): ${raw.slice(0, 160)}`)
      }
      return { raw, parsed: parsed.data as { results: ModelResult[]; issues: ModelIssue[] } }
    } catch (error) {
      if (signal.aborted) throw error
      console.warn(`[${paperId}] verificación con el artículo completo: el modelo falló${structured ? '' : ' (se reintenta con salida estructurada)'} (${error instanceof Error ? error.message : error})`)
    }
  }
  return null
}

function indexResults(results: ModelResult[], claims: MainClaim[]): Map<string, ModelResult> {
  const ids = new Set(claims.map((c) => c.id))
  const map = new Map<string, ModelResult>()
  for (const r of results) if (ids.has(r.claimId) && !map.has(r.claimId)) map.set(r.claimId, r)
  return map
}

function needsRetry(result: ModelResult | undefined, checked: { valid: Validated[] }): boolean {
  if (!result || result.verdict === 'cannot_assess') return false
  const role = result.verdict === 'verified' ? 'supports' : 'contradicts'
  return !checked.valid.some((v) => v.role === role)
}

function extrasText(input: VerifyWholePaperInput): string {
  const parts: string[] = []
  for (const s of input.supplements) {
    for (const p of s.pdf.pages) parts.push(`[Supplement ${s.path} · Page ${p.page}]\n${p.text}`)
  }
  for (const d of input.contextDocs) parts.push(`[File ${d.path}]\n${d.text}`)
  if (input.submittedFiles?.length) {
    parts.push(`[Data and code files submitted with the paper — checked separately by re-running and recomputing them; do not report them as missing]\n${input.submittedFiles.join('\n')}`)
  }
  const text = parts.join('\n\n')
  return text.length > MAX_EXTRAS_CHARS ? `${text.slice(0, MAX_EXTRAS_CHARS)}\n[…truncated]` : text
}

// --- Validación de las citas ---

/** Cifras de una afirmación que la identifican (sin años ni enteros pequeños sueltos). */
export function strongNumbers(text: string): ExtractedNumber[] {
  return extractNumbers(text).filter((n) => !n.likelyYear && (n.decimals > 0 || n.percent || Math.abs(n.value) >= 10))
}

export function createEvidenceValidator(input: Pick<VerifyWholePaperInput, 'paperId' | 'pdf' | 'paperFile' | 'supplements' | 'contextDocs' | 'registry'>) {
  const { paperId, pdf, registry } = input
  const structure = readStructure(pdf, input.paperFile)
  const locator = createQuoteLocator(pdf, structure.units, structure.markdown)
  const correctionPaths = new Set(registry.items.filter((e) => e.source.kind === 'correction').map((e) => e.source.path))
  const paperItems = registry.items.filter((e) => e.source.kind === 'paper')

  /** Elemento del registro más preciso (fila de tabla, pie de figura, frase) que contiene la cita. */
  const registryItem = (items: Evidence[], quote: string, page: number): Evidence | null => {
    const q = looseForm(quote)
    if (q.length < 8) return null
    const candidates = items.filter((e) => {
      const p = e.location.type === 'paper' || e.location.type === 'supplement' ? e.location.page : null
      if (p !== page) return false
      const t = looseForm(e.text)
      return t.length >= 8 && (t.includes(q) || q.includes(t))
    })
    // Una frase de prosa no es una fila de tabla: si la maquetación metió el párrafo en la zona de una tabla
    // (escaneos), la cita queda con página y sección, sin la etiqueta de la tabla.
    const words = quote.trim().split(/\s+/)
    const prose = words.length >= 12 && words.filter((w) => /\d/.test(w)).length / words.length <= 0.2
    if (prose) {
      for (let k = candidates.length - 1; k >= 0; k--) {
        const loc = candidates[k]!.location
        if (loc.type === 'paper' && loc.table && !loc.figure) candidates.splice(k, 1)
      }
    }
    // Primero las que contienen toda la cita; entre ellas, la más corta (la más precisa).
    candidates.sort((a, b) => Number(looseForm(b.text).includes(q)) - Number(looseForm(a.text).includes(q)) || a.text.length - b.text.length)
    return candidates.find((e) => looseForm(e.text).includes(q)) ?? null
  }

  /** Cita corta de una fila de tabla ("Odds ratio 1.12 1.07–1.17"): vale si está en una fila o celda de esa página. */
  const tableRowCitation = (quote: string, page: number): { item: Evidence; quote: string } | null => {
    const q = looseForm(quote)
    if (q.length < 6 || !/\d/.test(quote)) return null
    const rows = paperItems.filter((e) => e.location.type === 'paper' && e.location.table && looseForm(e.text).includes(q))
    const onPage = rows.filter((e) => e.location.type === 'paper' && e.location.page === page)
    const pick = (onPage.length > 0 ? onPage : rows).sort((a, b) => a.text.length - b.text.length)[0]
    return pick ? { item: pick, quote: quote.trim() } : null
  }

  const locatePaper = (claim: MainClaim, ev: ModelEvidence, own: { start: number; end: number } | null, claimTerms: Set<string>, claimNumbers: ExtractedNumber[]): Validated | string => {
    // Una frase que aparece en el resumen y en Resultados: se prueba también la aparición de Resultados/Métodos.
    const found = [locator.locate(ev.quote, 'Results'), locator.locate(ev.quote, 'Methods'), locator.locate(ev.quote, null)]
    const located = found.filter((l): l is Exclude<typeof l, { reason: string }> => !isRejection(l))
    if (located.length === 0) {
      const row = tableRowCitation(ev.quote, ev.page)
      if (row) return { citation: evidenceCitation(paperId, row.item, row.quote), kind: 'paper', role: ev.role, text: `${row.item.text} ${row.quote}` }
      const reason = (found.find((l) => isRejection(l)) as { reason: string } | undefined)?.reason
      return reason === 'quote too short' ? 'quote too short (quote a whole sentence or table row)' : 'quote not found verbatim in the paper text'
    }
    let firstReason: string | null = null
    for (const loc of located) {
      const out = checkLocated(claim, ev, loc, own, claimTerms, claimNumbers)
      if (typeof out !== 'string') return out
      firstReason ??= out
    }
    return firstReason!
  }

  const checkLocated = (
    claim: MainClaim,
    ev: ModelEvidence,
    loc: Exclude<ReturnType<typeof locator.locate>, { reason: string }>,
    own: { start: number; end: number } | null,
    claimTerms: Set<string>,
    claimNumbers: ExtractedNumber[],
  ): Validated | string => {
    if (own && loc.start <= own.end && loc.end >= own.start) return "this is the claim's own sentence"
    const part = partOf(loc.section)
    const summary = part === 'abstract' || part === 'front' || part === 'introduction' || part === 'discussion' || part === 'conclusion'
    // El mismo texto que la afirmación solo es "la propia frase" en una sección de resumen; repetido en
    // Resultados o Métodos es la evidencia primaria.
    const qLoose = looseForm(loc.quote)
    const claimLoose = looseForm(claim.quote)
    if (summary && qLoose.length >= 25 && (claimLoose.includes(qLoose) || qLoose.includes(claimLoose))) return "this is the claim's own sentence"
    if (part === 'abstract' || (part === 'front' && loc.page === pdf.pages[0]?.page)) return 'the abstract is a summary, not evidence'
    if (part === 'introduction' || part === 'discussion' || part === 'conclusion') {
      // Una frase de resumen que repite la afirmación (mismas palabras, ninguna cifra nueva) no es evidencia.
      const terms = termSet(loc.quote)
      const shared = claimTerms.size > 0 ? intersectionSize(terms, claimTerms) / claimTerms.size : 0
      const newNumbers = strongNumbers(loc.quote).some((n) => !claimNumbers.some((c) => c.value === n.value))
      if (shared >= 0.6 && !newNumbers) return `a ${part} sentence restating the claim is not independent evidence`
    }
    const item = registryItem(paperItems, loc.quote, loc.page)
    const citation = item
      ? evidenceCitation(paperId, item, loc.quote)
      : sourceCitation(paperId, { type: 'paper', page: loc.page, section: loc.section, ...(typeof loc.line === 'number' ? { line: loc.line } : {}), quote: loc.quote })
    return { citation, kind: 'paper', role: ev.role, text: loc.quote }
  }

  const locateSupplement = (ev: ModelEvidence, path: string): Validated | string => {
    const doc = input.supplements.find((s) => s.path === path) ?? input.supplements.find((s) => s.path.endsWith(path))
    if (!doc) return `unknown supplement "${path}"`
    const pages = [...doc.pdf.pages].sort((a, b) => Number(b.page === ev.page) - Number(a.page === ev.page))
    for (const p of pages) {
      const quote = verifyQuote(ev.quote, p.text, 15)
      if (!quote) continue
      const kind: EvidenceKind = correctionPaths.has(doc.path) ? 'correction' : 'supplement'
      const items = registry.items.filter((e) => e.source.path === doc.path)
      const item = registryItem(items, quote, p.page)
      const citation = item ? evidenceCitation(paperId, item, quote) : sourceCitation(paperId, { type: 'supplement', path: doc.path, page: p.page, quote })
      return { citation, kind, role: ev.role, text: quote }
    }
    return 'quote not found verbatim in the supplement'
  }

  const locateFile = (ev: ModelEvidence, path: string): Validated | string => {
    const doc = input.contextDocs.find((d) => d.path === path) ?? input.contextDocs.find((d) => d.path.endsWith(path))
    if (!doc) return `unknown file "${path}"`
    const quote = verifyQuote(ev.quote, doc.text, 15)
    if (!quote) return 'quote not found verbatim in the file'
    const head = looseForm(quote).slice(0, 24)
    const lines = doc.text.split('\n')
    const index = lines.findIndex((l, i) => looseForm(lines.slice(i, i + 3).join(' ')).includes(head))
    const citation = sourceCitation(paperId, { type: 'file', path: doc.path, ...(index >= 0 ? { line: index + 1 } : {}), quote })
    return { citation, kind: 'paper', role: ev.role, text: quote }
  }

  return {
    /** Ubicación de una cita cualquiera (problemas señalados): solo se exige que sea literal. */
    locateAny(ev: { quote: string; source: string; page: number }): Citation | null {
      const e: ModelEvidence = { ...ev, role: 'supports' }
      const source = ev.source.trim()
      if (/^supplement:/i.test(source)) {
        const out = locateSupplement(e, source.replace(/^supplement:\s*/i, ''))
        return typeof out === 'string' ? null : out.citation
      }
      if (/^file:/i.test(source)) {
        const out = locateFile(e, source.replace(/^file:\s*/i, ''))
        return typeof out === 'string' ? null : out.citation
      }
      const loc = locator.locate(ev.quote, null)
      if (isRejection(loc)) return null
      const item = registryItem(paperItems, loc.quote, loc.page)
      return item
        ? evidenceCitation(paperId, item, loc.quote)
        : sourceCitation(paperId, { type: 'paper', page: loc.page, section: loc.section, ...(typeof loc.line === 'number' ? { line: loc.line } : {}), quote: loc.quote })
    },
    check(claim: MainClaim, result: ModelResult | undefined): { valid: Validated[]; rejected: Rejected[] } {
      const valid: Validated[] = []
      const rejected: Rejected[] = []
      if (!result) return { valid, rejected }
      const ownLoc = locator.locate(claim.quote, claim.section)
      const own = isRejection(ownLoc) ? null : { start: ownLoc.start, end: ownLoc.end }
      const claimTerms = termSet(claim.quote || claim.statement)
      const claimNumbers = strongNumbers(claim.quote || claim.statement)
      for (const ev of result.evidence.slice(0, 8)) {
        const source = ev.source.trim()
        const out = /^supplement:/i.test(source)
          ? locateSupplement(ev, source.replace(/^supplement:\s*/i, ''))
          : /^file:/i.test(source)
            ? locateFile(ev, source.replace(/^file:\s*/i, ''))
            : locatePaper(claim, ev, own, claimTerms, claimNumbers)
        if (typeof out === 'string') rejected.push({ claimId: claim.id, quote: ev.quote, reason: out })
        else valid.push(out)
      }
      return { valid, rejected }
    },
  }
}

/** Problemas con al menos una cita literal válida; información que falta, sin cita. */
function validIssues(
  issues: ModelIssue[],
  validator: ReturnType<typeof createEvidenceValidator>,
  dropped: { text: string; reason: string }[] = [],
  submittedFiles: string[] = [],
): PaperIssue[] {
  const out: PaperIssue[] = []
  const submitted = submittedTableIds(submittedFiles)
  for (const issue of issues) {
    const text = issue.text.replace(/\s+/g, ' ').trim()
    if (text.length < 15) continue
    if (claimsSubmittedTableMissing(text, submitted)) {
      dropped.push({ text, reason: 'it calls a submitted data table missing' })
      continue
    }
    if (issue.kind === 'missing') {
      if (out.filter((i) => i.kind === 'missing').length < MAX_MISSING) out.push({ kind: 'missing', text: /[.!?]$/.test(text) ? text : `${text}.`, citations: [] })
      continue
    }
    if (out.filter((i) => i.kind === 'problem').length >= MAX_PROBLEMS) continue
    const citations = dedupeCitations(issue.evidence.map((e) => validator.locateAny(e)).filter((c): c is Citation => c !== null)).slice(0, 3)
    if (citations.length > 0) out.push({ kind: 'problem', text: /[.!?]$/.test(text) ? text : `${text}.`, citations })
    else dropped.push({ text, reason: 'no quote of this problem was found verbatim in the paper' })
  }
  return out
}

function finalVerdict(claim: MainClaim, result: ModelResult | undefined, checked: { valid: Validated[]; rejected: Rejected[] }): ClaimVerification {
  const base = { claimId: claim.id, number: claim.number }
  const cannot = (rationale: string, valid: Validated[] = []): ClaimVerification => ({
    ...base,
    verdict: 'cannot_assess',
    rationale,
    citations: dedupeCitations(valid.map((v) => v.citation)).slice(0, MAX_CITATIONS),
    evidenceKinds: [...new Set(valid.map((v) => v.kind))],
  })
  if (!result) return cannot('The model gave no assessment for this claim.')
  const rationale = oneOrTwoSentences(result.rationale)
  if (result.verdict === 'cannot_assess') return cannot(rationale || 'Nothing outside the claim itself establishes it.', checked.valid)

  const role = result.verdict === 'verified' ? 'supports' : 'contradicts'
  const used = checked.valid.filter((v) => v.role === role)
  if (used.length === 0) {
    const reason = checked.rejected[0]?.reason
    return cannot(`No independent evidence in the paper could be validated for this claim${reason ? ` (the passage offered was rejected: ${reason})` : ''}.`)
  }
  if (result.verdict === 'verified') {
    // Solo cifras de resultado (con decimales o porcentaje): un entero suelto suele ser de diseño ("18 risk alleles").
    const numbers = strongNumbers(claim.quote || claim.statement).filter((n) => n.decimals > 0 || n.percent)
    const evidenceNumbers = used.flatMap((v) => extractNumbers(v.text))
    if (numbers.length > 0 && !numbers.some((n) => evidenceNumbers.some((e) => numbersMatch(n, e.value) || numbersMatch(n, Math.abs(e.value))))) {
      return cannot(`The passages cited do not report the claim's figures (${numbers.map((n) => n.raw).join(', ')}), so the paper does not establish them outside the claim itself.`, used)
    }
  }
  const others = checked.valid.filter((v) => v.role !== role)
  return {
    ...base,
    verdict: result.verdict,
    rationale: rationale || (result.verdict === 'verified' ? 'Supported elsewhere in the paper.' : 'Another part of the paper reports a different value.'),
    citations: dedupeCitations([...used, ...others].map((v) => v.citation)).slice(0, MAX_CITATIONS),
    evidenceKinds: [...new Set(used.map((v) => v.kind))],
  }
}

/** Abreviaturas tras las que un punto no termina la frase ("Fig. 2", "et al.", "e.g."). */
const ABBREVIATION = /(?:\b(?:fig|figs|ref|refs|eq|no|vs|approx|ca|cf|al|e\.g|i\.e|suppl|tab)|\b[A-Z])\.$/i

export function oneOrTwoSentences(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  const sentences: string[] = []
  for (const piece of t.split(/(?<=[.!?])\s+(?=["“(]?[A-Z0-9])/)) {
    if (sentences.length > 0 && ABBREVIATION.test(sentences.at(-1)!)) sentences[sentences.length - 1] += ` ${piece}`
    else sentences.push(piece)
  }
  const kept = sentences.slice(0, 2).join(' ').trim()
  return kept && !/[.!?]$/.test(kept) ? `${kept}.` : kept
}

// Para tests.
export const _internal = { finalVerdict, needsRetry, extrasText, evidenceKindOf }
