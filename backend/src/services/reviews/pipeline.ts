// Pipeline de un artículo (CONTRACT v4.1):
// extract → claims → evidence → paper → references → data → dossier.
// `paper` siempre se ejecuta; `references` y `data` se pueden elegir. No hay extracción de
// afirmaciones página a página: solo las afirmaciones principales del artículo completo.

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describeLlm } from '../../lib/llm.js'
import { readMarkdownPaper } from '../../lib/markdown-paper.js'
import { readPdf, type PdfDocument } from '../../lib/pdf.js'
import type { CheckContext, CheckResult, ContextDocument, DataArtifacts, Finding, NewFinding, SupplementDocument } from '../checks/types.js'
import { LOG_DIR } from '../checks/data.js'
import { extractPaperMaterials, type PaperMaterials } from '../claims.js'
import { assignFindingIds, NOT_SELECTED_REASON, paperFormatOf, plural } from '../dossier.js'
import type { Evidence, EvidenceRegistry } from '../evidence/types.js'
import { assembleDossierV4 } from '../review-dossier/assemble.js'
import type { DataCheckStatus } from '../review-dossier/gaps.js'
import type { Progress, ReferenceJudgement } from '../review-dossier/interfaces.js'
import { renderDossierV4Markdown } from '../review-dossier/markdown.js'
import type { ClaimVerification, DataCodeCheck, MainClaim, PaperIssue, ReferenceLookupV4, ReviewDossierV4 } from '../review-dossier/types.js'
import type { Submission } from '../submission.js'
import type { PaperJob } from './manager.js'
import { checkDir, paperDir, paperFilesDir, writeJsonAtomic, writeTextAtomic } from './store.js'
import { STAGE_NAMES, V4_CHECKS, type PaperState, type ReviewState, type StageName, type StageState } from './types.js'
import { getV4Deps } from './v4-deps.js'
import { reanalysisEnabled, wholePaperEnabled } from './modes.js'
import type { ReanalysisResult } from '../reanalysis/agent.js'
import { dataFindingKind } from '../verify/data-summary.js'

/** Lo que el pipeline necesita de la revisión activa. */
export type ReviewHandle = {
  state: ReviewState
  signal: AbortSignal
  change(important?: boolean): void
}

/** Texto máximo de cada Markdown de contexto que se pasa a las verificaciones. */
const MAX_CONTEXT_CHARS = 100_000

/** Lo que se guarda en claims.json en v4. */
export type MainClaimsFile = {
  version: 4
  paperId: string
  summary: string
  mainClaims: MainClaim[]
  warnings: string[]
  llm: ReturnType<typeof describeLlm>
  durationMs: number
}

