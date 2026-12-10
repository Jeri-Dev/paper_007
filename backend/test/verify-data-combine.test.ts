// v4: sección "Data and code check" y veredicto final combinado por afirmación.

import { describe, expect, it } from 'vitest'
import { authorDataNotes } from '../src/services/checks/data.js'
import type { CheckResult, DataArtifacts, Finding, RRun } from '../src/services/checks/types.js'
import type { ReferenceJudgement } from '../src/services/review-dossier/interfaces.js'
import type { ClaimVerification } from '../src/services/review-dossier/types.js'
import type { Submission } from '../src/services/submission.js'
import { combineVerifications } from '../src/services/verify/combine.js'
import { dataFindingKind, summarizeDataCheck } from '../src/services/verify/data-summary.js'
import { mainClaim, PAPER } from './verify-helpers.js'

const submission: Submission = {
  id: 'rv/P001',
  paperFile: 'paper.pdf',
  files: [
    { path: 'paper.pdf', kind: 'paper', sizeBytes: 1 },
    { path: 'data/trial.csv', kind: 'csv', sizeBytes: 1 },
    { path: 'analysis/model.R', kind: 'r-script', sizeBytes: 1 },
    { path: 'analysis/plots.py', kind: 'python-script', sizeBytes: 1 },
    { path: 'README.md', kind: 'markdown', sizeBytes: 1 },
  ],
  ignored: [],
}
const empty: Submission = { ...submission, files: [{ path: 'paper.pdf', kind: 'paper', sizeBytes: 1 }] }

const claimSource = { type: 'paper' as const, page: 1, section: 'Abstract', quote: 'The mean age was 52.3 years.' }

function finding(n: number, partial: Omit<Finding, 'id' | 'check' | 'severity'> & { severity?: Finding['severity'] }): Finding {
  return { id: `${PAPER}-F${String(n).padStart(3, '0')}`, check: 'data', severity: 'info', ...partial }
}

function run(script: string, status: RRun['status'], extra: Partial<RRun> = {}): RRun {
  return { script, language: script.endsWith('.py') ? 'python' : 'r', status, exitCode: status === 'ok' ? 0 : 1, durationMs: 1500, stdout: '', stderr: '', outputs: [], installedPackages: [], missingPackages: [], ...extra }
}

const reproduced = finding(1, {
  claimIds: [`${PAPER}-M1`],
  verdict: 'verified',
  title: 'Numbers reproduced from the R output',
  detail: '52.3 matches line 12 of the R output of analysis/model.R: "[1] 52.3"',
  sources: [{ type: 'file', path: '_paper007/analysis/model.R.out.txt', line: 12, quote: '[1] 52.3' }, claimSource],
})
const contradicted = finding(2, {
  claimIds: [`${PAPER}-M2`],
  verdict: 'contradicted',
  severity: 'major',
  title: 'Reported 41.7% differs from the value computed from the submitted data (38.2%)',
  detail: 'The paper reports 41.7% for the percentage of responders, but the data give 38.2% (column responded of data/trial.csv).',
  sources: [{ type: 'file', path: 'data/trial.csv', column: 'responded' }, claimSource],
})
const scriptError = finding(3, {
  claimIds: [],
  verdict: 'cannot_assess',
  severity: 'major',
  title: 'Script analysis/plots.py failed',
  detail: 'Python stopped at line 7 (`df = pd.read_csv("raw.csv")`) with: FileNotFoundError: raw.csv',
  sources: [{ type: 'file', path: 'analysis/plots.py', line: 7, quote: 'df = pd.read_csv("raw.csv")' }],
})
const packages = finding(4, { claimIds: [], verdict: 'cannot_assess', severity: 'minor', title: 'R package not available: lme4', detail: 'The scripts load lme4.', sources: [{ type: 'file', path: 'analysis/model.R', line: 2 }] })
const notes = authorDataNotes([
  {
    path: 'README.md',
    text: '# Data\n\n- `data/` contains CSVs made from the paper’s published summary numbers for Table 3.\n- Participant-level data are managed under controlled access (dbGaP).\n',
  },
])

