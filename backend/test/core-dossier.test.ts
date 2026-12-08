import { describe, expect, it } from 'vitest'
import type { CheckKind, NewFinding, Severity, SourceLocation, Verdict } from '../src/services/checks/types.js'
import type { Claim, ClaimsReport } from '../src/services/claims.js'
import { aggregateClaim, buildDossier, formatSource, renderDossierMarkdown, topIssues, type CheckRun } from '../src/services/dossier.js'
import { emptyCounts, type ReviewState } from '../src/services/reviews/types.js'
import { buildCollectionSummary } from '../src/services/summary.js'

const PAPER_SRC: SourceLocation = { type: 'paper', page: 3, section: 'Results' }
const TABLE_SRC: SourceLocation = { type: 'paper', page: 3, table: 'Table 2' }

function f(check: CheckKind, verdict: Verdict, severity: Severity = 'minor', sources: SourceLocation[] = [PAPER_SRC]) {
  return { check, verdict, severity, sources }
}

describe('aggregateClaim verdicts', () => {
  it('no findings (or only unverifiable ones) → unverifiable, low', () => {
    expect(aggregateClaim([])).toEqual({ verdict: 'unverifiable', confidence: 'low' })
    expect(aggregateClaim([f('web', 'unverifiable'), f('data', 'unverifiable')])).toEqual({ verdict: 'unverifiable', confidence: 'low' })
  })

  it('a contradicted finding with severity major or critical wins over everything', () => {
    expect(aggregateClaim([f('data', 'supported'), f('internal', 'contradicted', 'major')]).verdict).toBe('contradicted')
    expect(aggregateClaim([f('references', 'contradicted', 'critical'), f('web', 'supported')]).verdict).toBe('contradicted')
  })

  it('only supporting findings → supported', () => {
    expect(aggregateClaim([f('internal', 'supported'), f('data', 'supported'), f('web', 'unverifiable')]).verdict).toBe('supported')
  })

  it('support mixed with unsupported, minor contradictions or partial support → partially_supported', () => {
    expect(aggregateClaim([f('internal', 'supported'), f('data', 'unsupported')]).verdict).toBe('partially_supported')
    expect(aggregateClaim([f('internal', 'supported'), f('data', 'contradicted', 'minor')]).verdict).toBe('partially_supported')
    expect(aggregateClaim([f('internal', 'supported'), f('data', 'contradicted', 'info')]).verdict).toBe('partially_supported')
    expect(aggregateClaim([f('references', 'partially_supported')]).verdict).toBe('partially_supported')
    expect(aggregateClaim([f('internal', 'supported'), f('web', 'partially_supported')]).verdict).toBe('partially_supported')
  })

  it('only unsupported (or minor contradictions) without support → unsupported', () => {
    expect(aggregateClaim([f('internal', 'unsupported')]).verdict).toBe('unsupported')
    expect(aggregateClaim([f('internal', 'unsupported'), f('data', 'contradicted', 'minor')]).verdict).toBe('unsupported')
    expect(aggregateClaim([f('data', 'contradicted', 'minor')]).verdict).toBe('unsupported')
  })
})

