import { describe, expect, it } from 'vitest'
import { fileUrl, safeHttpUrl } from '@/lib/api'
import { fileSourceLabel, paperSourceLabel } from '@/lib/sources'

describe('source labels', () => {
  it('formats paper locations', () => {
    expect(paperSourceLabel({ type: 'paper', page: 8, section: '6 Results', table: '2' })).toBe('p. 8 · § 6 Results · Table 2')
    expect(paperSourceLabel({ type: 'paper', page: 3, figure: 'Fig. 4' })).toBe('p. 3 · Fig. 4')
    expect(paperSourceLabel({ type: 'paper', page: 1, section: null })).toBe('p. 1')
  })

  it('formats file locations with line, sheet and column', () => {
    expect(fileSourceLabel({ type: 'file', path: 'code/run.R', line: 42 })).toBe('code/run.R:42')
    expect(fileSourceLabel({ type: 'file', path: 'data/x.xlsx', sheet: 'Plot', column: 'yield' })).toBe('data/x.xlsx · sheet Plot · column yield')
  })
})

describe('urls', () => {
  it('builds file URLs with encoded segments and a page anchor', () => {
    expect(fileUrl('rv-1', 'soil study', 'supp/paper SI.pdf', 3)).toBe('/api/reviews/rv-1/papers/soil%20study/files/supp/paper%20SI.pdf#page=3')
    expect(fileUrl('rv-1', 'p', 'code/run.R')).toBe('/api/reviews/rv-1/papers/p/files/code/run.R')
  })

  it('only accepts http(s) URLs', () => {
    expect(safeHttpUrl('https://doi.org/10.1/x')).toBe('https://doi.org/10.1/x')
    expect(safeHttpUrl(' http://example.com ')).toBe('http://example.com/')
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(safeHttpUrl('ftp://x')).toBeNull()
    expect(safeHttpUrl(null)).toBeNull()
  })
})
