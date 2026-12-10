// Montaje del dossier v4: lagunas (problemas documentados vs información que falta), preguntas
// (modelo + respaldo determinista), recomendación y dossier.md (7 secciones, corto).

import { describe, expect, it, vi } from 'vitest'
import type { BibliographyEntry } from '../src/services/bibliography.js'
import type { Evidence } from '../src/services/evidence/types.js'
import { assembleDossierV4, limitWords, type AssembleInput } from '../src/services/review-dossier/assemble.js'
import { buildReportingGaps } from '../src/services/review-dossier/gaps.js'
import { DOSSIER_SECTIONS, renderDossierV4Markdown } from '../src/services/review-dossier/markdown.js'
import { askQuestions, cleanQuestions, fallbackQuestions, type QuestionsInput } from '../src/services/review-dossier/questions.js'
import { citation, dataCode, mainClaim, submission, verification } from './dossier-v4-fixtures.js'

vi.mock('../src/lib/llm.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/llm.js')>()),
  completeJson: vi.fn(async () => {
    throw new Error('LLM down')
  }),
}))

const claims = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => mainClaim(n))

const correction: Evidence = {
  id: 'P1-E0100',
  source: { kind: 'correction', path: 'supplements/erratum.pdf' },
  location: { type: 'supplement', path: 'supplements/erratum.pdf', page: 1, table: 'Table 2' },
  type: 'textual',
  text: 'In Table 2, the P value for rs864745 should read 4.6×10−5 instead of 4.6×10−4.',
  context: '',
  claimIds: [],
  correction: { target: 'Table 2, rs864745, P value', newValue: '4.6×10−5', oldValue: '4.6×10−4' },
}

const bibEntry = (id: string, key: string, extra: Partial<BibliographyEntry> = {}): BibliographyEntry => ({
  id,
  key,
  number: null,
  page: 9,
  raw: key,
  authors: [],
  title: null,
  year: 2001,
  venue: null,
  doi: null,
  url: null,
  arxivId: null,
  citedBy: [],
  ...extra,
})

function input(extra: Partial<AssembleInput> = {}): AssembleInput {
  return {
    reviewId: 'rv-1',
    paperId: 'P1',
    title: 'A Study of Things',
    model: { provider: 'ollama', model: 'llama3.2:3b' },
    summary: 'The paper claims that things increase outcomes.',
    mainClaims: claims,
    verification: [
      verification(claims[0]!, 'verified'),
      verification(claims[1]!, 'verified'),
      verification(claims[2]!, 'contradicted'),
      verification(claims[3]!, 'verified'),
      verification(claims[4]!, 'cannot_assess'),
      verification(claims[5]!, 'verified'),
      verification(claims[6]!, 'verified'),
      verification(claims[7]!, 'cannot_assess'),
    ],
    dataCode: dataCode({
      verified: [{ text: 'Mean age 54.2 reproduced from data/a.csv', citations: [citation('P1 · data/a.csv · column age')] }],
      failed: [{ text: 'analysis/model.R failed with an error', citations: [citation('P1 · _paper007/analysis/model.R.out.txt:12')] }],
      notRun: [{ text: 'data/raw.rds', reason: 'controlled-access data not included' }],
    }),
    dataStatus: 'completed',
    references: [
      { entryId: 'P1-R001', key: 'Smith 2001', url: null, status: 'no_url', claimIds: [claims[1]!.id], note: 'No URL, DOI or arXiv id' },
      { entryId: 'P1-R002', key: '[2]', url: 'https://doi.org/10.1/x', status: 'fetched', claimIds: [claims[3]!.id] },
    ],
    judgements: [
      { claimId: claims[3]!.id, entryId: 'P1-R002', verdict: 'contradicted', rationale: 'The cited work reports the opposite effect.', citations: [citation('P1 · ref. [2] (https://doi.org/10.1/x)')] },
      { claimId: claims[2]!.id, entryId: 'P1-R002', verdict: 'contradicted', rationale: 'Also contradicted by the reference.', citations: [citation('P1 · ref. [2] (https://doi.org/10.1/x)')] },
    ],
    corrections: [correction],
    submission: submission(),
    bibliography: [bibEntry('P1-R001', 'Smith 2001')],
    warnings: ['Bibliography: entries 1-8 without authors/title/venue (LLM down)', 'Could not read the supplementary PDF "s1.pdf": bad xref'],
    now: new Date('2026-12-09T10:00:00Z'),
    ...extra,
  }
}

