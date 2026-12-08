import { describe, expect, it } from 'vitest'
import {
  claimNumbers,
  contextIdentifiers,
  dataRelatedness,
  findInOutput,
  findInOutputTables,
  findInStats,
  mentionedNames,
  statCandidates,
  valueMatches,
  type OutputLine,
} from '../src/lib/data-match.js'
import { columnsOf, datasetStats, groupStats, parseCsv, parseNumber, summarize, type Table } from '../src/lib/data-stats.js'
import {
  attributeOutput,
  buildWrapper,
  compareVersions,
  findScriptError,
  locateRscript,
  rmdToR,
  runProcess,
  windowsRscriptCandidates,
  type RscriptLookup,
} from '../src/lib/r-runner.js'
import { naturalCompare } from '../src/services/checks/data.js'

function table(csv: string, path = 'data/t.csv'): Table {
  const p = parseCsv(csv, path)
  return { path, header: p.header, rows: p.rows, lines: p.lines, delimiter: p.delimiter }
}

describe('parseCsv', () => {
  it('handles quotes, escaped quotes, embedded newlines, BOM and CRLF', () => {
    const text = '\uFEFFid,name,notes\r\n1,"Smith, J","said ""hi"""\r\n2,Lee,"line one\nline two"\r\n\r\n3,Ng,\r\n'
    const p = parseCsv(text, 'x.csv')
    expect(p.header).toEqual(['id', 'name', 'notes'])
    expect(p.rows).toEqual([
      ['1', 'Smith, J', 'said "hi"'],
      ['2', 'Lee', 'line one\nline two'],
      ['3', 'Ng', ''],
    ])
    // Línea física de cada fila (la 3 empieza en la línea 6 por el salto dentro de comillas y la línea vacía).
    expect(p.lines).toEqual([2, 3, 6])
  })

  it('detects semicolon, tab and pipe delimiters', () => {
    expect(parseCsv('a;b\n1,5;2\n').delimiter).toBe(';')
    expect(parseCsv('a\tb\n1\t2\n', 'x.tsv').delimiter).toBe('\t')
    expect(parseCsv('a|b|c\n1|2|3\n').delimiter).toBe('|')
  })

  it('renames empty and duplicated headers', () => {
    expect(parseCsv('x,,x\n1,2,3\n').header).toEqual(['x', 'V2', 'x.1'])
  })
})

describe('column stats', () => {
  it('parses numbers, missing markers and decimal commas', () => {
    expect(parseNumber('3.5')).toBe(3.5)
    expect(parseNumber(' -1e-3 ')).toBe(-0.001)
    expect(parseNumber('NA')).toBeNull()
    expect(parseNumber('')).toBeNull()
    expect(parseNumber('3,14', true)).toBe(3.14)
    expect(parseNumber('abc')).toBeUndefined()
  })

  it('computes mean, sample sd, median, min, max and missing', () => {
    const s = summarize([2, 4, 4, 4, 5, 5, 7, 9])!
    expect(s.mean).toBe(5)
    expect(s.sd).toBeCloseTo(2.13809, 5)
    expect(s.median).toBe(4.5)
    expect([s.min, s.max]).toEqual([2, 9])

    const stats = datasetStats(table('age,sex\n30,F\n40,M\nNA,F\n50,F\n'))
    expect(stats.rowCount).toBe(4)
    const age = stats.columns[0]!
    expect(age).toMatchObject({ name: 'age', type: 'numeric', count: 3, missing: 1, mean: 40, median: 40, min: 30, max: 50 })
    expect(age.sd).toBeCloseTo(10, 10)
  })

  it('reports level counts and percents for text columns', () => {
    const stats = datasetStats(table('sex\nF\nM\nF\nF\n\n'))
    expect(stats.columns[0]!.type).toBe('text')
    expect(stats.columns[0]!.levels).toEqual([
      { value: 'F', count: 3, percent: 75 },
      { value: 'M', count: 1, percent: 25 },
    ])
  })

  it('treats a column with ≥95% numbers as numeric and omits levels for many distinct values', () => {
    const rows = Array.from({ length: 40 }, (_, i) => `${i}`)
    rows[3] = 'oops'
    const cols = columnsOf(table(`v\n${rows.join('\n')}\n`))
    expect(cols[0]!.type).toBe('numeric')
    const text = datasetStats(table(`id\n${Array.from({ length: 30 }, (_, i) => `p${i}`).join('\n')}\n`))
    expect(text.columns[0]!.levels).toBeUndefined()
  })

  it('computes group-wise stats for low-cardinality columns', () => {
    const t = table('group,age,sex\nA,10,F\nA,20,M\nB,30,F\nB,50,F\n')
    const g = groupStats(t)
    const meanB = g.find((s) => s.by === 'group' && s.level === 'B' && s.column === 'age' && s.stat === 'mean')
    expect(meanB?.result).toBe(40)
    const pctF = g.find((s) => s.by === 'group' && s.level === 'A' && s.column === 'sex' && s.stat === 'level-percent' && s.value === 'F')
    expect(pctF?.result).toBe(50)
  })
})

