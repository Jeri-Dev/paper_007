// Dossier v4 (CONTRACT v4): exactamente lo que pide el reto del hackathon, por artículo.
// Flujo: afirmaciones principales → comparación con el PDF completo → datos y código →
// URLs de las referencias → dossier corto con recomendación.

import type { Claim } from '../claims.js'
import type { SourceLocation, Verdict } from '../checks/types.js'

/** Afirmación principal del artículo (numerada). Reutiliza `Claim` (cita literal y ubicación). */
export type MainClaim = Claim & { number: number }

/**
 * Cita trazable de un hallazgo: ID del artículo + ubicación exacta.
 * `label` ya formateado: "P001 · p. 5 · § Results · Table 2", "P001 · analysis/model.R:12",
 * "P001 · ref. [12] (https://doi.org/…)".
 */
export type Citation = {
  paperId: string
  location: SourceLocation & { row?: string; column?: string; table?: string; figure?: string }
  /** Fragmento literal de la fuente (validado). */
  quote?: string
  label: string
}

export type EvidenceKind = 'paper' | 'supplement' | 'correction' | 'data' | 'code' | 'reference'

/** Verificación de una afirmación principal (sección "Evidence verification"). */
export type ClaimVerification = {
  claimId: string
  number: number
  verdict: Verdict
  /** 1–2 frases (inglés) explicando el veredicto. */
  rationale: string
  /** Al menos una cita para `verified` y `contradicted`; para `cannot_assess`, dónde se buscó si aplica. */
  citations: Citation[]
  /** Tipos de evidencia usados. */
  evidenceKinds: EvidenceKind[]
}

/** Sección "Data and code check". */
export type DataCodeCheck = {
  provided: { data: string[]; code: string[] }
  /** Lo que se verificó (números reproducidos, scripts que corrieron y coinciden...). */
  verified: { text: string; citations: Citation[] }[]
  /** Lo que falló (valores que no coinciden, scripts con error, datos que no se regeneran...). */
  failed: { text: string; citations: Citation[] }[]
  /** Lo que no se pudo ejecutar o evaluar, con el motivo (sin datos, paquete no disponible, acceso restringido...). */
  notRun: { text: string; reason: string }[]
}

/** Sección "Reporting gaps": problemas documentados separados de información que falta. */
export type ReportingGaps = {
  /** Problemas con evidencia (contradicciones, errores, inconsistencias, correcciones publicadas...). */
  documentedProblems: { text: string; citations: Citation[] }[]
  /** Información ausente (datos/código no aportados, métodos sin detallar, referencias sin URL...). */
  missingInformation: { text: string; citations?: Citation[] }[]
}

/**
 * Problema o laguna que señala el modelo al leer el artículo completo: un "problem" lleva al menos una
 * cita literal validada; un "missing" describe información que falta (sin cita).
 */
export type PaperIssue = { kind: 'problem' | 'missing'; text: string; citations: Citation[] }

export type Decision = 'accept' | 'minor_revision' | 'major_revision' | 'reject'

export type Recommendation = {
  decision: Decision
  confidence: 'low' | 'medium' | 'high'
  /** 1–3 frases (inglés). */
  rationale: string
  counts: Record<Verdict, number>
  /** cannot_assess / afirmaciones principales (0–1). */
  cannotAssessShare: number
}

/** Referencia citada por las afirmaciones principales y consultada por su URL/DOI. */
export type ReferenceLookupV4 = {
  entryId: string
  key: string
  /** URL consultada (DOI → https://doi.org/…, arXiv → https://arxiv.org/abs/…, o la URL de la referencia). */
  url: string | null
  status: 'fetched' | 'failed' | 'no_url'
  claimIds: string[]
  /** Motivo si falló o no tiene URL. */
  note?: string
}

export type ReviewDossierV4 = {
  version: 4
  reviewId: string
  paperId: string
  title: string | null
  generatedAt: string
  model: { provider: string; model: string }
  /** Lo que afirma el artículo, ≤ 150 palabras. */
  summary: string
  mainClaims: MainClaim[]
  verification: ClaimVerification[]
  dataCode: DataCodeCheck
  reportingGaps: ReportingGaps
  questions: string[]
  recommendation: Recommendation
  references: ReferenceLookupV4[]
}

export type CollectionSummaryV4 = {
  version: 4
  generatedAt: string
  papers: {
    paperId: string
    title: string | null
    status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
    decision: Decision | null
    confidence: Recommendation['confidence'] | null
    counts: Record<Verdict, number> | null
    /** Una frase con lo esencial del dossier. */
    oneLine: string
  }[]
  /** Párrafo breve sobre la colección (inglés). */
  overview: string
  markdown: string
}