describe('summarizeDataCheck', () => {
  it('says why nothing ran when no data/code was submitted or the check was not selected', () => {
    expect(summarizeDataCheck({ paperId: PAPER, submission: empty, result: null, findings: [] })).toEqual({
      provided: { data: [], code: [] },
      verified: [],
      failed: [],
      notRun: [{ text: 'No data or code files were submitted, so no reported result could be reproduced.', reason: 'No data or code provided' }],
    })
    const notSelected = summarizeDataCheck({ paperId: PAPER, submission, result: null, findings: [] })
    expect(notSelected.provided).toEqual({ data: ['data/trial.csv'], code: ['analysis/model.R', 'analysis/plots.py'] })
    expect(notSelected.notRun[0]!.reason).toBe('The data and code check was not selected')
    const skipped = summarizeDataCheck({ paperId: PAPER, submission: empty, result: { status: 'skipped', reason: 'No R or Python scripts or data files (CSV/XLSX) were submitted', findings: [] }, findings: [] })
    expect(skipped.notRun[0]!.reason).toBe('No R or Python scripts or data files (CSV/XLSX) were submitted')
  })

  it('splits runs and findings into verified / failed / not run, citing files and lines only', () => {
    const artifacts: DataArtifacts = {
      rAvailable: true,
      rVersion: '4.4.0',
      pythonAvailable: true,
      pythonVersion: '3.12',
      runs: [run('analysis/model.R', 'ok', { logPath: '_paper007/analysis/model.R.out.txt' }), run('analysis/plots.py', 'error'), run('analysis/helpers.R', 'skipped', { reason: 'Sourced by analysis/model.R; runs as part of that script' })],
      datasets: [],
      matches: [],
    }
    const result: CheckResult<DataArtifacts> = { status: 'completed', findings: [], artifacts }
    const findings = [reproduced, contradicted, scriptError, packages, ...notes.findings.map((f, i) => ({ ...f, id: `${PAPER}-F10${i}` }))]
    const out = summarizeDataCheck({ paperId: PAPER, submission, result, findings })

    expect(out.verified.map((v) => v.text)).toEqual([
      'analysis/model.R ran without errors in R (1.5 s).',
      'Numbers reproduced from the R output. 52.3 matches line 12 of the R output of analysis/model.R: "[1] 52.3".',
    ])
    expect(out.verified[1]!.citations.map((c) => c.label)).toEqual(['P001 · _paper007/analysis/model.R.out.txt:12'])
    expect(out.failed.map((f) => f.text)).toEqual([
      expect.stringMatching(/^Reported 41\.7% differs from the value computed from the submitted data \(38\.2%\)\. The paper reports/),
      expect.stringMatching(/^Script analysis\/plots\.py failed\. Python stopped at line 7/),
    ])
    expect(out.failed[1]!.citations[0]!.label).toBe('P001 · analysis/plots.py:7')
    expect(out.failed[0]!.citations.map((c) => c.label)).toEqual(['P001 · data/trial.csv · column responded'])
    expect(out.notRun).toEqual([
      { text: 'analysis/helpers.R was not run.', reason: 'Sourced by analysis/model.R; runs as part of that script' },
      { text: 'R package not available: lme4.', reason: 'Required packages could not be installed' },
      expect.objectContaining({ reason: 'The data are transcriptions of the published numbers, not data that can reproduce them' }),
      { text: 'Participant-level data are under controlled access and were not submitted (README.md:4).', reason: 'Controlled-access data' },
    ])
  })

  it('groups values that could not be reproduced in one line, with the transcription as the reason', () => {
    const notFound = (n: number, claim: string, values: string) =>
      finding(n, {
        claimIds: [`${PAPER}-${claim}`],
        verdict: 'cannot_assess',
        severity: 'minor',
        title: 'Numbers not found in the submitted data or code outputs',
        detail: `${values} did not match (within rounding) any value in data/trial.csv, and no computed value for the same quantity was found to compare with.`,
        sources: [claimSource, { type: 'file', path: 'data/trial.csv' }],
      })
    const result: CheckResult<DataArtifacts> = { status: 'completed', findings: [] }
    const findings = [notFound(5, 'M1', '255, 28'), notFound(6, 'M2', '1.12, 1.07, 1.17'), { ...notes.findings[0]!, id: `${PAPER}-F007` }]
    const out = summarizeDataCheck({ paperId: PAPER, submission: { ...submission, files: submission.files.filter((f) => f.kind !== 'r-script' && f.kind !== 'python-script') }, result, findings })
    expect(out.notRun).toContainEqual({
      text: 'The values reported by 2 main claims (255, 28, 1.12, 1.07, 1.17) could not be reproduced from the submitted data or code outputs.',
      reason: 'The submitted data only transcribe published summary numbers; no analysis code or participant-level data were provided',
    })
    expect(out.notRun).toHaveLength(2)
  })

  it('classifies the data check findings', () => {
    expect(dataFindingKind({ verdict: 'cannot_assess', title: 'Script a.R did not finish in time' })).toBe('timeout')
    expect(dataFindingKind({ verdict: 'cannot_assess', title: 'gen.R does not reproduce the submitted data/x.csv' })).toBe('regeneration-mismatch')
    expect(dataFindingKind({ verdict: 'verified', title: 'gen.R regenerates data/x.csv exactly' })).toBe('regenerated')
    expect(dataFindingKind({ verdict: 'cannot_assess', title: 'a.R reads a data file that was not submitted' })).toBe('missing-data')
    expect(dataFindingKind({ verdict: 'cannot_assess', title: 'Numbers not found in the submitted data or code outputs' })).toBe('not-reproduced')
  })

  it('reads the authors notes on transcribed and controlled-access data (with file and line)', () => {
    expect(notes.transcribed).toBe(true)
    expect(notes.findings.map((f) => [f.title, f.sources[0]])).toEqual([
      ["The submitted data are transcriptions of the paper's published numbers", expect.objectContaining({ type: 'file', path: 'README.md', line: 3 })],
      ['Participant-level data are under controlled access and were not submitted', expect.objectContaining({ type: 'file', path: 'README.md', line: 4 })],
    ])
    expect(authorDataNotes([{ path: 'README.md', text: 'Raw data are in data/raw.csv.' }])).toEqual({ transcribed: false, findings: [] })
  })
})

