// Pipeline v4 de punta a punta con dependencias falsas (sin LLM ni red): orden de etapas, selección
// de verificaciones (solo references/data), dossier v4 + dossier.md + summary.md, API, reevaluación
// (vuelve a extraer las afirmaciones principales) y carga de revisiones legacy (v2 y v3).

import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { V4Deps } from '../src/services/reviews/v4-deps.js'
import { evidence, fakeRegistry } from './core-audit-fixtures.js'
import { mainClaim, verification } from './dossier-v4-fixtures.js'

const PAPER_MD = '# A Study of Mulch\n\n## Abstract\n\nMulch increased yield by 12.4% compared with bare plots.\n\n## Results\n\nYield was 12.4% higher in the mulched plots (Table 1).\n'

const LEGACY_V2 = 'rv-20260101-000000-aaaa'
const LEGACY_V3 = 'rv-20260102-000000-bbbb'

let root: string
const calls: string[] = []

type Modules = {
  config: typeof import('../src/config.js')['config']
  manager: typeof import('../src/services/reviews/manager.js')
  routes: typeof import('../src/routes/reviews.js')
  deps: typeof import('../src/services/reviews/v4-deps.js')
  types: typeof import('../src/services/reviews/types.js')
}
let m: Modules

const claims = [mainClaim(1), mainClaim(2), mainClaim(3)].map((c) => ({ ...c, line: c.number + 4 }))

function fakeDeps(): Partial<V4Deps> {
  return {
    extractMainClaims: async (input) => {
      calls.push(`claims:${input.paperFile}`)
      input.progress({ message: 'Reading the abstract' })
      return { summary: 'The paper claims that mulch increases yield.', mainClaims: claims, warnings: [] }
    },
    buildEvidenceRegistry: async (input) => {
      calls.push('evidence')
      return fakeRegistry([
        evidence('P1-E0001', 'paper', { type: 'paper', page: 1, line: 9, section: 'Results' }, 'Yield was 12.4% higher'),
        evidence('P1-E0002', 'correction', { type: 'supplement', path: 'supplements/correction.pdf', page: 1 }, 'Erratum', {
          source: { kind: 'correction', path: 'supplements/correction.pdf' },
        }),
      ].map((e) => ({ ...e, id: e.id.replace('P1', input.paperId) })))
    },
    verifyAgainstPaper: async (input) => {
      calls.push(`paper:${input.claims.length}`)
      return [verification(input.claims[0]!, 'verified'), verification(input.claims[1]!, 'verified'), verification(input.claims[2]!, 'cannot_assess')]
    },
    checkReferenceUrls: async (input) => {
      calls.push('references')
      return { lookups: [{ entryId: 'P1-R001', key: '[1]', url: 'https://doi.org/10.1/x', status: 'fetched', claimIds: [input.claims[0]!.id] }], judgements: [] }
    },
    runDataCheck: async (ctx) => {
      calls.push(`data:${ctx.claims.map((c) => c.id).join(',')}`)
      return {
        status: 'completed',
        findings: [{ check: 'data', claimIds: [ctx.claims[0]!.id], verdict: 'verified', severity: 'info', title: 'Reproduced', detail: '', sources: [{ type: 'file', path: 'data/a.csv' }] }],
      }
    },
    summarizeDataCheck: ({ submission, result, findings }) => {
      calls.push(`summarize:${result?.status ?? 'null'}:${findings.map((f) => f.id).join(',')}`)
      return {
        provided: { data: submission.files.filter((f) => f.kind === 'csv').map((f) => f.path), code: [] },
        verified: findings.map((f) => ({ text: f.title, citations: [] })),
        failed: [],
        notRun: [],
      }
    },
    combineVerifications: ({ paper, dataFindings }) => {
      calls.push(`combine:${dataFindings.length}`)
      return paper
    },
    askQuestions: async () => {
      calls.push('questions')
      return ['Question one about claim 3?', 'Question two about the data?', 'Question three about methods?']
    },
  }
}