export async function runPaper(review: ReviewHandle, paper: PaperState, job: PaperJob): Promise<ReviewDossierV4> {
  const { signal } = review
  const reviewId = review.state.id
  const dir = paperDir(reviewId, paper.paperId)
  const filesDir = paperFilesDir(reviewId, paper.paperId)
  const submission = paper.submission as Submission
  const log = (msg: string) => console.log(`[${reviewId}/${paper.paperId}] ${msg}`)
  const deps = getV4Deps()
  const selected = (review.state.checks ?? V4_CHECKS).filter((k): k is 'references' | 'data' => k === 'references' || k === 'data')

  paper.status = 'running'
  review.change(true)

  const paperFormat = paper.paperFormat ?? paperFormatOf(submission.paperFile)

  /** Ejecuta una etapa bloqueante: si falla, las siguientes quedan `skipped` y el artículo falla. */
  const blocking = async <T>(name: StageName, label: string, fn: () => Promise<T>): Promise<T> => {
    try {
      return await fn()
    } catch (error) {
      if (signal.aborted) throw error
      const message = errorMessage(error)
      finishStage(paper, name, 'failed', message)
      skipRemaining(paper, name, `${label} failed`)
      review.change(true)
      throw new Error(`${label} failed: ${message}`)
    }
  }

  // 1) extract: artículo (PDF o Markdown), suplementos/correcciones, Markdown de contexto, tablas y bibliografía.
  startStage(paper, 'extract', paperFormat === 'markdown' ? 'Reading the Markdown paper' : 'Reading the PDF')
  review.change(true)
  const warnings = [...job.warnings]
  const { pdf, supplements, contextDocs, materials } = await blocking('extract', 'Extraction', async () => {
    const bytes = await readFile(join(filesDir, submission.paperFile))
    const pdf: PdfDocument = paperFormat === 'markdown' ? readMarkdownPaper(bytes.toString('utf8')) : await readPdf(new Uint8Array(bytes))
    if (!paper.title && pdf.title) paper.title = pdf.title
    const supplements = await readSupplements(filesDir, submission, warnings)
    const contextDocs = await readContextDocs(filesDir, submission, warnings)
    // El artículo se lee entero (no página a página): todas sus páginas cuentan como analizadas al terminar la extracción.
    paper.extraction = { totalPages: pdf.totalPages, pagesToAnalyze: pdf.totalPages, pagesAnalyzed: 0, currentPage: null, claims: 0, bibliography: 0 }
    paper.stages.extract.message = 'Structuring the bibliography'
    review.change()
    const materials: PaperMaterials = await extractPaperMaterials({
      paperId: paper.paperId,
      fileName: job.fileName,
      pdf,
      warnings,
      signal,
      onBibliography: (entries) => {
        if (paper.extraction) paper.extraction.bibliography = entries.length
        review.change()
      },
    })
    await writeJsonAtomic(join(dir, 'materials.json'), materials)
    return { pdf, supplements, contextDocs, materials }
  })
  const unit = paperFormat === 'markdown' ? 'section' : 'page'
  if (paper.extraction) paper.extraction.pagesAnalyzed = pdf.totalPages
  finishStage(
    paper,
    'extract',
    'completed',
    `${plural(pdf.totalPages, unit)}, ${plural(materials.tables, 'table')}, ${plural(supplements.length, 'supplement')} and ${plural(materials.bibliography.length, 'bibliography entry', 'bibliography entries')} read`,
  )
  review.change(true)
  log(`extracción: ${pdf.totalPages} ${unit}s, ${materials.tables} tablas, ${supplements.length} suplementos, ${materials.bibliography.length} referencias`)

  // 2) claims: afirmaciones principales del artículo completo + resumen.
  signal.throwIfAborted()
  startStage(paper, 'claims', 'Identifying the main claims of the paper')
  review.change(true)
  const extracted = await blocking('claims', 'Main-claim extraction', async () => {
    const started = Date.now()
    const out = await deps.extractMainClaims({
      paperId: paper.paperId,
      ...(review.state.maxClaims ? { maxClaims: review.state.maxClaims } : {}),
      pdf,
      paperFile: submission.paperFile,
      supplements,
      bibliography: materials.bibliography,
      signal,
      progress: stageProgress(review, paper, 'claims'),
    })
    const file: MainClaimsFile = { version: 4, paperId: paper.paperId, summary: out.summary, mainClaims: out.mainClaims, warnings: out.warnings, llm: describeLlm(), durationMs: Date.now() - started }
    await writeJsonAtomic(join(dir, 'claims.json'), file)
    return out
  })
  // El título que lee el modelo en la primera página sustituye al de los metadatos del PDF ("Science Journals — AAAS").
  if (extracted.title && (!paper.title || paper.title === pdf.title)) paper.title = extracted.title
  const mainClaims = [...extracted.mainClaims].sort((a, b) => a.number - b.number)
  warnings.push(...extracted.warnings)
  paper.mainClaims = mainClaims.length
  if (paper.extraction) paper.extraction.claims = mainClaims.length
  paper.latestClaims = mainClaims.map((c) => ({ id: c.id, page: c.page, ...(c.line !== undefined ? { line: c.line } : {}), statement: c.statement }))
  finishStage(paper, 'claims', 'completed', mainClaims.length > 0 ? `${plural(mainClaims.length, 'main claim')} identified` : 'No main claims could be identified')
  review.change(true)
  log(`afirmaciones principales: ${mainClaims.length}`)

  // 3) evidence: registro de evidencias (artículo, suplementos, correcciones, contexto y datos).
  signal.throwIfAborted()
  startStage(paper, 'evidence', 'Indexing the paper, supplements, corrections, context and data')
  review.change(true)
  const registry: EvidenceRegistry = await blocking('evidence', 'Evidence registry', () =>
    deps.buildEvidenceRegistry({ paperId: paper.paperId, pdf, paperFile: submission.paperFile, supplements, contextDocs, filesDir, submission }),
  )
  const corrections = registry.items.filter((e) => e.source?.kind === 'correction')
  finishStage(
    paper,
    'evidence',
    'completed',
    `${plural(registry.items.length, 'evidence item')} indexed${corrections.length > 0 ? ` (${corrections.length} from published corrections)` : ''}`,
  )
  review.change(true)
  log(`registro de evidencias: ${registry.items.length} elementos (${corrections.length} de correcciones)`)

  // 4) data y 5) paper en paralelo. Lo que no usa el modelo (scripts de los autores, preparar las tablas)
  //    corre mientras el modelo lee el artículo; la llamada del reanálisis espera a que termine esa lectura
  //    para encontrar el artículo en la caché de prompts. La verificación por fragmentos (respaldo) sí
  //    necesita los resultados de datos en el registro, así que los espera.
  signal.throwIfAborted()
  let paperIssues: PaperIssue[] = []
  let markWholeDone: () => void = () => {}
  const wholeDone = new Promise<void>((resolve) => {
    markWholeDone = resolve
  })

  const dataTask = (async () => {
    let dataResult: CheckResult<DataArtifacts> | null = null
    let dataFindings: Finding[] = []
    let dataStatus: DataCheckStatus = 'not_selected'
    let dataReason: string | undefined
    if (!selected.includes('data')) {
      finishStage(paper, 'data', 'skipped', NOT_SELECTED_REASON)
    } else {
      startStage(paper, 'data', 'Starting')
      review.change(true)
      const workDir = checkDir(reviewId, paper.paperId, 'data')
      const started = Date.now()
      try {
        await mkdir(workDir, { recursive: true })
        const ctx: CheckContext = {
          paperId: paper.paperId,
          filesDir,
          workDir,
          pdf,
          supplements,
          claims: mainClaims,
          bibliography: materials.bibliography,
          submission,
          contextDocs,
          priorFindings: [],
          signal,
          progress: stageProgress(review, paper, 'data'),
        }
        const out = await deps.runDataCheck(ctx)
        dataResult = { ...out, status: out.status === 'skipped' || out.status === 'failed' ? out.status : 'completed', findings: Array.isArray(out.findings) ? out.findings : [] }
      } catch (error) {
        if (signal.aborted) throw error
        console.error(`[${reviewId}/${paper.paperId}] verificación de datos fallida:`, error)
        dataResult = { status: 'failed', reason: errorMessage(error), findings: [] }
      }
      // Reanálisis (API): el modelo escribe scripts que recalculan las cifras de cada afirmación con los datos.
      if (reanalysisEnabled() && mainClaims.length > 0) {
        try {
          const re = await deps.reanalyzeData({
            paperId: paper.paperId,
            claims: mainClaims,
            pdf,
            contextDocs,
            filesDir,
            submission,
            signal,
            progress: stageProgress(review, paper, 'data'),
            waitBeforeModel: wholeDone,
          })
          await writeJsonAtomic(join(workDir, 'reanalysis.json'), re).catch(() => {})
          log(`reanálisis: ${re.status}${re.reason ? ` (${re.reason})` : ''}, ${re.findings.length} hallazgos`)
          if (re.status === 'completed') dataResult = mergeReanalysis(dataResult, re)
        } catch (error) {
          if (signal.aborted) throw error
          console.error(`[${reviewId}/${paper.paperId}] reanálisis fallido:`, error)
        }
      }
      const durationMs = Date.now() - started
      dataStatus = dataResult.status
      dataReason = dataResult.reason
      dataFindings = assignFindingIds(paper.paperId, [{ kind: 'data', status: dataResult.status, durationMs, findings: dataResult.findings }], new Set(mainClaims.map((c) => c.id)))
      await writeJsonAtomic(join(workDir, 'result.json'), { ...dataResult, durationMs }).catch((error) =>
        console.error(`[${reviewId}/${paper.paperId}] no se pudo guardar data/result.json:`, error),
      )
      finishStage(
        paper,
        'data',
        dataResult.status,
        dataResult.status === 'completed' ? `${plural(dataFindings.length, 'finding')} in ${(durationMs / 1000).toFixed(1)} s` : (dataResult.reason ?? (dataResult.status === 'skipped' ? 'Skipped' : 'Failed')),
      )
      log(`datos: ${dataResult.status} (${dataFindings.length} hallazgos, ${(durationMs / 1000).toFixed(1)}s)`)
    }
    review.change(true)
    const dataCode: DataCodeCheck = deps.summarizeDataCheck({ paperId: paper.paperId, submission, result: dataResult, findings: dataFindings })

    // Los resultados de datos y código entran al registro: la verificación por fragmentos puede citarlos
    // (scripts que corrieron y reprodujeron cifras, código que genera los datos...).
    if (dataResult) {
      try {
        registry.addCheckEvidence('data', dataResult, dataFindings)
      } catch (error) {
        console.warn('[pipeline] evidencias de datos no añadidas:', error)
      }
    }
    for (const item of [...dataCode.verified, ...dataCode.failed]) {
      const first = item.citations[0]
      registry.addEvidence({
        source: { kind: 'code-output', path: first?.location.type === 'file' ? first.location.path : 'data-and-code-check' },
        location: first?.location ?? { type: 'file', path: 'data-and-code-check' },
        type: 'computational',
        text: item.text,
        context: 'Result of re-running the submitted data and code (data and code check).',
      })
    }
    return { dataResult, dataFindings, dataStatus, dataReason, dataCode }
  })()
  // Si la etapa del artículo falla antes, el error de datos no debe quedar sin capturar.
  dataTask.catch(() => {})

  startStage(paper, 'paper', `Checking ${plural(mainClaims.length, 'main claim')} against the whole paper`)
  review.change(true)
  const paperTask: Promise<ClaimVerification[]> =
    mainClaims.length === 0
      ? Promise.resolve([])
      : blocking('paper', 'Verification against the paper', async () => {
          const progress = stageProgress(review, paper, 'paper')
          try {
            if (wholePaperEnabled()) {
              const whole = await deps.verifyWholePaper({
                paperId: paper.paperId,
                claims: mainClaims,
                pdf,
                paperFile: submission.paperFile,
                supplements,
                contextDocs,
                registry,
                submittedFiles: submission.files
                  .filter((f) => f.path !== submission.paperFile && !f.path.startsWith(`${LOG_DIR}/`))
                  .map((f) => (f.xlsx?.sheets.length ? `${f.path} (sheets: ${f.xlsx.sheets.map((s) => s.name).join(', ')})` : f.path)),
                signal,
                progress,
              })
              if (whole) {
                paperIssues = whole.issues
                if (whole.trace) await writeJsonAtomic(join(dir, 'checks', 'paper', 'whole-paper.json'), { ...whole.trace, issues: whole.issues }).catch(() => {})
                return whole.verification
              }
              log('verificación con el artículo completo no disponible: se usa la verificación por fragmentos')
            }
          } finally {
            markWholeDone()
          }
          await dataTask
          return deps.verifyAgainstPaper({ paperId: paper.paperId, claims: mainClaims, registry, signal, progress })
        })
  const [{ dataFindings, dataStatus, dataReason, dataCode }, paperVerification] = await Promise.all([dataTask, paperTask.finally(markWholeDone)])
  finishStage(paper, 'paper', 'completed', verdictMessage(paperVerification))
  review.change(true)
  log(`artículo: ${verdictMessage(paperVerification)}`)

  // 6) references (seleccionable): solo URLs/DOI/arXiv de las referencias citadas por las afirmaciones principales.
  signal.throwIfAborted()
  let lookups: ReferenceLookupV4[] = []
  let judgements: ReferenceJudgement[] = []
  if (!selected.includes('references')) {
    finishStage(paper, 'references', 'skipped', NOT_SELECTED_REASON)
  } else {
    startStage(paper, 'references', 'Fetching the references cited by the main claims')
    review.change(true)
    try {
      const out = await deps.checkReferenceUrls({
        paperId: paper.paperId,
        claims: mainClaims,
        bibliography: materials.bibliography,
        signal,
        progress: stageProgress(review, paper, 'references'),
      })
      lookups = out.lookups
      judgements = out.judgements
      await writeJsonAtomic(join(checkDir(reviewId, paper.paperId, 'references'), 'result.json'), out)
      const fetched = lookups.filter((l) => l.status === 'fetched').length
      finishStage(
        paper,
        'references',
        'completed',
        lookups.length === 0 ? 'No reference is cited by the main claims' : `${fetched} of ${plural(lookups.length, 'cited reference')} fetched; ${plural(judgements.length, 'attribution')} judged`,
      )
      log(`referencias: ${fetched}/${lookups.length} consultadas, ${judgements.length} juicios`)
    } catch (error) {
      if (signal.aborted) throw error
      console.error(`[${reviewId}/${paper.paperId}] referencias fallidas:`, error)
      finishStage(paper, 'references', 'failed', errorMessage(error))
    }
  }
  review.change(true)

  // 7) dossier: veredicto final por afirmación, lagunas, preguntas y recomendación.
  signal.throwIfAborted()
  startStage(paper, 'dossier', 'Combining the evidence and writing the dossier')
  review.change(true)
  const dossier = await blocking('dossier', 'Dossier', async () => {
    const verification = deps.combineVerifications({ paperId: paper.paperId, claims: mainClaims, paper: paperVerification, references: judgements, dataFindings })
    const llm = describeLlm()
    const d = await assembleDossierV4({
      reviewId,
      paperId: paper.paperId,
      title: paper.title ?? pdf.title,
      model: { provider: llm.provider, model: llm.model },
      summary: extracted.summary,
      mainClaims,
      verification,
      dataCode,
      dataStatus,
      ...(dataReason ? { dataReason } : {}),
      references: lookups,
      judgements,
      // Las correcciones que el PDF entregado ya incorpora no son un problema pendiente del artículo.
      corrections: corrections.filter((c) => !correctionAlreadyApplied(c, registry.items)),
      appliedCorrections: appliedCorrectionNotes(corrections.filter((c) => correctionAlreadyApplied(c, registry.items))),
      submission,
      bibliography: materials.bibliography,
      warnings,
      paperIssues,
      askQuestions: deps.askQuestions,
      signal,
    })
    await writeJsonAtomic(join(dir, 'dossier.json'), d)
    await writeTextAtomic(join(dir, 'dossier.md'), renderDossierV4Markdown(d, { files: submission.files.map((f) => f.path) }))
    return d
  })
  const r = dossier.recommendation
  paper.counts = { ...r.counts }
  paper.decision = r.decision
  paper.confidence = r.confidence
  finishStage(paper, 'dossier', 'completed', `${r.decision.replace('_', ' ')} (${r.confidence} confidence): ${verdictMessage(dossier.verification)}`)
  paper.status = 'completed'
  review.change(true)
  log(`dossier listo: ${r.decision} (${r.confidence})`)
  return dossier
}

