import { describe, expect, it } from 'vitest'
import type { PaperDossier, ReviewState } from '@/lib/api'
import { isLegacyReview, isNotSelected, isV4Dossier, isV4Summary, normalizeReview, stagesOf } from '@/lib/review'

const base = { id: 'rv', createdAt: '', updatedAt: '', status: 'completed', summary: null } as const

const paper = (extra: Record<string, unknown>) => ({
  paperId: 'p',
  title: null,
  paperFile: 'paper.pdf',
  status: 'completed',
  extraction: null,
  latestClaims: [],
  submission: null,
  ...extra,
})

const done = { status: 'completed' }

describe('check selection', () => {
  it('recognizes checks left out of the review', () => {
    expect(isNotSelected({ status: 'skipped', message: 'Not selected for this review' })).toBe(true)
    expect(isNotSelected({ status: 'skipped', message: 'No R scripts were submitted' })).toBe(false)
    expect(isNotSelected({ status: 'failed', message: 'Not selected for this review' })).toBe(false)
    expect(isNotSelected(undefined)).toBe(false)
  })
})

describe('legacy detection (CONTRACT v4.5)', () => {
  it('treats a v4 review as current and keeps its results', () => {
    const review = normalizeReview({
      ...base,
      checks: ['references', 'data'],
      papers: [
        paper({
          stages: { extract: done, claims: done, evidence: done, paper: done, references: done, data: done, dossier: done },
          counts: { verified: 3, contradicted: 1, cannot_assess: 2 },
          decision: 'major_revision',
          confidence: 'medium',
          mainClaims: 6,
        }),
      ],
    } as unknown as ReviewState)
    expect(isLegacyReview(review)).toBe(false)
    expect(review.papers[0]).toMatchObject({ legacy: undefined, decision: 'major_revision', confidence: 'medium', mainClaims: 6, paperFormat: 'pdf' })
    expect(review.papers[0].counts).toEqual({ verified: 3, contradicted: 1, cannot_assess: 2 })
    expect(stagesOf(review.papers[0])).toEqual(['extract', 'claims', 'evidence', 'data', 'paper', 'references', 'dossier'])
  })

  it('treats a queued v4 review (no results yet) as current', () => {
    const pending = { status: 'pending' }
    const review = { ...base, status: 'running', checks: [], papers: [paper({ status: 'queued', stages: { extract: pending, claims: pending, paper: pending } })] }
    expect(isLegacyReview(review as unknown as ReviewState)).toBe(false)
  })

  it('marks v3 and v2 reviews as legacy, drops their old results and old checks', () => {
    const v3 = normalizeReview({
      ...base,
      auditVersion: 3,
      checks: ['internal', 'references', 'data', 'web'],
      papers: [
        paper({
          stages: { extract: done, evidence: done, internal: done, references: done, data: done, web: done, audit: done, dossier: done },
          counts: { SUPPORTED_IN_PAPER: 4, CONTRADICTED: 1 },
          veracity: { score: 80 },
        }),
      ],
    } as unknown as ReviewState)
    expect(isLegacyReview(v3)).toBe(true)
    expect(v3.checks).toEqual(['references', 'data'])
    expect(v3.papers[0]).toMatchObject({ legacy: true, counts: null, decision: null, confidence: null, mainClaims: 0 })
    // Old stages stay visible in their own stepper.
    expect(stagesOf(v3.papers[0])).toContain('audit')

    const v1 = normalizeReview({
      ...base,
      papers: [paper({ paperFile: 'paper.md', stages: {}, counts: { supported: 5, unverifiable: 2 } })],
    } as unknown as ReviewState)
    expect(isLegacyReview(v1)).toBe(true)
    expect(v1.checks).toEqual(['references', 'data'])
    expect(v1.papers[0]).toMatchObject({ legacy: true, counts: null, paperFormat: 'markdown' })
  })

  it('ignores counts that are not the three verdicts', () => {
    const review = normalizeReview({
      ...base,
      checks: ['data'],
      papers: [paper({ stages: { claims: done }, counts: { SUPPORTED_IN_PAPER: 2 }, decision: null })],
    } as unknown as ReviewState)
    expect(review.papers[0].counts).toBeNull()
  })

  it('tells v4 dossiers and summaries from older ones', () => {
    expect(isV4Dossier({ version: 4 } as unknown as PaperDossier)).toBe(true)
    expect(isV4Dossier({ auditVersion: 3, audits: [] } as unknown as PaperDossier)).toBe(false)
    expect(isV4Dossier({} as unknown as PaperDossier)).toBe(false)
    expect(isV4Dossier(null)).toBe(false)
    expect(isV4Summary({ version: 4, papers: [], generatedAt: '', overview: '', markdown: '' })).toBe(true)
    expect(isV4Summary({ generatedAt: '', totals: {} })).toBe(false)
    // A v4 summary marks the review as current even before its papers are inspected.
    expect(isLegacyReview({ papers: [], summary: { version: 4, papers: [], generatedAt: '', overview: '', markdown: '' } })).toBe(false)
  })
})
