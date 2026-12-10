// Paper de prueba con resultados conocidos (eval/sleep_app_trial, ver EXPECTED.md): la verificación de
// datos y código debe reproducir las cifras correctas, detectar las dos contradicciones y no marcar como
// contradicha la afirmación sin datos (seguimiento a 6 meses).

import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { inspectCsv, inspectRScript } from '../src/lib/inventory.js'
import { detectR } from '../src/lib/r-runner.js'
import { runDataCheck } from '../src/services/checks/data.js'
import type { Claim } from '../src/services/claims.js'
import { combineVerifications } from '../src/services/verify/combine.js'

const SUBMISSION = join(import.meta.dirname, '..', '..', 'eval', 'sleep_app_trial', 'submission')
const r = await detectR()
const tmp = mkdtempSync(join(tmpdir(), 'p007-eval-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const refs = { figures: [], tables: [], equations: [], supplementary: [], citations: [], other: [] }
const claim = (number: number, quote: string): Claim & { number: number } => ({
  id: `E-M0${number}`,
  number,
  paperId: 'E',
  page: 1,
  section: 'Abstract',
  location: 'p. 1, § Abstract',
  type: 'result',
  importance: 'main',
  statement: quote,
  quote,
  quoteMatch: 'exact',
  references: refs,
  citedReferences: [],
})

const CLAIMS = [
  claim(1, 'The PSQI score decreased by 3.17 points with the app and by 0.57 points with usual care, a difference of 2.6 points (95% CI, 2.1 to 3.1; P<0.001).'),
  claim(2, 'Sleep efficiency improved by 9.5 percentage points more with the app than with usual care.'),
  claim(3, 'Greater daily use of the app was correlated with greater improvement (r = 0.41).'),
  claim(4, 'The improvement was maintained at the 6-month follow-up.'),
  claim(5, 'The effect did not differ by sex (P = 0.48 for interaction).'),
]

describe.skipIf(!r)('eval: Sleepwise trial (real R)', () => {
  it('reproduces the correct numbers, finds both contradictions and leaves the follow-up claim unassessed', async () => {
    const filesDir = join(tmp, 'files')
    cpSync(SUBMISSION, filesDir, { recursive: true })
    const paths = ['data/sleep_trial.csv', 'analysis/01_analysis.R', 'analysis/02_followup.R', 'README.md']
    const files = paths.map((p) => {
      const text = readFileSync(join(filesDir, p), 'utf8')
      if (p.endsWith('.csv')) return { path: p, kind: 'csv' as const, sizeBytes: text.length, csv: inspectCsv(text, p) }
      if (p.endsWith('.R')) return { path: p, kind: 'r-script' as const, sizeBytes: text.length, r: inspectRScript(text, p, paths) }
      return { path: p, kind: 'markdown' as const, sizeBytes: text.length }
    })
    const result = await runDataCheck({
      paperId: 'E',
      filesDir,
      workDir: join(tmp, 'work'),
      pdf: { title: null, totalPages: 2, pages: [] },
      supplements: [],
      claims: CLAIMS,
      bibliography: [],
      submission: { id: 'E', paperFile: 'paper.pdf', files, ignored: [] },
      contextDocs: [{ path: 'README.md', text: readFileSync(join(filesDir, 'README.md'), 'utf8') }],
      priorFindings: [],
      signal: new AbortController().signal,
      progress: () => {},
    })
    const verdictOf = (id: string) => result.findings.filter((f) => f.claimIds.includes(id)).map((f) => f.verdict)

    expect(verdictOf('E-M01')).toEqual(['verified'])
    expect(verdictOf('E-M02')).toEqual(['contradicted'])
    expect(result.findings.find((f) => f.claimIds.includes('E-M02'))!.detail).toContain('6.4')
    expect(verdictOf('E-M03')).toEqual(['contradicted'])
    expect(result.findings.find((f) => f.claimIds.includes('E-M03'))!.detail).toContain('0.23')
    expect(verdictOf('E-M04')).not.toContain('contradicted')
    expect(verdictOf('E-M05')).toEqual(['verified'])

    // El seguimiento a 6 meses queda sin evaluar, citando el script que no pudo correr.
    const findings = result.findings.map((f, i) => ({ ...f, id: `E-F${i + 1}` }))
    const combined = combineVerifications({
      paperId: 'E',
      claims: CLAIMS,
      paper: CLAIMS.map((c) => ({ claimId: c.id, number: c.number, verdict: 'cannot_assess' as const, rationale: 'Not established in the paper.', citations: [], evidenceKinds: [] })),
      references: [],
      dataFindings: findings,
    })
    const followUp = combined.find((v) => v.claimId === 'E-M04')!
    expect(followUp.verdict).toBe('cannot_assess')
    expect(followUp.citations.map((c) => c.label).join(' ')).toContain('02_followup.R')
  }, 120_000)
})
