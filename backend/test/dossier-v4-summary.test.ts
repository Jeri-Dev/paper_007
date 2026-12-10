// Resumen de la colección v4 (CONTRACT V4.4): una fila por artículo + párrafo breve; summary.md ≤ 1 página.

import { describe, expect, it } from 'vitest'
import { assembleDossierV4 } from '../src/services/review-dossier/assemble.js'
import type { ReviewDossierV4 } from '../src/services/review-dossier/types.js'
import type { PaperState, ReviewState } from '../src/services/reviews/types.js'
import { buildCollectionSummaryV4, paperOneLine } from '../src/services/summary.js'
import { dataCode, mainClaim, submission, verification } from './dossier-v4-fixtures.js'

async function dossier(paperId: string, verdicts: ('verified' | 'contradicted' | 'cannot_assess')[]): Promise<ReviewDossierV4> {
  const claims = verdicts.map((_, i) => mainClaim(i + 1, paperId))
  return assembleDossierV4({
    reviewId: 'rv-1',
    paperId,
    title: `Paper ${paperId}`,
    model: { provider: 'ollama', model: 'm' },
    summary: 'Summary.',
    mainClaims: claims,
    verification: claims.map((c, i) => verification(c, verdicts[i]!)),
    dataCode: dataCode(),
    dataStatus: 'completed',
    references: [],
    judgements: [],
    corrections: [],
    submission: submission(),
    bibliography: [],
    warnings: [],
  })
}

function paperState(paperId: string, status: PaperState['status'], error?: string): PaperState {
  return {
    paperId,
    title: null,
    paperFile: 'paper.pdf',
    status,
    stages: {} as PaperState['stages'],
    extraction: null,
    latestClaims: [],
    submission: null,
    counts: null,
    decision: null,
    confidence: null,
    mainClaims: 0,
    paperFormat: 'pdf',
    ...(error ? { error } : {}),
  }
}

describe('collection summary v4', () => {
  it('one row per paper, a short overview and a summary.md of at most one page', async () => {
    const a = await dossier('P1', ['verified', 'verified', 'verified', 'verified'])
    const b = await dossier('P2', ['verified', 'contradicted', 'cannot_assess', 'cannot_assess', 'cannot_assess'])
    const review: ReviewState = {
      id: 'rv-1',
      createdAt: '',
      updatedAt: '',
      status: 'completed',
      checks: ['references', 'data'],
      version: 4,
      summary: null,
      papers: [paperState('P1', 'completed'), paperState('P2', 'completed'), paperState('P3', 'failed', 'Main-claim extraction failed: LLM down')],
    }
    const s = buildCollectionSummaryV4(review, new Map([['P1', a], ['P2', b]]), new Date('2026-12-09T10:00:00Z'))
    expect(s.version).toBe(4)
    expect(s.papers).toEqual([
      { paperId: 'P1', title: 'Paper P1', status: 'completed', decision: 'accept', confidence: 'high', counts: { verified: 4, contradicted: 0, cannot_assess: 0 }, oneLine: '4 of 4 main claims verified.' },
      expect.objectContaining({ paperId: 'P2', decision: 'major_revision', confidence: 'low', counts: { verified: 1, contradicted: 1, cannot_assess: 3 } }),
      { paperId: 'P3', title: null, status: 'failed', decision: null, confidence: null, counts: null, oneLine: 'The review did not finish: Main-claim extraction failed: LLM down' },
    ])
    expect(s.papers[1]!.oneLine).toMatch(/^1 of 5 main claims verified, 1 contradicted \(e.g. claim 2: .*\) and 3 could not be assessed\. Most claims could not be checked/)
    expect(s.overview).toBe(
      '3 papers reviewed, 2 with a dossier. Recommendations: 1 accept and 1 major revision. Across 9 main claims, 5 were verified, 1 contradicted and 3 could not be assessed (33%). For P2, more than 50% of the main claims could not be assessed, so that result is of low confidence. No dossier for P3.',
    )
    const lines = s.markdown.trimEnd().split('\n')
    expect(lines[0]).toBe('# Collection summary')
    expect(s.markdown).toContain('| Paper | Decision | Confidence | Verified | Contradicted | Cannot assess | Key point |')
    expect(s.markdown).toContain('| P1 · Paper P1 | Accept | high | 4 | 0 | 0 | 4 of 4 main claims verified. |')
    expect(s.markdown).toContain('| P3 | failed | – | – | – | – | The review did not finish: Main-claim extraction failed: LLM down |')
    expect(lines.length).toBeLessThanOrEqual(40)
  })

  it('one line for a paper without main claims', async () => {
    expect(paperOneLine(await dossier('P1', []))).toBe('No main claims could be identified.')
  })
})
