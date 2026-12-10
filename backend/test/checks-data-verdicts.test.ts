import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  assessNumber,
  claimNumbers,
  contextVariables,
  describeQuantity,
  quantityContext,
  statCandidates,
  type MatchInputs,
  type OutputLine,
} from '../src/lib/data-match.js'
import { parseCsv, type Table } from '../src/lib/data-stats.js'
import { runDataCheck } from '../src/services/checks/data.js'

// control: outcome 30, 32, 28, 30 (media 30); treatment: 25, 27, 22, 26 (media 25, mediana 25.5); 5 de 8 mujeres (62.5%).
const CSV = [
  'id,group,sex,age,outcome',
  '1,control,female,40,30',
  '2,control,male,50,32',
  '3,control,female,45,28',
  '4,control,male,55,30',
  '5,treatment,female,42,25',
  '6,treatment,female,48,27',
  '7,treatment,male,52,22',
  '8,treatment,female,58,26',
  '',
].join('\n')
const README = '| Variable | Description |\n|---|---|\n| outcome | Symptom score at 12 weeks |\n| age | Age in years |\n'

function table(csv: string, path = 'data/t.csv'): Table {
  const p = parseCsv(csv, path)
  return { path, header: p.header, rows: p.rows, lines: p.lines, delimiter: p.delimiter }
}

const stats = statCandidates(table(CSV))
const variables = contextVariables([{ text: README }])
const qc = quantityContext(stats, variables)

const inputs = (over: Partial<MatchInputs> = {}): MatchInputs => ({
  outputLines: [],
  resultTables: [],
  stats,
  mentions: [],
  quantities: qc,
  allowContradiction: true,
  ...over,
})

function assess(text: string, nth = 0, over: Partial<MatchInputs> = {}) {
  const numbers = claimNumbers(text)
  return assessNumber(numbers[nth]!, text, numbers, inputs(over))
}

function quantity(text: string, nth = 0) {
  const numbers = claimNumbers(text)
  return describeQuantity(text, numbers[nth]!, numbers, qc)
}

const pyLine = (text: string, line: number, code: string, scriptLine: number): OutputLine => ({
  logPath: '_paper007/analysis__summary.py.out.txt',
  line,
  text,
  script: 'analysis/summary.py',
  scriptLine,
  scriptCode: code,
  language: 'python',
})

describe('quantity a claim number refers to', () => {
  it('recognizes group statistics, inherited means, level percents and counts', () => {
    expect(quantity('The mean outcome in the treatment group was 22.4 (SD 4.1).')).toEqual({ stat: 'mean', column: 'outcome', level: null, group: { by: 'group', level: 'treatment' } })
    expect(quantity('The mean outcome in the treatment group was 22.4 (SD 4.1).', 1)).toMatchObject({ stat: 'sd', column: 'outcome', group: { level: 'treatment' } })
    const two = 'Mean symptom score at 12 weeks was 30.1 in the control group and 25.0 in the treatment group.'
    expect(quantity(two)).toMatchObject({ stat: 'mean', column: 'outcome', group: { level: 'control' } })
    expect(quantity(two, 1)).toMatchObject({ stat: 'mean', column: 'outcome', group: { level: 'treatment' } })
    expect(quantity('Participants had a mean age of 45.9 years, and 53.3% were female.')).toEqual({ stat: 'mean', column: 'age', level: null, group: null })
    expect(quantity('Participants had a mean age of 45.9 years, and 53.3% were female.', 1)).toEqual({ stat: 'percent', column: 'sex', level: 'female', group: null })
    expect(quantity('A total of 120 participants were randomized to control (n = 60) or treatment (n = 60).', 1)).toEqual({ stat: 'count', column: 'group', level: 'control', group: null })
  })

  it('returns null when the quantity is not clearly the one the data compute', () => {
    expect(quantity('Treatment reduced the outcome by 5.15 points.')).toBeNull() // diferencia, no una media
    expect(quantity('The adjusted mean outcome in the treatment group was 22.4.')).toBeNull()
    expect(quantity('The model explained 37.2% of the variance in symptom scores.')).toBeNull()
    expect(quantity('Treated patients had a mean outcome of 22.4.')).toBeNull() // subgrupo sin nivel reconocible
    expect(quantity('In the treatment group, 60.0% were female.')).toBeNull() // tabla cruzada
    expect(quantity('The outcome in the treatment group was 22.4.')).toBeNull() // no dice qué estadística
    expect(quantity('A total of 120 participants were enrolled.')).toBeNull() // filas: nunca se contradicen
  })
})

