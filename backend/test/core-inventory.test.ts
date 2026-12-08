import { describe, expect, it } from 'vitest'
import { classifyPath, inspectMarkdown, inspectRScript, inspectXlsx } from '../src/lib/inventory.js'
import { makeXlsx } from './core-helpers.js'

describe('classifyPath', () => {
  it('recognizes every accepted kind, case-insensitively', () => {
    expect(classifyPath('paper/Main.PDF')).toEqual({ kind: 'pdf' })
    expect(classifyPath('data/a.TSV')).toEqual({ kind: 'csv' })
    expect(classifyPath('data/a.xlsx')).toEqual({ kind: 'xlsx' })
    expect(classifyPath('code/x.Rmd')).toEqual({ kind: 'r-script' })
    expect(classifyPath('README.md')).toEqual({ kind: 'markdown' })
    expect(classifyPath('notes.markdown')).toEqual({ kind: 'markdown' })
    for (const ext of ['rds', 'RData', 'rda', 'xls', 'json', 'txt']) expect(classifyPath(`data/x.${ext}`)).toEqual({ kind: 'data-other' })
  })

  it('ignores hidden files, macOS metadata and unknown types with English reasons', () => {
    expect(classifyPath('.DS_Store')).toEqual({ ignored: 'hidden file' })
    expect(classifyPath('__MACOSX/._main.pdf')).toEqual({ ignored: 'macOS metadata (__MACOSX)' })
    expect(classifyPath('notes.docx')).toEqual({ ignored: 'unsupported file type (.docx)' })
    expect(classifyPath('Makefile')).toEqual({ ignored: 'file without extension' })
  })
})

describe('inspectXlsx', () => {
  it('lists every sheet with its header columns and data row count', async () => {
    const bytes = makeXlsx([
      { name: 'Sheet1', rows: [['id', 'age', 'group'], [1, 34, 'a'], [2, 41, 'b'], [3, 29, 'a']] },
      { name: 'Notes', rows: [[null, null], ['site', 'ph', null], ['A', 6.5], ['B', 7.1]] },
      { name: 'Empty', rows: [] },
    ])
    const info = await inspectXlsx(bytes)
    expect(info.sheets).toEqual([
      { name: 'Sheet1', columns: ['id', 'age', 'group'], rowCount: 3 },
      { name: 'Notes', columns: ['site', 'ph'], rowCount: 2 },
      { name: 'Empty', columns: [], rowCount: 0 },
    ])
  })

  it('throws on a file that is not a spreadsheet', async () => {
    await expect(inspectXlsx(new TextEncoder().encode('not a zip'))).rejects.toThrow()
  })
})

describe('inspectMarkdown', () => {
  it('counts lines and lists ATX and setext headings outside code fences', () => {
    const md = [
      '# Data and code',
      '',
      'Intro text.',
      '## Data ##',
      '```r',
      '# not a heading',
      '```',
      'Analysis',
      '--------',
      '- item',
      '### Results',
      '',
    ].join('\n')
    expect(inspectMarkdown(md)).toEqual({ lines: 11, headings: ['Data and code', 'Data', 'Analysis', 'Results'] })
  })
})

describe('inspectRScript', () => {
  const submitted = ['analysis/model.R', 'data/trial.csv', 'data/sites.xlsx', 'data/extra.rds']

  it('detects read calls whose arguments span several lines', () => {
    const script = [
      'library(readxl)',
      'trial <- read.csv(',
      '  "data/trial.csv",',
      '  sep = ";"',
      ')',
      'sites <- readxl::read_excel(',
      '  here::here("data",',
      '             "sites.xlsx"),',
      '  sheet = 1)',
      'extra <- readRDS(file.path("data",',
      '                           "extra.rds"))',
      'missing <- read.csv(',
      "  'data/missing.csv'",
      ')',
    ].join('\n')
    const info = inspectRScript(script, 'analysis/model.R', submitted)
    expect(info.dataFiles).toEqual([
      { path: 'data/trial.csv', line: 2, found: true },
      { path: 'data/sites.xlsx', line: 6, found: true },
      { path: 'data/extra.rds', line: 10, found: true },
      { path: 'data/missing.csv', line: 12, found: false },
    ])
    expect(info.libraries).toEqual(['here', 'readxl'])
  })

  it('ignores multi-line write calls and comments, keeps path assignments', () => {
    const script = [
      'input <- "data/trial.csv" # main data',
      '# df <- read.csv("data/commented.csv")',
      'write.csv(',
      '  df,',
      '  "out/result.csv"',
      ')',
      'ggsave(file.path("out",',
      '  "plot.csv"))',
    ].join('\n')
    const info = inspectRScript(script, 'analysis/model.R', submitted)
    expect(info.dataFiles).toEqual([{ path: 'data/trial.csv', line: 1, found: true }])
    expect(info.lines).toBe(8)
  })

  it('marks found only for files that were stored in the submission', () => {
    const info = inspectRScript('d <- read.csv("trial.csv")\nx <- read.csv("../other/trial2.csv")', 'analysis/model.R', submitted)
    expect(info.dataFiles.map((f) => [f.path, f.found])).toEqual([
      ['trial.csv', true],
      ['../other/trial2.csv', false],
    ])
  })
})
