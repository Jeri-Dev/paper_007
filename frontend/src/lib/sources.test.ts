import { describe, expect, it } from 'vitest'
import { fileUrl, safeHttpUrl } from '@/lib/api'
import { claimLocationLabel, fileSourceLabel, pageLabel, paperSourceLabel, paperSourceTitle } from '@/lib/sources'

describe('source labels', () => {
  it('formats paper locations', () => {
    expect(paperSourceLabel({ type: 'paper', page: 8, section: '6 Results', table: '2' })).toBe('p. 8 · § 6 Results · Table 2')
    expect(paperSourceLabel({ type: 'paper', page: 3, figure: 'Fig. 4' })).toBe('p. 3 · Fig. 4')
    expect(paperSourceLabel({ type: 'paper', page: 1, section: null })).toBe('p. 1')
  })

  it('formats Markdown paper locations by line, never by page', () => {
    expect(paperSourceLabel({ type: 'paper', page: 4, line: 120, section: 'Results' }, 'markdown')).toBe('line 120 · § Results')
    expect(paperSourceLabel({ type: 'paper', page: 4, line: 7, table: '2' }, 'markdown')).toBe('line 7 · Table 2')
    // Without a line, the section is enough; the internal part number is the last resort.
    expect(paperSourceLabel({ type: 'paper', page: 4, section: 'Methods' }, 'markdown')).toBe('§ Methods')
    expect(paperSourceLabel({ type: 'paper', page: 4 }, 'markdown')).toBe('part 4')
    // A PDF ignores the line.
    expect(paperSourceLabel({ type: 'paper', page: 2, line: 9 })).toBe('p. 2')
  })

  it('formats claim locations and link titles', () => {
    expect(claimLocationLabel({ page: 4, line: 88, section: '3 Methods' }, 'markdown')).toBe('line 88 · § 3 Methods')
    expect(claimLocationLabel({ page: 4, section: '3 Methods' })).toBe('p. 4 · § 3 Methods')
    expect(paperSourceTitle({ page: 4, line: 88 }, 'markdown')).toBe('Open the paper (line 88)')
    expect(paperSourceTitle({ page: 4 })).toBe('Open the paper at page 4')
    expect(pageLabel(3)).toBe('p. 3')
    expect(pageLabel(3, 'markdown')).toBe('part 3')
  })

  it('formats file locations with line, sheet and column', () => {
    expect(fileSourceLabel({ type: 'file', path: 'code/run.R', line: 42 })).toBe('code/run.R:42')
    expect(fileSourceLabel({ type: 'file', path: 'code/fit.py', line: 7 })).toBe('code/fit.py:7')
    expect(fileSourceLabel({ type: 'file', path: 'data/x.xlsx', sheet: 'Plot', column: 'yield' })).toBe('data/x.xlsx · sheet Plot · column yield')
  })
})

describe('urls', () => {
  it('builds file URLs with encoded segments and a page anchor', () => {
    expect(fileUrl('rv-1', 'soil study', 'supp/paper SI.pdf', 3)).toBe('/api/reviews/rv-1/papers/soil%20study/files/supp/paper%20SI.pdf#page=3')
    expect(fileUrl('rv-1', 'p', 'code/run.R')).toBe('/api/reviews/rv-1/papers/p/files/code/run.R')
    expect(fileUrl('rv-1', 'p', 'paper.md')).toBe('/api/reviews/rv-1/papers/p/files/paper.md')
  })

  it('only accepts http(s) URLs', () => {
    expect(safeHttpUrl('https://doi.org/10.1/x')).toBe('https://doi.org/10.1/x')
    expect(safeHttpUrl(' http://example.com ')).toBe('http://example.com/')
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(safeHttpUrl('ftp://x')).toBeNull()
    expect(safeHttpUrl(null)).toBeNull()
  })
})