describe('positive-evidence rule', () => {
  it('contradicts a group mean with the computed value and its source', () => {
    const a = assess('The mean outcome in the treatment group was 22.4 (SD 4.1).')
    expect(a.status).toBe('contradicted')
    if (a.status !== 'contradicted') return
    expect(a.computed[0]!.value).toBe(25)
    expect(a.computed[0]!.evidence.source).toEqual({ type: 'file', path: 'data/t.csv', column: 'outcome' })
    expect(a.computed[0]!.evidence.label).toContain('"group" = "treatment"')
  })

  it('verifies reproduced numbers within the claim rounding and contradicts beyond it', () => {
    expect(assess('The mean outcome in the treatment group was 25.0.').status).toBe('reproduced')
    expect(assess('The mean outcome in the treatment group was 25.').status).toBe('reproduced')
    expect(assess('The mean outcome in the treatment group was 25.04.').status).toBe('contradicted')
    expect(assess('Mean symptom score at 12 weeks was 30.0 in the control group and 25.0 in the treatment group.', 1).status).toBe('reproduced')
  })

  it('compares only the same statistic type', () => {
    // 25.5 es la mediana del grupo, pero la afirmación habla de la media (25).
    const mean = assess('The mean outcome in the treatment group was 25.5.')
    expect(mean.status).toBe('contradicted')
    if (mean.status === 'contradicted') expect(mean.computed.every((c) => c.value === 25)).toBe(true)
    expect(assess('The median outcome in the treatment group was 25.5.').status).toBe('reproduced')
    // Un porcentaje no se da por reproducido con un recuento de la salida.
    const pct = assess('Overall, 70.0% of participants were female.', 0, { outputLines: [pyLine('female: n = 70', 3, 'print(f"{k}: n = {v}")', 8)] })
    expect(pct.status).toBe('contradicted')
    if (pct.status === 'contradicted') expect(pct.computed[0]!.value).toBe(62.5)
    expect(assess('Overall, 62.5% of participants were female.').status).toBe('reproduced')
  })

  it('uses comparable script output lines (with their script line) before the data', () => {
    const lines = [
      pyLine('group', 2, 'print(df.groupby("group")["outcome"].mean())', 10),
      pyLine('control      30.128333', 3, 'print(df.groupby("group")["outcome"].mean())', 10),
      pyLine('treatment    24.976667', 4, 'print(df.groupby("group")["outcome"].mean())', 10),
      pyLine('t = 22.4, df = 3', 9, 'print(f"t = {t:.1f}, df = {df}")', 14),
    ]
    const a = assess('The mean outcome in the treatment group was 22.4.', 0, { outputLines: lines })
    expect(a.status).toBe('contradicted')
    if (a.status !== 'contradicted') return
    expect(a.computed[0]!.raw).toBe('24.976667')
    expect(a.computed[0]!.evidence.source).toEqual({ type: 'file', path: '_paper007/analysis__summary.py.out.txt', line: 4, quote: 'treatment    24.976667' })
    expect(a.computed[0]!.evidence.script).toEqual({ path: 'analysis/summary.py', line: 10, code: 'print(df.groupby("group")["outcome"].mean())' })
    const ok = assess('The mean outcome in the control group was 30.1.', 0, { outputLines: lines })
    expect(ok).toMatchObject({ status: 'reproduced', evidence: { origin: 'script-output', source: { line: 3 } } })
  })

  it('uses result tables written by the scripts', () => {
    const csv = 'group,mean_outcome,sd_outcome,n\ncontrol,30.1,1.63,4\ntreatment,25.0,2.16,4\n'
    const t = { table: table(csv, 'results/py_summary.csv'), rawLines: csv.split('\n') }
    const a = assess('The mean outcome in the treatment group was 22.4.', 0, { resultTables: [t] })
    expect(a.status).toBe('contradicted')
    if (a.status === 'contradicted') {
      expect(a.computed[0]!.evidence.source).toEqual({ type: 'file', path: 'results/py_summary.csv', column: 'mean_outcome', line: 3, quote: 'treatment,25.0,2.16,4' })
    }
  })

  it('never contradicts background claims or qualified quantities', () => {
    expect(assess('Previous work found a mean outcome of 22.4 in the treatment group.', 0, { allowContradiction: false }).status).toBe('not_found')
    expect(assess('The adjusted mean outcome in the treatment group was 22.4.').status).toBe('not_found')
    expect(assess('Treated patients had a mean outcome of 22.4.').status).toBe('not_found')
  })
})