describe('claim numbers', () => {
  it('skips years, labels, CI levels and small integers unless they are counts', () => {
    const nums = claimNumbers('In 2019, 120 participants (n = 8 sites) had a mean age of 45.3 years (95% CI 40.1–50.2) in Table 2, 3 groups')
    expect(nums.map((n) => n.raw)).toEqual(['120', '8', '45.3', '40.1', '50.2', '3'])
    expect(claimNumbers('COVID-19 affected 2 of them').map((n) => n.raw)).toEqual([])
  })

  it('marks p-value thresholds', () => {
    const [p] = claimNumbers('significant (p < 0.001)')
    expect(p).toMatchObject({ value: 0.001, threshold: true })
    expect(valueMatches(p!, 0.00002)).toBe(true)
    expect(valueMatches(p!, 0.02)).toBe(false)
  })

  it('matches with rounding, sign and coarser output', () => {
    const [n] = claimNumbers('a reduction of 31.2%')
    expect(valueMatches(n!, -0.3118)).toBe(true)
    const [m] = claimNumbers('a mean of 45.28')
    expect(valueMatches(m!, 45.3, 1)).toBe(true)
    expect(valueMatches(m!, 45.3)).toBe(false)
  })
})

describe('R output attribution', () => {
  const script = [
    '# Load data',
    'd <- read.csv("data/trial.csv")',
    '',
    '# Summary',
    'mean(d$age)',
    't.test(age ~ group,',
    '       data = d)',
    'print(mean(d$age))',
    'mean(d$age)',
    'stop("boom")',
  ]
  const log = [
    '',
    '> # Load data',
    '> d <- read.csv("data/trial.csv")',
    '',
    '> # Summary',
    '> mean(d$age)',
    '[1] 45.28',
    '',
    '> t.test(age ~ group,',
    '+        data = d)',
    '',
    '\tWelch Two Sample t-test',
    '',
    'data:  age by group',
    't = -1.2, df = 117.9, p-value = 0.2301',
    '',
    '> print(mean(d$age))',
    '[1] 45.28',
    '',
    '> mean(d$age)',
    '[1] 45.28',
    '',
    '> stop("boom")',
    'Error in eval(ei, envir): boom',
  ].join('\n')

  it('maps every output line to the statement that produced it', () => {
    const a = attributeOutput(log, script)
    const at = (text: string, nth = 0) => a.filter((l) => l.text === text)[nth]!
    expect(at('[1] 45.28', 0).scriptLine).toBe(5)
    expect(at('t = -1.2, df = 117.9, p-value = 0.2301').scriptLine).toBe(6)
    expect(at('+        data = d)').scriptLine).toBe(7)
    expect(at('[1] 45.28', 1).scriptLine).toBe(8)
    expect(at('[1] 45.28', 2).scriptLine).toBe(9)
    expect(at('[1] 45.28', 2).line).toBe(21)
    const error = findScriptError(a)
    expect(error).toEqual({ logLine: 24, message: 'Error in eval(ei, envir): boom', scriptLine: 10 })
  })

  it('reads the line of syntax errors from the parse message', () => {
    const a = attributeOutput("Error in source('C:/x/model.R', echo = TRUE): C:/x/model.R:12:5: unexpected symbol\n11: x <- 1\n12: y z\n", [])
    expect(findScriptError(a)?.scriptLine).toBe(12)
  })

  it('finds claim numbers in attributed output lines', () => {
    const a = attributeOutput(log, script)
    const lines: OutputLine[] = a
      .filter((l) => l.kind === 'output' && l.text.trim())
      .map((l) => ({ logPath: '_paper007/m.R.out.txt', line: l.line, text: l.text, script: 'm.R', scriptLine: l.scriptLine, scriptCode: l.scriptLine ? script[l.scriptLine - 1]! : null }))
    const [n] = claimNumbers('mean age was 45.3 years')
    const e = findInOutput(n!, lines)!
    expect(e.source).toEqual({ type: 'file', path: '_paper007/m.R.out.txt', line: 7, quote: '[1] 45.28' })
    expect(e.script).toEqual({ path: 'm.R', line: 5, code: 'mean(d$age)' })
    const [p] = claimNumbers('the difference was not significant (p = 0.23)')
    expect(findInOutput(p!, lines)?.source).toMatchObject({ line: 15 })
    // "[1]" no es un número de la salida.
    expect(findInOutput(claimNumbers('n = 1 participants')[0]!, lines)).toBeNull()
  })

  it('wraps scripts with echo, warnings and an error handler', () => {
    const w = buildWrapper('C:\\data\\it\'s\\model.R', 'C:\\lib')
    expect(w).toContain("source('C:/data/it\\'s/model.R', echo = TRUE, max.deparse.length = Inf, keep.source = TRUE)")
    expect(w).toContain('options(warn = 1')
    expect(w).toContain("sink(stdout(), type = 'message')")
  })

  it('keeps R Markdown chunk lines in place', () => {
    const rmd = ['---', 'title: x', '---', '', '```{r setup}', 'x <- 1', '```', 'Text', '```{r, eval=FALSE}', 'skip()', '```', '```{r}', 'mean(x)', '```'].join('\n')
    const { code, chunks } = rmdToR(rmd)
    const lines = code.split('\n')
    expect(chunks).toBe(2)
    expect(lines).toHaveLength(14)
    expect(lines[5]).toBe('x <- 1')
    expect(lines[9]).toBe('')
    expect(lines[12]).toBe('mean(x)')
  })
})