/**
 * Une el reanálisis a la verificación de datos clásica: las comparaciones numéricas clásicas contra los
 * datos sobran (el reanálisis dice qué se recalculó y qué no); se conservan la ejecución de los scripts de
 * los autores y lo que sus salidas reproducen o contradicen.
 */
export function mergeReanalysis(base: CheckResult<DataArtifacts> | null, re: ReanalysisResult): CheckResult<DataArtifacts> {
  // Con reanálisis, la comparación clásica contra estadísticas de columnas sobra (confunde, p. ej., la mediana
  // de una columna con la mediana de supervivencia de un grupo); se conservan las salidas del código.
  const fromCode = (f: NewFinding) => f.sources.some((s) => s.type === 'file' && (s.path.startsWith(`${LOG_DIR}/`) || /\.(?:r|rmd|py)$/i.test(s.path)))
  const numeric = new Set(['contradicted', 'reproduced', 'not-reproduced'])
  const kept = (base?.findings ?? []).filter((f) => !numeric.has(dataFindingKind(f)) || fromCode(f))
  const { reason: _reason, ...rest } = base ?? { status: 'completed' as const, findings: [] }
  return { ...rest, status: 'completed', findings: [...kept, ...re.findings] }
}

function verdictMessage(verification: ClaimVerification[]): string {
  const count = (v: ClaimVerification['verdict']) => verification.filter((x) => x.verdict === v).length
  if (verification.length === 0) return 'No main claims to verify'
  return `${count('verified')} verified, ${count('contradicted')} contradicted, ${count('cannot_assess')} cannot be assessed`
}

