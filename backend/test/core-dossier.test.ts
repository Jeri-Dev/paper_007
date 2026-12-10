import { describe, expect, it } from 'vitest'
import type { CheckKind, NewFinding, Severity, SourceLocation, Verdict } from '../src/services/checks/types.js'
import type { Claim, ClaimsReport } from '../src/services/claims.js'
import { aggregateClaim, buildDossier, formatSource, legacyCounts, migrateDossier, renderDossierMarkdown, topIssues, type CheckRun } from '../src/services/dossier.js'
import { computeVeracity, veracityCounts } from '../src/services/reviews/veracity-v2.js'

const PAPER_SRC: SourceLocation = { type: 'paper', page: 3, section: 'Results' }
const TABLE_SRC: SourceLocation = { type: 'paper', page: 3, table: 'Table 2' }

function f(check: CheckKind, verdict: Verdict, severity: Severity = 'minor', sources: SourceLocation[] = [PAPER_SRC]) {
  return { check, verdict, severity, sources }
}

describe('aggregateClaim verdicts (CONTRACT v2.1)', () => {
  it('no findings (or only cannot_assess ones) → cannot_assess, low', () => {
    expect(aggregateClaim([])).toEqual({ verdict: 'cannot_assess', confidence: 'low' })
    expect(aggregateClaim([f('web', 'cannot_assess'), f('data', 'cannot_assess', 'major')])).toEqual({ verdict: 'cannot_assess', confidence: 'low' })
  })

  it('any contradicted finding wins, whatever its severity', () => {
    expect(aggregateClaim([f('data', 'verified'), f('internal', 'contradicted', 'major')]).verdict).toBe('contradicted')
    expect(aggregateClaim([f('references', 'contradicted', 'critical'), f('web', 'verified')]).verdict).toBe('contradicted')
    expect(aggregateClaim([f('internal', 'verified'), f('data', 'contradicted', 'minor')]).verdict).toBe('contradicted')
    expect(aggregateClaim([f('data', 'contradicted', 'info'), f('web', 'cannot_assess')]).verdict).toBe('contradicted')
  })

  it('otherwise any verified finding → verified', () => {
    expect(aggregateClaim([f('internal', 'verified'), f('data', 'verified'), f('web', 'cannot_assess')]).verdict).toBe('verified')
    expect(aggregateClaim([f('internal', 'cannot_assess', 'major'), f('web', 'verified')]).verdict).toBe('verified')
  })
})

describe('aggregateClaim confidence', () => {
  it('high: two independent agreeing checks including data or references', () => {
    expect(aggregateClaim([f('internal', 'verified'), f('data', 'verified')]).confidence).toBe('high')
    expect(aggregateClaim([f('references', 'contradicted', 'major'), f('web', 'contradicted', 'critical')]).confidence).toBe('high')
  })

  it('two agreeing weak checks are not high', () => {
    expect(aggregateClaim([f('internal', 'verified'), f('web', 'verified')]).confidence).toBe('low')
  })

  it('medium: one strong check, or internal with direct table/figure evidence', () => {
    expect(aggregateClaim([f('data', 'verified'), f('data', 'verified')]).confidence).toBe('medium')
    expect(aggregateClaim([f('references', 'contradicted')]).confidence).toBe('medium')
    expect(aggregateClaim([f('internal', 'verified', 'info', [TABLE_SRC])]).confidence).toBe('medium')
    expect(aggregateClaim([f('internal', 'verified', 'info', [{ type: 'paper', page: 2, figure: '3' }])]).confidence).toBe('medium')
  })

  it('low: web only, or internal without table/figure', () => {
    expect(aggregateClaim([f('web', 'verified')]).confidence).toBe('low')
    expect(aggregateClaim([f('internal', 'verified')]).confidence).toBe('low')
  })

  it('only findings agreeing with the verdict count', () => {
    // Datos verifican, pero la contradicción viene solo de la verificación interna sin tabla.
    expect(aggregateClaim([f('data', 'verified'), f('internal', 'contradicted', 'major')])).toEqual({ verdict: 'contradicted', confidence: 'low' })
  })
})

