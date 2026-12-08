import { describe, expect, it } from 'vitest'
import { groupUploads, parseManifest, sanitizeId, SubmissionError, uniquePaperIds, type UploadedFile } from '../src/services/submission.js'

const upload = (name: string, path = name): UploadedFile => ({ file: new File(['x'], name), path })

describe('parseManifest', () => {
  it('accepts a valid manifest and trims optional fields', () => {
    const manifest = parseManifest(
      JSON.stringify({
        papers: [
          { paperId: ' P1 ', paperFile: 'paper/main.pdf', files: [{ index: 0, path: 'paper/main.pdf' }, { index: 1, path: 'data/a.csv' }] },
          { files: [{ index: 2, path: 'b.pdf' }] },
        ],
      }),
      3,
    )
    expect(manifest.papers[0]).toEqual({
      paperId: 'P1',
      paperFile: 'paper/main.pdf',
      files: [{ index: 0, path: 'paper/main.pdf' }, { index: 1, path: 'data/a.csv' }],
    })
    expect(manifest.papers[1]).toEqual({ files: [{ index: 2, path: 'b.pdf' }] })
  })

  it('rejects invalid JSON, wrong shapes and out-of-range indices with 400', () => {
    const cases = ['{not json', '{"papers": []}', '{"papers": [{"files": []}]}', '{"papers": [{"files": [{"index": -1, "path": "a"}]}]}', '{"papers": [{"files": [{"index": 5, "path": "a"}]}]}']
    for (const raw of cases) {
      let error: unknown
      try {
        parseManifest(raw, 2)
      } catch (e) {
        error = e
      }
      expect(error, raw).toBeInstanceOf(SubmissionError)
      expect((error as SubmissionError).status).toBe(400)
    }
    expect(() => parseManifest('{"papers": [{"files": [{"index": 2, "path": "a"}]}]}', 2)).toThrow(/only 2 file/)
  })
})

describe('groupUploads', () => {
  const uploads = [upload('main.pdf'), upload('trial.csv'), upload('other.pdf'), upload('stray.txt')]

  it('groups files into papers by index, using the manifest paths', () => {
    const groups = groupUploads(
      uploads,
      {
        papers: [
          { paperId: 'A', files: [{ index: 0, path: 'paper/main.pdf' }, { index: 1, path: 'data/trial.csv' }] },
          { paperFile: 'other.pdf', files: [{ index: 2, path: '' }] },
        ],
      },
    )
    expect(groups).toHaveLength(2)
    expect(groups[0]!.paperId).toBe('A')
    expect(groups[0]!.files.map((f) => f.path)).toEqual(['paper/main.pdf', 'data/trial.csv'])
    expect(groups[0]!.files[0]!.file).toBe(uploads[0]!.file)
    expect(groups[1]!.paperFile).toBe('other.pdf')
    // Sin ruta en el manifiesto se usa la del envío.
    expect(groups[1]!.files.map((f) => f.path)).toEqual(['other.pdf'])
    // Lo que no se asigna a ningún artículo se lista (como ignorado) en el primero.
    expect(groups[0]!.unassigned).toEqual(['stray.txt'])
    expect(groups[1]!.unassigned).toBeUndefined()
  })

  it('falls back to a single paper with paperId/paperFile when there is no manifest', () => {
    const groups = groupUploads(uploads, null, { paperId: 'X', paperFile: 'main.pdf' })
    expect(groups).toEqual([{ paperId: 'X', paperFile: 'main.pdf', files: uploads }])
  })
})

describe('paper ids', () => {
  it('sanitizes ids and never allows dot-only or traversal names', () => {
    expect(sanitizeId('My Paper (2024).v2')).toBe('My_Paper_2024_.v2')
    expect(sanitizeId('..')).toBe('paper')
    expect(sanitizeId('../../etc')).toBe('etc')
    expect(sanitizeId('   ')).toBe('paper')
    expect(sanitizeId('a/b\\c')).toBe('a_b_c')
  })

  it('makes ids unique within a review with -2, -3 suffixes (case-insensitive)', () => {
    expect(uniquePaperIds(['main', 'main', 'Main', 'other', 'main'])).toEqual(['main', 'main-2', 'Main-3', 'other', 'main-4'])
    expect(uniquePaperIds(['paper', '', '..'])).toEqual(['paper', 'paper-2', 'paper-3'])
  })
})
