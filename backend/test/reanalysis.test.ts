// Reanálisis con un modelo simulado sobre los datos del paper de prueba (eval/sleep_app_trial): los
// scripts se ejecutan de verdad en Python; la comparación con lo publicado es determinista.

import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { ChatMessage } from '../src/lib/llm.js'
import { detectPython } from '../src/lib/py-runner.js'
import type { Claim } from '../src/services/claims.js'
import { compareReported, createReanalyzeData, hardcodes, inClaim, inconsistentWithOwnInputs, parseReported, parseResults, unsafeReason } from '../src/services/reanalysis/agent.js'
import type { MainClaim } from '../src/services/review-dossier/types.js'
import type { Submission } from '../src/services/submission.js'
import { dataFindingKind } from '../src/services/verify/data-summary.js'

describe('reanalysis · deterministic comparison', () => {
  it('parses reported numbers, thresholds and powers of ten', () => {
    expect(parseReported('70%')).toMatchObject({ value: 70, percent: true, threshold: null })
    expect(parseReported('P<0.001')).toMatchObject({ value: 0.001, threshold: '<' })
    expect(parseReported('P < 10−96')!.value).toBeCloseTo(1e-96)
    expect(parseReported('2.9 × 10−19')!.value).toBeCloseTo(2.9e-19)
    expect(parseReported('−2.6')).toMatchObject({ value: -2.6, signed: true })
  })

  it('accepts rounding, small deviations and unsigned magnitudes; rejects other values', () => {
    expect(compareReported('70%', 70.45)).toBe('reproduced')
    expect(compareReported('70%', 0.7045)).toBe('reproduced')
    expect(compareReported('69', 68.9)).toBe('reproduced')
    expect(compareReported('2.6', -2.6)).toBe('reproduced')
    expect(compareReported('3.17', 3.18)).toBe('approximate')
    expect(compareReported('9.5', 6.4)).toBe('contradicted')
    expect(compareReported('0.41', 0.23)).toBe('contradicted')
    expect(compareReported('P<0.001', 2.9e-19)).toBe('reproduced')
    expect(compareReported('P<0.001', 0.02)).toBe('contradicted')
  })

  it('only accepts numbers that appear in the claim', () => {
    const claim = 'CancerSEEK tests were positive in a median of 70% of the eight cancer types (P < 10−96).'
    expect(inClaim('70%', claim)).toBe(true)
    expect(inClaim('10−96', claim)).toBe(true)
    expect(inClaim('83%', claim)).toBe(false)
  })

  it('flags scripts that hard-code the reported value or step outside the standard library', () => {
    expect(hardcodes('value = 9.5\nprint(json.dumps({"reported": "9.5", "value": value}))', '9.5')).toBe(true)
    expect(hardcodes('print(json.dumps({"reported": "9.5", "value": diff}))  # paper says 9.5', '9.5')).toBe(false)
    expect(unsafeReason('import csv, json\nfrom statistics import median')).toBeNull()
    expect(unsafeReason('import os')).toMatch(/os/)
    expect(unsafeReason('import pandas as pd')).toMatch(/pandas/)
    expect(unsafeReason('open("x.csv", "w")')).toMatch(/writing/)
    expect(unsafeReason('__import__("os")')).toMatch(/dynamic/)
  })

  it('keeps a large mismatch when the other figures of the same claim reproduce (internal inconsistency)', () => {
    const rec = {
      claimId: 'X',
      script: 's.py',
      code: '',
      output: 's.out.txt',
      exitCode: 0,
      basis: 'transcription' as const,
      round: 1 as const,
      numbers: [
        { reported: '0.50', status: 'reproduced' as const, value: 0.5 },
        { reported: '0.16', status: 'reproduced' as const, value: 0.16 },
        { reported: '2.44', status: 'contradicted' as const, value: 4.85 },
        { reported: '0.40', status: 'contradicted' as const, value: 0.42 },
        { reported: '12', status: 'contradicted' as const, value: 30, where: 'p. 3, Table 1' },
      ],
    }
    expect(inconsistentWithOwnInputs(rec.numbers[2]!, rec)).toBe(true)
    expect(inconsistentWithOwnInputs(rec.numbers[3]!, rec)).toBe(false)
    // Las cifras de apoyo no cuentan como contradicción de la afirmación.
    expect(inconsistentWithOwnInputs(rec.numbers[4]!, rec)).toBe(false)
    const alone = { ...rec, numbers: [rec.numbers[2]!] }
    expect(inconsistentWithOwnInputs(alone.numbers[0]!, alone)).toBe(false)
  })

  it('reads JSON result lines with their line numbers', () => {
    const out = parseResults('loading\n{"reported": "70%", "value": 70.45, "label": "median"}\nnot json {\n{"reported": "7", "value": "7"}')
    expect(out).toEqual([
      { reported: '70%', value: 70.45, label: 'median', line: 2 },
      { reported: '7', value: 7, label: '', line: 4 },
    ])
  })
})

