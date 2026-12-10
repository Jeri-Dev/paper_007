// Los archivos enviados son entradas inmutables: los scripts se ejecutan en una copia (sandbox), cada
// script ve los datos tal como se enviaron, y un script que regenera un archivo enviado se compara con él.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { detectPython } from '../src/lib/py-runner.js'
import { detectR } from '../src/lib/r-runner.js'
import { runDataCheck } from '../src/services/checks/data.js'
import type { DataArtifacts } from '../src/services/checks/types.js'

const r = await detectR()

const SUBMITTED: Record<string, string> = {
  'data/d.csv': 'score,g\n1,a\n2,b\n3,a\n',
  'data/same.csv': 'id,v\n1,10\n2,20\n',
  'data/gone.csv': 'k\n1\n',
  // Regenera d.csv con otros valores, reescribe same.csv con los mismos bytes y borra gone.csv.
  'scripts/00_generate.R': [
    'set.seed(1)',
    'd <- data.frame(score = c(10, 20, 30), g = c("b", "b", "b"))',
    'write.csv(d, "data/d.csv", row.names = FALSE)',
    'bytes <- readBin("data/same.csv", "raw", 1e6)',
    'writeBin(bytes, "data/same.csv")',
    'invisible(file.remove("data/gone.csv"))',
    '',
  ].join('\n'),
  // Debe leer los datos enviados (media 2), no los regenerados (media 20), y encontrar gone.csv restaurado.
  'scripts/01_analysis.R': [
    'd <- read.csv("data/d.csv")',
    'cat("Mean score =", mean(d$score), "\\n")',
    'cat("Gone present =", file.exists("data/gone.csv"), "\\n")',
    'write.csv(data.frame(g = c("a", "b"), mean_x = c(2, 2)), "results/summary.csv", row.names = FALSE)',
    'd$score <- d$score * 100',
    'write.csv(d, "data/d.csv", row.names = FALSE)',
    '',
  ].join('\n'),
  'README.md': '| Variable | Description |\n|---|---|\n| score | Test score |\n| g | Group |\n',
}

const md5 = (p: string) => createHash('md5').update(readFileSync(p)).digest('hex')

describe.skipIf(!r)('data check sandbox (real R)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper007-sandbox-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('never modifies submitted files, restores them before each script and reports regenerated data', async () => {
    const files = join(dir, 'files')
    for (const [path, text] of Object.entries(SUBMITTED)) {
      mkdirSync(dirname(join(files, path)), { recursive: true })
      writeFileSync(join(files, path), text)
    }
    const hashes = Object.fromEntries(Object.keys(SUBMITTED).map((p) => [p, md5(join(files, p))]))
    const refs = { figures: [], tables: [], equations: [], supplementary: [], citations: [], other: [] }
    const claim = (id: string, quote: string) => ({
      id,
      paperId: 'p',
      page: 1,
      section: 'Methods',
      location: 'p. 1',
      type: 'method',
      importance: 'main',
      statement: quote,
      quote,
      quoteMatch: 'exact',
      references: refs,
      citedReferences: [],
    })
    const kind = (p: string) => (p.endsWith('.R') ? 'r-script' : p.endsWith('.csv') ? 'csv' : 'markdown')
    const ctx = {
      paperId: 'p',
      filesDir: files,
      workDir: join(dir, 'work'),
      pdf: { title: null, totalPages: 1, pages: [] },
      supplements: [],
      claims: [claim('C1', 'The data were simulated in R with a fixed seed.'), claim('C2', 'The mean score was 2.0 overall.')],
      bibliography: [],
      submission: {
        id: 'x',
        paperFile: 'paper.md',
        files: Object.keys(SUBMITTED).map((path) => ({
          path,
          kind: kind(path),
          sizeBytes: SUBMITTED[path]!.length,
          ...(path.endsWith('.R') ? { r: { lines: 6, libraries: [], dataFiles: [] } } : {}),
        })),
        ignored: [],
      },
      contextDocs: [{ path: 'README.md', text: SUBMITTED['README.md']! }],
      priorFindings: [],
      signal: new AbortController().signal,
      progress: () => {},
    }
    const result = await runDataCheck(ctx as never)
    expect(result.status).toBe('completed')
    const artifacts = result.artifacts as DataArtifacts

    // 1) Los archivos enviados quedan byte a byte como estaban (aunque 01_analysis.R también reescribe d.csv).
    for (const [path, hash] of Object.entries(hashes)) expect([path, md5(join(files, path))]).toEqual([path, hash])
    expect(existsSync(join(dir, 'work', 'sandbox'))).toBe(false)

    // 2) Cada script ve los datos enviados: 01_analysis.R lee la media 2 (no 20) y gone.csv restaurado.
    const analysis = artifacts.runs.find((x) => x.script === 'scripts/01_analysis.R')!
    expect(analysis.status).toBe('ok')
    const log = readFileSync(join(files, analysis.logPath!), 'utf8')
    expect(log).toContain('Mean score = 2 ')
    expect(log).toContain('Gone present = TRUE')

    // 3) Las salidas nuevas se copian a la carpeta del artículo; los archivos enviados no son salidas.
    expect(analysis.outputs).toEqual(['results/summary.csv'])
    expect(readFileSync(join(files, 'results/summary.csv'), 'utf8')).toContain('mean_x')
    expect(artifacts.runs.find((x) => x.script === 'scripts/00_generate.R')!.outputs).toEqual([])

    // 4) Regeneración distinta: cannot_assess grave con las diferencias concretas y la línea que escribe.
    const differs = result.findings.find((f) => f.title === 'scripts/00_generate.R does not reproduce the submitted data/d.csv' && f.claimIds.length === 0)!
    expect(differs).toMatchObject({ verdict: 'cannot_assess', severity: 'major' })
    expect(differs.detail).toContain('score mean 20 vs 2')
    expect(differs.detail).toContain('g=a n 0 vs 2')
    expect(differs.sources[0]).toEqual({ type: 'file', path: 'scripts/00_generate.R', line: 3, quote: 'write.csv(d, "data/d.csv", row.names = FALSE)' })
    expect(differs.sources[1]).toEqual({ type: 'file', path: 'data/d.csv' })
    // ...que también se adjunta a la afirmación sobre cómo se generaron los datos.
    expect(result.findings.find((f) => f.claimIds.includes('C1'))).toMatchObject({ verdict: 'cannot_assess', severity: 'major' })

    // 5) Regeneración idéntica: verified, info.
    expect(result.findings.find((f) => f.title === 'scripts/00_generate.R regenerates data/same.csv exactly')).toMatchObject({ verdict: 'verified', severity: 'info' })
    // 6) Archivo borrado.
    expect(result.findings.find((f) => f.title === 'scripts/00_generate.R deletes the submitted data/gone.csv')).toMatchObject({ verdict: 'cannot_assess' })
    // 7) El análisis que reescribe sus propios datos de entrada también se detecta.
    expect(result.findings.some((f) => f.title === 'scripts/01_analysis.R does not reproduce the submitted data/d.csv')).toBe(true)

    // 8) El número se verifica con la salida del análisis (datos enviados).
    const c2 = result.findings.find((f) => f.claimIds.includes('C2'))!
    expect(c2.verdict).toBe('verified')
    expect(c2.sources[0]).toMatchObject({ type: 'file', path: '_paper007/scripts__01_analysis.R.out.txt', quote: 'Mean score = 2' })
  }, 60_000)
})

