// Cola en memoria de revisiones: una revisión a la vez y sus artículos de dos en dos (PAPER_CONCURRENCY). El estado vive
// en memoria mientras la revisión está activa y se guarda en review.json (escritura atómica y
// limitada en frecuencia); los suscriptores (stream NDJSON) reciben cada cambio.

import { envInt } from '../../config.js'
import { cp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { CheckKind } from '../checks/types.js'
import { NOT_SELECTED_REASON } from '../dossier.js'
import type { ReviewDossierV4 } from '../review-dossier/types.js'
import { buildCollectionSummaryV4 } from '../summary.js'
import { prepareReviewPapers, type PaperUpload } from '../submission.js'
import { runWithUsage } from '../../lib/llm.js'
import { runPaper } from './pipeline.js'
import {
  existingFile,
  loadAllReviews,
  loadReview,
  newReviewId,
  paperFilesDir,
  reviewDir,
  saveReview,
  writeTextAtomic,
} from './store.js'
import {
  isFinal,
  REVIEW_VERSION,
  STAGE_NAMES,
  V4_CHECKS,
  type PaperState,
  type ReviewListItem,
  type ReviewState,
  type StageName,
  type StageState,
} from './types.js'

/** Intervalo mínimo entre escrituras de review.json para cambios de progreso menores. */
const PERSIST_INTERVAL_MS = 1000

export type ReviewListener = (review: ReviewState, final: boolean) => void

/** Datos del artículo que no forman parte del estado público. */
export type PaperJob = {
  paperId: string
  fileName: string
  warnings: string[]
}

/** Error con código HTTP (404/409) para las rutas. */
export class ReviewError extends Error {
  constructor(
    readonly status: 404 | 409,
    message: string,
  ) {
    super(message)
  }
}

export class ActiveReview {
  readonly abort = new AbortController()
  private readonly listeners = new Set<ReviewListener>()
  private persistTimer: NodeJS.Timeout | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(
    readonly state: ReviewState,
    readonly jobs: PaperJob[],
  ) {}

  get signal(): AbortSignal {
    return this.abort.signal
  }

  /** Registra un cambio de estado: avisa a los suscriptores y programa el guardado (inmediato si `important`). */
  change(important = false): void {
    this.state.updatedAt = new Date().toISOString()
    for (const listener of this.listeners) listener(this.state, false)
    if (important) void this.persist()
    else if (!this.persistTimer) this.persistTimer = setTimeout(() => void this.persist(), PERSIST_INTERVAL_MS)
  }

  subscribe(listener: ReviewListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Guarda review.json; las escrituras se encadenan para que nunca se pisen. */
  persist(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer)
      this.persistTimer = null
    }
    const snapshot = structuredClone(this.state)
    this.writing = this.writing
      .then(() => saveReview(snapshot))
      .catch((error) => console.error(`[${this.state.id}] no se pudo guardar review.json:`, error))
    return this.writing
  }

  /** Estado final: guarda, avisa por última vez y suelta a los suscriptores. */
  async finish(): Promise<void> {
    this.state.updatedAt = new Date().toISOString()
    await this.persist()
    for (const listener of this.listeners) listener(this.state, true)
    this.listeners.clear()
  }
}

const active = new Map<string, ActiveReview>()
const queue: ActiveReview[] = []
let pumping = false

/** Verificaciones v4 elegidas: solo `references` y `data` (las de v2/v3 se ignoran); por defecto, ambas. */
export function v4Checks(checks: CheckKind[] | undefined): CheckKind[] {
  if (!checks) return [...V4_CHECKS]
  return V4_CHECKS.filter((k) => checks.includes(k))
}

/** Etapas iniciales: las verificaciones no elegidas quedan ya como `skipped` (CONTRACT v4.1). */
export function initialStages(checks: CheckKind[] = V4_CHECKS): Record<StageName, StageState> {
  return Object.fromEntries(
    STAGE_NAMES.map((s) => [
      s,
      (V4_CHECKS as string[]).includes(s) && !checks.includes(s as CheckKind) ? { status: 'skipped', message: NOT_SELECTED_REASON } : { status: 'pending' },
    ]),
  ) as Record<StageName, StageState>
}

function newPaperState(p: Pick<PaperState, 'paperId' | 'title' | 'paperFile' | 'submission' | 'paperFormat'>, checks: CheckKind[]): PaperState {
  return {
    paperId: p.paperId,
    title: p.title,
    paperFile: p.paperFile,
    status: 'queued',
    stages: initialStages(checks),
    extraction: null,
    latestClaims: [],
    submission: p.submission,
    counts: null,
    decision: null,
    confidence: null,
    mainClaims: 0,
    paperFormat: p.paperFormat,
  }
}