const SUBMISSION = join(import.meta.dirname, '..', '..', 'eval', 'sleep_app_trial', 'submission')
const python = await detectPython()
const tmp = mkdtempSync(join(tmpdir(), 'p007-reanalysis-'))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

const refs = { figures: [], tables: [], equations: [], supplementary: [], citations: [], other: [] }
const claim = (number: number, quote: string): MainClaim => ({
  id: `S-M0${number}`,
  number,
  paperId: 'S',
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
}) satisfies Claim & { number: number }

const CLAIMS = [
  claim(1, 'The PSQI score decreased by 3.17 points with the app and by 0.57 points with usual care.'),
  claim(2, 'Sleep efficiency improved by 9.5 percentage points more with the app than with usual care.'),
  claim(3, 'Greater daily use of the app was correlated with greater improvement (r = 0.41).'),
  claim(4, 'The improvement was maintained at the 6-month follow-up.'),
  claim(5, 'The effect did not differ by sex (P = 0.48 for interaction).'),
]

const READ = 'import csv, json, statistics\nrows = list(csv.DictReader(open("data/sleep_trial.csv", encoding="utf-8")))\n'
const PLAN = {
  claims: [
    {
      claimId: 'S-M01',
      basis: 'participant-level',
      numbers: [
        { reported: '3.17', computable: true, why_not: '' },
        { reported: '0.57', computable: true, why_not: '' },
      ],
      python:
        READ +
        'for g, rep in (("app", "3.17"), ("control", "0.57")):\n' +
        '    d = [float(r["psqi_week8"]) - float(r["psqi_baseline"]) for r in rows if r["group"] == g]\n' +
        '    print(json.dumps({"reported": rep, "value": statistics.mean(d), "label": "mean PSQI change, " + g}))\n',
    },
    {
      claimId: 'S-M02',
      basis: 'participant-level',
      numbers: [{ reported: '9.5', computable: true, why_not: '' }],
      python:
        READ +
        'def ch(g): return statistics.mean(float(r["se_week8"]) - float(r["se_baseline"]) for r in rows if r["group"] == g)\n' +
        'print(json.dumps({"reported": "9.5", "value": ch("app") - ch("control"), "label": "difference in sleep-efficiency change (pp)"}))\n',
    },
    {
      claimId: 'S-M03',
      basis: 'participant-level',
      numbers: [{ reported: '0.41', computable: true, why_not: '' }],
      python:
        READ +
        'app = [r for r in rows if r["group"] == "app"]\n' +
        'x = [float(r["adherence_min"]) for r in app]\n' +
        'y = [float(r["psqi_baseline"]) - float(r["psqi_week8"]) for r in app]\n' +
        'print(json.dumps({"reported": "0.41", "value": statistics.correlation(x, y), "label": "r, adherence vs PSQI improvement (app)"}))\n',
    },
    { claimId: 'S-M04', basis: 'participant-level', numbers: [{ reported: '6', computable: false, why_not: 'No follow-up data were submitted.' }], python: '' },
    {
      claimId: 'S-M05',
      basis: 'participant-level',
      numbers: [{ reported: '0.48', computable: true, why_not: '' }],
      python: READ + 'p = 0.48\nprint(json.dumps({"reported": "0.48", "value": p, "label": "interaction p"}))\n',
    },
  ],
}

