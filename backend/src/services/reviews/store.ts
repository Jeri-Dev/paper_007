// Disco de las revisiones: `<DATA_DIR>/reviews/<reviewId>/...` (ver CONTRACT.md §4).

import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { config } from '../../config.js'
import type { AuditStatus, VeracityScoreV3 } from '../audit/types.js'
import type { CheckKind } from '../checks/types.js'
import { CHECK_KINDS, legacyCounts, migrateDossier, paperFormatOf } from '../dossier.js'
import { mergeVeracityV3 } from '../summary.js'
import {
  AUDIT_VERSION,
  emptyCounts,
  emptyLevelCounts,
  emptyStatusCounts,
  LEGACY_STAGE_NAMES,
  REVIEW_VERSION,
  STAGE_NAMES,
  V4_CHECKS,
  VERDICTS,
  type CollectionSummary,
  type PaperDossier,
  type PaperState,
  type ReviewState,
  type StageName,
  type VeracityScore,
} from './types.js'
import { computeVeracity } from './veracity-v2.js'

export function reviewsRoot(): string {
  return resolve(config.dataDir, 'reviews')
}

export function reviewDir(reviewId: string): string {
  return join(reviewsRoot(), reviewId)
}

export function paperDir(reviewId: string, paperId: string): string {
  return join(reviewDir(reviewId), 'papers', paperId)
}

export function paperFilesDir(reviewId: string, paperId: string): string {
  return join(paperDir(reviewId, paperId), 'files')
}

export function checkDir(reviewId: string, paperId: string, kind: CheckKind): string {
  return join(paperDir(reviewId, paperId), 'checks', kind)
}

/** IDs de revisión y de artículo seguros como nombre de carpeta (nada de '..', '/', '\\' ni ':'). */
export function isSafeId(value: string | undefined): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][\w.-]{0,119}$/.test(value) && !value.includes('..')
}

/** "rv-20261208-143012-ab12" */
export function newReviewId(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `rv-${date}-${time}-${randomBytes(2).toString('hex')}`
}

/** Escribe JSON de forma atómica (archivo temporal + rename), reintentando si Windows bloquea el destino. */
export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  await writeTextAtomic(path, JSON.stringify(data, null, 2))
}

export async function writeTextAtomic(path: string, text: string): Promise<void> {
  await mkdir(resolve(path, '..'), { recursive: true })
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, text, 'utf8')
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(tmp, path)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= 6 || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) {
        await rm(tmp, { force: true }).catch(() => {})
        throw error
      }
      await new Promise((r) => setTimeout(r, 25 * attempt))
    }
  }
}

export async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function loadReview(reviewId: string): Promise<ReviewState | null> {
  if (!isSafeId(reviewId)) return null
  try {
    const review = await readJson<ReviewState>(join(reviewDir(reviewId), 'review.json'))
    if (!review) return null
    if (review.version === REVIEW_VERSION) return normalizeReview(review)
    const legacy = review.auditVersion === AUDIT_VERSION ? migrateV3Review(review) : await migrateLegacyReview(review)
    for (const paper of legacy.papers ?? []) {
      paper.decision ??= null
      paper.confidence ??= null
      paper.mainClaims ??= 0
    }
    return legacy
  } catch (error) {
    console.error(`[${reviewId}] review.json ilegible:`, error)
    return null
  }
}

/** Revisión v4: rellena las etapas y campos que falten (nunca debería pasar) y `checks`. */
function normalizeReview(review: ReviewState): ReviewState {
  review.checks ??= [...V4_CHECKS]
  for (const paper of review.papers ?? []) {
    paper.stages ??= {} as PaperState['stages']
    for (const name of STAGE_NAMES) paper.stages[name] ??= { status: 'pending' }
    paper.counts ??= null
    paper.decision ??= null
    paper.confidence ??= null
    paper.mainClaims ??= 0
  }
  return review
}

/** Etapas de las revisiones legacy (v3): las suyas, rellenando las que faltaran en las v2. */
function fillMissingStages(paper: PaperState, status: 'pending' | 'skipped'): void {
  paper.stages ??= {} as PaperState['stages']
  const stages = paper.stages as unknown as Record<string, PaperState['stages'][StageName]>
  for (const name of LEGACY_STAGE_NAMES) {
    if (stages[name]) continue
    stages[name] = status === 'skipped' ? { status, message: LEGACY_STAGE_MESSAGE } : { status }
  }
}

export const LEGACY_STAGE_MESSAGE = 'Not part of legacy (v2) reviews'

/**
 * Revisión v3 (auditoría con siete estados): se muestra como legacy. Sus recuentos y su puntuación v3
 * pasan a `legacy` (`counts` queda en null porque en v4 son veredictos); el resumen v3 se deja tal cual.
 * No se reescribe nada en disco.
 */
function migrateV3Review(review: ReviewState): ReviewState {
  review.legacyVersion = 3
  review.checks = Array.isArray(review.checks) ? review.checks : [...CHECK_KINDS]
  for (const paper of review.papers ?? []) {
    paper.paperFormat ??= paperFormatOf(paper.paperFile ?? '')
    fillMissingStages(paper, 'pending')
    if (paper.legacy) continue
    const raw = paper as unknown as { counts?: Record<AuditStatus, number> | null; veracity?: VeracityScoreV3 | null; auditVersion?: number }
    paper.legacy = { version: 3, counts: raw.counts ?? null, veracity: raw.veracity ?? null }
    paper.counts = null
    delete raw.veracity
    delete raw.auditVersion
  }
  return review
}