describe('reporting gaps', () => {
  it('separates documented problems (with citations) from missing information and merges duplicates', async () => {
    const d = await assembleDossierV4(input())
    const problems = d.reportingGaps.documentedProblems.map((p) => p.text)
    expect(problems[0]).toMatch(/^Claim 3 is contradicted: Table 3 reports 3.9%/)
    // La referencia que contradice la afirmación 3 se integra en su línea (sin duplicado)...
    expect(d.reportingGaps.documentedProblems[0]!.citations.map((c) => c.label)).toContain('P1 · ref. [2] (https://doi.org/10.1/x)')
    expect(problems.filter((t) => t.includes('claim 3 attributes'))).toEqual([])
    // ...y la de la afirmación 4 (no contradicha en el veredicto final) va aparte.
    expect(problems).toContain('Reference [2] does not support what claim 4 attributes to it: The cited work reports the opposite effect.')
    expect(problems).toContain('analysis/model.R failed with an error.')
    expect(problems.find((t) => t.startsWith('A published correction'))).toBe(
      'A published correction (supplements/erratum.pdf) changes reported values: Table 2, rs864745, P value (4.6×10−4 → 4.6×10−5).',
    )
    for (const p of d.reportingGaps.documentedProblems) expect(p.citations.length).toBeGreaterThan(0)

    const missing = d.reportingGaps.missingInformation.map((m) => m.text)
    expect(missing).toContain('Data and code that could not be checked: controlled-access data not included.')
    expect(missing.find((t) => t.includes('no URL, DOI or arXiv id'))).toMatch(/A reference cited by main claim 2 has no URL, DOI or arXiv id.*Smith 2001/)
    expect(missing).toContain('Claims 5 and 8 could not be assessed: the paper, its supplements, data and code do not contain the evidence needed to verify or contradict them.')
    expect(missing.find((t) => t.startsWith('Parts of the submission'))).toMatch(/Could not read the supplementary PDF/)
    expect(missing.join(' ')).not.toMatch(/Bibliography: entries/)
  })

  it('reports missing data/code and references without URL from the bibliography when the references check did not run', () => {
    const c = [mainClaim(1, 'P1', { citedReferences: ['P1-R001', 'P1-R002'] })]
    const { gaps, majorProblems } = buildReportingGaps({
      paperId: 'P1',
      claims: c,
      verification: [verification(c[0]!, 'verified')],
      dataCode: { provided: { data: [], code: [] }, verified: [], failed: [], notRun: [{ text: 'The provided data and code were not checked', reason: 'the data and code check was not selected for this review' }] },
      dataStatus: 'not_selected',
      references: [],
      judgements: [],
      corrections: [],
      submission: submission(['paper.pdf']),
      bibliography: [bibEntry('P1-R001', 'Smith 2001'), bibEntry('P1-R002', 'Jones 2002', { doi: '10.1/abc' })],
      warnings: [],
    })
    expect(majorProblems).toBe(0)
    expect(gaps.documentedProblems).toEqual([])
    expect(gaps.missingInformation.map((m) => m.text)).toEqual([
      'No data or analysis code was provided, so no reported result could be recomputed.',
      'A reference cited by main claim 1 has no URL, DOI or arXiv id, so what the paper attributes to it could not be checked: Smith 2001.',
    ])
  })
})

