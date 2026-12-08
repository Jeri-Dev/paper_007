// Pipeline de un artículo: extract → internal → references → data → web → dossier.
// Las verificaciones se llaman solo a través del registro CHECKS y la interfaz Check.

import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { readPdf, type PdfDocument } from '../../lib/pdf.js'
import { CHECKS } from '../checks/index.js'
import type { CheckContext, ContextDocument, NewFinding, SupplementDocument } from '../checks/types.js'
import { extractClaims, type ClaimsProgress, type ClaimsReport } from '../claims.js'
import { buildDossier, plural, renderDossierMarkdown, type CheckRun } from '../dossier.js'
import type { Submission } from '../submission.js'
import type { PaperJob } from './manager.js'
import { checkDir, paperDir, paperFilesDir, writeJsonAtomic, writeTextAtomic } from './store.js'
import { STAGE_NAMES, type PaperDossier, type PaperState, type ReviewState, type StageName, type StageState } from './types.js'

/** Lo que el pipeline necesita de la revisión activa. */
export type ReviewHandle = {
  state: ReviewState
  signal: AbortSignal
  change(important?: boolean): void
}

/** Texto máximo de cada Markdown de contexto que se pasa a las verificaciones. */
const MAX_CONTEXT_CHARS = 100_000

export async function runPaper(review: ReviewHandle, paper: PaperState, job: PaperJob): Promise<PaperDossier> {
  const { signal } = review
  const reviewId = review.state.id
  const dir = paperDir(reviewId, paper.paperId)
  const filesDir = paperFilesDir(reviewId, paper.paperId)
  const submission = paper.submission as Submission
  const log = (msg: string) => console.log(`[${reviewId}/${paper.paperId}] ${msg}`)

  paper.status = 'running'
  review.change(true)

  // 1) Extracción: afirmaciones + bibliografía, suplementos y Markdown de contexto.
  startStage(paper, 'extract', 'Reading the PDF')
  review.change(true)
  let pdf: PdfDocument
  let report: ClaimsReport
  let supplements: SupplementDocument[]
  let contextDocs: ContextDocument[]
  try {
    pdf = await readPdf(new Uint8Array(await readFile(join(filesDir, submission.paperFile))))
    if (!paper.title && pdf.title) paper.title = pdf.title
    const warnings = [...job.warnings]
    supplements = await readSupplements(filesDir, submission, warnings)
    contextDocs = await readContextDocs(filesDir, submission, warnings)

    report = await extractClaims({
      paperId: paper.paperId,
      fileName: job.fileName,
      pdf,
      submission,
      warnings,
      signal,
      onProgress: (event) => {
        applyExtractionProgress(paper, event)
        review.change()
      },
    })
    await writeJsonAtomic(join(dir, 'claims.json'), report)
  } catch (error) {
    if (signal.aborted) throw error
    const message = errorMessage(error)
    finishStage(paper, 'extract', 'failed', message)
    for (const name of STAGE_NAMES) if (name !== 'extract') finishStage(paper, name, 'skipped', 'Extraction failed')
    review.change(true)
    throw new Error(`Extraction failed: ${message}`)
  }
  if (paper.extraction) paper.extraction.currentPage = null
  finishStage(
    paper,
    'extract',
    'completed',
    `${plural(report.claims.length, 'claim')} and ${plural(report.bibliography.length, 'bibliography entry', 'bibliography entries')} extracted`,
  )
  review.change(true)
  log(`extracción: ${report.claims.length} afirmaciones, ${report.bibliography.length} referencias`)

  // 2) Verificaciones, en el orden del registro. Un fallo no detiene el artículo.
  const runs: CheckRun[] = []
  const priorFindings: NewFinding[] = []
  for (const { kind, run } of CHECKS) {
    signal.throwIfAborted()
    startStage(paper, kind, 'Starting')
    review.change(true)
    const workDir = checkDir(reviewId, paper.paperId, kind)
    const started = Date.now()
    let result: CheckRun
    try {
      await mkdir(workDir, { recursive: true })
      const ctx: CheckContext = {
        paperId: paper.paperId,
        filesDir,
        workDir,
        pdf,
        supplements,
        claims: report.claims,
        bibliography: report.bibliography,
        submission,
        contextDocs,
        priorFindings: [...priorFindings],
        signal,
        progress: (update) => {
          const stage = paper.stages[kind]
          if (stage.status !== 'running') return
          if (update.message !== undefined) stage.message = update.message
          if (update.done !== undefined) stage.done = update.done
          if (update.total !== undefined) stage.total = update.total
          review.change()
        },
      }
      const out = await run(ctx)
      result = {
        kind,
        status: out?.status === 'skipped' || out?.status === 'failed' ? out.status : 'completed',
        ...(out?.reason ? { reason: out.reason } : {}),
        durationMs: Date.now() - started,
        findings: Array.isArray(out?.findings) ? out.findings : [],
        ...(out?.artifacts !== undefined ? { artifacts: out.artifacts } : {}),
      }
    } catch (error) {
      if (signal.aborted) throw error
      console.error(`[${reviewId}/${paper.paperId}] verificación ${kind} fallida:`, error)
      result = { kind, status: 'failed', reason: errorMessage(error), durationMs: Date.now() - started, findings: [] }
    }

    runs.push(result)
    priorFindings.push(...result.findings)
    try {
      await writeJsonAtomic(join(workDir, 'result.json'), result)
    } catch (error) {
      console.error(`[${reviewId}/${paper.paperId}] no se pudo guardar ${kind}/result.json:`, error)
    }
    const message =
      result.status === 'completed'
        ? `${plural(result.findings.length, 'finding')} in ${(result.durationMs / 1000).toFixed(1)} s`
        : (result.reason ?? (result.status === 'skipped' ? 'Skipped' : 'Failed'))
    finishStage(paper, kind, result.status, message)
    review.change(true)
    log(`${kind}: ${result.status} (${result.findings.length} hallazgos, ${(result.durationMs / 1000).toFixed(1)}s)`)
  }

  // 3) Dossier.
  signal.throwIfAborted()
  startStage(paper, 'dossier', 'Aggregating findings')
  review.change(true)
  const dossier = buildDossier({ reviewId, paperId: paper.paperId, claimsReport: report, runs })
  await writeJsonAtomic(join(dir, 'dossier.json'), dossier)
  await writeTextAtomic(join(dir, 'dossier.md'), renderDossierMarkdown(dossier))
  paper.counts = dossier.counts
  finishStage(paper, 'dossier', 'completed', `${plural(dossier.findings.length, 'finding')} across ${plural(dossier.assessments.length, 'claim')}`)
  paper.status = 'completed'
  review.change(true)
  log('dossier listo')
  return dossier
}

