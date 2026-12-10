import { describe, expect, it } from 'vitest'
import type { AuditStatus, ClaimLevels } from '../src/services/audit/types.js'
import { computeVeracityV3, renderVeracityV3Markdown, veracityCountsV3, veracityLabelV3 } from '../src/services/veracity.js'

const item = (status: AuditStatus, importance: 'main' | 'secondary' = 'secondary') => ({ status, importance })

describe('veracity v3 (CONTRACT v3.4)', () => {
  it('counts positive statuses together, partial at half weight, and ignores NOT_LOCATED in the score', () => {
    const items = [
      item('SUPPORTED_IN_PAPER', 'main'),
      item('REPRODUCED', 'main'),
      item('EXTERNALLY_CORROBORATED'),
      item('NOT_INDEPENDENTLY_REPRODUCED'),
      item('PARTIALLY_SUPPORTED'),
      item('PARTIALLY_SUPPORTED'),
      item('CONTRADICTED', 'main'),
      item('NOT_LOCATED'),
      item('NOT_LOCATED'),
      item('NOT_LOCATED'),
    ]
    const v = computeVeracityV3(items)
    // (4 + 0.5·2) / (4 + 2 + 1) = 5/7 → 71
    expect(v.score).toBe(71)
    expect(v).toMatchObject({ positive: 4, partial: 2, contradicted: 1, notLocated: 3, total: 10 })
    expect(v.coverage).toBeCloseTo(0.7)
    expect(v.label).toBe('mixed')
    expect(v.counts.NOT_LOCATED).toBe(3)
    expect(v.counts.REPRODUCED).toBe(1)
    expect(v.main).toMatchObject({ positive: 2, contradicted: 1, total: 3, score: 67 })
  })

  it('labels high / mixed / low / insufficient', () => {
    const many = (status: AuditStatus, n: number) => Array.from({ length: n }, () => item(status))
    expect(veracityLabelV3(veracityCountsV3(many('SUPPORTED_IN_PAPER', 10)))).toBe('high')
    expect(veracityLabelV3(veracityCountsV3([...many('SUPPORTED_IN_PAPER', 6), ...many('CONTRADICTED', 4)]))).toBe('mixed')
    expect(veracityLabelV3(veracityCountsV3([...many('SUPPORTED_IN_PAPER', 5), ...many('CONTRADICTED', 5)]))).toBe('low')
    // Menos de 3 evaluadas, o cobertura < 15 %.
    expect(veracityLabelV3(veracityCountsV3(many('SUPPORTED_IN_PAPER', 2)))).toBe('insufficient')
    expect(veracityLabelV3(veracityCountsV3([...many('SUPPORTED_IN_PAPER', 3), ...many('NOT_LOCATED', 20)]))).toBe('insufficient')
    expect(computeVeracityV3([]).score).toBeNull()
    expect(computeVeracityV3(many('NOT_LOCATED', 4)).label).toBe('insufficient')
  })

  it('reports per-level counts separately and renders them in Markdown', () => {
    const levels = (reproduction: ClaimLevels['reproduction']['status']): ClaimLevels => ({
      paper: { status: 'supported', evidenceIds: [], note: '' },
      consistency: { status: 'consistent', evidenceIds: [], note: '' },
      external: { status: 'not_attempted', evidenceIds: [], note: '' },
      reproduction: { status: reproduction, evidenceIds: [], note: '' },
    })
    const v = computeVeracityV3([
      { status: 'REPRODUCED', importance: 'main', levels: levels('reproduced') },
      { status: 'SUPPORTED_IN_PAPER', importance: 'main', levels: levels('not_attempted') },
    ])
    expect(v.levels.reproduction).toEqual({ reproduced: 1, not_reproduced: 0, contradicted: 0, not_attempted: 1 })
    expect(v.levels.paper.supported).toBe(2)
    const md = renderVeracityV3Markdown(v, 'claims').join('\n')
    expect(md).toContain('## Overall veracity')
    expect(md).toContain('Reproduction (level 4):** 1 reproduced')
    expect(md).toContain('not folded into the score')
  })
})