async function postReview(checks?: string[]) {
  const form = new FormData()
  form.append('files', new File([PAPER_MD], 'paper.md'))
  form.append('files', new File(['yield\n12.4\n'], 'a.csv'))
  form.append('paths', JSON.stringify(['paper.md', 'data/a.csv']))
  form.append('paperId', 'P1')
  if (checks) form.append('checks', JSON.stringify(checks))
  const res = await m.routes.reviews.request('/', { method: 'POST', body: form })
  expect(res.status).toBe(202)
  return (await res.json()) as { reviewId: string; review: import('../src/services/reviews/types.js').ReviewState }
}

async function waitFinal(id: string) {
  for (let i = 0; i < 500; i++) {
    const r = m.manager.getActiveReview(id) ? null : await m.manager.getReview(id)
    if (r && m.types.isFinal(r.status)) return r
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`review ${id} did not finish`)
}

async function writeLegacyReviews(): Promise<void> {
  // v2: recuentos de veredictos y puntuación v2.
  const v2 = { score: 100, verified: 1, contradicted: 0, cannotAssess: 2, total: 3, coverage: 1 / 3, main: { score: 100, verified: 1, contradicted: 0, cannotAssess: 2, total: 3 }, label: 'insufficient' }
  const sub = { id: 'x', paperFile: 'paper.md', files: [{ path: 'paper.md', kind: 'paper', sizeBytes: 10 }], ignored: [] }
  const paper2 = {
    paperId: 'P1',
    title: 'Old',
    paperFile: 'paper.md',
    status: 'completed',
    stages: Object.fromEntries(['extract', 'internal', 'references', 'data', 'web', 'dossier'].map((s) => [s, { status: 'completed' }])),
    extraction: null,
    latestClaims: [],
    submission: sub,
    counts: { verified: 1, contradicted: 0, cannot_assess: 2 },
    veracity: v2,
    paperFormat: 'markdown',
  }
  const dir2 = join(root, 'reviews', LEGACY_V2, 'papers', 'P1')
  await mkdir(join(dir2, 'files'), { recursive: true })
  await writeFile(join(dir2, 'files', 'paper.md'), PAPER_MD)
  await writeFile(join(dir2, 'dossier.md'), '# Old v2 dossier\n')
  await writeFile(
    join(root, 'reviews', LEGACY_V2, 'review.json'),
    JSON.stringify({ id: LEGACY_V2, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', status: 'completed', checks: ['internal', 'references', 'data', 'web'], papers: [paper2], summary: null }),
  )

  // v3: estados de auditoría y puntuación v3.
  const counts3 = { SUPPORTED_IN_PAPER: 2, REPRODUCED: 0, EXTERNALLY_CORROBORATED: 0, PARTIALLY_SUPPORTED: 0, NOT_INDEPENDENTLY_REPRODUCED: 0, NOT_LOCATED: 1, CONTRADICTED: 0 }
  const veracity3 = { score: 100, positive: 2, partial: 0, contradicted: 0, notLocated: 1, total: 3, counts: counts3, coverage: 2 / 3, label: 'insufficient', main: { score: null, positive: 0, partial: 0, contradicted: 0, notLocated: 0, total: 0 }, levels: {} }
  const stages3 = Object.fromEntries(['extract', 'evidence', 'internal', 'references', 'data', 'web', 'audit', 'dossier'].map((s) => [s, { status: 'completed' }]))
  const dir3 = join(root, 'reviews', LEGACY_V3, 'papers', 'P1')
  await mkdir(join(dir3, 'files'), { recursive: true })
  await writeFile(join(dir3, 'files', 'paper.md'), PAPER_MD)
  await writeFile(join(dir3, 'dossier.json'), JSON.stringify({ reviewId: LEGACY_V3, paperId: 'P1', auditVersion: 3, audits: [], evidence: [], findings: [], assessments: [], counts: { verified: 0, contradicted: 0, cannot_assess: 0 }, veracity: veracity3, claimsReport: { claims: [], bibliography: [] }, checks: {}, paperFormat: 'markdown' }))
  await writeFile(
    join(root, 'reviews', LEGACY_V3, 'review.json'),
    JSON.stringify({
      id: LEGACY_V3,
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      status: 'completed',
      checks: ['internal', 'references', 'data', 'web'],
      auditVersion: 3,
      papers: [{ ...paper2, stages: stages3, counts: counts3, veracity: veracity3, auditVersion: 3 }],
      summary: { generatedAt: '', auditVersion: 3, papers: [], totals: counts3, levels: {}, veracity: veracity3, highlights: [], markdown: '# v3 summary\n' },
    }),
  )
  await writeFile(join(root, 'reviews', LEGACY_V3, 'summary.md'), '# v3 summary\n')
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'p007-v4-'))
  m = {
    config: (await import('../src/config.js')).config,
    manager: await import('../src/services/reviews/manager.js'),
    routes: await import('../src/routes/reviews.js'),
    deps: await import('../src/services/reviews/v4-deps.js'),
    types: await import('../src/services/reviews/types.js'),
  }
  ;(m.config as { dataDir: string }).dataDir = root
  await writeLegacyReviews()
})