describe('formatSource', () => {
  it('formats every source type exactly', () => {
    expect(formatSource({ type: 'paper', page: 8, section: '6 Results', table: 'Table 2' })).toBe('p. 8, § 6 Results, Table 2')
    expect(formatSource({ type: 'paper', page: 4, figure: '3b' })).toBe('p. 4, Figure 3b')
    expect(formatSource({ type: 'paper', page: 4, section: null, figure: 'Fig. 3' })).toBe('p. 4, Fig. 3')
    expect(formatSource({ type: 'paper', page: 5, table: '1' })).toBe('p. 5, Table 1')
    expect(formatSource({ type: 'supplement', path: 'supp.pdf', page: 3 })).toBe('supp.pdf p. 3')
    expect(formatSource({ type: 'file', path: 'analysis/model.R', line: 12 })).toBe('analysis/model.R:12')
    expect(formatSource({ type: 'file', path: 'data.xlsx', sheet: 'Sheet1', column: 'age' })).toBe('data.xlsx [Sheet1] column age')
    expect(formatSource({ type: 'file', path: 'data/trial.csv', column: 'age' })).toBe('data/trial.csv column age')
    expect(formatSource({ type: 'reference', entryId: 'P-R012', key: '[12]', title: 'Deep residual learning', url: 'https://doi.org/10.1/x' })).toBe(
      '[12] Deep residual learning (https://doi.org/10.1/x)',
    )
    expect(formatSource({ type: 'reference', entryId: 'P-R003', key: 'Smith et al., 2020', title: null, url: null })).toBe('Smith et al., 2020')
    expect(formatSource({ type: 'web', url: 'https://example.org/a', title: 'Example' })).toBe('Example (https://example.org/a)')
    expect(formatSource({ type: 'web', url: 'https://example.org/a' })).toBe('https://example.org/a')
  })

  it('formats Markdown paper locations by line', () => {
    expect(formatSource({ type: 'paper', page: 3, line: 120, section: 'Results' })).toBe('line 120, § Results')
    expect(formatSource({ type: 'paper', page: 3, line: 36, table: 'Table 1' })).toBe('line 36, Table 1')
  })
})

// --- Dossier completo ---

function claim(n: number, extra: Partial<Claim> = {}): Claim {
  const id = `P1-C${String(n).padStart(3, '0')}`
  return {
    id,
    paperId: 'P1',
    page: 2,
    section: 'Results',
    location: 'p. 2, § Results, Table 2',
    type: 'result',
    importance: 'main',
    statement: `Statement ${n}`,
    quote: `Quote ${n}`,
    quoteMatch: 'exact',
    references: { figures: [], tables: ['Table 2'], equations: [], supplementary: [], citations: [], other: [] },
    citedReferences: [],
    ...extra,
  }
}

function report(claims: Claim[]): ClaimsReport {
  return {
    paperId: 'P1',
    fileName: 'main.pdf',
    title: 'A Study',
    totalPages: 4,
    llm: { provider: 'ollama', model: 'llama3.2:3b', baseUrl: 'http://localhost:11434' },
    durationMs: 1,
    submission: {
      id: 'rv/P1',
      paperFile: 'paper/main.pdf',
      files: [
        { path: 'paper/main.pdf', kind: 'paper', sizeBytes: 2048 },
        { path: 'analysis/model.R', kind: 'r-script', sizeBytes: 300 },
      ],
      ignored: [{ path: '.DS_Store', reason: 'hidden file' }],
    },
    bibliography: [
      { id: 'P1-R001', key: '[1]', number: 1, page: 4, raw: '[1] X', authors: [], title: 'Prior work', year: 2020, venue: null, doi: null, url: null, arxivId: null, citedBy: [] },
    ],
    claims,
    discardedClaims: [],
    pages: [],
    warnings: ['Page 3: text truncated'],
  }
}

const nf = (check: CheckKind, claimIds: string[], verdict: Verdict, severity: Severity, sources: SourceLocation[], title = 'T'): NewFinding => ({
  check,
  claimIds,
  verdict,
  severity,
  title,
  detail: 'Detail.',
  sources,
})

