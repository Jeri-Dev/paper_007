// Helpers of the v4 dossier (CONTRACT v4.2–v4.3): citation labels and links, recommendation display.

import { fileUrl, safeHttpUrl, VERDICTS, type Citation, type Confidence, type Decision, type MainClaim, type PaperFormat, type Recommendation, type ReviewDossierV4, type Verdict } from '@/lib/api'
import { CONFIDENCE_LABELS, DECISION_LABELS } from '@/lib/labels'
import { fileSourceLabel, paperSourceLabel } from '@/lib/sources'

/** The seven sections, in the brief's order (CONTRACT v4.2). */
export const SECTION_TITLES = [
  'Summary',
  'Main claims',
  'Evidence verification',
  'Data and code check',
  'Reporting gaps',
  'Questions for the authors',
  'Recommendation',
] as const

export const sectionId = (n: number) => `dossier-section-${n}`

// --- Citations ---

export type CitationKind = Citation['location']['type']

/** What a citation link needs to resolve the paper's own file. */
export type CitationContext = { reviewId: string; paperFile: string | null; paperFormat: PaperFormat }

const tableLabel = (t: string) => (/^tab/i.test(t) ? t : `Table ${t}`)

/** "P001 · p. 5 · § Results · Table 2" — the backend's label, or one built from the location when it is missing. */
export function citationLabel(citation: Citation, format: PaperFormat = 'pdf'): string {
  if (citation.label?.trim()) return citation.label.trim()
  const loc = citation.location
  const cell = [loc.row && `row ${loc.row}`, loc.column && loc.type !== 'file' && `column ${loc.column}`]
  let where: (string | false | undefined)[]
  switch (loc.type) {
    case 'paper':
      where = [paperSourceLabel(loc, format), ...cell]
      break
    case 'supplement':
      where = [loc.path, `p. ${loc.page}`, loc.table && tableLabel(loc.table), ...cell]
      break
    case 'file':
      where = [fileSourceLabel(loc)]
      break
    case 'reference':
      where = [`ref. ${loc.key}${safeHttpUrl(loc.url) ? ` (${loc.url})` : ''}`]
      break
    case 'web':
      where = [loc.title ?? loc.url]
      break
  }
  return [citation.paperId, ...where].filter(Boolean).join(' · ')
}

/**
 * Where a citation opens: the uploaded file through the files endpoint (PDFs at their page),
 * or the reference's URL. Null when there is nothing safe to link to.
 */
export function citationHref(citation: Citation, ctx: CitationContext): string | null {
  const loc = citation.location
  switch (loc.type) {
    case 'paper':
      if (!ctx.paperFile) return null
      // Markdown papers are served as text: no #page anchor.
      return fileUrl(ctx.reviewId, citation.paperId, ctx.paperFile, ctx.paperFormat === 'markdown' ? undefined : loc.page)
    case 'supplement':
      return fileUrl(ctx.reviewId, citation.paperId, loc.path, loc.page)
    case 'file':
      return fileUrl(ctx.reviewId, citation.paperId, loc.path)
    case 'reference':
      return safeHttpUrl(loc.url)
    case 'web':
      return safeHttpUrl(loc.url)
  }
}

/** Accessible description of a citation link. */
export function citationTitle(citation: Citation, format: PaperFormat = 'pdf'): string {
  const loc = citation.location
  switch (loc.type) {
    case 'paper':
      return format === 'markdown' ? `Open the paper${loc.line ? ` (line ${loc.line})` : ''}` : `Open the paper at page ${loc.page}`
    case 'supplement':
      return `Open ${loc.path} at page ${loc.page}`
    case 'file':
      return `Open ${loc.path}${loc.line ? ` (line ${loc.line})` : ''}`
    case 'reference':
      return `Open reference ${loc.key}`
    case 'web':
      return `Open ${loc.url}`
  }
}

/** The verbatim fragment of a citation (on the citation, or on its location). */
export const citationQuote = (citation: Citation): string | null => citation.quote?.trim() || citation.location.quote?.trim() || null

