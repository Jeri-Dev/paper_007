import { describe, expect, it } from 'vitest'
import { buildManifest, guessMainPaper, isSkippedPath, planReview, PlanError, type FolderEntry } from '../src/cli/review-plan.js'
import { parseManifest } from '../src/services/submission.js'

const entries = (...items: [string, number?][]): FolderEntry[] => items.map(([path, size = 100]) => ({ path, size }))

describe('planReview: one paper', () => {
  it('a folder with the paper at its top level is one paper with every file, nested paths kept', () => {
    const plan = planReview(
      'submission',
      entries(['README.md'], ['analysis/01_analysis.R'], ['data/sleep_trial.csv'], ['paper.pdf', 5000], ['data/raw/extra.xlsx']),
    )
    expect(plan.mode).toBe('single')
    expect(plan.papers).toHaveLength(1)
    const [paper] = plan.papers
    expect(paper!.paperId).toBe('submission')
    expect(paper!.dir).toBe('')
    expect(paper!.paperFile).toBe('paper.pdf')
    expect(paper!.files.map((f) => f.path)).toEqual(['paper.pdf', 'analysis/01_analysis.R', 'data/raw/extra.xlsx', 'data/sleep_trial.csv', 'README.md'])
  })

  it('skips hidden files and folders, node_modules and __MACOSX; lists unsupported types as ignored', () => {
    const plan = planReview(
      'p',
      entries(['paper.md', 900], ['.DS_Store'], ['.git/config'], ['code/.Rhistory'], ['node_modules/x/index.js'], ['__MACOSX/paper.md'], ['fig.png'], ['code/a.py']),
    )
    expect(plan.papers[0]!.files.map((f) => f.path)).toEqual(['paper.md', 'code/a.py'])
    expect(plan.papers[0]!.ignored).toEqual([{ path: 'fig.png', reason: 'unsupported file type (.png)' }])
  })

  it('a README alone at the top is not a paper; a single paper subfolder makes the whole folder one paper', () => {
    const plan = planReview('study', entries(['README.md'], ['manuscript/main.pdf'], ['data/x.csv']))
    expect(plan.mode).toBe('single')
    expect(plan.papers[0]!.paperId).toBe('study')
    expect(plan.papers[0]!.paperFile).toBe('manuscript/main.pdf')
    expect(plan.papers[0]!.files.map((f) => f.path)).toContain('data/x.csv')
  })

  it('fails clearly when there is no paper', () => {
    expect(() => planReview('empty', entries(['README.md'], ['data/x.csv']))).toThrow(PlanError)
    expect(() => planReview('empty', entries(['.hidden.pdf']))).toThrow(/no files/)
  })
})

describe('planReview: collection', () => {
  it('each subfolder holding a paper is one paper; loose files and paper-less folders stay outside', () => {
    const plan = planReview(
      'papers',
      entries(
        ['notes.txt'],
        ['b_study/article.md', 2000],
        ['b_study/data/d.csv'],
        ['a_trial/paper.pdf'],
        ['a_trial/analysis/a.R'],
        ['a_trial/.git/HEAD'],
        ['shared/data.csv'],
      ),
    )
    expect(plan.mode).toBe('collection')
    expect(plan.papers.map((p) => [p.paperId, p.dir, p.paperFile])).toEqual([
      ['a_trial', 'a_trial', 'paper.pdf'],
      ['b_study', 'b_study', 'article.md'],
    ])
    expect(plan.papers[0]!.files.map((f) => f.path)).toEqual(['paper.pdf', 'analysis/a.R'])
    expect(plan.outside).toEqual(['notes.txt', 'shared/data.csv'])
  })

  it('builds the same upload order + manifest as the web client, accepted by parseManifest', () => {
    const plan = planReview('papers', entries(['one/paper.pdf'], ['one/data/x.csv'], ['two/paper.pdf']))
    const { uploads, manifest } = buildManifest(plan, { checks: ['references'], maxClaims: 5 })
    expect(uploads).toEqual([
      { source: 'one/paper.pdf', path: 'paper.pdf' },
      { source: 'one/data/x.csv', path: 'data/x.csv' },
      { source: 'two/paper.pdf', path: 'paper.pdf' },
    ])
    expect(manifest).toEqual({
      checks: ['references'],
      maxClaims: 5,
      papers: [
        { paperId: 'one', paperFile: 'paper.pdf', files: [{ index: 0, path: 'paper.pdf' }, { index: 1, path: 'data/x.csv' }] },
        { paperId: 'two', paperFile: 'paper.pdf', files: [{ index: 2, path: 'paper.pdf' }] },
      ],
    })
    expect(parseManifest(JSON.stringify(manifest), uploads.length)).toEqual(manifest)
    // `checks: []` (--checks none) survives the manifest.
    expect(parseManifest(JSON.stringify(buildManifest(plan, { checks: [] }).manifest), uploads.length).checks).toEqual([])
  })
})

describe('guessMainPaper', () => {
  it('prefers a non-supplementary, shallowest, then largest PDF', () => {
    expect(guessMainPaper(entries(['paper_SI.pdf', 9000], ['refs/cited.pdf', 9000], ['main.pdf', 10], ['other.pdf', 20]))).toBe('other.pdf')
    expect(guessMainPaper(entries(['supplement.pdf', 10], ['appendix.pdf', 20]))).toBe('appendix.pdf')
  })

  it('without PDFs, the largest Markdown that is not README/notes-like', () => {
    expect(guessMainPaper(entries(['README.md', 9000], ['draft.md', 100], ['paper.md', 500]))).toBe('paper.md')
    expect(guessMainPaper(entries(['README.md'], ['data.csv']))).toBeNull()
  })

  it('isSkippedPath', () => {
    expect(isSkippedPath('.git/HEAD')).toBe(true)
    expect(isSkippedPath('data/node_modules/a.js')).toBe(true)
    expect(isSkippedPath('data/x.csv')).toBe(false)
  })
})
