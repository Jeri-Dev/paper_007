// addCheckEvidence: las fuentes de los hallazgos se enlazan con la evidencia registrada o crean evidencia nueva.

import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { CheckResult, DataArtifacts, Finding, ReferencesArtifacts, WebArtifacts } from '../src/services/checks/types.js'
import { buildEvidenceRegistry } from '../src/services/evidence/registry.js'
import type { Submission } from '../src/services/submission.js'
import { EVIDENCE_FIXTURES, findEvidence, fixturePdf } from './evidence-helpers.js'

const submission: Submission = { id: 't', paperFile: 'paper.pdf', files: [{ path: 'data/incidence.csv', kind: 'csv', sizeBytes: 1 }], ignored: [] }

async function build() {
  return buildEvidenceRegistry({
    paperId: 'P',
    pdf: fixturePdf('article-pages.txt'),
    paperFile: 'paper.pdf',
    supplements: [{ path: 'supplements/correction.pdf', pdf: fixturePdf('correction.txt') }],
    contextDocs: [{ path: 'README.md', text: '# Notes\n\nThe CSV holds the Figure 1 counts.\n' }],
    filesDir: fileURLToPath(EVIDENCE_FIXTURES),
    submission,
  })
}

const finding = (id: string, f: Omit<Finding, 'id' | 'claimIds' | 'severity' | 'title' | 'detail'>): Finding => ({
  id,
  claimIds: ['P-C001'],
  severity: 'info',
  title: 't',
  detail: 'd',
  ...f,
})

describe('buildEvidenceRegistry', () => {
  it('ingests paper, correction, context and data with deterministic ids', async () => {
    const a = await build()
    const b = await build()
    expect(a.items.map((e) => e.id)).toEqual(b.items.map((e) => e.id))
    expect(a.items[0]!.id).toBe('P-E0001')
    const kinds = new Set(a.items.map((e) => e.source.kind))
    expect([...kinds].sort()).toEqual(['context', 'correction', 'data', 'paper'])
    expect(a.items.filter((e) => e.correction).length).toBeGreaterThanOrEqual(4)
    expect(a.get('P-E0001')).toBe(a.items[0])
  })
})

