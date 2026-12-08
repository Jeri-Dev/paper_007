import { describe, expect, it } from 'vitest'
import {
  addEmptyPaper,
  addToCollection,
  additionFromInput,
  buildSubmission,
  classifyPath,
  commitPaperName,
  emptyCollection,
  guessMainPaper,
  MAX_TOTAL_SIZE,
  removeFile,
  removePaper,
  renamePaper,
  setActivePaper,
  setMainPaper,
  splitPapers,
  toPaperId,
  validateCollection,
  type Addition,
  type Collection,
  type RawEntry,
} from '@/lib/submission'

const file = (name: string, size = 10) => new File([new Uint8Array(size)], name.split('/').at(-1)!)
const entry = (path: string, size = 10): RawEntry => ({ path, file: file(path, size) })
const loose = (...names: string[]): Addition => ({ type: 'files', entries: names.map((n) => entry(n)) })
const folder = (name: string, ...paths: string[]): Addition => ({ type: 'folder', name, entries: paths.map((p) => entry(p)) })

const add = (c: Collection, a: Addition, target?: string) => addToCollection(c, a, target).collection
const paths = (c: Collection, i = 0) => c.groups[i].files.map((f) => f.path)

describe('classifyPath', () => {
  it('maps extensions to kinds (case-insensitive)', () => {
    expect(classifyPath('paper.PDF').kind).toBe('pdf')
    expect(classifyPath('data/a.csv').kind).toBe('data')
    expect(classifyPath('data/a.tsv').kind).toBe('data')
    expect(classifyPath('data/a.xlsx').kind).toBe('data')
    expect(classifyPath('code/run.R').kind).toBe('r-script')
    expect(classifyPath('code/report.Rmd').kind).toBe('r-script')
    expect(classifyPath('README.md').kind).toBe('context')
    expect(classifyPath('notes.markdown').kind).toBe('context')
    for (const ext of ['rds', 'RData', 'rda', 'xls', 'json', 'txt']) expect(classifyPath(`x.${ext}`).kind).toBe('other-data')
  })

  it('ignores hidden files, macOS metadata and unknown types with a reason', () => {
    expect(classifyPath('.DS_Store')).toEqual({ kind: 'ignored', reason: 'Hidden file' })
    expect(classifyPath('__MACOSX/._paper.pdf')).toEqual({ kind: 'ignored', reason: 'macOS metadata' })
    expect(classifyPath('notes.docx')).toEqual({ kind: 'ignored', reason: 'Unsupported file type (.docx)' })
    expect(classifyPath('Makefile').reason).toBe('File without extension')
  })
})

describe('guessMainPaper', () => {
  it('prefers a PDF that does not look supplementary', () => {
    const files = ['paper_SI.pdf', 'main.pdf', 'appendix.pdf'].map((p) => ({ path: p, file: file(p, p === 'main.pdf' ? 1 : 100), kind: 'pdf' as const }))
    expect(guessMainPaper(files)).toBe('main.pdf')
  })
  it('returns null without PDFs', () => {
    expect(guessMainPaper([{ path: 'a.csv', file: file('a.csv'), kind: 'data' }])).toBeNull()
  })
})

describe('accumulating loose files', () => {
  it('adds files one by one to the same paper instead of replacing the selection', () => {
    let c = emptyCollection()
    c = add(c, loose('paper.pdf'))
    c = add(c, loose('data.csv'))
    c = add(c, loose('analysis.R'))
    expect(c.groups).toHaveLength(1)
    expect(paths(c)).toEqual(['paper.pdf', 'data.csv', 'analysis.R'])
    expect(c.groups[0].paperFile).toBe('paper.pdf')
    expect(c.groups[0].name).toBe('paper')
    expect(c.activeId).toBe(c.groups[0].id)
  })

  it('replaces a file with the same path and marks it as updated', () => {
    let c = add(emptyCollection(), loose('paper.pdf', 'data.csv'))
    const before = c.groups[0].files.find((f) => f.path === 'data.csv')!.file
    const result = addToCollection(c, loose('data.csv'))
    c = result.collection
    expect(paths(c)).toEqual(['paper.pdf', 'data.csv'])
    const after = c.groups[0].files.find((f) => f.path === 'data.csv')!
    expect(after.file).not.toBe(before)
    expect(after.updated).toBe(true)
    expect(result.message).toContain('1 file updated')
  })

  it('adds loose files to the active paper, or to an explicit target', () => {
    let c = add(emptyCollection(), folder('a', 'a.pdf'))
    c = add(c, folder('b', 'b.pdf'))
    expect(c.groups.map((g) => g.name)).toEqual(['a', 'b'])
    c = add(c, loose('extra.csv'))
    expect(paths(c, 1)).toContain('extra.csv')
    c = add(c, loose('other.csv'), c.groups[0].id)
    expect(paths(c, 0)).toContain('other.csv')
    expect(c.activeId).toBe(c.groups[0].id)
    c = setActivePaper(c, c.groups[1].id)
    c = add(c, loose('third.csv'))
    expect(paths(c, 1)).toContain('third.csv')
  })

  it('sorts files by kind and keeps ignored files listed', () => {
    const c = add(emptyCollection(), loose('z.R', 'notes.docx', 'README.md', 'b.csv', 'paper.pdf'))
    expect(paths(c)).toEqual(['paper.pdf', 'b.csv', 'z.R', 'README.md', 'notes.docx'])
    expect(c.groups[0].files.at(-1)!.kind).toBe('ignored')
  })
})