describe('problems found when reading the whole paper', () => {
  it('lists cited problems and missing information, but not a problem that repeats a contradicted claim', () => {
    const c = [mainClaim(1, 'P1', { quote: 'Sleep efficiency improved by 9.5 points more with the app.' }), mainClaim(2)]
    const { gaps, majorProblems } = buildReportingGaps({
      paperId: 'P1',
      claims: c,
      verification: [verification(c[0]!, 'contradicted', { rationale: 'Results and Table 2 give 6.4 points, not 9.5.' }), verification(c[1]!, 'verified')],
      dataCode: { provided: { data: ['data/x.csv'], code: [] }, verified: [], failed: [{ text: 'Reported 2.44 differs from the value recomputed from the submitted data (4.85).', citations: [] }], notRun: [] },
      dataStatus: 'completed',
      references: [],
      judgements: [],
      corrections: [],
      submission: submission(['paper.pdf', 'data/x.csv']),
      bibliography: [],
      warnings: [],
      paperIssues: [
        { kind: 'problem', text: 'The abstract gives 9.5 points but Table 2 gives 6.4.', citations: [citation('P1 · p. 2 · Table 2')] },
        { kind: 'problem', text: 'Controls received no sham app, and outcomes are self-reported.', citations: [citation('P1 · p. 1 · § Methods')] },
        { kind: 'problem', text: 'Z = 2.44 is inconsistent with the frequencies, which give 4.85.', citations: [citation('P1 · p. 3 · § Results')] },
        { kind: 'problem', text: 'P = 0.014 (Z = 2.44) is called highly significant.', citations: [citation('P1 · p. 3 · § Results')] },
        { kind: 'missing', text: 'How the 6-month follow-up was done.', citations: [] },
      ],
    })
    expect(majorProblems).toBe(1)
    // Se omiten los que repiten la misma discrepancia (9.5/6.4, 2.44/4.85); el que solo comparte 2.44 se mantiene.
    expect(gaps.documentedProblems.map((p) => p.text)).toEqual([
      expect.stringMatching(/^Claim 1 is contradicted/),
      'Reported 2.44 differs from the value recomputed from the submitted data (4.85).',
      'Controls received no sham app, and outcomes are self-reported.',
      'P = 0.014 (Z = 2.44) is called highly significant.',
    ])
    expect(gaps.documentedProblems[2]!.citations.map((x) => x.label)).toEqual(['P1 · p. 1 · § Methods'])
    expect(gaps.missingInformation.map((m) => m.text)).toContain('How the 6-month follow-up was done.')
  })
})

describe('environment limits are not author problems', () => {
  it('a script that fails only for missing packages is not a documented problem; not-run items are grouped by reason', async () => {
    const d = await assembleDossierV4(
      input({
        verification: claims.map((c) => verification(c, 'verified')),
        judgements: [],
        corrections: [],
        warnings: [],
        references: [],
        dataCode: dataCode({
          failed: [{ text: 'Script scripts/01_analisis.R failed. R stopped at line 6 with: Error: Instale primero los paquetes: readr, dplyr.', citations: [citation('P1 · scripts/01_analisis.R:6')] }],
          notRun: [
            { text: 'R packages not available: readr, dplyr', reason: 'Required packages could not be installed' },
            { text: 'Numbers not found: 17.7', reason: 'The reported values are not in the submitted data' },
            { text: 'Numbers not found: 1.12', reason: 'The reported values are not in the submitted data' },
          ],
        }),
      }),
    )
    expect(d.reportingGaps.documentedProblems).toEqual([])
    expect(d.reportingGaps.missingInformation.map((m) => m.text)).toEqual(['Data and code that could not be checked: the reported values are not in the submitted data (2 items).'])
    // Todo verificado y sin problemas de los autores: la información que falta deja minor revision (no major).
    expect(d.recommendation.decision).toBe('minor_revision')
    const md = renderDossierV4Markdown(d, { files: ['paper.pdf'] })
    expect(md).toContain('- The reported values are not in the submitted data (2 items, e.g. Numbers not found: 17.7).')
    expect(md).toContain('- R packages not available: readr, dplyr — Required packages could not be installed.')
  })
})

describe('questions for the authors', () => {
  const qInput = async (): Promise<QuestionsInput> => {
    const d = await assembleDossierV4(input())
    return { paperId: 'P1', title: d.title, claims: d.mainClaims, verification: d.verification, gaps: d.reportingGaps, dataCode: d.dataCode }
  }

  it('falls back to deterministic templates (3–6) when the model fails', async () => {
    const q = await askQuestions(await qInput())
    expect(q.length).toBeGreaterThanOrEqual(3)
    expect(q.length).toBeLessThanOrEqual(6)
    expect(q[0]).toMatch(/^Claim 3 \("Main finding number 3.*"\) conflicts with P1 · p. 6 · Table 3/)
    expect(q.some((x) => x.includes('claim 5'))).toBe(true)
    for (const x of q) expect(x.endsWith('?')).toBe(true)
  })

  it('always gives at least 3 questions, even with nothing to ask about', () => {
    const c = [mainClaim(1)]
    const q = fallbackQuestions({
      paperId: 'P1',
      title: null,
      claims: c,
      verification: [verification(c[0]!, 'verified')],
      gaps: { documentedProblems: [], missingInformation: [] },
      dataCode: dataCode(),
    })
    expect(q).toHaveLength(3)
  })

  it('uses the model answer when it is valid (cleaned, deduplicated, capped at 6)', async () => {
    const { completeJson } = await import('../src/lib/llm.js')
    vi.mocked(completeJson).mockResolvedValueOnce(
      JSON.stringify({ questions: ['1. Why does Table 3 differ from claim 3', 'Why does Table 3 differ from claim 3?', 'Can you share data/raw.rds?', 'How was claim 5 measured?'] }),
    )
    expect(await askQuestions(await qInput())).toEqual(['Why does Table 3 differ from claim 3?', 'Can you share data/raw.rds?', 'How was claim 5 measured?'])
    expect(cleanQuestions(['  - short', 'A valid question about claim 2'])).toEqual(['A valid question about claim 2?'])
  })

  it('respects the abort signal', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(askQuestions({ ...(await qInput()), signal: controller.signal })).rejects.toThrow()
  })
})

