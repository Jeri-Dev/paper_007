// Tipos de las revisiones (colecciones de artículos), del dossier y del resumen. Ver CONTRACT.md v4
// (flujo actual) y §1/§3 (revisiones anteriores, que se cargan como "legacy").

import { AUDIT_STATUSES, type AuditStatus, type ClaimAudit, type ConsistencyLevel, type ExternalLevel, type PaperLevel, type ReproductionLevel, type VeracityScoreV3 } from '../audit/types.js'
import type { CheckKind, Finding, Verdict } from '../checks/types.js'
import type { ClaimsReport } from '../claims.js'
import type { Evidence } from '../evidence/types.js'
import type { CollectionSummaryV4, Decision, Recommendation } from '../review-dossier/types.js'
import type { Submission } from '../submission.js'

export type ReviewStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

/** CONTRACT v4.1: `paper` siempre se ejecuta; solo `references` y `data` se pueden elegir. */
export type StageName = 'extract' | 'claims' | 'evidence' | 'paper' | 'references' | 'data' | 'dossier'

export const STAGE_NAMES: StageName[] = ['extract', 'claims', 'evidence', 'data', 'paper', 'references', 'dossier']

/** Etapas de las revisiones v3 (se conservan tal cual al cargar una revisión legacy). */
export const LEGACY_STAGE_NAMES = ['extract', 'evidence', 'internal', 'references', 'data', 'web', 'audit', 'dossier'] as const

/** Verificaciones seleccionables en v4. */
export type V4CheckKind = Extract<CheckKind, 'references' | 'data'>

export const V4_CHECKS: V4CheckKind[] = ['references', 'data']

/** Versión del flujo de las revisiones nuevas. */
export const REVIEW_VERSION = 4 as const

/** Versión de la auditoría v3 (solo revisiones legacy v3 la llevan). */
export const AUDIT_VERSION = 3 as const

/**
 * Resultado de una revisión anterior a v4 tal cual, para mostrarla como "legacy":
 * v2 → veredictos y puntuación v2; v3 → estados de auditoría y puntuación v3.
 */
export type LegacyResult =
  | { version?: 2; counts: Record<Verdict, number> | null; veracity: VeracityScore | null }
  | { version: 3; counts: Record<AuditStatus, number> | null; veracity: VeracityScoreV3 | null }

/** Recuentos por nivel (CONTRACT v3.1), siempre por separado. */
export type LevelCounts = VeracityScoreV3['levels']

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
  /** Etapas v4 (`STAGE_NAMES`); las revisiones legacy conservan las suyas (`LEGACY_STAGE_NAMES`). */
  stages: Record<StageName, StageState>
  extraction: ExtractionProgress | null
  /** v4: las afirmaciones principales extraídas (vista previa en vivo; `line`: solo artículos en Markdown). */
  latestClaims: { id: string; page: number; line?: number; statement: string }[]
  submission: Submission | null
  /** Recuento de veredictos finales de las afirmaciones principales una vez generado el dossier. */
  counts: Record<Verdict, number> | null
  /** Recomendación del dossier (null hasta que se genera). */
  decision: Decision | null
  confidence: Recommendation['confidence'] | null
  /** Número de afirmaciones principales extraídas (0 hasta la etapa `claims`). */
  mainClaims: number
  /** Revisiones anteriores a v4: sus recuentos tal cual (`counts` queda en null). */
  legacy?: LegacyResult
  /** Formato del archivo principal del artículo. */
  paperFormat: PaperFormat
  error?: string
  /** Tiempo de revisión del artículo (ms) y tokens por modelo (proveedores que los informan). */
  durationMs?: number
  usage?: Record<string, { calls: number; input: number; cacheRead: number; cacheWrite: number; output: number }>
}

export type PaperFormat = 'pdf' | 'markdown'

export type ReviewState = {
  id: string
  createdAt: string
  updatedAt: string
  status: ReviewStatus
  /** Verificaciones elegidas para esta revisión (v4: solo `references` y `data`; por defecto, ambas). */
  checks: CheckKind[]
  /** Máximo de afirmaciones principales por artículo elegido al subir (sin él, MAIN_CLAIMS_MAX). */
  maxClaims?: number
  papers: PaperState[]
  /** v4: `CollectionSummaryV4`; revisiones legacy: el resumen v2/v3 tal cual. */
  summary: CollectionSummaryV4 | CollectionSummary | null
  /** 4 en las revisiones nuevas (CONTRACT v4). */
  version?: 4
  /** Revisiones anteriores a v4 (se fija al cargarlas; no se guarda): 2 o 3. */
  legacyVersion?: 2 | 3
  /** 3 en las revisiones con auditoría v3 (legacy). */
  auditVersion?: 3
  /** Reevaluación: id de la revisión cuyos archivos se reutilizaron. */
  basedOn?: string
  error?: string
}