describe.skipIf(!python)('reanalysis · sleep trial with a simulated model (real Python)', () => {
  it('reproduces, contradicts and rejects exactly as the data say', async () => {
    const filesDir = join(tmp, 'files')
    cpSync(SUBMISSION, filesDir, { recursive: true })
    const calls: ChatMessage[][] = []
    const complete = async (messages: ChatMessage[]) => {
      calls.push(messages)
      if (calls.length === 1) return JSON.stringify(PLAN)
      // Segunda vuelta: confirma la discrepancia de 9.5, "corrige" r con el mismo cálculo, descarta 0.48.
      return JSON.stringify({
        claims: [
          { claimId: 'S-M02', action: 'confirm_discrepancy', explanation: 'Results and Table 2 also define it as the app minus control change.', python: '' },
          { claimId: 'S-M03', action: 'fix', explanation: 'Same population and variables as the paper.', python: PLAN.claims[2]!.python },
          { claimId: 'S-M05', action: 'not_computable', explanation: 'The interaction model needs a regression not available in the standard library.', python: '' },
        ],
      })
    }
    const submission: Submission = {
      id: 'S',
      paperFile: 'paper.pdf',
      files: [
        { path: 'paper.pdf', kind: 'pdf', sizeBytes: 1 },
        { path: 'data/sleep_trial.csv', kind: 'csv', sizeBytes: 1 },
        { path: 'README.md', kind: 'markdown', sizeBytes: 1 },
      ],
      ignored: [],
    } as Submission
    const re = await createReanalyzeData(complete)({
      paperId: 'S',
      claims: CLAIMS,
      pdf: { title: 'Sleepwise', totalPages: 1, pages: [{ page: 1, text: 'Methods. Results.' }] } as never,
      contextDocs: [{ path: 'README.md', text: readFileSync(join(filesDir, 'README.md'), 'utf8') }],
      filesDir,
      submission,
      signal: new AbortController().signal,
      progress: () => {},
    })

    expect(re.status).toBe('completed')
    expect(calls).toHaveLength(2)
    // Comienzo común (rol + artículo, marcado para la caché) y, después, la tarea con la tabla limpia.
    expect(calls[0]![1]).toMatchObject({ role: 'system', cache: true })
    expect(calls[0]![1]!.content).toContain('[Page 1]')
    expect(calls[0]![2]!.content).toContain('data/sleep_trial.csv')
    const of = (id: string) => re.findings.filter((f) => f.claimIds.includes(id))

    expect(of('S-M01').map((f) => f.verdict)).toEqual(['verified'])
    expect(of('S-M01')[0]!.detail).toMatch(/3\.17 reproduced/)

    const c2 = of('S-M02')
    expect(c2.map((f) => f.verdict)).toEqual(['contradicted'])
    expect(c2[0]!.title).toBe('Reported 9.5 differs from the value recomputed from the submitted data (6.4)')
    expect(c2[0]!.sources).toContainEqual(expect.objectContaining({ type: 'file', path: 'data/sleep_trial.csv', column: expect.stringContaining('se_week8') }))
    expect(c2[0]!.sources).toContainEqual(expect.objectContaining({ type: 'file', path: '_paper007/reanalysis/S-M02.out.txt', line: 1 }))

    // Corregido con el mismo resultado: la discrepancia es estable.
    expect(of('S-M03').map((f) => f.verdict)).toEqual(['contradicted'])
    expect(of('S-M03')[0]!.title).toContain('(0.23)')

    // "6" de "6-month follow-up" es una duración, no un resultado: no se lista como no calculable.
    expect(of('S-M04')).toEqual([])

    // Escribir 0.48 a mano no cuenta; luego el modelo lo declara no calculable.
    expect(of('S-M05').map((f) => f.verdict)).toEqual(['cannot_assess'])
    expect(of('S-M05').some((f) => f.verdict === 'verified')).toBe(false)
  }, 120_000)
})