describe('aggregateClaim confidence', () => {
  it('high: two independent agreeing checks including data or references', () => {
    expect(aggregateClaim([f('internal', 'supported'), f('data', 'supported')]).confidence).toBe('high')
    expect(aggregateClaim([f('references', 'contradicted', 'major'), f('web', 'contradicted', 'critical')]).confidence).toBe('high')
  })

  it('two agreeing weak checks are not high', () => {
    expect(aggregateClaim([f('internal', 'supported'), f('web', 'supported')]).confidence).toBe('low')
  })

  it('medium: one strong check, or internal with direct table/figure evidence', () => {
    expect(aggregateClaim([f('data', 'supported'), f('data', 'supported')]).confidence).toBe('medium')
    expect(aggregateClaim([f('references', 'unsupported')]).confidence).toBe('medium')
    expect(aggregateClaim([f('internal', 'supported', 'info', [TABLE_SRC])]).confidence).toBe('medium')
    expect(aggregateClaim([f('internal', 'supported', 'info', [{ type: 'paper', page: 2, figure: '3' }])]).confidence).toBe('medium')
  })

  it('low: web only, or internal without table/figure', () => {
    expect(aggregateClaim([f('web', 'supported')]).confidence).toBe('low')
    expect(aggregateClaim([f('internal', 'supported')]).confidence).toBe('low')
  })

  it('only findings agreeing with the verdict count', () => {
    // Datos apoyan, pero la contradicción grave viene solo de la verificación interna sin tabla.
    expect(aggregateClaim([f('data', 'supported'), f('internal', 'contradicted', 'major')])).toEqual({ verdict: 'contradicted', confidence: 'low' })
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
        nf('data', ['P1-C001'], 'supported', 'info', [{ type: 'file', path: 'analysis/model.R', line: 12, quote: 'mean = 4.2' }], 'Mean reproduced'),
        nf('data', ['P1-C002'], 'contradicted', 'major', [{ type: 'file', path: 'data.xlsx', sheet: 'Sheet1', column: 'age' }], 'Mean age differs'),
      ],
      artifacts: {
        rAvailable: true,
        rVersion: '4.4.1',
        runs: [{ script: 'analysis/model.R', status: 'error', exitCode: 1, durationMs: 900, stdout: '', stderr: 'x', outputs: [], installedPackages: [], missingPackages: ['foo'] }],
        datasets: [],
        matches: [],
      },
    },
    {
      kind: 'internal',
      status: 'completed',
      durationMs: 1000,
      findings: [
        nf('internal', ['P1-C001', 'P1-C999'], 'supported', 'info', [{ type: 'paper', page: 8, section: '6 Results', table: 'Table 2', quote: 'BLEU 28.4' }], 'Table 2 supports it'),
        nf('internal', [], 'unsupported', 'minor', [], 'No sources → dropped'),
        nf('internal', [], 'unverifiable', 'major', [{ type: 'supplement', path: 'supp.pdf', page: 3 }], 'Supplement missing table'),
      ],
    },
    { kind: 'references', status: 'completed', durationMs: 10, findings: [], artifacts: { lookups: [{ entryId: 'P1-R001', status: 'not_found', source: null, matched: null, mismatches: [], attributions: [] }] } },
    { kind: 'web', status: 'skipped', reason: 'No claims left to search', durationMs: 0, findings: [] },
  ]
}