describe('combineVerifications', () => {
  const claims = [mainClaim(1, 'The mean age was 52.3 years.'), mainClaim(2, 'Overall, 41.7% responded.'), mainClaim(3, 'X causes Y [3].'), mainClaim(4, 'Z is common.')]
  const paperCite = (n: number) => ({ paperId: PAPER, location: { type: 'paper' as const, page: n }, quote: `q${n}`, label: `P001 · p. ${n}` })
  const verification = (n: number, verdict: ClaimVerification['verdict'], citations = [paperCite(5)]): ClaimVerification => ({
    claimId: `${PAPER}-M${n}`,
    number: n,
    verdict,
    rationale: verdict === 'verified' ? 'Reported in Table 2 (p. 5).' : 'Nothing in the results establishes this claim.',
    citations: verdict === 'cannot_assess' ? [] : citations,
    evidenceKinds: verdict === 'cannot_assess' ? [] : ['paper'],
  })
  const refJudgement: ReferenceJudgement = {
    claimId: `${PAPER}-M3`,
    entryId: `${PAPER}-R003`,
    verdict: 'verified',
    rationale: 'The cited work [3] states what the claim attributes to it: "X causes Y".',
    citations: [{ paperId: PAPER, location: { type: 'reference', entryId: `${PAPER}-R003`, key: '[3]', url: 'https://doi.org/10.1/x' }, quote: 'X causes Y', label: 'P001 · ref. [3] (https://doi.org/10.1/x)' }],
  }

  const out = combineVerifications({
    paperId: PAPER,
    claims,
    paper: [verification(1, 'verified'), verification(2, 'verified', [paperCite(6)]), verification(3, 'cannot_assess'), verification(4, 'cannot_assess')],
    references: [refJudgement],
    dataFindings: [reproduced, contradicted],
  })

  it('a same-quantity contradiction wins over support from the paper', () => {
    expect(out[1]!.verdict).toBe('contradicted')
    expect(out[1]!.rationale).toMatch(/^Data and code check: Reported 41\.7% differs/)
    // Primero los datos que la contradicen; después, el pasaje del artículo que la respaldaba.
    expect(out[1]!.citations.map((c) => c.label)).toEqual(['P001 · data/trial.csv · column responded', 'P001 · p. 6'])
    expect(out[1]!.evidenceKinds).toEqual(expect.arrayContaining(['data', 'paper']))
  })

  it('merges supporting evidence: paper first, then data/code, then references', () => {
    expect(out[0]!.verdict).toBe('verified')
    expect(out[0]!.citations.map((c) => c.label)).toEqual(['P001 · p. 5', 'P001 · _paper007/analysis/model.R.out.txt:12'])
    expect(out[0]!.rationale).toBe('Reported in Table 2 (p. 5). The submitted data or code reproduce it (_paper007/analysis/model.R.out.txt:12).')
    expect(out[0]!.evidenceKinds).toEqual(['code', 'paper'])
    // La frase de la afirmación (fuente 'paper' del hallazgo de datos) nunca es una cita.
    expect(out.flatMap((v) => v.citations).some((c) => c.location.type === 'paper' && c.location.page === 1)).toBe(false)
  })

  it('reference support alone verifies; nothing → cannot_assess', () => {
    expect(out[2]!.verdict).toBe('verified')
    expect(out[2]!.citations[0]!.label).toBe('P001 · ref. [3] (https://doi.org/10.1/x)')
    expect(out[2]!.evidenceKinds).toEqual(['reference'])
    expect(out[3]!.verdict).toBe('cannot_assess')
    expect(out[3]!.rationale).toBe('Nothing in the results establishes this claim.')
  })

  it('caps citations at 4', () => {
    const many = Array.from({ length: 6 }, (_, i) => paperCite(i + 2))
    const [v] = combineVerifications({ paperId: PAPER, claims: [claims[0]!], paper: [verification(1, 'verified', many)], references: [], dataFindings: [reproduced] })
    expect(v!.citations).toHaveLength(4)
  })
})