function sampleRuns(): CheckRun[] {
  return [
    // El orden de entrada no importa: los ids siguen el orden internal → references → data → web.
    {
      kind: 'data',
      status: 'completed',
      durationMs: 1500,
      findings: [
        nf('data', ['P1-C001'], 'verified', 'info', [{ type: 'file', path: 'analysis/model.R', line: 12, quote: 'mean = 4.2' }], 'Mean reproduced'),
        nf('data', ['P1-C002'], 'contradicted', 'major', [{ type: 'file', path: 'data.xlsx', sheet: 'Sheet1', column: 'age' }], 'Mean age differs'),
      ],
      artifacts: {
        rAvailable: true,
        rVersion: '4.4.1',
        pythonAvailable: true,
        pythonVersion: '3.12.1',
        runs: [
          { script: 'analysis/model.R', language: 'r', status: 'error', exitCode: 1, durationMs: 900, stdout: '', stderr: 'x', outputs: [], installedPackages: [], missingPackages: ['foo'] },
          { script: 'analysis/fit.py', language: 'python', status: 'ok', exitCode: 0, durationMs: 400, stdout: '', stderr: '', outputs: [], installedPackages: [], missingPackages: [] },
        ],
        datasets: [],
        matches: [],
      },
    },
    {
      kind: 'internal',
      status: 'completed',
      durationMs: 1000,
      findings: [
        nf('internal', ['P1-C001', 'P1-C999'], 'verified', 'info', [{ type: 'paper', page: 8, section: '6 Results', table: 'Table 2', quote: 'BLEU 28.4' }], 'Table 2 supports it'),
        nf('internal', [], 'cannot_assess', 'minor', [], 'No sources → dropped'),
        nf('internal', [], 'cannot_assess', 'major', [{ type: 'supplement', path: 'supp.pdf', page: 3 }], 'Supplement missing table'),
        nf('internal', ['P1-C003'], 'cannot_assess', 'minor', [{ type: 'paper', page: 2, quote: 'Quote 3' }], 'Table 5 is cited but not found in the paper'),
      ],
    },
    { kind: 'references', status: 'completed', durationMs: 10, findings: [], artifacts: { lookups: [{ entryId: 'P1-R001', status: 'not_found', source: null, matched: null, mismatches: [], attributions: [] }] } },
    { kind: 'web', status: 'skipped', reason: 'No claims left to search', durationMs: 0, findings: [] },
  ]
}

const OLD_VERDICTS = /\b(?:supported|partially_supported|unsupported|unverifiable|Supported|Partially supported|Unsupported|Unverifiable)\b/