describe('matching against data', () => {
  const csv = 'id,group,age,sex\n' + Array.from({ length: 10 }, (_, i) => `${i + 1},${i < 4 ? 'control' : 'treatment'},${20 + i * 3},${i % 2 ? 'F' : 'M'}`).join('\n') + '\n'
  const t = table(csv, 'data/trial.csv')

  it('finds row counts, group means and level percents', () => {
    const cands = statCandidates(t)
    const [rows] = claimNumbers('We enrolled 10 participants')
    expect(findInStats(rows!, cands)?.label).toContain('number of rows')
    // treatment: ages 32..47 → mean 39.5
    const [mean] = claimNumbers('treated participants had a mean age of 39.5 years')
    const e = findInStats(mean!, cands, ['age'])!
    expect(e.source).toEqual({ type: 'file', path: 'data/trial.csv', column: 'age' })
    expect(e.label).toContain('"group" = "treatment"')
    const [pct] = claimNumbers('50% were female')
    expect(findInStats(pct!, cands)?.label).toMatch(/percent of "sex" = "(F|M)"/)
  })

  it('quotes the CSV line of R output tables', () => {
    const csvText = 'term,estimate,p.value\n(Intercept),12.40,0.0001\ngrouptreatment,-3.21,0.0042\n'
    const out = table(csvText, 'results/summary.csv')
    const [n] = claimNumbers('treatment lowered the outcome by 3.21 points')
    const e = findInOutputTables(n!, [{ table: out, rawLines: csvText.split('\n') }])!
    expect(e.source).toEqual({ type: 'file', path: 'results/summary.csv', column: 'estimate', line: 3, quote: 'grouptreatment,-3.21,0.0042' })
  })

  it('decides which claims are about the data', () => {
    const ids = contextIdentifiers([{ text: '| Variable | Description |\n|---|---|\n| age_years | Age |\n- `bmi`: body mass index\n' }])
    expect(ids).toEqual(expect.arrayContaining(['age_years', 'bmi']))
    expect(mentionedNames('Mean age years was 45', ['age_years', 'id'])).toEqual(['age_years'])
    expect(dataRelatedness({ section: 'Results', type: 'result' }, true, [])).toBe('yes')
    expect(dataRelatedness({ section: 'Introduction', type: 'background', citedReferences: ['B1'] }, true, [])).toBe('no')
    expect(dataRelatedness({ section: null, type: 'result' }, true, [])).toBe('unsure')
  })
})

