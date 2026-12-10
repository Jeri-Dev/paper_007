import { resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contentTypeFor, isSafeId, resolveRequestedFile } from '../src/services/reviews/store.js'

const root = resolve('/tmp/review/papers/P1/files')

describe('resolveRequestedFile', () => {
  it('resolves normal and percent-encoded paths inside the files folder', () => {
    expect(resolveRequestedFile(root, 'analysis/model.R')).toBe(resolve(root, 'analysis', 'model.R'))
    expect(resolveRequestedFile(root, 'data/my%20data%20(2).csv')).toBe(resolve(root, 'data', 'my data (2).csv'))
    expect(resolveRequestedFile(root, 'paper/main.pdf')!.startsWith(root + sep)).toBe(true)
  })

  it('rejects traversal, absolute paths, drive letters, backslashes and malformed encodings', () => {
    const attacks = [
      '../review.json',
      'data/../../review.json',
      '%2e%2e/review.json',
      '..%2f..%2freview.json',
      '..%5c..%5creview.json',
      'data%5c..%5c..%5creview.json',
      '/etc/passwd',
      '%2Fetc%2Fpasswd',
      'C:%5CWindows%5Cwin.ini',
      'C:/Windows/win.ini',
      'data//trial.csv',
      './trial.csv',
      'data/%00.csv',
      'bad%E0%A4%A.csv',
      '',
    ]
    for (const path of attacks) expect(resolveRequestedFile(root, path), path).toBeNull()
  })
})

describe('isSafeId', () => {
  it('accepts review/paper ids and rejects anything that could escape a folder', () => {
    expect(isSafeId('rv-20261208-143012-ab12')).toBe(true)
    expect(isSafeId('P1.v2_final')).toBe(true)
    for (const bad of ['', '.', '..', '.hidden', 'a/b', 'a\\b', 'a..b', 'C:x', undefined]) expect(isSafeId(bad), String(bad)).toBe(false)
  })
})

describe('contentTypeFor', () => {
  it('serves code, data and notes as UTF-8 text and binaries with their type', () => {
    for (const p of ['a.R', 'b.Rmd', 'c.md', 'd.csv', 'e.tsv', 'f.txt', 'g.json', 'h.py', '_paper007/model.R.out.log']) expect(contentTypeFor(p)).toBe('text/plain; charset=utf-8')
    expect(contentTypeFor('paper.PDF')).toBe('application/pdf')
    expect(contentTypeFor('data.xlsx')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(contentTypeFor('data.rds')).toBe('application/octet-stream')
  })
})

import { inferTitle } from '../src/lib/pdf.js'

describe('inferTitle', () => {
  const item = (str: string, y: number, fontSize: number) => ({ str, x: 100, y, fontSize, dir: 'ltr' })
  it('takes the biggest-font block at the top of the page', () => {
    const items = [item('Attention Is', 700, 17), item('All You Need', 680, 17), item('Abstract', 600, 12), item('Body text here', 500, 10), item('more body', 300, 10), item('arXiv:1706.03762v7', 400, 20)]
    expect(inferTitle(items)).toBe('Attention Is All You Need')
  })
  it('returns null when no font stands out', () => {
    expect(inferTitle([item('1 Introduction', 700, 10), item('Body text', 600, 10)])).toBeNull()
  })
})
