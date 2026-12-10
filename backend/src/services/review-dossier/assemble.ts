// Montaje del dossier v4 (CONTRACT V4.1 paso 7 y V4.2): veredicto final por afirmación (ya
// combinado), lagunas, preguntas para los autores y recomendación determinista.

import type { BibliographyEntry } from '../bibliography.js'
import { emptyVerdictCounts } from './counts.js'
import type { Evidence } from '../evidence/types.js'
import type { Submission } from '../submission.js'
import { buildReportingGaps, type DataCheckStatus } from './gaps.js'
import type { ReferenceJudgement } from './interfaces.js'
import { fallbackQuestions, type AskQuestions } from './questions.js'
import { recommend } from './recommend.js'
import type { ClaimVerification, DataCodeCheck, MainClaim, PaperIssue, ReferenceLookupV4, ReviewDossierV4 } from './types.js'

export type AssembleInput = {
  reviewId: string
  paperId: string
  title: string | null
  model: { provider: string; model: string }
  summary: string
  mainClaims: MainClaim[]
  /** Veredictos finales (salida de `combineVerifications`). */
  verification: ClaimVerification[]
  dataCode: DataCodeCheck
  dataStatus: DataCheckStatus
  /** Motivo si la verificación de datos falló o se omitió. */
  dataReason?: string
  references: ReferenceLookupV4[]
  judgements: ReferenceJudgement[]
  corrections: Evidence[]
  /** Archivos de correcciones que el PDF entregado ya incorpora. */
  appliedCorrections?: { path: string; summary?: string }[]
  submission: Submission
  bibliography: BibliographyEntry[]
  warnings: string[]
  /** Problemas e información que falta señalados al leer el artículo completo. */
  paperIssues?: PaperIssue[]
  /** Preguntas (modelo + respaldo); sin ella, solo plantillas. */
  askQuestions?: AskQuestions
  signal?: AbortSignal
  now?: Date
}

export async function assembleDossierV4(input: AssembleInput): Promise<ReviewDossierV4> {
  const mainClaims = [...input.mainClaims].sort((a, b) => a.number - b.number)
  const verification = completeVerification(mainClaims, input.verification)
  const dataCode = withDataStatus(input.dataCode, input.dataStatus, input.dataReason)

  const { gaps, majorProblems } = buildReportingGaps({
    paperId: input.paperId,
    claims: mainClaims,
    verification,
    dataCode,
    dataStatus: input.dataStatus,
    references: input.references,
    judgements: input.judgements,
    corrections: input.corrections,
    ...(input.appliedCorrections?.length ? { appliedCorrections: input.appliedCorrections } : {}),
    submission: input.submission,
    bibliography: input.bibliography,
    warnings: input.warnings,
    ...(input.paperIssues ? { paperIssues: input.paperIssues } : {}),
  })

  const counts = emptyVerdictCounts()
  for (const v of verification) counts[v.verdict]++
  const recommendation = recommend({
    counts,
    majorProblems,
    documentedProblems: gaps.documentedProblems.length,
    missingInformation: gaps.missingInformation.length,
    dataProvided: dataCode.provided.data.length + dataCode.provided.code.length > 0,
    dataCheckRan: input.dataStatus === 'completed',
  })

  const questionsInput = { paperId: input.paperId, title: input.title, claims: mainClaims, verification, gaps, dataCode, ...(input.signal ? { signal: input.signal } : {}) }
  const questions = input.askQuestions ? await input.askQuestions(questionsInput) : fallbackQuestions(questionsInput)

  return {
    version: 4,
    reviewId: input.reviewId,
    paperId: input.paperId,
    title: input.title,
    generatedAt: (input.now ?? new Date()).toISOString(),
    model: { provider: input.model.provider, model: input.model.model },
    summary: limitWords(input.summary, 150),
    mainClaims,
    verification,
    dataCode,
    reportingGaps: gaps,
    questions,
    recommendation,
    references: input.references,
  }
}

/** Una verificación por afirmación principal, en orden; las que falten quedan `cannot_assess`. */
function completeVerification(claims: MainClaim[], verification: ClaimVerification[]): ClaimVerification[] {
  const byId = new Map(verification.map((v) => [v.claimId, v]))
  return claims.map(
    (c) =>
      ({ ...(byId.get(c.id) ?? { claimId: c.id, verdict: 'cannot_assess', rationale: 'No evidence about this claim was found.', citations: [], evidenceKinds: [] }), number: c.number }) as ClaimVerification,
  )
}

/** Si la verificación de datos no se ejecutó y hay datos/código, se dice en "Not run" (con el motivo). */
function withDataStatus(dataCode: DataCodeCheck, status: DataCheckStatus, reason: string | undefined): DataCodeCheck {
  const provided = dataCode.provided.data.length + dataCode.provided.code.length > 0
  if (!provided || status === 'completed' || dataCode.notRun.length > 0) return dataCode
  const why =
    status === 'not_selected' ? 'the data and code check was not selected for this review' : status === 'failed' ? `the data and code check failed${reason ? ` (${reason})` : ''}` : (reason ?? 'the check was skipped')
  return { ...dataCode, notRun: [...dataCode.notRun, { text: 'The provided data and code were not checked', reason: why }] }
}

/** Recorta a `max` palabras (el resumen del dossier: ≤ 150). */
export function limitWords(text: string, max: number): string {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (words.length <= max) return words.join(' ')
  return `${words.slice(0, max).join(' ').replace(/[,;:]$/, '')}…`
}