describe('adding folders', () => {
  it('a folder with a PDF becomes one paper named after the folder', () => {
    const c = add(emptyCollection(), folder('soil-study', 'main.pdf', 'supp/paper_SI.pdf', 'data/yield.csv', 'code/run.R'))
    expect(c.groups).toHaveLength(1)
    expect(c.groups[0].name).toBe('soil-study')
    expect(c.groups[0].paperFile).toBe('main.pdf')
  })

  it('a second folder adds a second paper', () => {
    let c = add(emptyCollection(), folder('a', 'a.pdf'))
    c = add(c, folder('b', 'b.pdf', 'b.csv'))
    expect(c.groups.map((g) => g.name)).toEqual(['a', 'b'])
    expect(c.activeId).toBe(c.groups[1].id)
  })

  it('splits a folder whose subfolders each hold a paper', () => {
    const c = add(
      emptyCollection(),
      folder('collection', 'paper-b/b.pdf', 'paper-a/a.pdf', 'paper-a/data/x.csv', 'README.md', 'shared/x.csv', '__MACOSX/paper-a/._a.pdf'),
    )
    expect(c.groups.map((g) => g.name)).toEqual(['paper-a', 'paper-b'])
    expect(paths(c, 0)).toEqual(['a.pdf', 'data/x.csv'])
    expect(c.outside.map((f) => [f.path, f.reason])).toEqual([
      ['collection/README.md', 'Not inside a paper folder'],
      ['collection/shared/x.csv', 'Not inside a paper folder'],
      ['collection/__MACOSX/paper-a/._a.pdf', 'macOS metadata'],
    ])
    expect(c.activeId).toBe(c.groups[1].id)
  })

  it('does not split when the root has a PDF or only one subfolder has one', () => {
    expect(splitPapers([entry('main.pdf'), entry('a/a.pdf'), entry('b/b.pdf')])).toBeNull()
    expect(splitPapers([entry('a/a.pdf'), entry('data/x.csv')])).toBeNull()
  })

  it('fills an empty paper instead of creating a new one', () => {
    let c = addEmptyPaper(emptyCollection())
    const id = c.groups[0].id
    c = add(c, folder('study', 'p.pdf'))
    expect(c.groups).toHaveLength(1)
    expect(c.groups[0].id).toBe(id)
    expect(c.groups[0].name).toBe('study')
  })

  it('fills the only paper when it was built from loose files, replacing same paths', () => {
    let c = add(emptyCollection(), loose('paper.pdf'))
    c = add(c, folder('study', 'paper.pdf', 'data/x.csv'))
    expect(c.groups).toHaveLength(1)
    expect(c.groups[0].name).toBe('study')
    expect(paths(c)).toEqual(['paper.pdf', 'data/x.csv'])
    expect(c.groups[0].files[0].updated).toBe(true)
  })

  it('a folder without PDFs goes into the active paper as a subfolder', () => {
    let c = add(emptyCollection(), folder('a', 'a.pdf'))
    c = add(c, folder('b', 'b.pdf'))
    c = add(c, folder('data', 'x.csv', 'y.xlsx'))
    expect(c.groups).toHaveLength(2)
    expect(paths(c, 1)).toEqual(['b.pdf', 'data/x.csv', 'data/y.xlsx'])
  })

  it('an empty placeholder takes the first paper of a multi-paper folder', () => {
    let c = addEmptyPaper(emptyCollection())
    c = add(c, folder('col', 'x/x.pdf', 'y/y.pdf'))
    expect(c.groups.map((g) => g.name)).toEqual(['x', 'y'])
  })

  it('drops files inside hidden folders', () => {
    const c = add(emptyCollection(), folder('s', 'p.pdf', '.git/config', '.Rproj.user/x', '.DS_Store'))
    expect(paths(c)).toEqual(['p.pdf', '.DS_Store'])
  })
})