beforeEach(() => {
  calls.length = 0
  m.deps.setV4Deps(fakeDeps())
})

afterAll(async () => {
  m?.deps.setV4Deps(null)
  if (root) await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

describe('v4 flow', () => {
  it('runs extract → claims → evidence → data → paper → references → dossier and writes the v4 dossier', async () => {
    expect(m.types.STAGE_NAMES).toEqual(['extract', 'claims', 'evidence', 'data', 'paper', 'references', 'dossier'])
    const { reviewId, review } = await postReview()
    expect(review).toMatchObject({ version: 4, checks: ['references', 'data'] })
    expect(review.papers[0]).toMatchObject({ counts: null, decision: null, confidence: null, mainClaims: 0 })

    const done = await waitFinal(reviewId)
    expect(done.status).toBe('completed')
    expect(calls).toEqual(['claims:paper.md', 'evidence', `data:${claims.map((c) => c.id).join(',')}`, 'summarize:completed:P1-F001', 'paper:3', 'references', 'combine:1', 'questions'])

    const p = done.papers[0]!
    expect(Object.keys(p.stages)).toEqual(m.types.STAGE_NAMES)
    expect(Object.values(p.stages).every((s) => s.status === 'completed')).toBe(true)
    expect(p.stages.extract.message).toBe('1 section, 0 tables, 0 supplements and 0 bibliography entries read')
    expect(p.stages.claims.message).toBe('3 main claims identified')
    expect(p.stages.paper.message).toBe('2 verified, 0 contradicted, 1 cannot be assessed')
    expect(p).toMatchObject({ mainClaims: 3, counts: { verified: 2, contradicted: 0, cannot_assess: 1 }, decision: 'minor_revision', confidence: 'medium' })
    expect(p.latestClaims).toHaveLength(3)

    // Archivos del artículo: claims.json v4, materials.json, dossier.json/md.
    const dir = join(root, 'reviews', reviewId, 'papers', 'P1')
    expect(JSON.parse(await readFile(join(dir, 'claims.json'), 'utf8'))).toMatchObject({ version: 4, summary: 'The paper claims that mulch increases yield.' })
    expect(JSON.parse(await readFile(join(dir, 'materials.json'), 'utf8'))).toMatchObject({ paperId: 'P1', bibliography: [] })

    const res = await m.routes.reviews.request(`/${reviewId}/papers/P1`)
    const d = await res.json()
    expect(d).toMatchObject({ version: 4, paperId: 'P1', title: 'A Study of Mulch', recommendation: { decision: 'minor_revision' }, questions: ['Question one about claim 3?', 'Question two about the data?', 'Question three about methods?'] })
    expect(d.references).toHaveLength(1)
    const md = await (await m.routes.reviews.request(`/${reviewId}/papers/P1/dossier.md`)).text()
    expect(md.split('\n').filter((l: string) => l.startsWith('## '))).toEqual([
      '## 1. Summary',
      '## 2. Main claims',
      '## 3. Evidence verification',
      '## 4. Data and code check',
      '## 5. Reporting gaps',
      '## 6. Questions for the authors',
      '## 7. Recommendation',
    ])
    expect(md).toContain('- **Files reviewed:** `paper.md`, `data/a.csv`')

    // Resumen de la colección v4.
    expect(done.summary).toMatchObject({ version: 4, papers: [{ paperId: 'P1', decision: 'minor_revision', confidence: 'medium', counts: { verified: 2, contradicted: 0, cannot_assess: 1 } }] })
    const summaryMd = await (await m.routes.reviews.request(`/${reviewId}/summary.md`)).text()
    expect(summaryMd).toContain('| Paper | Decision | Confidence | Verified | Contradicted | Cannot assess | Key point |')
    expect(summaryMd).toContain('| P1 · A Study of Mulch | Minor revision | medium | 2 | 0 | 1 | 2 of 3 main claims verified and 1 could not be assessed. |')

    const list = await m.manager.listReviews()
    expect(list.find((r) => r.id === reviewId)).toMatchObject({ version: 4, papers: [{ paperId: 'P1', decision: 'minor_revision' }] })
  })

  it('only references and data are selectable; v2/v3 check names are ignored', async () => {
    const { reviewId, review } = await postReview(['internal', 'web', 'data'])
    expect(review.checks).toEqual(['data'])
    const done = await waitFinal(reviewId)
    expect(done.papers[0]!.stages.references).toMatchObject({ status: 'skipped', message: 'Not selected for this review' })
    expect(calls).not.toContain('references')
    expect(calls.some((c) => c.startsWith('data:'))).toBe(true)

    calls.length = 0
    const none = await postReview([])
    const doneNone = await waitFinal(none.reviewId)
    const p = doneNone.papers[0]!
    expect([p.stages.references.status, p.stages.data.status, p.stages.paper.status]).toEqual(['skipped', 'skipped', 'completed'])
    expect(calls).toEqual(['claims:paper.md', 'evidence', 'summarize:null:', 'paper:3', 'combine:0', 'questions'])
    const d = await (await m.routes.reviews.request(`/${none.reviewId}/papers/P1`)).json()
    // Datos entregados pero no comprobados: se dice en "Not run" y la confianza no es alta.
    expect(d.dataCode.notRun).toEqual([{ text: 'The provided data and code were not checked', reason: 'the data and code check was not selected for this review' }])
  })

  it('a failing references check does not stop the paper; a failing claim extraction does', async () => {
    m.deps.setV4Deps({
      ...fakeDeps(),
      checkReferenceUrls: async () => {
        throw new Error('network down')
      },
    })
    const ok = await waitFinal((await postReview()).reviewId)
    expect(ok.status).toBe('completed')
    expect(ok.papers[0]!.stages.references).toMatchObject({ status: 'failed', message: 'network down' })

    m.deps.setV4Deps({
      ...fakeDeps(),
      extractMainClaims: async () => {
        throw new Error('LLM down')
      },
    })
    const failed = await waitFinal((await postReview(['data'])).reviewId)
    expect(failed.status).toBe('failed')
    const p = failed.papers[0]!
    expect(p.error).toBe('Main-claim extraction failed: LLM down')
    expect(p.stages.claims).toMatchObject({ status: 'failed', message: 'LLM down' })
    expect(p.stages.paper).toMatchObject({ status: 'skipped', message: 'Main-claim extraction failed' })
    expect(p.stages.references).toMatchObject({ status: 'skipped', message: 'Not selected for this review' })
    expect(failed.summary).toMatchObject({ version: 4, papers: [{ paperId: 'P1', decision: null, status: 'failed' }] })
  })

  it('a paper without main claims still gets a dossier (major revision, low confidence)', async () => {
    m.deps.setV4Deps({ ...fakeDeps(), extractMainClaims: async () => ({ summary: '', mainClaims: [], warnings: ['No main claims found'] }) })
    const done = await waitFinal((await postReview([])).reviewId)
    expect(done.papers[0]).toMatchObject({ status: 'completed', mainClaims: 0, decision: 'major_revision', confidence: 'low' })
    expect(done.papers[0]!.stages.paper.message).toBe('No main claims to verify')
  })
})

describe('re-evaluation (V4.5)', () => {
  it('re-runs the whole v4 flow on the stored files, re-extracting the main claims (also for legacy reviews)', async () => {
    const res = await m.routes.reviews.request(`/${LEGACY_V2}/reevaluate`, { method: 'POST', body: JSON.stringify({ checks: ['references'] }), headers: { 'Content-Type': 'application/json' } })
    expect(res.status).toBe(202)
    const { reviewId, review } = await res.json()
    expect(review).toMatchObject({ basedOn: LEGACY_V2, version: 4, checks: ['references'] })
    const done = await waitFinal(reviewId)
    expect(done.status).toBe('completed')
    expect(calls[0]).toBe('claims:paper.md')
    expect(done.papers[0]).toMatchObject({ decision: 'minor_revision', counts: { verified: 2, contradicted: 0, cannot_assess: 1 } })
    expect(await readFile(join(root, 'reviews', reviewId, 'papers', 'P1', 'files', 'paper.md'), 'utf8')).toBe(PAPER_MD)
    expect((done.summary as { overview: string }).overview).toContain(`Re-evaluation of review ${LEGACY_V2}.`)
    // Defaults to the source review checks, restricted to v4.
    const again = await (await m.routes.reviews.request(`/${LEGACY_V3}/reevaluate`, { method: 'POST' })).json()
    expect(again.review.checks).toEqual(['references', 'data'])
    await waitFinal(again.reviewId)
  })

  it('rejects unknown reviews (404) and bad bodies (400)', async () => {
    expect((await m.routes.reviews.request('/rv-20990101-000000-zzzz/reevaluate', { method: 'POST' })).status).toBe(404)
    expect((await m.routes.reviews.request(`/${LEGACY_V2}/reevaluate`, { method: 'POST', body: '{nope' })).status).toBe(400)
  })
})

describe('legacy reviews', () => {
  it('v2 loads flagged as legacy with its numbers under `legacy`; old files are still served', async () => {
    const r = (await m.manager.getReview(LEGACY_V2))!
    expect(r.legacyVersion).toBe(2)
    expect(r.version).toBeUndefined()
    const p = r.papers[0]!
    expect(p).toMatchObject({ counts: null, decision: null, confidence: null, mainClaims: 0 })
    expect(p.legacy).toMatchObject({ counts: { verified: 1, contradicted: 0, cannot_assess: 2 }, veracity: { score: 100 } })
    expect((await m.routes.reviews.request(`/${LEGACY_V2}/papers/P1/dossier.md`)).status).toBe(200)
    const list = await m.manager.listReviews()
    expect(list.find((x) => x.id === LEGACY_V2)).toMatchObject({ legacyVersion: 2 })
  })

  it('v3 loads flagged as legacy with its audit counts under `legacy`; its dossier and summary are served as stored', async () => {
    const r = (await m.manager.getReview(LEGACY_V3))!
    expect(r).toMatchObject({ legacyVersion: 3, auditVersion: 3 })
    const p = r.papers[0]!
    expect(p.counts).toBeNull()
    expect(p.legacy).toMatchObject({ version: 3, counts: { SUPPORTED_IN_PAPER: 2, NOT_LOCATED: 1 }, veracity: { score: 100 } })
    expect(Object.keys(p.stages)).toContain('audit')
    expect((r.summary as { auditVersion?: number }).auditVersion).toBe(3)
    const d = await (await m.routes.reviews.request(`/${LEGACY_V3}/papers/P1`)).json()
    expect(d).toMatchObject({ auditVersion: 3, paperId: 'P1' })
    expect(d.version).toBeUndefined()
    expect(await (await m.routes.reviews.request(`/${LEGACY_V3}/summary.md`)).text()).toBe('# v3 summary\n')
  })
})
