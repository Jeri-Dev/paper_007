// Recomendación determinista (CONTRACT V4.3): cada rama y la confianza.

import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_MAX_UNASSESSED_SHARE, maxUnassessedShare, recommend, type RecommendInput } from '../src/services/review-dossier/recommend.js'

const base = (verified: number, contradicted: number, cannot_assess: number, extra: Partial<RecommendInput> = {}): RecommendInput => ({
  counts: { verified, contradicted, cannot_assess },
  majorProblems: 0,
  documentedProblems: 0,
  missingInformation: 0,
  dataProvided: false,
  dataCheckRan: false,
  maxUnassessedShare: 0.5,
  ...extra,
})

describe('recommendation rules (V4.3)', () => {
  it('n = 0 → major revision, low confidence', () => {
    const r = recommend(base(0, 0, 0))
    expect(r).toMatchObject({ decision: 'major_revision', confidence: 'low', cannotAssessShare: 0 })
    expect(r.rationale).toMatch(/No main claims could be identified/)
  })

  it('C / n ≥ 0.5 → reject', () => {
    expect(recommend(base(2, 2, 0)).decision).toBe('reject')
    expect(recommend(base(0, 1, 1)).decision).toBe('reject')
    expect(recommend(base(0, 4, 4)).decision).toBe('reject')
    expect(recommend(base(3, 2, 0)).decision).toBe('major_revision')
  })

  it('C ≥ 1 → major revision', () => {
    const r = recommend(base(7, 1, 0))
    expect(r.decision).toBe('major_revision')
    expect(r.rationale).toMatch(/1 of 8 main claims is contradicted/)
  })

  it('a major documented problem → major revision even with everything verified', () => {
    const r = recommend(base(5, 0, 0, { majorProblems: 1, documentedProblems: 1, dataProvided: true, dataCheckRan: true }))
    expect(r.decision).toBe('major_revision')
    expect(r.rationale).toMatch(/major problem/)
  })

  it('more than half unassessed can never be accept or minor revision', () => {
    for (const [v, u] of [[3, 5], [1, 2], [0, 8], [2, 3], [4, 5]] as const) {
      const r = recommend(base(v, 0, u))
      expect(r.cannotAssessShare).toBeGreaterThan(0.5)
      expect(['major_revision', 'reject']).toContain(r.decision)
      expect(r.confidence).toBe('low')
    }
    // Exactamente la mitad no supera el umbral: minor revision.
    expect(recommend(base(4, 0, 4)).decision).toBe('minor_revision')
  })

  it('u > 0, documented problems or missing information → minor revision', () => {
    expect(recommend(base(7, 0, 1)).decision).toBe('minor_revision')
    expect(recommend(base(5, 0, 0, { documentedProblems: 1 })).decision).toBe('minor_revision')
    expect(recommend(base(5, 0, 0, { missingInformation: 1 })).decision).toBe('minor_revision')
  })

  it('otherwise → accept', () => {
    const r = recommend(base(5, 0, 0))
    expect(r).toMatchObject({ decision: 'accept', confidence: 'high' })
    expect(r.rationale).toMatch(/^Accept: all 5 main claims are supported/)
  })

  it('confidence: low if u > max or n < 3; high if u ≤ 0.2, n ≥ 3 and the data check ran when data were provided; else medium', () => {
    expect(recommend(base(2, 0, 0)).confidence).toBe('low')
    expect(recommend(base(2, 0, 3)).confidence).toBe('low')
    expect(recommend(base(4, 0, 1)).confidence).toBe('high') // u = 0.2
    expect(recommend(base(3, 0, 1)).confidence).toBe('medium') // u = 0.25
    expect(recommend(base(5, 0, 0, { dataProvided: true, dataCheckRan: false })).confidence).toBe('medium')
    expect(recommend(base(5, 0, 0, { dataProvided: true, dataCheckRan: false })).rationale).toMatch(/data and code were not checked/)
    expect(recommend(base(5, 0, 0, { dataProvided: true, dataCheckRan: true })).confidence).toBe('high')
  })

  it('counts and share are reported', () => {
    const r = recommend(base(3, 1, 4))
    expect(r.counts).toEqual({ verified: 3, contradicted: 1, cannot_assess: 4 })
    expect(r.cannotAssessShare).toBe(0.5)
  })
})

describe('MAX_UNASSESSED_SHARE', () => {
  const previous = process.env.MAX_UNASSESSED_SHARE
  afterEach(() => {
    if (previous === undefined) delete process.env.MAX_UNASSESSED_SHARE
    else process.env.MAX_UNASSESSED_SHARE = previous
  })

  it('defaults to 0.5 and reads the env (ignoring invalid values)', () => {
    delete process.env.MAX_UNASSESSED_SHARE
    expect(maxUnassessedShare()).toBe(DEFAULT_MAX_UNASSESSED_SHARE)
    process.env.MAX_UNASSESSED_SHARE = '0.6'
    expect(maxUnassessedShare()).toBe(0.6)
    // 5 de 8 = 0.625 > 0.6 → major; con 0.7 sería minor.
    expect(recommend({ ...base(3, 0, 5), maxUnassessedShare: undefined }).decision).toBe('major_revision')
    process.env.MAX_UNASSESSED_SHARE = '0.7'
    expect(recommend({ ...base(3, 0, 5), maxUnassessedShare: undefined }).decision).toBe('minor_revision')
    process.env.MAX_UNASSESSED_SHARE = 'abc'
    expect(maxUnassessedShare()).toBe(0.5)
    process.env.MAX_UNASSESSED_SHARE = '7'
    expect(maxUnassessedShare()).toBe(0.5)
  })
})
