import { describe, expect, it } from 'vitest'
import { buildDossier, formatEvidenceLocation, renderDossierMarkdown, selectDossierEvidence, type CheckRun } from '../src/services/dossier.js'
import { previousStatusesOf, renderReevaluationMarkdown } from '../src/services/reviews/reevaluation.js'
import { mergeVeracityV3 } from '../src/services/summary.js'
import { audit, claim, evidence, fakeVeracity, levels, report } from './core-audit-fixtures.js'

const claims = [1, 2, 3, 4].map((n) => claim(n))

function registryItems() {
  return [
    evidence('P1-E0001', 'paper', { type: 'paper', page: 5, section: 'Results', table: 'Table 2', row: 'Age', column: 'Mean' }, 'Mean age 54.2 | years\nline2', { claimIds: ['P1-C001'] }, 'tabular'),
    evidence('P1-E0002', 'code-output', { type: 'file', path: 'analysis/model.R', line: 12 }, 'mean = 4.2', { source: { kind: 'code-output', path: 'analysis/model.R' } }, 'computational'),
    evidence('P1-E0003', 'correction', { type: 'supplement', path: 'supplements/correction.pdf', page: 1 }, 'Table 2 should read 0.82', { source: { kind: 'correction', path: 'supplements/correction.pdf' } }),
    evidence('P1-E0004', 'web', { type: 'web', url: 'https://example.org/a', title: 'Example' }, 'unrelated page', { source: { kind: 'web', path: 'https://example.org/a' } }, 'external'),
    evidence('P1-E0005', 'paper', { type: 'paper', page: 1, section: 'Introduction' }, 'Unlinked sentence'),
  ]
}

function audits() {
  const noData: ['not_attempted', string[], string] = ['not_attempted', [], 'No submitted data for this quantity']
  return [
    audit('P1-C001', 'SUPPORTED_IN_PAPER', {
      levels: levels({ paper: ['supported', ['P1-E0001'], 'Table 2 row Age'], reproduction: noData }),
      evidenceIds: ['P1-E0001'],
      previousStatus: 'cannot_assess',
      subclaims: [
        { id: 'P1-C001.1', text: 'Mean age was 54.2', quote: 'mean age 54.2', numbers: ['54.2'], levels: levels({ paper: ['supported', ['P1-E0001']] }), status: 'SUPPORTED_IN_PAPER', justification: 'Found in Table 2.' },
        { id: 'P1-C001.2', text: 'SD was 9.1', quote: 'SD 9.1', numbers: ['9.1'], levels: levels(), status: 'NOT_LOCATED', justification: 'Not found.' },
      ],
    }),
    audit('P1-C002', 'REPRODUCED', {
      levels: levels({ paper: ['supported', ['P1-E0001']], reproduction: ['reproduced', ['P1-E0002'], 'R output line 12'] }),
      evidenceIds: ['P1-E0001', 'P1-E0002'],
      previousStatus: 'verified',
    }),
    audit('P1-C003', 'NOT_LOCATED', {
      justification: 'Searched full text | tables',
      missingResource: 'participant-level data (dbGaP)',
      previousStatus: 'unverifiable',
    }),
    audit('P1-C004', 'CONTRADICTED', {
      levels: levels({ paper: 'supported', consistency: ['corrected', ['P1-E0003'], 'The correction changes it'], reproduction: noData }),
      evidenceIds: ['P1-E0003'],
      previousStatus: 'cannot_assess',
    }),
  ]
}

const runs: CheckRun[] = [
  {
    kind: 'internal',
    status: 'completed',
    durationMs: 10,
    findings: [{ check: 'internal', claimIds: ['P1-C001'], verdict: 'verified', severity: 'info', title: 'Table 2 supports it', detail: '', sources: [{ type: 'paper', page: 5, table: 'Table 2' }] }],
  },
]

