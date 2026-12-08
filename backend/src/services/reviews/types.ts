// Tipos de las revisiones (colecciones de artículos), del dossier y del resumen. Ver CONTRACT.md §1 y §3.

import type { CheckKind, Finding, Verdict } from '../checks/types.js'
import type { ClaimsReport } from '../claims.js'
import type { Submission } from '../submission.js'

export type ReviewStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export type StageName = 'extract' | 'internal' | 'references' | 'data' | 'web' | 'dossier'

export const STAGE_NAMES: StageName[] = ['extract', 'internal', 'references', 'data', 'web', 'dossier']

export type StageState = {
  status: 'pending' | 'running' | 'completed' | 'skipped' | 'failed'
  /** Texto corto de progreso en inglés, p. ej. "Looking up 12 of 40 references". */
  message?: string
  done?: number
  total?: number
  startedAt?: string
  finishedAt?: string
}

export type PaperStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export type ExtractionProgress = {
  totalPages: number
  pagesToAnalyze: number
  pagesAnalyzed: number
  currentPage: number | null
  claims: number
  bibliography: number
}

export type PaperState = {
  paperId: string
  title: string | null
  paperFile: string
  status: PaperStatus
  stages: Record<StageName, StageState>
  extraction: ExtractionProgress | null
  /** Últimas 3 afirmaciones extraídas, para la vista previa en vivo. */
  latestClaims: { id: string; page: number; statement: string }[]
  submission: Submission | null
  /** Recuento de veredictos una vez generado el dossier. */
  counts: Record<Verdict, number> | null
  error?: string
}

export type ReviewState = {
  id: string
  createdAt: string
  updatedAt: string
  status: ReviewStatus
  papers: PaperState[]
  summary: CollectionSummary | null
  error?: string
}

export type ReviewListItem = Pick<ReviewState, 'id' | 'createdAt' | 'updatedAt' | 'status'> & {
  papers: { paperId: string; title: string | null; status: PaperStatus }[]
}

export type ReviewEvent = { type: 'state'; review: ReviewState } | { type: 'end'; review: ReviewState }

export type Confidence = 'low' | 'medium' | 'high'

export type ClaimAssessment = {
  claimId: string
  verdict: Verdict
  confidence: Confidence
  findingIds: string[]
  /** Una frase en inglés. */
  summary: string
}

export type CheckSummary = {
  status: 'completed' | 'skipped' | 'failed'
  reason?: string
  durationMs: number
  findings: number
  artifacts?: unknown
}

export type PaperDossier = {
  reviewId: string
  paperId: string
  title: string | null
  generatedAt: string
  claimsReport: ClaimsReport
  findings: Finding[]
  assessments: ClaimAssessment[]
  checks: Record<CheckKind, CheckSummary>
  counts: Record<Verdict, number>
  /** Párrafo corto en inglés. */
  overview: string
}

export type CollectionSummary = {
  generatedAt: string
  papers: {
    paperId: string
    title: string | null
    status: PaperStatus
    counts: Record<Verdict, number> | null
    topIssues: string[]
  }[]
  totals: Record<Verdict, number>
  highlights: string[]
  /** Mismo contenido que summary.md. */
  markdown: string
}

export const VERDICTS: Verdict[] = ['supported', 'partially_supported', 'unsupported', 'contradicted', 'unverifiable']

export function emptyCounts(): Record<Verdict, number> {
  return { supported: 0, partially_supported: 0, unsupported: 0, contradicted: 0, unverifiable: 0 }
}

export const FINAL_STATUSES: ReviewStatus[] = ['completed', 'failed', 'cancelled', 'interrupted']

export function isFinal(status: ReviewStatus): boolean {
  return FINAL_STATUSES.includes(status)
}