/** Valida y guarda los archivos, crea la revisión en estado `queued` y la pone en la cola. */
export async function createReview(groups: PaperUpload[], requested?: CheckKind[], maxClaims?: number): Promise<ReviewState> {
  const checks = v4Checks(requested)
  const id = newReviewId()
  let prepared
  try {
    prepared = await prepareReviewPapers({ reviewId: id, groups, filesDirOf: (paperId) => paperFilesDir(id, paperId) })
  } catch (error) {
    await rm(reviewDir(id), { recursive: true, force: true }).catch(() => {})
    throw error
  }

  const now = new Date().toISOString()
  const state: ReviewState = {
    id,
    createdAt: now,
    updatedAt: now,
    status: 'queued',
    checks: [...checks],
    ...(maxClaims ? { maxClaims } : {}),
    version: REVIEW_VERSION,
    papers: prepared.map((p) =>
      newPaperState({ paperId: p.paperId, title: p.title, paperFile: p.submission.paperFile, submission: p.submission, paperFormat: p.paperFormat }, checks),
    ),
    summary: null,
  }
  return enqueue(
    state,
    prepared.map((p) => ({ paperId: p.paperId, fileName: p.fileName, warnings: p.warnings })),
  )
}

async function enqueue(state: ReviewState, jobs: PaperJob[]): Promise<ReviewState> {
  const review = new ActiveReview(state, jobs)
  active.set(state.id, review)
  await review.persist()
  const snapshot = structuredClone(state)
  queue.push(review)
  console.log(
    `[${state.id}] revisión en cola: ${state.papers.map((p) => p.paperId).join(', ')} (verificaciones: ${state.checks.join(', ') || 'ninguna'})${state.basedOn ? ` · reevaluación de ${state.basedOn}` : ''}`,
  )
  void pump()
  return snapshot
}

/**
 * Reevaluación (CONTRACT V4.5): crea una revisión NUEVA (`basedOn: id`) que copia los archivos de
 * cada artículo y ejecuta el flujo v4 completo (incluida la extracción de las afirmaciones principales).
 * Sirve también para revisiones legacy (v2/v3). Los artículos sin envío guardado no se incluyen.
 * 404 si la revisión no existe; 409 si sigue en curso o ningún artículo tiene archivos.
 */
export async function reevaluateReview(id: string, checks?: CheckKind[], maxClaims?: number): Promise<ReviewState> {
  const source = await getReview(id)
  if (!source) throw new ReviewError(404, 'Review not found')
  if (!isFinal(source.status)) throw new ReviewError(409, 'The review is still running; wait until it finishes before re-evaluating it')

  const usable: PaperState[] = []
  for (const paper of source.papers) {
    if (paper.submission && (await existingFile(join(paperFilesDir(id, paper.paperId), paper.submission.paperFile)))) usable.push(paper)
  }
  if (usable.length === 0) throw new ReviewError(409, 'No paper of this review has stored files to re-evaluate')

  const selected = v4Checks(checks ?? source.checks)
  const newId = newReviewId()
  const jobs: PaperJob[] = []
  const papers: PaperState[] = []
  try {
    for (const old of usable) {
      await cp(paperFilesDir(id, old.paperId), paperFilesDir(newId, old.paperId), { recursive: true })
      jobs.push({ paperId: old.paperId, fileName: old.paperFile, warnings: [] })
      papers.push(newPaperState({ ...old, submission: structuredClone(old.submission) }, selected))
    }
  } catch (error) {
    await rm(reviewDir(newId), { recursive: true, force: true }).catch(() => {})
    throw error
  }

  const now = new Date().toISOString()
  const state: ReviewState = {
    id: newId,
    createdAt: now,
    updatedAt: now,
    status: 'queued',
    checks: [...selected],
    ...((maxClaims ?? source.maxClaims) ? { maxClaims: maxClaims ?? source.maxClaims } : {}),
    version: REVIEW_VERSION,
    basedOn: id,
    papers,
    summary: null,
  }
  return enqueue(state, jobs)
}

export function getActiveReview(id: string): ActiveReview | undefined {
  return active.get(id)
}

export async function getReview(id: string): Promise<ReviewState | null> {
  return active.get(id)?.state ?? (await loadReview(id))
}

export async function listReviews(): Promise<ReviewListItem[]> {
  const stored = await loadAllReviews()
  const byId = new Map(stored.map((r) => [r.id, r]))
  for (const [id, r] of active) byId.set(id, r.state)
  return [...byId.values()]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    .map((r) => ({
      id: r.id,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
      status: r.status,
      ...(r.version ? { version: r.version } : {}),
      ...(r.legacyVersion ? { legacyVersion: r.legacyVersion } : {}),
      ...(r.auditVersion ? { auditVersion: r.auditVersion } : {}),
      ...(r.basedOn ? { basedOn: r.basedOn } : {}),
      papers: r.papers.map((p) => ({ paperId: p.paperId, title: p.title, status: p.status, ...(r.version === REVIEW_VERSION ? { decision: p.decision ?? null } : {}) })),
    }))
}