describe('data check verdicts (three statuses)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper007-verdicts-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('maps reproduced / contradicted / unmatched claims to verified / contradicted / cannot_assess', async () => {
    mkdirSync(join(dir, 'files', 'data'), { recursive: true })
    writeFileSync(join(dir, 'files', 'data', 't.csv'), CSV)
    const refs = { figures: [], tables: [], equations: [], supplementary: [], citations: [], other: [] }
    const claim = (id: string, quote: string, extra: Record<string, unknown> = {}) => ({
      id,
      paperId: 'p',
      page: 3,
      section: 'Results',
      location: 'p. 3',
      type: 'result',
      importance: 'main',
      statement: quote,
      quote,
      quoteMatch: 'exact',
      references: refs,
      citedReferences: [],
      ...extra,
    })
    const ctx = {
      paperId: 'p',
      filesDir: join(dir, 'files'),
      workDir: join(dir, 'work'),
      pdf: { title: null, totalPages: 4, pages: [] },
      supplements: [],
      claims: [
        claim('C1', 'The mean outcome in the treatment group was 25.0 and 62.5% of participants were female.'),
        claim('C2', 'The mean outcome in the treatment group was 22.4.'),
        claim('C3', 'The model explained 37.2% of the variance in symptom scores.'),
        claim('C4', 'The mean outcome in the control group was 30.0 and the effect size was 0.83.'),
        claim('C5', 'Earlier trials reported a mean outcome of 22.4 in treatment groups [4].', { type: 'background', section: 'Introduction', citedReferences: ['B4'] }),
      ],
      bibliography: [],
      submission: { id: 'x', paperFile: 'paper.pdf', files: [{ path: 'data/t.csv', kind: 'csv', sizeBytes: CSV.length }], ignored: [] },
      contextDocs: [{ path: 'README.md', text: README }],
      priorFindings: [],
      signal: new AbortController().signal,
      progress: () => {},
    }
    const result = await runDataCheck(ctx as never)
    expect(result.status).toBe('completed')
    for (const f of result.findings) expect(['verified', 'contradicted', 'cannot_assess']).toContain(f.verdict)
    const byClaim = (id: string) => result.findings.find((f) => f.claimIds.includes(id))
    expect(byClaim('C1')).toMatchObject({ verdict: 'verified', severity: 'info' })
    const c2 = byClaim('C2')!
    expect(c2).toMatchObject({ verdict: 'contradicted', severity: 'major' })
    expect(c2.detail).toContain('22.4')
    expect(c2.detail).toContain('the data give 25 (mean of "outcome" for "group" = "treatment" in data/t.csv)')
    expect(c2.sources[0]).toEqual({ type: 'file', path: 'data/t.csv', column: 'outcome' })
    expect(c2.sources.at(-1)).toMatchObject({ type: 'paper', page: 3 })
    expect(byClaim('C3')).toMatchObject({ verdict: 'cannot_assess' })
    // Reproducción parcial: no se puede evaluar del todo.
    expect(byClaim('C4')).toMatchObject({ verdict: 'cannot_assess', title: 'Only 1 of 2 numbers reproduced from the submitted data' })
    expect(byClaim('C5')).toBeUndefined()
    expect(result.artifacts).toMatchObject({ rAvailable: false, pythonAvailable: false, pythonVersion: null })
  })
})