export type ReviewListItem = Pick<ReviewState, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'version' | 'legacyVersion' | 'auditVersion' | 'basedOn'> & {
  papers: { paperId: string; title: string | null; status: PaperStatus; decision?: Decision | null }[]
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
  /** Verificaciones elegidas para la revisión (`ReviewState.checks`); las demás quedan `skipped`. */
  selectedChecks: CheckKind[]
  /** Recuentos v2 de veredictos (compatibilidad; la interfaz y el Markdown usan `audits`/`veracity`). */
  counts: Record<Verdict, number>
  /** Puntuación v2 (compatibilidad). */
  veracityV2: VeracityScore
  /** 3 en los dossiers con auditoría v3; ausente en los anteriores (legacy: `audits`/`evidence` vacíos y `veracity` null). */
  auditVersion?: 3
  /** Auditoría por afirmación: subafirmaciones, cuatro niveles y estado final. */
  audits: ClaimAudit[]
  /** Evidencias relacionadas con al menos una afirmación, más todas las de correcciones publicadas. */
  evidence: Evidence[]
  /** Puntuación de veracidad v3 (null solo en dossiers legacy). */
  veracity: VeracityScoreV3 | null
  /** Reevaluación: revisión de origen. */
  basedOn?: string
  paperFormat: PaperFormat
  /** Párrafo corto en inglés. */
  overview: string
}

export type CollectionSummary = {
  generatedAt: string
  papers: {
    paperId: string
    title: string | null
    status: PaperStatus
    counts: Record<AuditStatus, number> | null
    veracity: VeracityScoreV3 | null
    topIssues: string[]
    auditVersion?: 3
    legacy?: LegacyResult
  }[]
  /** Recuento de estados v3 sobre los artículos con auditoría v3. */
  totals: Record<AuditStatus, number>
  /** Recuentos por nivel sumados (paper / consistency / external / reproduction). */
  levels: LevelCounts
  /** Sobre todas las afirmaciones de los artículos completados. */
  veracity: VeracityScoreV3
  auditVersion?: 3
  /** Revisiones anteriores a v3: totales y puntuación v2 tal cual. */
  legacy?: { totals: Record<Verdict, number>; veracity: VeracityScore }
  highlights: string[]
  /** Mismo contenido que summary.md. */
  markdown: string
}

/** Recuentos de una puntuación de veracidad (CONTRACT v2.2). */
export type VeracityCounts = {
  /** 0–100 = round(100 * verified / (verified + contradicted)); null si ninguna afirmación se pudo evaluar. */
  score: number | null
  verified: number
  contradicted: number
  cannotAssess: number
  total: number
}

export type VeracityScore = VeracityCounts & {
  /** (verified + contradicted) / total, 0–1. */
  coverage: number
  /** Solo las afirmaciones principales (importance === 'main'). */
  main: VeracityCounts
  label: 'high' | 'mixed' | 'low' | 'insufficient'
}

export const VERDICTS: Verdict[] = ['verified', 'contradicted', 'cannot_assess']

export function emptyCounts(): Record<Verdict, number> {
  return { verified: 0, contradicted: 0, cannot_assess: 0 }
}

export function emptyStatusCounts(): Record<AuditStatus, number> {
  return Object.fromEntries(AUDIT_STATUSES.map((s) => [s, 0])) as Record<AuditStatus, number>
}

export const PAPER_LEVELS: PaperLevel[] = ['supported', 'partial', 'contradicted', 'not_located']
export const CONSISTENCY_LEVELS: ConsistencyLevel[] = ['consistent', 'inconsistent', 'corrected', 'not_applicable']
export const EXTERNAL_LEVELS: ExternalLevel[] = ['corroborated', 'contradicted', 'not_found', 'not_attempted']
export const REPRODUCTION_LEVELS: ReproductionLevel[] = ['reproduced', 'not_reproduced', 'contradicted', 'not_attempted']

export function emptyLevelCounts(): LevelCounts {
  const zero = <K extends string>(keys: K[]) => Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>
  return { paper: zero(PAPER_LEVELS), consistency: zero(CONSISTENCY_LEVELS), external: zero(EXTERNAL_LEVELS), reproduction: zero(REPRODUCTION_LEVELS) }
}

export const FINAL_STATUSES: ReviewStatus[] = ['completed', 'failed', 'cancelled', 'interrupted']

export function isFinal(status: ReviewStatus): boolean {
  return FINAL_STATUSES.includes(status)
}