/** Progreso de una etapa en curso hacia el estado público. */
function stageProgress(review: ReviewHandle, paper: PaperState, name: StageName): Progress {
  return (update) => {
    const stage = paper.stages[name]
    if (stage.status !== 'running') return
    if (update.message !== undefined) stage.message = update.message
    if (update.done !== undefined) stage.done = update.done
    if (update.total !== undefined) stage.total = update.total
    review.change()
  }
}

/** Tras un fallo bloqueante, las etapas posteriores (salvo las no elegidas) quedan `skipped`. */
function skipRemaining(paper: PaperState, after: StageName, message: string): void {
  for (const name of STAGE_NAMES.slice(STAGE_NAMES.indexOf(after) + 1)) {
    if (paper.stages[name]?.message === NOT_SELECTED_REASON) continue
    finishStage(paper, name, 'skipped', message)
  }
}

async function readSupplements(filesDir: string, submission: Submission, warnings: string[]): Promise<SupplementDocument[]> {
  const docs: SupplementDocument[] = []
  for (const f of submission.files.filter((f) => f.kind === 'supplementary-pdf')) {
    try {
      docs.push({ path: f.path, pdf: await readPdf(new Uint8Array(await readFile(join(filesDir, f.path)))) })
    } catch (error) {
      warnings.push(`Could not read the supplementary PDF "${f.path}": ${errorMessage(error)}`)
    }
  }
  return docs
}