// --- Recommendation (CONTRACT v4.3) ---

/** Default `MAX_UNASSESSED_SHARE` of the backend. */
export const MAX_UNASSESSED_SHARE = 0.5

export const UNASSESSED_RULE = 'More than half of the main claims unassessed → at least Major revision.'

/** Share of main claims that could not be assessed (0–1), from the recommendation or its counts. */
export function unassessedShare(rec: Pick<Recommendation, 'counts' | 'cannotAssessShare'>): number {
  if (typeof rec.cannotAssessShare === 'number' && Number.isFinite(rec.cannotAssessShare)) return Math.min(1, Math.max(0, rec.cannotAssessShare))
  const total = VERDICTS.reduce((n, v) => n + (rec.counts?.[v] ?? 0), 0)
  return total > 0 ? (rec.counts.cannot_assess ?? 0) / total : 0
}

/** True when the unassessed-share rule capped the decision (it can never be Accept or Minor revision). */
export const unassessedRuleApplies = (rec: Pick<Recommendation, 'counts' | 'cannotAssessShare'>) => unassessedShare(rec) > MAX_UNASSESSED_SHARE

/** "Major revision · medium confidence" */
export const recommendationLine = (decision: Decision, confidence: Confidence) =>
  `${DECISION_LABELS[decision]} · ${CONFIDENCE_LABELS[confidence].toLowerCase()}`

export const formatShare = (share: number) => `${Math.round(share * 100)}%`

/** "3 verified · 1 contradicted · 2 cannot be assessed" (zeros included: the reader needs all three). */
export const countsLine = (counts: Record<Verdict, number>) =>
  `${counts.verified ?? 0} verified · ${counts.contradicted ?? 0} contradicted · ${counts.cannot_assess ?? 0} cannot be assessed`

/** A main claim's own location as a citation (its verbatim quote, page/line and section). */
export function claimCitation(claim: MainClaim, format: PaperFormat = 'pdf'): Citation {
  const location = { type: 'paper' as const, page: claim.page, line: claim.line, section: claim.section }
  return { paperId: claim.paperId, location, quote: claim.quote, label: `${claim.paperId} · ${paperSourceLabel(location, format)}` }
}

const list = <T,>(value: T[] | null | undefined): T[] => (Array.isArray(value) ? value : [])

/** Fills the lists a partial v4 dossier may lack, so a missing section renders as empty instead of crashing. */
export function normalizeDossierV4(d: ReviewDossierV4): ReviewDossierV4 {
  const zero: Record<Verdict, number> = { verified: 0, contradicted: 0, cannot_assess: 0 }
  const counts: Record<Verdict, number> = { ...zero, ...(d.recommendation?.counts ?? {}) }
  return {
    ...d,
    summary: d.summary ?? '',
    model: d.model ?? { provider: 'unknown', model: 'unknown' },
    mainClaims: list(d.mainClaims),
    verification: list(d.verification).map((v) => ({ ...v, citations: list(v.citations), evidenceKinds: list(v.evidenceKinds) })),
    dataCode: {
      provided: { data: list(d.dataCode?.provided?.data), code: list(d.dataCode?.provided?.code) },
      verified: list(d.dataCode?.verified).map((i) => ({ ...i, citations: list(i.citations) })),
      failed: list(d.dataCode?.failed).map((i) => ({ ...i, citations: list(i.citations) })),
      notRun: list(d.dataCode?.notRun),
    },
    reportingGaps: {
      documentedProblems: list(d.reportingGaps?.documentedProblems).map((i) => ({ ...i, citations: list(i.citations) })),
      missingInformation: list(d.reportingGaps?.missingInformation),
    },
    questions: list(d.questions),
    recommendation: {
      decision: d.recommendation?.decision ?? 'major_revision',
      confidence: d.recommendation?.confidence ?? 'low',
      rationale: d.recommendation?.rationale ?? '',
      counts,
      cannotAssessShare: d.recommendation?.cannotAssessShare ?? unassessedShare({ counts, cannotAssessShare: Number.NaN }),
    },
    references: list(d.references),
  }
}