const python = await detectPython()

describe.skipIf(!python)('data check sandbox (real Python)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper007-sandbox-py-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('runs Python scripts in the sandbox, attributes output lines and relativizes traceback paths', async () => {
    const files = join(dir, 'files')
    const scripts: Record<string, string> = {
      'data/d.csv': 'score\n1\n2\n3\n',
      // Sobrescribe los datos enviados y escribe una salida nueva.
      'analysis/a_clean.py': 'import csv\nopen("data/d.csv", "w").write("score\\n7\\n")\nopen("results/out.csv", "w").write("k,v\\n1,2\\n")\n',
      // Lee los datos enviados (media 2) y termina con una excepción.
      'analysis/b_model.py': 'rows = open("data/d.csv").read().split()[1:]\nprint("Mean score =", sum(map(int, rows)) / len(rows))\nraise ValueError("boom")\n',
    }
    for (const [path, text] of Object.entries(scripts)) {
      mkdirSync(dirname(join(files, path)), { recursive: true })
      writeFileSync(join(files, path), text)
    }
    mkdirSync(join(files, 'results'), { recursive: true })
    const before = md5(join(files, 'data/d.csv'))
    const ctx = {
      paperId: 'p',
      filesDir: files,
      workDir: join(dir, 'work'),
      pdf: { title: null, totalPages: 1, pages: [] },
      supplements: [],
      claims: [],
      bibliography: [],
      submission: {
        id: 'x',
        paperFile: 'paper.md',
        files: Object.keys(scripts).map((path) => ({
          path,
          kind: path.endsWith('.py') ? 'python-script' : 'csv',
          sizeBytes: scripts[path]!.length,
          ...(path.endsWith('.py') ? { python: { lines: 3, imports: [], dataFiles: [] } } : {}),
        })),
        ignored: [],
      },
      contextDocs: [],
      priorFindings: [],
      signal: new AbortController().signal,
      progress: () => {},
    }
    const result = await runDataCheck(ctx as never)
    const artifacts = result.artifacts as DataArtifacts
    expect(md5(join(files, 'data/d.csv'))).toBe(before)
    expect(artifacts.runs.find((x) => x.script === 'analysis/a_clean.py')!.outputs).toEqual(['results/out.csv'])
    expect(existsSync(join(files, 'results/out.csv'))).toBe(true)
    const model = artifacts.runs.find((x) => x.script === 'analysis/b_model.py')!
    expect(model.status).toBe('error')
    const log = readFileSync(join(files, model.logPath!), 'utf8')
    expect(log).toContain('Mean score = 2.0')
    expect(log).not.toContain(join(dir, 'work'))
    expect(log).toMatch(/File "analysis[\\/]b_model\.py", line 3/)
    const failure = result.findings.find((f) => f.title === 'Script analysis/b_model.py failed')!
    expect(failure.sources[0]).toEqual({ type: 'file', path: 'analysis/b_model.py', line: 3, quote: 'raise ValueError("boom")' })
    expect(result.findings.find((f) => f.title === 'analysis/a_clean.py does not reproduce the submitted data/d.csv')).toMatchObject({
      verdict: 'cannot_assess',
      severity: 'major',
      sources: [{ type: 'file', path: 'analysis/a_clean.py', line: 2 }, { type: 'file', path: 'data/d.csv' }],
    })
  }, 60_000)
})
