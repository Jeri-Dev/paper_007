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

// --- CONTRACT v2.3: selección de verificaciones ---

import { initialStages, v4Checks } from '../src/services/reviews/manager.js'
import { ALL_CHECKS, isContextMarkdownName, parseChecksField, selectMainPaper, type Accepted } from '../src/services/submission.js'

describe('check selection', () => {
  it('reads manifest.checks: validated, deduplicated, in registry order; default all', () => {
    const files = [{ index: 0, path: 'a.pdf' }]
    expect(parseManifest(JSON.stringify({ checks: ['web', 'internal', 'internal'], papers: [{ files }] }), 1).checks).toEqual(['internal', 'web'])
    expect(parseManifest(JSON.stringify({ papers: [{ files }] }), 1).checks).toBeUndefined()
    expect(parseManifest(JSON.stringify({ checks: [], papers: [{ files }] }), 1).checks).toEqual([])
    expect(() => parseManifest(JSON.stringify({ checks: ['internal', 'magic'], papers: [{ files }] }), 1)).toThrow(/unknown check "magic"/)
    expect(() => parseManifest(JSON.stringify({ checks: 'internal', papers: [{ files }] }), 1)).toThrow(SubmissionError)
    expect(ALL_CHECKS).toEqual(['internal', 'references', 'data', 'web'])
  })

  it('reads the "checks" field without a manifest (JSON array, comma list or repeated field)', () => {
    expect(parseChecksField(undefined)).toBeNull()
    expect(parseChecksField('["references","internal"]')).toEqual(['internal', 'references'])
    expect(parseChecksField('data, web')).toEqual(['data', 'web'])
    expect(parseChecksField(['web', 'data'])).toEqual(['data', 'web'])
    expect(() => parseChecksField('[not json')).toThrow(/not valid JSON/)
    expect(() => parseChecksField('["internal", 3]')).toThrow(SubmissionError)
    expect(() => parseChecksField('internal,nope')).toThrow(/unknown check "nope"/)
  })

  it('v4: only references and data are selectable; unselected ones are skipped from the start', () => {
    const stages = initialStages(['internal', 'references'])
    expect(Object.keys(stages)).toEqual(['extract', 'claims', 'evidence', 'data', 'paper', 'references', 'dossier'])
    expect(stages.extract).toEqual({ status: 'pending' })
    expect(stages.paper).toEqual({ status: 'pending' })
    expect(stages.references).toEqual({ status: 'pending' })
    expect(stages.data).toEqual({ status: 'skipped', message: 'Not selected for this review' })
    expect(stages.dossier).toEqual({ status: 'pending' })
    expect(Object.values(initialStages()).every((s) => s.status === 'pending')).toBe(true)
    expect(v4Checks(undefined)).toEqual(['references', 'data'])
    expect(v4Checks(['internal', 'web', 'data'])).toEqual(['data'])
    expect(v4Checks(ALL_CHECKS)).toEqual(['references', 'data'])
  })
})

// --- CONTRACT v2.4: artículo en Markdown ---

const md = (path: string, text: string): Accepted => ({ path, kind: 'markdown', bytes: new TextEncoder().encode(text) })

/** PDF mínimo de una página con texto (offsets de xref correctos). */
function tinyPdf(text: string): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${`BT /F1 12 Tf 20 100 Td (${text}) Tj ET`.length} >>\nstream\nBT /F1 12 Tf 20 100 Td (${text}) Tj ET\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}
const pdf = (path: string): Accepted => ({ path, kind: 'pdf', bytes: tinyPdf('A small test paper') })

const PAPER_MD = '# A Markdown paper\n\n## Results\n\nThe treatment increased yield by 12.4% in the mulched plots compared with the bare plots.\n'

describe('main paper selection (PDF or Markdown)', () => {
  it('without a PDF, takes the largest Markdown that is not README/notes-like', async () => {
    const warnings: string[] = []
    const chosen = await selectMainPaper([md('README.md', `# Readme\n\n${'x '.repeat(500)}`), md('paper/study.md', PAPER_MD), md('notes.md', 'n')], undefined, warnings, 'Paper 1')
    expect(chosen.main.path).toBe('paper/study.md')
    expect(chosen.paperFormat).toBe('markdown')
    expect(chosen.pdf.title).toBe('A Markdown paper')
    expect(chosen.pdf.pages[0]!.startLine).toBe(1)
    expect(warnings).toEqual([])
  })

  it('with a PDF, the PDF is the paper unless paperFile points to a Markdown file', async () => {
    const files = [pdf('paper.pdf'), md('paper.md', PAPER_MD)]
    const byDefault = await selectMainPaper(files, undefined, [], 'Paper 1')
    expect([byDefault.main.path, byDefault.paperFormat]).toEqual(['paper.pdf', 'pdf'])
    const chosen = await selectMainPaper(files, 'paper.md', [], 'Paper 1')
    expect([chosen.main.path, chosen.paperFormat]).toEqual(['paper.md', 'markdown'])
  })

  it('paperFile can point to a README-like Markdown; otherwise those are only context', async () => {
    const chosen = await selectMainPaper([md('README.md', PAPER_MD)], 'README.md', [], 'Paper 1')
    expect(chosen.main.path).toBe('README.md')
    await expect(selectMainPaper([md('README.md', PAPER_MD), md('CHANGELOG.md', 'x')], undefined, [], 'Paper 1')).rejects.toThrow(
      /does not contain any valid PDF or Markdown paper.*set paperFile/,
    )
    await expect(selectMainPaper([], undefined, [], 'Paper 1')).rejects.toMatchObject({ status: 400 })
    await expect(selectMainPaper([md('empty.md', '   \n\n')], undefined, [], 'Paper 1')).rejects.toMatchObject({ status: 422 })
  })

  it('recognizes context Markdown names', () => {
    for (const name of ['README.md', 'docs/readme.markdown', 'Read_Me.md', 'notes.md', 'notes_v2.md', 'lab_notes.md', 'CHANGELOG.md', 'LICENSE.md', 'data-README.md', 'AUTHORS.md', 'CITATION.md', 'INSTALL.md', 'usage.md', 'codebook.md', 'CODE_OF_CONDUCT.md', 'HISTORY.md', 'NEWS.md', 'TODO.md', 'CONTRIBUTING.md']) expect(isContextMarkdownName(name), name).toBe(true)
    for (const name of ['paper.md', 'manuscript.md', 'study_2024.md', 'denotes.md']) expect(isContextMarkdownName(name), name).toBe(false)
  })
})

describe('empty check selection', () => {
  it('treats [] as "no checks" (paper always runs)', () => {
    const files = [{ index: 0, path: 'a.pdf' }]
    expect(parseManifest(JSON.stringify({ checks: [], papers: [{ files }] }), 1)).toEqual({ checks: [], papers: [{ files }] })
    expect(parseChecksField('[]')).toEqual([])
    const stages = initialStages([])
    expect([stages.references.status, stages.data.status]).toEqual(['skipped', 'skipped'])
    expect([stages.extract.status, stages.claims.status, stages.paper.status, stages.dossier.status]).toEqual(['pending', 'pending', 'pending', 'pending'])
  })
})
