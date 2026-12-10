// Capas 3 y 4 de la auditoría (CONTRACT v3): afirmaciones atómicas (subafirmaciones) y verificación
// diferenciada por niveles. Los cuatro niveles se informan por separado; el estado final es un resumen.

import type { Claim } from '../claims.js'
import type { CheckKind, Finding } from '../checks/types.js'
import type { EvidenceRegistry } from '../evidence/types.js'
import type { CheckSummary } from '../reviews/types.js'

/** Estado final de una afirmación o subafirmación. */
export type AuditStatus =
  | 'SUPPORTED_IN_PAPER' // respaldada explícitamente por el artículo (evidencia localizada)
  | 'PARTIALLY_SUPPORTED' // solo una parte respaldada
  | 'CONTRADICTED' // evidencia directa en contra (misma variable, modelo, población y análisis)
  | 'NOT_LOCATED' // no se encontró evidencia tras buscar en todas las fuentes disponibles
  | 'NOT_INDEPENDENTLY_REPRODUCED' // documentada, pero el intento de reproducción con datos/código no la reprodujo
  | 'REPRODUCED' // documentada y reproducida con los datos/código entregados
  | 'EXTERNALLY_CORROBORATED' // documentada y respaldada además por una fuente independiente

export const AUDIT_STATUSES: AuditStatus[] = [
  'SUPPORTED_IN_PAPER',
  'REPRODUCED',
  'EXTERNALLY_CORROBORATED',
  'PARTIALLY_SUPPORTED',
  'NOT_INDEPENDENTLY_REPRODUCED',
  'NOT_LOCATED',
  'CONTRADICTED',
]

/** Nivel 1: ¿aparece explícitamente en el artículo (o sus suplementos/correcciones)? */
export type PaperLevel = 'supported' | 'partial' | 'contradicted' | 'not_located'
/** Nivel 2: ¿es coherente con tablas, figuras, otras menciones y correcciones publicadas? */
export type ConsistencyLevel = 'consistent' | 'inconsistent' | 'corrected' | 'not_applicable'
/** Nivel 3: ¿lo corrobora una fuente independiente (referencia citada o web)? */
export type ExternalLevel = 'corroborated' | 'contradicted' | 'not_found' | 'not_attempted'
/** Nivel 4: ¿se reproduce con los datos/código entregados? */
export type ReproductionLevel = 'reproduced' | 'not_reproduced' | 'contradicted' | 'not_attempted'

export type LevelResult<S> = {
  status: S
  /** Evidencias del registro que sustentan este resultado. */
  evidenceIds: string[]
  /** Explicación breve (inglés), p. ej. por qué no se pudo comprobar. */
  note: string
}

export type ClaimLevels = {
  paper: LevelResult<PaperLevel>
  consistency: LevelResult<ConsistencyLevel>
  external: LevelResult<ExternalLevel>
  reproduction: LevelResult<ReproductionLevel>
}

export type VerificationMethod =
  | 'text-search' // búsqueda en el texto completo
  | 'table-lookup' // celdas de tablas
  | 'figure-lookup' // pies y etiquetas de figuras
  | 'correction-check' // correcciones/erratas
  | 'llm-judge' // juicio del modelo sobre evidencias concretas (cita literal validada)
  | 'data-reproduction' // estadísticas de los datos / salidas de scripts
  | 'reference-lookup' // referencia citada encontrada en la web
  | 'web-search' // búsqueda web independiente

export type SubClaim = {
  /** `${claimId}.1`, `${claimId}.2`... */
  id: string
  /** Proposición atómica (inglés o idioma del artículo). */
  text: string
  /** Fragmento literal de la cita original que la expresa. */
  quote: string
  /** Números de la proposición tal como aparecen. */
  numbers: string[]
  levels: ClaimLevels
  status: AuditStatus
  justification: string
}

export type ClaimAudit = {
  claimId: string
  /** Afirmación original sin modificar (`claim.statement`) y su cita literal. */
  original: string
  quote: string
  subclaims: SubClaim[]
  /** Niveles agregados de la afirmación completa. */
  levels: ClaimLevels
  status: AuditStatus
  methods: VerificationMethod[]
  /** Todas las evidencias relacionadas (unión de niveles y subafirmaciones). */
  evidenceIds: string[]
  /** Justificación (inglés); si no se pudo verificar, por qué y qué fuente haría falta. */
  justification: string
  /** Qué recurso permitiría evaluarla, cuando sigue sin evidencia (p. ej. "participant-level data (dbGaP)"). */
  missingResource?: string
  /** Estado de una auditoría anterior (reevaluaciones): veredicto antiguo tal cual. */
  previousStatus?: string
}

export type VeracityCountsV3 = { score: number | null; positive: number; partial: number; contradicted: number; notLocated: number; total: number }

/** Puntuación de veracidad v3 (ver CONTRACT v3.4). */
export type VeracityScoreV3 = VeracityCountsV3 & {
  /** Recuento por estado final. */
  counts: Record<AuditStatus, number>
  /** Fracción con evidencia localizada (todo menos NOT_LOCATED). */
  coverage: number
  main: VeracityCountsV3
  label: 'high' | 'mixed' | 'low' | 'insufficient'
  /** Recuentos por nivel, para no mezclar categorías. */
  levels: {
    paper: Record<PaperLevel, number>
    consistency: Record<ConsistencyLevel, number>
    external: Record<ExternalLevel, number>
    reproduction: Record<ReproductionLevel, number>
  }
}

export type RunAuditInput = {
  paperId: string
  claims: Claim[]
  registry: EvidenceRegistry
  /** Hallazgos de las verificaciones (con id), ya volcados al registro con `addCheckEvidence`. */
  findings: Finding[]
  /** Evidencias creadas por cada hallazgo (`addCheckEvidence`). */
  findingEvidence: Map<string, string[]>
  checks: Record<CheckKind, CheckSummary>
  signal: AbortSignal
  progress: (update: { message?: string; done?: number; total?: number }) => void
  /** Veredictos de una auditoría anterior por claimId (reevaluación). */
  previousStatuses?: Record<string, string>
}

export type RunAuditResult = { audits: ClaimAudit[]; veracity: VeracityScoreV3 }

export type RunAudit = (input: RunAuditInput) => Promise<RunAuditResult>
