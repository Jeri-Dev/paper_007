// Firmas entre módulos del flujo v4 (CONTRACT v4). Cada agente implementa la suya:
//   extractMainClaims      → src/services/main-claims/extract.ts
//   verifyAgainstPaper     → src/services/verify/paper.ts
//   checkReferenceUrls     → src/services/verify/references.ts
//   summarizeDataCheck     → src/services/verify/data-summary.ts
//   combineVerifications   → src/services/verify/combine.ts
// y el pipeline (src/services/reviews/pipeline.ts) las orquesta.

import type { PdfDocument } from '../../lib/pdf.js'
import type { BibliographyEntry } from '../bibliography.js'
import type { CheckResult, DataArtifacts, Finding, SupplementDocument, Verdict } from '../checks/types.js'
import type { EvidenceRegistry } from '../evidence/types.js'
import type { Submission } from '../submission.js'
import type { Citation, ClaimVerification, DataCodeCheck, MainClaim, ReferenceLookupV4 } from './types.js'

export type Progress = (update: { message?: string; done?: number; total?: number }) => void

export type ExtractMainClaims = (input: {
  paperId: string
  /** Máximo de afirmaciones elegido para la revisión (sin él, MAIN_CLAIMS_MAX). */
  maxClaims?: number
  pdf: PdfDocument
  paperFile: string
  supplements: SupplementDocument[]
  bibliography: BibliographyEntry[]
  signal: AbortSignal
  progress: Progress
}) => Promise<{ summary: string; mainClaims: MainClaim[]; warnings: string[]; title?: string }>

export type VerifyAgainstPaper = (input: {
  paperId: string
  claims: MainClaim[]
  registry: EvidenceRegistry
  signal: AbortSignal
  progress: Progress
}) => Promise<ClaimVerification[]>

/** Juicio de una referencia sobre una afirmación (lo que el artículo le atribuye frente al texto de la URL). */
export type ReferenceJudgement = { claimId: string; entryId: string; verdict: Verdict; rationale: string; citations: Citation[] }

export type CheckReferenceUrls = (input: {
  paperId: string
  claims: MainClaim[]
  bibliography: BibliographyEntry[]
  signal: AbortSignal
  progress: Progress
}) => Promise<{ lookups: ReferenceLookupV4[]; judgements: ReferenceJudgement[] }>

export type SummarizeDataCheck = (input: {
  paperId: string
  submission: Submission
  /** Resultado de `runDataCheck` con `ctx.claims = mainClaims` (null si no se seleccionó o no aplica). */
  result: CheckResult<DataArtifacts> | null
  /** Hallazgos de la verificación de datos con id asignado. */
  findings: Finding[]
}) => DataCodeCheck

/** Veredicto final por afirmación: contradicción de la misma magnitud → contradicted; si no, cualquier apoyo → verified; si no, cannot_assess. */
export type CombineVerifications = (input: {
  paperId: string
  claims: MainClaim[]
  paper: ClaimVerification[]
  references: ReferenceJudgement[]
  dataFindings: Finding[]
}) => ClaimVerification[]