/**
 * Revisión anterior a la auditoría v3 ("legacy (v2) review"): no se inventan auditorías. Los recuentos
 * y la puntuación v2 pasan a `legacy` (`counts`/`veracity` quedan en null) para que la interfaz pueda
 * mostrarla como legacy y ofrecer la reevaluación. Los recuentos anteriores a v2 se traducen a los tres
 * estados (con los dossiers migrados si hace falta). No se reescribe nada en disco.
 */
async function migrateLegacyReview(review: ReviewState): Promise<ReviewState> {
  review.checks = Array.isArray(review.checks) ? review.checks : [...CHECK_KINDS]
  review.legacyVersion = 2
  delete review.auditVersion
  for (const paper of review.papers ?? []) {
    paper.paperFormat ??= paperFormatOf(paper.paperFile ?? '')
    fillMissingStages(paper, 'skipped')
    if (paper.legacy) continue
    const raw = paper as unknown as { counts?: Record<string, number> | null; veracity?: unknown }
    let counts = legacyCounts(raw.counts)
    let veracity = isV2Score(raw.veracity) ? raw.veracity : null
    const oldKeys = Boolean(raw.counts) && Object.keys(raw.counts!).some((k) => !(VERDICTS as string[]).includes(k))
    if (counts && (!veracity || oldKeys)) {
      // Anterior a v2: veredictos y puntuación recalculados desde su dossier (mismo resultado que GET …/papers/:paperId).
      try {
        const stored = await readJson<PaperDossier>(join(paperDir(review.id, paper.paperId), 'dossier.json'))
        if (stored) {
          const dossier = migrateDossier(stored)
          counts = dossier.counts
          veracity = dossier.veracityV2 ?? null
          paper.paperFormat = dossier.paperFormat
        }
      } catch (error) {
        console.error(`[${review.id}/${paper.paperId}] dossier.json ilegible:`, error)
      }
    }
    paper.legacy = { counts, veracity }
    paper.counts = null
    delete (paper as { veracity?: unknown }).veracity
  }

  const summary = review.summary as (CollectionSummary & { totals: Record<string, number>; veracity: unknown }) | null
  if (summary && !summary.legacy) {
    const papers = review.papers ?? []
    const fromPapers = papers.some((p) => p.legacy?.counts)
    const v2Counts = (p: PaperState) => (p.legacy && p.legacy.version !== 3 ? p.legacy.counts : null)
    const totals = emptyCounts()
    if (fromPapers) for (const p of papers) for (const v of VERDICTS) totals[v] += v2Counts(p)?.[v] ?? 0
    else Object.assign(totals, legacyCounts(summary.totals) ?? emptyCounts())
    const veracity = !fromPapers && isV2Score(summary.veracity)
      ? summary.veracity
      : computeVeracity(VERDICTS.flatMap((verdict) => Array.from({ length: totals[verdict] }, () => ({ verdict, importance: 'secondary' as const }))))
    summary.legacy = { totals, veracity }
    summary.totals = emptyStatusCounts()
    summary.levels = emptyLevelCounts()
    summary.veracity = mergeVeracityV3([])
    for (const row of summary.papers ?? []) {
      const paper = papers.find((p) => p.paperId === row.paperId)
      const rawRow = row as unknown as { counts?: Record<string, number> | null; veracity?: unknown }
      row.legacy = paper?.legacy ?? { counts: legacyCounts(rawRow.counts), veracity: isV2Score(rawRow.veracity) ? rawRow.veracity : null }
      row.counts = null
      row.veracity = null
      delete row.auditVersion
    }
    delete summary.auditVersion
  }
  return review
}

function isV2Score(value: unknown): value is VeracityScore {
  return Boolean(value) && typeof value === 'object' && 'verified' in (value as object) && 'cannotAssess' in (value as object)
}

export async function saveReview(review: ReviewState): Promise<void> {
  await writeJsonAtomic(join(reviewDir(review.id), 'review.json'), review)
}

/** Todas las revisiones guardadas en disco. */
export async function loadAllReviews(): Promise<ReviewState[]> {
  let names: string[]
  try {
    names = await readdir(reviewsRoot())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const reviews = await Promise.all(names.filter(isSafeId).map(loadReview))
  return reviews.filter((r): r is ReviewState => r !== null)
}

// --- Servir archivos subidos ---

const TEXT_EXTENSIONS = new Set(['.r', '.rmd', '.py', '.md', '.markdown', '.csv', '.tsv', '.txt', '.json', '.log'])

export function contentTypeFor(path: string): string {
  const ext = extname(path).toLowerCase()
  if (TEXT_EXTENSIONS.has(ext)) return 'text/plain; charset=utf-8'
  if (ext === '.pdf') return 'application/pdf'
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  if (ext === '.xls') return 'application/vnd.ms-excel'
  return 'application/octet-stream'
}

/**
 * Convierte la ruta pedida (codificada en la URL, relativa a la carpeta de archivos del artículo) en
 * una ruta absoluta segura. Devuelve null si es sospechosa: segmentos vacíos, '.', '..', barras
 * invertidas, letras de unidad, ':' o caracteres de control, o si sale de `filesDir`.
 */
export function resolveRequestedFile(filesDir: string, encodedPath: string): string | null {
  if (!encodedPath || encodedPath.startsWith('/')) return null
  const segments: string[] = []
  for (const raw of encodedPath.split('/')) {
    let segment: string
    try {
      segment = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (!segment || segment === '.' || segment === '..') return null
    if (/[\\/:\u0000-\u001f]/.test(segment)) return null
    segments.push(segment)
  }
  const root = resolve(filesDir)
  const target = resolve(root, ...segments)
  if (!target.startsWith(root + sep)) return null
  return target
}

/** ¿Existe y es un archivo (no una carpeta)? */
export async function existingFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}