describe('runProcess', () => {
  it('captures output and exit code', async () => {
    const r = await runProcess(process.execPath, ['-e', 'console.log("out"); console.error("err"); process.exit(3)'], { timeoutMs: 20_000 })
    expect(r).toMatchObject({ exitCode: 3, timedOut: false })
    expect(r.stdout.trim()).toBe('out')
    expect(r.stderr.trim()).toBe('err')
  })

  it('kills the whole process tree on timeout', async () => {
    // El hijo lanza un nieto que escribe su PID y se queda vivo.
    const code = `const { spawn } = require('child_process'); const c = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); console.log(c.pid); setInterval(() => {}, 1000)`
    const r = await runProcess(process.execPath, ['-e', code], { timeoutMs: 1_500 })
    expect(r.timedOut).toBe(true)
    const grandchild = Number(r.stdout.trim())
    expect(grandchild).toBeGreaterThan(0)
    await new Promise((res) => setTimeout(res, 1_000))
    const alive = (() => {
      try {
        process.kill(grandchild, 0)
        return true
      } catch {
        return false
      }
    })()
    expect(alive).toBe(false)
  }, 15_000)

  it('reports spawn errors without throwing', async () => {
    const r = await runProcess('definitely-not-a-real-binary-xyz', [], { timeoutMs: 5_000 })
    expect(r.spawnError).toBeTruthy()
    expect(r.exitCode).toBeNull()
  })
})

describe('Rscript detection', () => {
  const base = (over: Partial<RscriptLookup>): RscriptLookup => ({
    platform: 'win32',
    rscriptPath: '',
    probe: async () => false,
    listDir: async () => [],
    exists: () => false,
    windowsRoots: ['C:\\Program Files\\R'],
    ...over,
  })

  it('compares versions numerically and sorts natural paths', () => {
    expect(compareVersions('4.10.1', '4.9.3')).toBeGreaterThan(0)
    expect(['10_plots.R', '2_model.R', '01_clean.R'].sort(naturalCompare)).toEqual(['01_clean.R', '2_model.R', '10_plots.R'])
  })

  it('picks the newest Program Files install that has Rscript.exe', async () => {
    const lookup = base({
      listDir: async () => ['R-4.2.3', 'R-4.10.0', 'R-3.6.1', 'Rtools'],
      exists: (p) => p.includes('R-4.2.3\\bin\\Rscript.exe') || p.includes('R-3.6.1\\bin\\x64\\Rscript.exe'),
    })
    expect(await windowsRscriptCandidates(lookup)).toEqual(['C:\\Program Files\\R\\R-4.2.3\\bin\\Rscript.exe', 'C:\\Program Files\\R\\R-3.6.1\\bin\\x64\\Rscript.exe'])
    const info = await locateRscript({ ...lookup, probe: async (p) => (p === 'Rscript' ? false : '4.2.3') })
    expect(info).toEqual({ path: 'C:\\Program Files\\R\\R-4.2.3\\bin\\Rscript.exe', version: '4.2.3' })
  })

  it('prefers RSCRIPT_PATH, then PATH, and returns null when nothing runs', async () => {
    expect(await locateRscript(base({ rscriptPath: 'D:\\R\\Rscript.exe', probe: async () => '4.4.0' }))).toEqual({ path: 'D:\\R\\Rscript.exe', version: '4.4.0' })
    expect(await locateRscript(base({ probe: async (p) => (p === 'Rscript' ? '4.3.1' : false) }))).toEqual({ path: 'Rscript', version: '4.3.1' })
    // Carpeta de R sin bin (restos de una desinstalación): no hay R.
    expect(await locateRscript(base({ listDir: async () => ['R-4.2.3'] }))).toBeNull()
  })
})

describe('stat preferences', () => {
  it('skips design durations and prefers the stat named in the text', async () => {
    const { statHint } = await import('../src/lib/data-match.js')
    expect(claimNumbers('scores at 12 weeks were 30.1').map((n) => n.raw)).toEqual(['30.1'])
    expect(claimNumbers('mean follow-up was 14 months').map((n) => n.raw)).toEqual(['14'])
    const text = 'mean age 45.9 years (SD 9.7), 53% female, n = 60'
    const nums = claimNumbers(text)
    expect(nums.map((n) => statHint(text, n))).toEqual([['mean'], ['sd'], ['percent'], ['rows', 'count']])
  })

  it('does not match decimals against counts', () => {
    const t = table('g,x\nA,1\nA,2\nB,3\n' + 'B,4\n'.repeat(22))
    const [n] = claimNumbers('the value was 23.0')
    // 23 filas con g = B, pero "23.0" no es un recuento.
    expect(findInStats(n!, statCandidates(t))).toBeNull()
  })
})