describe('buildDossier', () => {
  const dossier = buildDossier({ reviewId: 'rv-1', paperId: 'P1', claimsReport: report([claim(1), claim(2), claim(3)]), runs: sampleRuns(), now: new Date('2026-12-08T10:00:00Z') })

  it('assigns sequential ids in check order, drops sourceless findings and unknown claim ids', () => {
    expect(dossier.findings.map((x) => [x.id, x.check, x.title])).toEqual([
      ['P1-F001', 'internal', 'Table 2 supports it'],
      ['P1-F002', 'internal', 'Supplement missing table'],
      ['P1-F003', 'data', 'Mean reproduced'],
      ['P1-F004', 'data', 'Mean age differs'],
    ])
    expect(dossier.findings[0]!.claimIds).toEqual(['P1-C001'])
  })

  it('aggregates per claim, counts verdicts and summarizes checks', () => {
    expect(dossier.assessments.map((a) => [a.claimId, a.verdict, a.confidence, a.findingIds])).toEqual([
      ['P1-C001', 'supported', 'high', ['P1-F001', 'P1-F003']],
      ['P1-C002', 'contradicted', 'medium', ['P1-F004']],
      ['P1-C003', 'unverifiable', 'low', []],
    ])
    expect(dossier.counts).toEqual({ ...emptyCounts(), supported: 1, contradicted: 1, unverifiable: 1 })
    expect(dossier.checks.internal).toMatchObject({ status: 'completed', findings: 2, durationMs: 1000 })
    expect(dossier.checks.web).toMatchObject({ status: 'skipped', reason: 'No claims left to search', findings: 0 })
    expect(dossier.assessments[1]!.summary).toBe('Contradicted: Mean age differs (P1-F004).')
    expect(dossier.overview).toContain('1 supported, 0 partially supported, 0 unsupported, 1 contradicted and 1 unverifiable')
    expect(topIssues(dossier)).toEqual(['P1-F004: Mean age differs', 'P1-F002: Supplement missing table'])
  })

  it('renders the Markdown dossier with exact source formats and quotes as blockquotes', () => {
    const md = renderDossierMarkdown(dossier)
    expect(md).toContain('# Review dossier: A Study')
    expect(md).toContain('- **Model:** ollama · llama3.2:3b')
    expect(md).toContain('- **Date:** 2026-12-08T10:00:00.000Z')
    expect(md).toContain('  - `analysis/model.R` (r-script, 300 B)')
    expect(md).toContain('| Contradicted | 1 |')
    expect(md).toContain('### P1-C002 · Contradicted (medium confidence)')
    expect(md).toContain('**Location:** p. 2, § Results, Table 2')
    expect(md).toContain('  - Source: p. 8, § 6 Results, Table 2\n    > BLEU 28.4')
    expect(md).toContain('  - Source: analysis/model.R:12\n    > mean = 4.2')
    expect(md).toContain('  - Source: data.xlsx [Sheet1] column age')
    expect(md).toContain('## Paper-level findings')
    expect(md).toContain('  - Source: supp.pdf p. 3')
    expect(md).toContain('| web search | skipped | 0 | 0.0 s | No claims left to search |')
    expect(md).toContain('## Bibliography lookup issues')
    expect(md).toContain('- [1] Prior work: not found')
    expect(md).toContain('## R runs')
    expect(md).toContain('| `analysis/model.R` | error | 1 | 0.9 s | missing packages: foo |')
    expect(md).not.toContain('No sources')
  })

  it('tolerates missing or malformed artifacts', () => {
    const runs: CheckRun[] = [
      { kind: 'data', status: 'failed', reason: 'boom', durationMs: 5, findings: [], artifacts: { runs: 'nope' } },
      { kind: 'references', status: 'skipped', durationMs: 0, findings: [], artifacts: null },
    ]
    const d = buildDossier({ reviewId: 'rv', paperId: 'P1', claimsReport: report([]), runs })
    const md = renderDossierMarkdown(d)
    expect(d.checks.internal).toMatchObject({ status: 'skipped', reason: 'Not run' })
    expect(md).toContain('_No claims were extracted._')
    expect(md).toContain('_No scripts were run._')
  })
})

describe('buildCollectionSummary', () => {
  it('builds per-paper rows, totals and deterministic highlights', () => {
    const dossier = buildDossier({ reviewId: 'rv-1', paperId: 'P1', claimsReport: report([claim(1), claim(2), claim(3)]), runs: sampleRuns() })
    const review: ReviewState = {
      id: 'rv-1',
      createdAt: '',
      updatedAt: '',
      status: 'completed',
      summary: null,
      papers: [
        { paperId: 'P1', title: 'A Study', paperFile: 'paper/main.pdf', status: 'completed', stages: {} as never, extraction: null, latestClaims: [], submission: null, counts: dossier.counts },
        { paperId: 'P2', title: null, paperFile: 'b.pdf', status: 'failed', stages: {} as never, extraction: null, latestClaims: [], submission: null, counts: null, error: 'Extraction failed: LLM down' },
      ],
    }
    const s = buildCollectionSummary(review, new Map([['P1', dossier]]))
    expect(s.totals).toEqual(dossier.counts)
    expect(s.papers[1]).toMatchObject({ paperId: 'P2', status: 'failed', counts: null, topIssues: ['Extraction failed: LLM down'] })
    expect(s.highlights).toEqual([
      'P2: the review failed (Extraction failed: LLM down).',
      'Contradicted claim P1-C002 "Statement 2": Mean age differs (P1-F004).',
      'P1: R script `analysis/model.R` failed (exit code 1).',
      'P1: 1 of 1 references could not be found in bibliographic databases.',
    ])
    expect(s.markdown).toContain('# Collection summary')
    expect(s.markdown).toContain('| P2 |  | failed | – | – | – | – | – |')
  })
})

