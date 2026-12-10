import { describe, expect, it } from 'vitest'
import type { Citation, MainClaim, ReviewDossierV4 } from '@/lib/api'
import {
  citationHref,
  citationLabel,
  citationQuote,
  citationTitle,
  claimCitation,
  countsLine,
  formatShare,
  normalizeDossierV4,
  recommendationLine,
  unassessedRuleApplies,
  unassessedShare,
} from '@/lib/dossier'

const ctx = { reviewId: 'rv 1', paperFile: 'papers/main paper.pdf', paperFormat: 'pdf' as const }

const cite = (location: Citation['location'], label = '', quote?: string): Citation => ({ paperId: 'P001', location, label, quote })

describe('citation labels', () => {
  it('uses the backend label as is', () => {
    expect(citationLabel(cite({ type: 'paper', page: 5 }, 'P001 · p. 5 · § Results · Table 2'))).toBe('P001 · p. 5 · § Results · Table 2')
  })

  it('builds a label with the paper ID and exact location when it is missing', () => {
    expect(citationLabel(cite({ type: 'paper', page: 5, section: 'Results', table: '2', row: 'Drought' }))).toBe('P001 · p. 5 · § Results · Table 2 · row Drought')
    expect(citationLabel(cite({ type: 'paper', page: 3, line: 120, section: 'Results' }), 'markdown')).toBe('P001 · line 120 · § Results')
    expect(citationLabel(cite({ type: 'file', path: 'analysis/model.R', line: 12 }))).toBe('P001 · analysis/model.R:12')
    expect(citationLabel(cite({ type: 'supplement', path: 'SI.pdf', page: 3 }))).toBe('P001 · SI.pdf · p. 3')
    expect(citationLabel(cite({ type: 'reference', entryId: 'P001-R012', key: '[12]', url: 'https://doi.org/10.1/x' }))).toBe('P001 · ref. [12] (https://doi.org/10.1/x)')
    expect(citationLabel(cite({ type: 'reference', entryId: 'P001-R013', key: '[13]', url: 'javascript:alert(1)' }))).toBe('P001 · ref. [13]')
  })

  it('reads the quote from the citation or its location', () => {
    expect(citationQuote(cite({ type: 'paper', page: 1 }, 'x', '  r = 0.62  '))).toBe('r = 0.62')
    expect(citationQuote(cite({ type: 'paper', page: 1, quote: 'from location' }, 'x'))).toBe('from location')
    expect(citationQuote(cite({ type: 'paper', page: 1 }, 'x'))).toBeNull()
  })
})

describe('citation links', () => {
  it('opens the paper PDF at its page through the files endpoint', () => {
    expect(citationHref(cite({ type: 'paper', page: 5 }), ctx)).toBe('/api/reviews/rv%201/papers/P001/files/papers/main%20paper.pdf#page=5')
    expect(citationTitle(cite({ type: 'paper', page: 5 }))).toBe('Open the paper at page 5')
  })

  it('opens Markdown papers without a page anchor, and nothing without a paper file', () => {
    expect(citationHref(cite({ type: 'paper', page: 2, line: 40 }), { ...ctx, paperFile: 'p.md', paperFormat: 'markdown' })).toBe(
      '/api/reviews/rv%201/papers/P001/files/p.md',
    )
    expect(citationHref(cite({ type: 'paper', page: 2 }), { ...ctx, paperFile: null })).toBeNull()
  })

  it('links supplements, code files and safe reference URLs', () => {
    expect(citationHref(cite({ type: 'supplement', path: 'supp/SI.pdf', page: 3 }), ctx)).toBe('/api/reviews/rv%201/papers/P001/files/supp/SI.pdf#page=3')
    expect(citationHref(cite({ type: 'file', path: 'code/model.R', line: 12 }), ctx)).toBe('/api/reviews/rv%201/papers/P001/files/code/model.R')
    expect(citationHref(cite({ type: 'reference', entryId: 'r', key: '[1]', url: 'https://arxiv.org/abs/1706.03762' }), ctx)).toBe(
      'https://arxiv.org/abs/1706.03762',
    )
    expect(citationHref(cite({ type: 'reference', entryId: 'r', key: '[1]', url: 'javascript:alert(1)' }), ctx)).toBeNull()
    expect(citationHref(cite({ type: 'reference', entryId: 'r', key: '[1]', url: null }), ctx)).toBeNull()
  })

  it('turns a main claim into a citation of its own location', () => {
    const claim = { id: 'P001-C1', paperId: 'P001', page: 4, section: 'Abstract', quote: 'we find X', number: 1 } as MainClaim
    expect(claimCitation(claim)).toEqual({
      paperId: 'P001',
      location: { type: 'paper', page: 4, line: undefined, section: 'Abstract' },
      quote: 'we find X',
      label: 'P001 · p. 4 · § Abstract',
    })
  })
})

describe('recommendation display', () => {
  const counts = { verified: 3, contradicted: 1, cannot_assess: 2 }

  it('uses the backend share, or computes it from the counts', () => {
    expect(unassessedShare({ counts, cannotAssessShare: 0.25 })).toBe(0.25)
    expect(unassessedShare({ counts, cannotAssessShare: Number.NaN })).toBeCloseTo(2 / 6)
    expect(unassessedShare({ counts: { verified: 0, contradicted: 0, cannot_assess: 0 }, cannotAssessShare: Number.NaN })).toBe(0)
    expect(formatShare(2 / 6)).toBe('33%')
  })

  it('flags the "more than half unassessed" rule only above 50%', () => {
    expect(unassessedRuleApplies({ counts, cannotAssessShare: 0.5 })).toBe(false)
    expect(unassessedRuleApplies({ counts, cannotAssessShare: 0.51 })).toBe(true)
    expect(unassessedRuleApplies({ counts: { verified: 1, contradicted: 0, cannot_assess: 2 }, cannotAssessShare: Number.NaN })).toBe(true)
  })

  it('describes the decision and the counts', () => {
    expect(recommendationLine('major_revision', 'medium')).toBe('Major revision · medium confidence')
    expect(countsLine(counts)).toBe('3 verified · 1 contradicted · 2 cannot be assessed')
  })

  it('fills the sections a partial dossier lacks', () => {
    const d = normalizeDossierV4({ version: 4, reviewId: 'rv', paperId: 'P001', title: null, generatedAt: '' } as ReviewDossierV4)
    expect(d.mainClaims).toEqual([])
    expect(d.dataCode).toEqual({ provided: { data: [], code: [] }, verified: [], failed: [], notRun: [] })
    expect(d.reportingGaps).toEqual({ documentedProblems: [], missingInformation: [] })
    expect(d.recommendation).toMatchObject({ decision: 'major_revision', confidence: 'low', cannotAssessShare: 0 })
  })
})