/** Traduce el progreso de extractClaims al estado público del artículo. */
export function applyExtractionProgress(paper: PaperState, event: ClaimsProgress): void {
  const stage = paper.stages.extract
  switch (event.type) {
    case 'start':
      paper.extraction = {
        totalPages: event.totalPages,
        pagesToAnalyze: event.pagesToAnalyze,
        pagesAnalyzed: 0,
        currentPage: null,
        claims: 0,
        bibliography: 0,
      }
      stage.message = 'Structuring the bibliography'
      stage.done = 0
      stage.total = event.pagesToAnalyze
      break
    case 'bibliography':
      if (paper.extraction) paper.extraction.bibliography = event.entries.length
      stage.message = `${plural(event.entries.length, 'bibliography entry', 'bibliography entries')} parsed; extracting claims`
      break
    case 'page-start':
      if (paper.extraction) paper.extraction.currentPage = event.page
      stage.message = `Reading page ${event.page} of ${paper.extraction?.totalPages ?? '?'}`
      break
    case 'page-done': {
      const ex = paper.extraction
      if (!ex) break
      if (event.report.status === 'analyzed' || event.report.status === 'failed') ex.pagesAnalyzed++
      ex.claims += event.claims.length
      stage.done = ex.pagesAnalyzed
      for (const c of event.claims) paper.latestClaims.push({ id: c.id, page: c.page, statement: c.statement })
      paper.latestClaims = paper.latestClaims.slice(-3)
      break
    }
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
  const stage = paper.stages[name]
  stage.status = status
  if (message !== undefined) stage.message = message
  stage.finishedAt = new Date().toISOString()
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