describe('buildDossier', () => {
  const dossier = buildDossier({ reviewId: 'rv-1', paperId: 'P1', claimsReport: report([claim(1), claim(2), claim(3)]), runs: sampleRuns(), now: new Date('2026-12-08T10:00:00Z') })

  it('assigns sequential ids in check order, drops sourceless findings and unknown claim ids', () => {
    expect(dossier.findings.map((x) => [x.id, x.check, x.title])).toEqual([
      ['P1-F001', 'internal', 'Table 2 supports it'],
      ['P1-F002', 'internal', 'Supplement missing table'],
      ['P1-F003', 'internal', 'Table 5 is cited but not found in the paper'],
      ['P1-F004', 'data', 'Mean reproduced'],
      ['P1-F005', 'data', 'Mean age differs'],
    ])
    expect(dossier.findings[0]!.claimIds).toEqual(['P1-C001'])
  })

  it('normalizes unknown verdicts to cannot_assess', () => {
    const runs: CheckRun[] = [{ kind: 'internal', status: 'completed', durationMs: 1, findings: [nf('internal', ['P1-C001'], 'unsupported' as never, 'minor', [PAPER_SRC])] }]
    const d = buildDossier({ reviewId: 'rv', paperId: 'P1', claimsReport: report([claim(1)]), runs })
    expect(d.findings[0]!.verdict).toBe('cannot_assess')
    expect(d.assessments[0]!.verdict).toBe('cannot_assess')
  })

  it('aggregates per claim, counts the three verdicts and summarizes checks', () => {
    expect(dossier.assessments.map((a) => [a.claimId, a.verdict, a.confidence, a.findingIds])).toEqual([
      ['P1-C001', 'verified', 'high', ['P1-F001', 'P1-F004']],
      ['P1-C002', 'contradicted', 'medium', ['P1-F005']],
      ['P1-C003', 'cannot_assess', 'low', ['P1-F003']],
    ])
    expect(dossier.counts).toEqual({ verified: 1, contradicted: 1, cannot_assess: 1 })
    expect(Object.keys(dossier.counts).sort()).toEqual(['cannot_assess', 'contradicted', 'verified'])
    expect(dossier.checks.internal).toMatchObject({ status: 'completed', findings: 3, durationMs: 1000 })
    expect(dossier.checks.web).toMatchObject({ status: 'skipped', reason: 'No claims left to search', findings: 0 })
    expect(dossier.assessments[0]!.summary).toBe('Verified by 2 findings (internal consistency and data and code).')
    expect(dossier.assessments[1]!.summary).toBe('Contradicted: Mean age differs (P1-F005).')
    expect(dossier.assessments[2]!.summary).toBe('Cannot be assessed: Table 5 is cited but not found in the paper (P1-F003).')
    expect(dossier.overview).toContain('Verdicts: 1 verified, 1 contradicted and 1 cannot be assessed.')
    expect(topIssues(dossier)).toEqual(['P1-F005: Mean age differs', 'P1-F002: Supplement missing table', 'P1-F003: Table 5 is cited but not found in the paper'])
    expect(dossier.paperFormat).toBe('pdf')
  })

  it('computes the paper veracity score', () => {
    // 1 verificada, 1 contradicha, 1 no evaluable: 50/100, cobertura 2/3, pero < 3 evaluadas → insufficient.
    expect(dossier.veracity).toBeNull()
    expect(dossier.auditVersion).toBeUndefined()
    expect(dossier.veracityV2).toEqual({
      score: 50,
      verified: 1,
      contradicted: 1,
      cannotAssess: 1,
      total: 3,
      coverage: 2 / 3,
      main: { score: 50, verified: 1, contradicted: 1, cannotAssess: 1, total: 3 },
      label: 'insufficient',
    })
  })

  it('renders the Markdown dossier with exact source formats, quotes and the veracity section at the end', () => {
    const md = renderDossierMarkdown(dossier)
    expect(md).toContain('# Review dossier: A Study')
    expect(md).toContain('- **Main paper:** paper/main.pdf (PDF, 4 pages)')
    expect(md).toContain('- **Model:** ollama · llama3.2:3b')
    expect(md).toContain('- **Date:** 2026-12-08T10:00:00.000Z')
    expect(md).toContain('  - `analysis/model.R` (r-script, 300 B)')
    expect(md).toContain('| Verified | 1 |')
    expect(md).toContain('| Contradicted | 1 |')
    expect(md).toContain('| Cannot be assessed | 1 |')
    expect(md).toContain('### P1-C002 · Contradicted (medium confidence)')
    expect(md).toContain('### P1-C003 · Cannot be assessed (low confidence)')
    expect(md).toContain('**Location:** p. 2, § Results, Table 2')
    expect(md).toContain('  - Source: p. 8, § 6 Results, Table 2\n    > BLEU 28.4')
    expect(md).toContain('  - Source: analysis/model.R:12\n    > mean = 4.2')
    expect(md).toContain('  - Source: data.xlsx [Sheet1] column age')
    expect(md).toContain('[internal consistency · minor · cannot be assessed] Table 5 is cited but not found in the paper')
    expect(md).toContain('## Paper-level findings')
    expect(md).toContain('  - Source: supp.pdf p. 3')
    expect(md).toContain('| web search | skipped | 0 | 0.0 s | No claims left to search |')
    expect(md).toContain('## Bibliography lookup issues')
    expect(md).toContain('- [1] Prior work: not found')
    expect(md).toContain('## Script runs')
    expect(md).toContain('R version: 4.4.1. Python version: 3.12.1.')
    expect(md).toContain('| `analysis/model.R` | R | error | 1 | 0.9 s | missing packages: foo |')
    expect(md).toContain('| `analysis/fit.py` | Python | ok | 0 | 0.4 s |  |')
    expect(md).not.toContain('No sources')
    expect(md).not.toMatch(OLD_VERDICTS)
    // "Overall veracity" es la última sección.
    const at = md.indexOf('## Overall veracity')
    expect(at).toBeGreaterThan(md.indexOf('## Script runs'))
    expect(md.slice(at)).not.toMatch(/\n## (?!Overall veracity)/)
    expect(md).toContain('- **Score:** 50/100')
    expect(md).toContain('- **Label:** Insufficient evidence')
    expect(md).toContain('- **Coverage:** 67% of the claims could be assessed (2 of 3)')
    expect(md).toContain('- **Main claims:** 50/100 (1 verified, 1 contradicted, 1 cannot be assessed, of 3)')
    expect(md).toContain('- **Counts:** 1 verified, 1 contradicted, 1 cannot be assessed (3 claims)')
  })

  it('renders Markdown papers with line locations', () => {
    const r = report([claim(1, { line: 42, location: 'line 42, § Results, Table 2' })])
    r.submission.paperFile = 'paper.md'
    r.totalPages = 5
    const runs: CheckRun[] = [
      { kind: 'internal', status: 'completed', durationMs: 1, findings: [nf('internal', ['P1-C001'], 'verified', 'info', [{ type: 'paper', page: 3, line: 40, table: 'Table 1', quote: 'Mulch 22.1' }])] },
    ]
    const d = buildDossier({ reviewId: 'rv', paperId: 'P1', claimsReport: r, runs })
    expect(d.paperFormat).toBe('markdown')
    const md = renderDossierMarkdown(d)
    expect(md).toContain('- **Main paper:** paper.md (Markdown, 5 sections)')
    expect(md).toContain('**Location:** line 42, § Results, Table 2')
    expect(md).toContain('  - Source: line 40, Table 1\n    > Mulch 22.1')
    expect(d.overview).toContain('5 sections (Markdown)')
  })

  it('marks checks not selected for the review', () => {
    const runs: CheckRun[] = [
      { kind: 'internal', status: 'completed', durationMs: 1, findings: [] },
      { kind: 'web', status: 'skipped', reason: 'Not selected for this review', durationMs: 0, findings: [] },
    ]
    const d = buildDossier({ reviewId: 'rv', paperId: 'P1', claimsReport: report([claim(1)]), runs, selectedChecks: ['web', 'internal'] })
    expect(d.selectedChecks).toEqual(['internal', 'web'])
    expect(buildDossier({ reviewId: 'rv', paperId: 'P1', claimsReport: report([claim(1)]), runs }).selectedChecks).toEqual(['internal', 'references', 'data', 'web'])
    expect(d.checks.web).toEqual({ status: 'skipped', reason: 'Not selected for this review', durationMs: 0, findings: 0 })
    expect(d.overview).toContain('web search not selected')
  })

  it('tolerates missing or malformed artifacts', () => {
    const runs: CheckRun[] = [
      { kind: 'data', status: 'failed', reason: 'boom', durationMs: 5, findings: [], artifacts: { runs: 'nope' } },
      { kind: 'references', status: 'skipped', durationMs: 0, findings: [], artifacts: null },
    ]
    const d = buildDossier({ reviewId: 'rv', paperId: 'P1', claimsReport: report([]), runs })
    const md = renderDossierMarkdown(d)
    expect(d.checks.internal).toMatchObject({ status: 'skipped', reason: 'Not run' })
    expect(d.veracityV2).toMatchObject({ score: null, total: 0, coverage: 0, label: 'insufficient' })
    expect(md).toContain('_No claims were extracted._')
    expect(md).toContain('_No scripts were run._')
    expect(md).toContain('- **Score:** n/a (no claim could be assessed)')
  })
})

describe('legacy dossiers (before CONTRACT v2.1)', () => {
  it('translates old verdicts and recomputes assessments, counts and veracity', () => {
    const d = buildDossier({ reviewId: 'rv', paperId: 'P1', claimsReport: report([claim(1), claim(2)]), runs: sampleRuns() })
    const old = structuredClone(d) as unknown as Record<string, unknown> & PaperDossierLike
    old.findings[0]!.verdict = 'supported'
    old.findings[1]!.verdict = 'unverifiable'
    old.counts = { supported: 1, partially_supported: 0, unsupported: 0, contradicted: 1, unverifiable: 0 }
    delete old.veracity
    delete old.veracityV2
    delete old.audits
    delete old.evidence
    delete old.paperFormat
    const migrated = migrateDossier(old as never)
    expect(migrated.findings.map((f) => f.verdict)).toEqual(['verified', 'cannot_assess', 'cannot_assess', 'verified', 'contradicted'])
    expect(migrated.counts).toEqual({ verified: 1, contradicted: 1, cannot_assess: 0 })
    expect(migrated.veracityV2.score).toBe(50)
    expect(migrated.veracity).toBeNull()
    expect(migrated.audits).toEqual([])
    expect(migrated.evidence).toEqual([])
    expect(migrated.auditVersion).toBeUndefined()
    expect(migrated.paperFormat).toBe('pdf')
    expect(JSON.stringify(migrated.findings)).not.toMatch(OLD_VERDICTS)
    expect(legacyCounts({ supported: 2, partially_supported: 1, unsupported: 1, contradicted: 3, unverifiable: 4 })).toEqual({ verified: 2, contradicted: 3, cannot_assess: 6 })
  })
})

type PaperDossierLike = {
  findings: { verdict: string }[]
  counts: Record<string, number>
  veracity?: unknown
  veracityV2?: unknown
  audits?: unknown
  evidence?: unknown
  paperFormat?: unknown
}

describe('legacy v2 dossiers (before the v3 audit)', () => {
  it('moves the stored v2 score to veracityV2 and never fabricates audits', () => {
    const d = buildDossier({ reviewId: 'rv', paperId: 'P1', claimsReport: report([claim(1), claim(2)]), runs: sampleRuns() })
    // Forma guardada por la v2: `veracity` era la puntuación v2 y no había audits/evidence.
    const stored = structuredClone(d) as unknown as Record<string, unknown>
    stored.veracity = d.veracityV2
    delete stored.veracityV2
    delete stored.audits
    delete stored.evidence
    const migrated = migrateDossier(stored as never)
    expect(migrated.veracityV2).toEqual(d.veracityV2)
    expect(migrated.veracity).toBeNull()
    expect(migrated.audits).toEqual([])
    expect(migrated.auditVersion).toBeUndefined()
    expect(migrated.assessments).toEqual(d.assessments)
    expect(renderDossierMarkdown(migrated)).toContain('- **Audit:** legacy (v2) review: re-evaluate it')
  })
})

describe('veracity score (CONTRACT v2.2)', () => {
  const items = (verified: number, contradicted: number, cannot: number, importance: 'main' | 'secondary' = 'main') => [
    ...Array.from({ length: verified }, () => ({ verdict: 'verified' as const, importance })),
    ...Array.from({ length: contradicted }, () => ({ verdict: 'contradicted' as const, importance })),
    ...Array.from({ length: cannot }, () => ({ verdict: 'cannot_assess' as const, importance })),
  ]

  it('score = round(100 * verified / (verified + contradicted)), null without assessed claims', () => {
    expect(veracityCounts(items(2, 1, 5))).toEqual({ score: 67, verified: 2, contradicted: 1, cannotAssess: 5, total: 8 })
    expect(veracityCounts(items(0, 0, 4)).score).toBeNull()
    expect(veracityCounts([]).score).toBeNull()
    expect(veracityCounts(items(1, 7, 0)).score).toBe(13)
  })

  it('coverage and main-claims score', () => {
    const v = computeVeracity([...items(3, 1, 0, 'main'), ...items(1, 0, 5, 'secondary')])
    expect(v.coverage).toBe(5 / 10)
    expect(v.score).toBe(80)
    expect(v.main).toEqual({ score: 75, verified: 3, contradicted: 1, cannotAssess: 0, total: 4 })
  })

  it('label thresholds: insufficient (coverage < 0.15 or < 3 assessed), high ≥ 85, mixed ≥ 60, low < 60', () => {
    expect(computeVeracity(items(17, 3, 0)).label).toBe('high') // 85
    expect(computeVeracity(items(84, 16, 0)).label).toBe('mixed') // 84
    expect(computeVeracity(items(3, 2, 0)).label).toBe('mixed') // 60
    expect(computeVeracity(items(59, 41, 0)).label).toBe('low') // 59
    expect(computeVeracity(items(2, 0, 0)).label).toBe('insufficient') // solo 2 evaluadas
    expect(computeVeracity(items(3, 0, 18)).label).toBe('insufficient') // cobertura 3/21 = 0.14
    expect(computeVeracity(items(3, 0, 17)).label).toBe('high') // cobertura 3/20 = 0.15
    expect(computeVeracity([]).label).toBe('insufficient')
  })
})