function v3Dossier(basedOn?: string) {
  const list = audits()
  return buildDossier({
    reviewId: 'rv-new',
    paperId: 'P1',
    claimsReport: report(claims),
    runs,
    audit: { audits: list, veracity: fakeVeracity(list, claims), evidence: registryItems() },
    ...(basedOn ? { basedOn } : {}),
    selectedChecks: ['internal', 'data'],
    now: new Date('2026-12-08T10:00:00Z'),
  })
}

/** Celdas de una fila de tabla Markdown (sin contar las barras escapadas). */
const cells = (row: string) => row.split(/(?<!\\)\|/).slice(1, -1).map((c) => c.trim())

describe('dossier v3 shape', () => {
  const d = v3Dossier()

  it('adds audits, filtered evidence, the v3 score and auditVersion while keeping v2 fields', () => {
    expect(d.auditVersion).toBe(3)
    expect(d.audits.map((a) => a.status)).toEqual(['SUPPORTED_IN_PAPER', 'REPRODUCED', 'NOT_LOCATED', 'CONTRADICTED'])
    // Solo evidencias ligadas a alguna afirmación + todas las de correcciones.
    expect(d.evidence.map((e) => e.id)).toEqual(['P1-E0001', 'P1-E0002', 'P1-E0003'])
    expect(d.evidence.find((e) => e.id === 'P1-E0002')!.claimIds).toEqual(['P1-C002'])
    expect(d.evidence.find((e) => e.id === 'P1-E0003')!.claimIds).toEqual(['P1-C004'])
    expect(d.veracity).toMatchObject({ score: 67, positive: 2, partial: 0, contradicted: 1, notLocated: 1, total: 4, label: 'mixed' })
    expect(d.veracity!.counts).toMatchObject({ SUPPORTED_IN_PAPER: 1, REPRODUCED: 1, NOT_LOCATED: 1, CONTRADICTED: 1 })
    // Compatibilidad v2.
    expect(d.assessments).toHaveLength(4)
    expect(d.counts).toEqual({ verified: 1, contradicted: 0, cannot_assess: 3 })
    expect(d.veracityV2.verified).toBe(1)
    expect(d.overview).toContain('Audit: 1 supported in paper, 1 reproduced, 1 not located and 1 contradicted.')
    expect(d.overview).toContain('Veracity score: 67/100 (mixed; evidence located for 75% of claims).')
  })

  it('keeps correction evidence even when no claim cites it', () => {
    const items = registryItems()
    expect(selectDossierEvidence(items, []).map((e) => e.id)).toEqual(['P1-E0001', 'P1-E0003'])
  })

  it('formats exact evidence locations', () => {
    const [table, code, correction, web] = registryItems()
    expect(formatEvidenceLocation(table!)).toBe('p. 5, § Results, Table 2, row "Age", column "Mean"')
    expect(formatEvidenceLocation(code!)).toBe('analysis/model.R:12')
    expect(formatEvidenceLocation(correction!)).toBe('Correction: supplements/correction.pdf p. 1')
    expect(formatEvidenceLocation(web!)).toBe('Example (https://example.org/a)')
    expect(formatEvidenceLocation(evidence('x', 'paper', { type: 'paper', page: 3, line: 40, section: 'Methods' }, 't'))).toBe('line 40, § Methods')
    expect(formatEvidenceLocation(evidence('x', 'correction', { type: 'paper', page: 2 }, 't', { source: { kind: 'correction', path: 'erratum.pdf' } }))).toBe(
      'Correction: erratum.pdf, p. 2',
    )
    expect(formatEvidenceLocation(evidence('x', 'data', { type: 'file', path: 'data.xlsx', sheet: 'S1', column: 'age', row: 'mean' }, 't'))).toBe(
      'data.xlsx [S1] column age, row "mean"',
    )
  })

  it('renders dossier.md v3: status, four levels with notes, subclaims, evidence with locations and quotes, overall veracity last', () => {
    const md = renderDossierMarkdown(d)
    expect(md).toContain('## Claim statuses')
    expect(md).toContain('| Supported in paper | 1 |')
    expect(md).toContain('| Not located | 1 |')
    expect(md).toContain('### P1-C001 · Supported in paper')
    expect(md).toContain('**Previous status:** cannot_assess')
    expect(md).toContain('| Paper (L1) | supported | P1-E0001 | Table 2 row Age |')
    expect(md).toContain('| Consistency (L2) | not_applicable |  |  |')
    expect(md).toContain('| Reproduction (L4) | not_attempted |  | No submitted data for this quantity |')
    expect(md).toContain('- **P1-C001.1** · Supported in paper: Mean age was 54.2')
    expect(md).toContain('  - Levels: paper: not_located · consistency: not_applicable · external: not_attempted · reproduction: not_attempted')
    expect(md).toContain('- **P1-E0001** [paper · tabular] p. 5, § Results, Table 2, row "Age", column "Mean"\n  > Mean age 54.2 | years\n  > line2')
    expect(md).toContain('- **P1-E0002** [code-output · computational] analysis/model.R:12\n  > mean = 4.2')
    expect(md).toContain('- **P1-E0003** [correction · textual] Correction: supplements/correction.pdf p. 1')
    expect(md).toContain('### P1-C003 · Not located')
    expect(md).toContain('**Missing resource:** participant-level data (dbGaP)')
    expect(md).toContain('**Check findings:**')
    expect(md).toContain('[internal consistency · info · supports] Table 2 supports it')
    expect(md).toContain('## Published corrections')
    expect(md).not.toContain('P1-E0004')
    const at = md.indexOf('## Overall veracity')
    expect(at).toBeGreaterThan(md.indexOf('## Checks'))
    expect(md.slice(at)).not.toMatch(/\n## (?!Overall veracity)/)
    expect(md).toContain('- **Score:** 67/100')
    expect(md).toContain('- **Coverage:** evidence located for 75% of the claims (3 of 4)')
    expect(md).toContain('- **Paper (L1):** 3 supported, 0 partial, 0 contradicted, 1 not located')
    expect(md).toContain('- **Consistency (L2):** 0 consistent, 0 inconsistent, 1 corrected, 3 not applicable')
    expect(md).toContain('- **External (L3):** 0 corroborated, 0 contradicted, 0 not found, 4 not attempted')
    expect(md).toContain('- **Reproduction (L4):** 1 reproduced, 0 not reproduced, 0 contradicted, 3 not attempted')
  })
})

describe('reevaluation.md (sections B, C, D)', () => {
  const d = v3Dossier('rv-old')
  const md = renderReevaluationMarkdown(d)
  const section = (from: string, to?: string) => md.slice(md.indexOf(from), to ? md.indexOf(to) : undefined)

  it('reads previous statuses as stored (v3 status or v2/v1 verdict)', () => {
    expect(previousStatusesOf(d)).toEqual({ 'P1-C001': 'SUPPORTED_IN_PAPER', 'P1-C002': 'REPRODUCED', 'P1-C003': 'NOT_LOCATED', 'P1-C004': 'CONTRADICTED' })
    const v2 = { assessments: [{ claimId: 'P1-C001', verdict: 'unverifiable' }, { claimId: 'P1-C002', verdict: 'cannot_assess' }] }
    expect(previousStatusesOf(v2 as never)).toEqual({ 'P1-C001': 'unverifiable', 'P1-C002': 'cannot_assess' })
  })

  it('B: one row per previously cannot_assess/unverifiable claim, with excerpts, exact locations and escaped cells', () => {
    const b = section('## B.', '## C.')
    expect(b).toContain('| Claim ID | Previous status | New status | Evidence found | Location | Justification |')
    expect(b).toContain(
      '| P1-C001 | cannot_assess | Supported in paper | P1-E0001: "Mean age 54.2 \\| years line2" | P1-E0001: p. 5, § Results, Table 2, row "Age", column "Mean" | Justification for P1-C001. |',
    )
    expect(b).toContain('| P1-C003 | unverifiable | Not located | — | — | Searched full text \\| tables |')
    expect(b).toContain('| P1-C004 | cannot_assess | Contradicted | P1-E0003: "Table 2 should read 0.82" | P1-E0003: Correction: supplements/correction.pdf p. 1 |')
    expect(b).not.toContain('| P1-C002 |')
    const rows = b.split('\n').filter((l) => l.startsWith('| P1-'))
    expect(rows).toHaveLength(3)
    for (const row of rows) expect(cells(row)).toHaveLength(6)
  })

  it('B with ?all=1 lists every claim', () => {
    const all = renderReevaluationMarkdown(d, { all: true })
    expect(all).toContain('| P1-C002 | verified | Reproduced | P1-E0001: "Mean age 54.2 \\| years line2"<br>P1-E0002: "mean = 4.2" |')
    expect(all).toContain('- **Section B scope:** all claims (4)')
  })

  it('C: totals, previous vs new statuses and per-level counts reported separately', () => {
    const c = section('## C.', '## D.')
    expect(c).toContain('- **Previously `cannot_assess` / `unverifiable`:** 3')
    expect(c).toContain('- **Of those, now with located evidence:** 2 (67%)')
    expect(c).toContain('- **Of those, now contradicted:** 1')
    expect(c).toContain('- **Of those, still not located:** 1')
    expect(c).toContain('| cannot_assess | 2 | 1 | 0 | 0 | 0 | 0 | 0 | 1 |')
    expect(c).toContain('| unverifiable | 1 | 0 | 0 | 0 | 0 | 0 | 1 | 0 |')
    expect(c).toContain('| verified | 1 | 0 | 1 | 0 | 0 | 0 | 0 | 0 |')
    expect(c).toContain('| **New total** | **4** | **1** | **1** | **0** | **0** | **0** | **1** | **1** |')
    const paper = c.slice(c.indexOf('#### Paper (L1)'), c.indexOf('#### Consistency (L2)'))
    expect(paper).toContain('| supported | 3 | 2 |')
    expect(paper).toContain('| not located | 1 | 1 |')
    const repro = c.slice(c.indexOf('#### Reproduction (L4)'))
    expect(repro).toContain('| reproduced | 1 | 0 |')
    expect(repro).toContain('| not attempted | 3 | 3 |')
    expect(c).toContain('A reproduced number is never presented as documentary support')
    expect(c).toContain('- **Score:** 67/100 (Mixed)')
  })

  it('D: claims still not located with the resource needed, and reproduction not attempted grouped by resource', () => {
    const dd = section('## D.')
    expect(dd).toContain('| P1-C003 | unverifiable | Statement of P1-C003 | Searched full text \\| tables | participant-level data (dbGaP) |')
    expect(dd).toContain('| No submitted data for this quantity | 2 | P1-C001, P1-C004 |')
    expect(dd).toContain('| participant-level data (dbGaP) | 1 | P1-C003 |')
  })
})

// El resumen de colección v3 se sustituyó por el v4 (test/dossier-v4-summary.test.ts); la puntuación v3
// se sigue usando para cargar revisiones legacy.
describe('legacy v3 veracity merge', () => {
  const d = v3Dossier()

  it('merges scores by summing counts, not averaging', () => {
    const empty = mergeVeracityV3([])
    expect(empty).toMatchObject({ score: null, total: 0, coverage: 0, label: 'insufficient' })
    const twice = mergeVeracityV3([d.veracity!, d.veracity!])
    expect(twice).toMatchObject({ score: 67, total: 8, positive: 4, contradicted: 2, notLocated: 2 })
    expect(twice.levels.paper.supported).toBe(6)
  })
})