async function readContextDocs(filesDir: string, submission: Submission, warnings: string[]): Promise<ContextDocument[]> {
  const docs: ContextDocument[] = []
  for (const f of submission.files.filter((f) => f.kind === 'markdown')) {
    try {
      const text = (await readFile(join(filesDir, f.path), 'utf8')).replace(/^﻿/, '')
      if (text.length > MAX_CONTEXT_CHARS) warnings.push(`Markdown "${f.path}" truncated to ${MAX_CONTEXT_CHARS} characters for the checks`)
      docs.push({ path: f.path, text: text.slice(0, MAX_CONTEXT_CHARS) })
    } catch (error) {
      warnings.push(`Could not read the Markdown file "${f.path}": ${errorMessage(error)}`)
    }
  }
  return docs
}

function startStage(paper: PaperState, name: StageName, message: string): void {
  paper.stages[name] = { status: 'running', message, startedAt: new Date().toISOString() }
}

function finishStage(paper: PaperState, name: StageName, status: StageState['status'], message?: string): void {
  const stage = (paper.stages[name] ??= { status: 'pending' })
  stage.status = status
  if (message !== undefined) stage.message = message
  stage.finishedAt = new Date().toISOString()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Normaliza un valor para compararlo: sin espacios y con un único tipo de menos y de multiplicación. */
function normalizeValue(value: string): string {
  return value.replace(/\s+/g, '').replace(/[−–—]/g, '-').replace(/[x·*]/gi, '×').toLowerCase()
}

/**
 * ¿El artículo entregado ya muestra el valor corregido? (p. ej. la Tabla 2 ya dice 4.6×10−5 para rs864745,
 * porque el PDF es la versión corregida). Solo se puede saber si la corrección indica fila y valor nuevo.
 */
export function correctionAlreadyApplied(correction: Evidence, items: readonly Evidence[]): boolean {
  // La versión entregada ya es la corregida ("Corrected: Author Correction" en la primera página).
  if (items.some((e) => e.source.kind === 'paper' && /\bCorrected:\s*(?:Author\s+|Publisher\s+)?Correction\b|\bThis article has been corrected\b/i.test(e.text))) return true
  const c = correction.correction
  if (!c?.newValue) return false
  const value = normalizeValue(c.newValue)
  if (!c.row) {
    // Sin fila (un número de beca, una etiqueta): aplicada si el artículo ya trae el valor nuevo y no el antiguo.
    if (value.length < 4) return false
    const paperText = items.filter((e) => e.source.kind === 'paper').map((e) => normalizeValue(e.text)).join(' ')
    return paperText.includes(value) && !(c.oldValue && paperText.includes(normalizeValue(c.oldValue)))
  }
  const row = c.row.toLowerCase()
  return items.some((e) => e.source.kind === 'paper' && e.text.toLowerCase().includes(row) && normalizeValue(e.text).includes(value))
}

/** Por archivo de corrección ya incorporada: la frase que dice qué cambia (para la nota del dossier). */
function appliedCorrectionNotes(items: Evidence[]): { path: string; summary?: string }[] {
  const byPath = new Map<string, Evidence[]>()
  for (const e of items) byPath.set(e.source.path, [...(byPath.get(e.source.path) ?? []), e])
  return [...byPath].map(([path, list]) => {
    const pick =
      list.find((e) => /should (?:read|have read|have been|be)\b|\bincorrect|\berroneous|\bin error\b|\bwere (?:swapped|switched|mislabel)|\bhas been (?:corrected|updated|amended)|\bmislabel/i.test(e.text)) ??
      list.find((e) => e.text.trim().length >= 40)
    const text = pick?.text.replace(/\s+/g, ' ').trim()
    return text ? { path, summary: text.length > 240 ? `${text.slice(0, 239)}…` : text } : { path }
  })
}