describe('assembled dossier', () => {
  it('builds ReviewDossierV4 with counts, recommendation and ordered verification', async () => {
    const d = await assembleDossierV4(input({ verification: input().verification.slice(0, 6).reverse() }))
    expect(d).toMatchObject({ version: 4, reviewId: 'rv-1', paperId: 'P1', generatedAt: '2026-12-09T10:00:00.000Z', model: { provider: 'ollama', model: 'llama3.2:3b' } })
    expect(d.verification.map((v) => v.number)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    // Las que faltan quedan `cannot_assess`.
    expect(d.verification[6]).toMatchObject({ verdict: 'cannot_assess', citations: [] })
    expect(d.recommendation).toMatchObject({ decision: 'major_revision', counts: { verified: 4, contradicted: 1, cannot_assess: 3 } })
    expect(d.questions.length).toBeGreaterThanOrEqual(3)
  })

  it('says in "Not run" that provided data were not checked when the data check was not selected', async () => {
    const d = await assembleDossierV4(input({ dataCode: dataCode(), dataStatus: 'not_selected' }))
    expect(d.dataCode.notRun).toEqual([{ text: 'The provided data and code were not checked', reason: 'the data and code check was not selected for this review' }])
    // No es información que falte en el artículo.
    expect(d.reportingGaps.missingInformation.map((m) => m.text).join(' ')).not.toMatch(/not selected/)
    expect(d.recommendation.confidence).not.toBe('high')
  })

  it('limits the summary to 150 words', () => {
    const long = Array.from({ length: 200 }, (_, i) => `w${i}`).join(' ')
    expect(limitWords(long, 150).split(' ')).toHaveLength(150)
  })
})

describe('dossier.md', () => {
  it('has the header and exactly the 7 sections, in order, and is short for 8 claims', async () => {
    const d = await assembleDossierV4(input())
    const md = renderDossierV4Markdown(d, { files: submission().files.map((f) => f.path) })
    const headings = md.split('\n').filter((l) => l.startsWith('## '))
    expect(headings).toEqual(DOSSIER_SECTIONS.map((s) => `## ${s}`))
    expect(md).toMatch(/^# Review dossier · P1\n/)
    expect(md).toContain('- **Title:** A Study of Things')
    expect(md).toContain('- **Files reviewed:** `paper.pdf`, `data/a.csv`, `analysis/model.R`')
    expect(md).toContain('- **Model:** ollama · llama3.2:3b')
    expect(md).toContain('- **Date:** 2026-12-09 · review rv-1')
    expect(md).toContain('1. Main finding number 1 increased the outcome by 1.5% _(P1 · p. 1, § Results)_')
    expect(md).toContain('**Claim 3 — Contradicted.** Table 3 reports 3.9%, not 3.5%.')
    expect(md).toContain('- `P1 · p. 6 · Table 3` — "value 3.5"')
    expect(md).toContain('**Claim 5 — Cannot be assessed.**')
    expect(md).toContain('**Documented problems**')
    expect(md).toContain('**Missing information**')
    expect(md).toContain('**Major revision** (confidence: medium)')
    expect(md).toContain('Main claims: 8 · Verified 5 · Contradicted 1 · Cannot be assessed 2 (25% unassessed).')
    const lines = md.trimEnd().split('\n')
    expect(lines.length).toBeLessThanOrEqual(120)
    expect(md.length).toBeLessThan(9000)
  })

  it('handles a paper without main claims', async () => {
    const d = await assembleDossierV4(input({ mainClaims: [], verification: [], judgements: [], references: [] }))
    expect(d.recommendation).toMatchObject({ decision: 'major_revision', confidence: 'low' })
    const md = renderDossierV4Markdown(d, { files: ['paper.pdf'] })
    expect(md).toContain('_No main claims could be identified._')
    expect(md.split('\n').filter((l) => l.startsWith('## '))).toHaveLength(7)
  })
})