describe('editing the collection', () => {
  it('"Add paper" creates an empty active paper and reuses a trailing empty one', () => {
    let c = add(emptyCollection(), loose('a.pdf'))
    c = addEmptyPaper(c)
    expect(c.groups).toHaveLength(2)
    expect(c.activeId).toBe(c.groups[1].id)
    expect(addEmptyPaper(c).groups).toHaveLength(2)
    c = add(c, loose('b.pdf'))
    expect(paths(c, 1)).toEqual(['b.pdf'])
  })

  it('removes files and re-guesses the main PDF', () => {
    let c = add(emptyCollection(), loose('main.pdf', 'other.pdf'))
    expect(c.groups[0].paperFile).toBe('main.pdf')
    c = removeFile(c, c.groups[0].id, 'main.pdf')
    expect(c.groups[0].paperFile).toBe('other.pdf')
  })

  it('keeps an explicit main PDF choice when files are added', () => {
    let c = add(emptyCollection(), loose('main.pdf', 'appendix.pdf'))
    c = setMainPaper(c, c.groups[0].id, 'appendix.pdf')
    c = add(c, loose('big.pdf'))
    expect(c.groups[0].paperFile).toBe('appendix.pdf')
  })

  it('removes papers and moves the active paper', () => {
    let c = add(emptyCollection(), folder('a', 'a.pdf'))
    c = add(c, folder('b', 'b.pdf'))
    c = removePaper(c, c.groups[1].id)
    expect(c.groups.map((g) => g.name)).toEqual(['a'])
    expect(c.activeId).toBe(c.groups[0].id)
    c = removePaper(c, c.groups[0].id)
    expect(c).toEqual({ groups: [], activeId: null, outside: [] })
  })

  it('renames papers; committing sanitizes like the backend and empty goes back to the default', () => {
    let c = add(emptyCollection(), loose('paper.pdf'))
    const id = c.groups[0].id
    c = renamePaper(c, id, ' My paper (v2) ')
    c = commitPaperName(c, id)
    expect(c.groups[0].name).toBe('My_paper_v2_')
    c = add(c, loose('zzz.pdf'))
    expect(c.groups[0].name).toBe('My_paper_v2_')
    c = commitPaperName(renamePaper(c, id, '   '), id)
    expect(c.groups[0].name).toBe('paper')
    expect(toPaperId('a/b c')).toBe('a_b_c')
  })
})

describe('validation', () => {
  it('requires a PDF in every paper', () => {
    let c = add(emptyCollection(), loose('data.csv'))
    expect(validateCollection(c).error).toBe('Paper 1 has no PDF — add the paper itself.')
    c = addEmptyPaper(add(c, loose('p.pdf')))
    const v = validateCollection(c)
    expect(v.papers[c.groups[1].id]).toMatch(/is empty/)
    expect(buildSubmission(c)).toBeNull()
  })

  it('limits the total upload size, not counting ignored files', () => {
    const big: Addition = { type: 'files', entries: [entry('p.pdf', MAX_TOTAL_SIZE), entry('x.docx', 1000)] }
    expect(validateCollection(add(emptyCollection(), big)).error).toBeNull()
    const tooBig = add(add(emptyCollection(), big), loose('extra.csv'))
    expect(validateCollection(tooBig).error).toMatch(/limit is 200 MB/)
  })
})

describe('buildSubmission', () => {
  it('builds the multipart order and manifest with indices and per-paper relative paths', () => {
    let c = add(emptyCollection(), folder('col', 'a/a.pdf', 'a/a_SI.pdf', 'a/data/x.csv', 'a/notes.docx', 'b/b.pdf', 'b/run.R'))
    c = setMainPaper(c, c.groups[0].id, 'a.pdf')
    const s = buildSubmission(c)!
    expect(s.files.map((f) => f.name)).toEqual(['a.pdf', 'a_SI.pdf', 'x.csv', 'b.pdf', 'run.R'])
    expect(s.manifest).toEqual({
      papers: [
        {
          paperId: 'a',
          paperFile: 'a.pdf',
          files: [
            { index: 0, path: 'a.pdf' },
            { index: 1, path: 'a_SI.pdf' },
            { index: 2, path: 'data/x.csv' },
          ],
        },
        {
          paperId: 'b',
          paperFile: 'b.pdf',
          files: [
            { index: 3, path: 'b.pdf' },
            { index: 4, path: 'run.R' },
          ],
        },
      ],
    })
    // The File objects are the uploaded ones, in the same order.
    expect(s.files[2].file).toBe(c.groups[0].files.find((f) => f.path === 'data/x.csv')!.file)
  })
})

describe('additionFromInput', () => {
  const withRelative = (path: string) => {
    const f = file(path)
    Object.defineProperty(f, 'webkitRelativePath', { value: path })
    return f
  }

  it('treats a folder pick as a folder with its root stripped', () => {
    const a = additionFromInput([withRelative('study/p.pdf'), withRelative('study/data/x.csv')])!
    expect(a.type).toBe('folder')
    expect(a.type === 'folder' && a.name).toBe('study')
    expect(a.entries.map((e) => e.path)).toEqual(['p.pdf', 'data/x.csv'])
  })

  it('treats plain picks as loose files', () => {
    const a = additionFromInput([file('p.pdf'), file('x.csv')])!
    expect(a.type).toBe('files')
    expect(additionFromInput([])).toBeNull()
  })
})
