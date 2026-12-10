// Recomendación determinista del dossier v4 (CONTRACT V4.3). Si más de MAX_UNASSESSED_SHARE de las
// afirmaciones principales no se pueden evaluar, el resultado nunca puede ser Accept ni Minor revision.

import { env } from '../../config.js'
import type { Verdict } from '../checks/types.js'
import type { Decision, Recommendation } from './types.js'

export const DEFAULT_MAX_UNASSESSED_SHARE = 0.5

/** `MAX_UNASSESSED_SHARE` del entorno (0–1; por defecto 0.5). */
export function maxUnassessedShare(): number {
  const value = Number.parseFloat(env('MAX_UNASSESSED_SHARE'))
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : DEFAULT_MAX_UNASSESSED_SHARE
}

export const DECISION_LABELS: Record<Decision, string> = {
  accept: 'Accept',
  minor_revision: 'Minor revision',
  major_revision: 'Major revision',
  reject: 'Reject',
}

export type RecommendInput = {
  /** Veredictos finales de las afirmaciones principales. */
  counts: Record<Verdict, number>
  /** Problemas documentados graves (script de análisis que falla, datos que contradicen un valor publicado...). */
  majorProblems: number
  /** Todos los problemas documentados (incluidos los graves). */
  documentedProblems: number
  /** Información relevante que falta. */
  missingInformation: number
  /** Se entregaron datos o código. */
  dataProvided: boolean
  /** La verificación de datos y código se ejecutó. */
  dataCheckRan: boolean
  /** Umbral de afirmaciones sin evaluar (por defecto, `maxUnassessedShare()`). */
  maxUnassessedShare?: number
}

export function recommend(input: RecommendInput): Recommendation {
  const max = input.maxUnassessedShare ?? maxUnassessedShare()
  const counts = { verified: input.counts.verified ?? 0, contradicted: input.counts.contradicted ?? 0, cannot_assess: input.counts.cannot_assess ?? 0 }
  const n = counts.verified + counts.contradicted + counts.cannot_assess
  const C = counts.contradicted
  const U = counts.cannot_assess
  const u = n > 0 ? U / n : 0
  const pct = (x: number) => `${Math.round(x * 100)}%`

  if (n === 0) {
    return {
      decision: 'major_revision',
      confidence: 'low',
      rationale: 'No main claims could be identified, so the paper could not be checked against its evidence.',
      counts,
      cannotAssessShare: 0,
    }
  }

  const tooManyUnassessed = u > max
  const confidence: Recommendation['confidence'] =
    tooManyUnassessed || n < 3 ? 'low' : u <= 0.2 && n >= 3 && (!input.dataProvided || input.dataCheckRan) ? 'high' : 'medium'

  let decision: Decision
  const reasons: string[] = []
  if (C / n >= 0.5) {
    decision = 'reject'
    reasons.push(`${C} of ${n} main claims are contradicted by the evidence`)
  } else if (C >= 1 || tooManyUnassessed || input.majorProblems > 0) {
    decision = 'major_revision'
    if (C >= 1) reasons.push(`${C} of ${n} main claims ${C === 1 ? 'is' : 'are'} contradicted by the evidence`)
    if (tooManyUnassessed) reasons.push(`${U} of ${n} main claims (${pct(u)}) could not be assessed, more than the ${pct(max)} allowed for a reliable result`)
    if (input.majorProblems > 0) reasons.push(`the data and code check documented ${input.majorProblems === 1 ? 'a major problem' : `${input.majorProblems} major problems`}`)
  } else if (U > 0 || input.documentedProblems > 0 || input.missingInformation > 0) {
    decision = 'minor_revision'
    if (U > 0) reasons.push(`${U} of ${n} main claims could not be assessed`)
    if (input.documentedProblems > 0) reasons.push(`${input.documentedProblems === 1 ? 'one documented problem needs' : `${input.documentedProblems} documented problems need`} attention`)
    if (input.missingInformation > 0) reasons.push(`some information is missing (see Reporting gaps)`)
  } else {
    decision = 'accept'
    reasons.push(`all ${n} main claims are supported by the evidence and no problems were documented`)
  }

  let rationale = `${DECISION_LABELS[decision]}: ${joinReasons(reasons)}.`
  if (decision !== 'accept' && C === 0 && counts.verified > 0) rationale += ` ${counts.verified} of ${n} main claims were verified.`
  if (confidence === 'low') {
    rationale += tooManyUnassessed
      ? ' Confidence is low because most main claims could not be checked.'
      : ' Confidence is low because fewer than three main claims were identified.'
  } else if (confidence === 'medium' && input.dataProvided && !input.dataCheckRan) {
    rationale += ' Confidence is limited because the provided data and code were not checked.'
  }
  return { decision, confidence, rationale, counts, cannotAssessShare: u }
}

function joinReasons(reasons: string[]): string {
  if (reasons.length <= 1) return reasons[0] ?? ''
  return `${reasons.slice(0, -1).join(', ')} and ${reasons.at(-1)}`
}