describe('addCheckEvidence', () => {
  it('links internal sources to existing items, creates missing ones and records the finding', async () => {
    const registry = await build()
    const row = findEvidence(registry.items, 'Medium dose 690 83 0.81 (0.70–0.95)')!
    const sentence = findEvidence(registry.items, 'During follow-up, 169 events occurred')!
    const correction = registry.items.find((e) => e.correction?.row === 'Medium dose')!
    const result: CheckResult = { status: 'completed', findings: [] }
    const findings = [
      finding('P-F001', {
        check: 'internal',
        verdict: 'verified',
        sources: [
          { type: 'paper', page: 2, table: 'Table 1', quote: 'Medium dose 690 83 0.81 (0.70–0.95)' },
          { type: 'paper', page: 3, section: 'Results', quote: 'During follow-up, 169 events occurred among the 1,562\nparticipants (10.8%).' },
          { type: 'supplement', path: 'supplements/correction.pdf', page: 1, quote: 'should read 0.83 (0.71–0.97)' },
        ],
      }),
      finding('P-F002', { check: 'internal', verdict: 'cannot_assess', sources: [{ type: 'paper', page: 2, quote: 'A sentence that the extraction never saw.' }] }),
    ]
    const map = registry.addCheckEvidence('internal', result, findings)
    expect(map.get('P-F001')).toEqual([row.id, sentence.id, correction.id])
    const created = registry.get(map.get('P-F002')![0]!)!
    expect(created).toMatchObject({ source: { kind: 'paper' }, findingId: 'P-F002', text: 'A sentence that the extraction never saw.', location: { type: 'paper', page: 2 } })
  })

  it('maps data outputs (log + line), data rows and bare files', async () => {
    const registry = await build()
    const artifacts: DataArtifacts = {
      rAvailable: true,
      rVersion: '4.4',
      pythonAvailable: false,
      pythonVersion: null,
      runs: [
        {
          script: 'analysis.R',
          language: 'r',
          status: 'ok',
          exitCode: 0,
          durationMs: 10,
          stdout: '[1] "Model 1"\nC statistic: 0.5342\nOdds ratio 1.118 (1.071-1.167)',
          stderr: '',
          outputs: [],
          installedPackages: [],
          missingPackages: [],
          logPath: '_paper007/analysis.R.out.txt',
          stdoutStartLine: 5,
        },
      ],
      datasets: [],
      matches: [],
    }
    const findings = [
      finding('P-F010', {
        check: 'data',
        verdict: 'verified',
        sources: [
          { type: 'file', path: '_paper007/analysis.R.out.txt', line: 6, quote: 'C statistic: 0.5342' },
          { type: 'file', path: 'data/incidence.csv', line: 3 },
          { type: 'file', path: 'data/incidence.csv' },
          { type: 'file', path: 'data/incidence.csv', column: 'incident_cases' },
        ],
      }),
    ]
    const map = registry.addCheckEvidence('data', { status: 'completed', findings: [], artifacts }, findings)
    const ids = map.get('P-F010')!
    expect(ids).toHaveLength(3)
    expect(registry.get(ids[0]!)).toMatchObject({ source: { kind: 'code-output', path: '_paper007/analysis.R.out.txt' }, type: 'computational', text: 'C statistic: 0.5342', location: { type: 'file', line: 6 } })
    expect(registry.get(ids[1]!)!.text).toBe('16,20,1562,169')
    expect(registry.get(ids[2]!)!.location).toMatchObject({ column: 'incident_cases' })
    // Todas las líneas de salida con datos son buscables.
    const hit = registry.search({ text: 'odds ratio per allele', numbers: ['1.12'], kinds: ['code-output'] })[0]!
    expect(hit.evidence.location).toMatchObject({ path: '_paper007/analysis.R.out.txt', line: 7 })
  })

  it('turns reference lookups and web results into external evidence', async () => {
    const registry = await build()
    const refs: ReferencesArtifacts = {
      lookups: [
        {
          entryId: 'P-R001',
          status: 'found',
          source: 'web',
          matched: { title: 'Statins in the elderly', year: 2010, authors: ['J Smith'], venue: 'NEJM', doi: '10.1/x', url: 'https://example.org/statins', abstract: 'Statins reduced events by 20% in persons older than 75 years.' },
          mismatches: [],
          attributions: [],
        },
        { entryId: 'P-R002', status: 'not_found', source: null, matched: null, mismatches: [], attributions: [] },
      ],
    }
    const refFindings = [
      finding('P-F020', { check: 'references', verdict: 'verified', sources: [{ type: 'reference', entryId: 'P-R001', key: 'Smith et al., 2010', url: 'https://example.org/statins', title: 'Statins in the elderly' }] }),
      finding('P-F021', { check: 'references', verdict: 'cannot_assess', sources: [{ type: 'reference', entryId: 'P-R002', key: 'Lee et al., 2012', url: null }] }),
    ]
    const refMap = registry.addCheckEvidence('references', { status: 'completed', findings: [], artifacts: refs }, refFindings)
    const ref = registry.get(refMap.get('P-F020')![0]!)!
    expect(ref).toMatchObject({
      source: { kind: 'reference', path: 'https://example.org/statins' },
      type: 'external',
      text: 'Statins reduced events by 20% in persons older than 75 years.',
      location: { type: 'reference', entryId: 'P-R001', key: 'Smith et al., 2010', url: 'https://example.org/statins' },
    })
    expect(refMap.get('P-F021')).toEqual([])

    const web: WebArtifacts = {
      provider: 'tavily',
      queries: [{ claimId: 'P-C001', query: 'statin dose events older adults', results: [{ title: 'News', url: 'https://news.example/statins', snippet: 'High-dose statins cut events by 22%.' }] }],
    }
    const webMap = registry.addCheckEvidence(
      'web',
      { status: 'completed', findings: [], artifacts: web },
      [finding('P-F030', { check: 'web', verdict: 'verified', sources: [{ type: 'web', url: 'https://news.example/statins', title: 'News' }] })],
    )
    const w = registry.get(webMap.get('P-F030')![0]!)!
    expect(w).toMatchObject({ source: { kind: 'web' }, type: 'external', text: 'High-dose statins cut events by 22%.' })
    expect(w.context).toContain('statin dose events older adults')
    expect(registry.search({ text: 'statins reduced events by 22%', kinds: ['web'] })[0]!.evidence.id).toBe(w.id)

    registry.link(w.id, 'P-C001')
    registry.link(w.id, 'P-C001')
    registry.link(w.id, 'P-C002')
    expect(w.claimIds).toEqual(['P-C001', 'P-C002'])
  })
})