/** Cancela una revisión en cola o en curso. Devuelve false si no existe. */
export async function cancelReview(id: string): Promise<boolean> {
  const review = active.get(id)
  if (!review) return (await loadReview(id)) !== null

  if (review.state.status === 'queued') {
    const index = queue.indexOf(review)
    if (index !== -1) queue.splice(index, 1)
    review.abort.abort()
    review.state.status = 'cancelled'
    for (const paper of review.state.papers) markPaperCancelled(paper)
    await review.finish()
    active.delete(id)
    console.log(`[${id}] revisión cancelada (en cola)`)
  } else if (review.state.status === 'running') {
    console.log(`[${id}] cancelando revisión en curso`)
    review.abort.abort()
  }
  return true
}

/** Al arrancar: las revisiones que quedaron en cola o en curso ya no avanzarán. */
export async function markInterruptedReviews(): Promise<void> {
  const reviews = await loadAllReviews()
  for (const review of reviews) {
    if (review.status !== 'queued' && review.status !== 'running') continue
    review.status = 'interrupted'
    review.error = 'Interrupted by a server restart'
    review.updatedAt = new Date().toISOString()
    for (const paper of review.papers) {
      if (paper.status !== 'queued' && paper.status !== 'running') continue
      paper.status = 'cancelled'
      paper.error = 'Interrupted by a server restart'
      for (const stage of Object.values(paper.stages)) {
        if (stage.status === 'running') {
          stage.status = 'failed'
          stage.message = 'Interrupted by a server restart'
          stage.finishedAt = review.updatedAt
        }
      }
    }
    await saveReview(review)
    console.log(`[${review.id}] marcada como interrumpida`)
  }
}

async function pump(): Promise<void> {
  if (pumping) return
  pumping = true
  try {
    while (queue.length > 0) {
      const review = queue.shift()!
      if (review.state.status !== 'queued') continue
      await runReview(review)
    }
  } finally {
    pumping = false
  }
}

async function runReview(review: ActiveReview): Promise<void> {
  const { state, signal } = review
  const started = Date.now()
  state.status = 'running'
  review.change(true)
  console.log(`[${state.id}] revisión iniciada (${state.papers.length} artículo(s))`)

  const dossiers = new Map<string, ReviewDossierV4>()
  try {
    // Varios artículos a la vez (PAPER_CONCURRENCY, por defecto 2): cada uno espera sobre todo al modelo.
    let next = 0
    const worker = async () => {
      while (next < review.jobs.length && !signal.aborted) {
        const i = next++
        const job = review.jobs[i]!
        const paper = state.papers[i]!
        const startedPaper = Date.now()
        try {
          // Tokens y tiempo de cada artículo por separado, aunque se revisen dos a la vez.
          const { value, usage } = await runWithUsage(() => runPaper(review, paper, job))
          dossiers.set(paper.paperId, value)
          paper.usage = usage
          paper.durationMs = Date.now() - startedPaper
          review.change(true)
        } catch (error) {
          if (signal.aborted) return
          paper.status = 'failed'
          paper.error = error instanceof Error ? error.message : String(error)
          console.error(`[${state.id}/${paper.paperId}] artículo fallido:`, error)
          review.change(true)
        }
      }
    }
    const workers = Math.max(1, Math.min(envInt('PAPER_CONCURRENCY', 2), review.jobs.length))
    await Promise.all(Array.from({ length: workers }, worker))

    if (signal.aborted) {
      state.status = 'cancelled'
      for (const paper of state.papers) if (paper.status === 'queued' || paper.status === 'running') markPaperCancelled(paper)
    } else if (state.papers.some((p) => p.status === 'completed')) {
      state.status = 'completed'
    } else {
      state.status = 'failed'
      state.error = state.papers.length === 1 ? (state.papers[0]!.error ?? 'The paper could not be reviewed') : 'No paper could be reviewed'
    }

    const summary = buildCollectionSummaryV4(state, dossiers)
    await writeTextAtomic(join(reviewDir(state.id), 'summary.md'), summary.markdown)
    state.summary = summary
  } catch (error) {
    console.error(`[${state.id}] error inesperado en la revisión:`, error)
    state.status = signal.aborted ? 'cancelled' : 'failed'
    state.error = error instanceof Error ? error.message : String(error)
    for (const paper of state.papers) if (paper.status === 'queued' || paper.status === 'running') markPaperCancelled(paper)
  }

  await review.finish()
  active.delete(state.id)
  console.log(`[${state.id}] revisión ${state.status} en ${((Date.now() - started) / 1000).toFixed(1)}s`)
}

function markPaperCancelled(paper: PaperState): void {
  paper.status = 'cancelled'
  const now = new Date().toISOString()
  for (const stage of Object.values(paper.stages)) {
    if (stage.status === 'running') {
      stage.status = 'skipped'
      stage.message = 'Cancelled'
      stage.finishedAt = now
    }
  }
}
