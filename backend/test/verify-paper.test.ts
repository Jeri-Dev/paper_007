// v4: afirmaciones principales frente al artículo completo (registro falso + juez falso).

import { describe, expect, it } from 'vitest'
import type { EvidenceDraft } from '../src/services/evidence/ingest.js'
import { createRegistry } from '../src/services/evidence/registry.js'
import { createVerifyAgainstPaper } from '../src/services/verify/paper.js'
import type { MainClaim } from '../src/services/review-dossier/types.js'
import { fakeAsker, mainClaim, noProgress, PAPER, sentence, signal, tableRow } from './verify-helpers.js'

const ABSTRACT_OR = 'The sex-adjusted odds ratio for diabetes was 1.12 per risk allele (95% confidence interval, 1.07 to 1.17).'
const ABSTRACT_C = 'The C statistic was 0.900 without the genotype score and 0.901 with the score.'
const CONCLUSION = 'A genotype score provided only a slightly better prediction of risk than knowledge of common risk factors alone.'
const RESTATED = 'Our findings show that the genotype score provided only a slightly better prediction of risk than knowledge of common risk factors alone.'

function paperDrafts(): EvidenceDraft[] {
  return [
    sentence(ABSTRACT_OR, 1, 'Abstract'),
    sentence(ABSTRACT_C, 1, 'Abstract'),
    sentence(CONCLUSION, 1, 'Abstract'),
    sentence('Odds ratios per risk allele were estimated with pooled logistic regression.', 3, 'Methods: Statistical Analysis'),
    sentence(
      'In a model adjusted for the clinical risk factors, the C statistic was excellent without the genotype score (0.900) and did not improve significantly with the score.',
      5,
      'Results: Genotype Score and Risk of Diabetes',
    ),
    ...tableRow('Table 3', 7, 'Model 1: adjusted for sex › Genotype score › Odds ratio', [
      { column: 'Prediction Model Without Genotype Score', value: '—' },
      { column: 'Prediction Model With Genotype Score', value: '1.12' },
    ]),
    ...tableRow('Table 3', 7, 'Model 1: adjusted for sex › Genotype score › 95% CI', [
      { column: 'Prediction Model Without Genotype Score', value: '—' },
      { column: 'Prediction Model With Genotype Score', value: '1.07–1.17' },
    ]),
    ...tableRow('Table 3', 7, 'Model 3: adjusted for simple clinical risk factors › Discriminatory capability › C statistic', [
      { column: 'Prediction Model Without Genotype Score', value: '0.900' },
      { column: 'Prediction Model With Genotype Score', value: '0.901' },
    ]),
    sentence(RESTATED, 10, 'Discussion'),
    sentence('In conclusion, the odds ratio was 1.12 (1.07 to 1.17) per risk allele.', 11, 'Conclusions'),
  ]
}

async function verify(claims: MainClaim[], drafts = paperDrafts(), options: Parameters<typeof createVerifyAgainstPaper>[0] = { maxLlmCalls: 0 }) {
  const registry = createRegistry(PAPER, drafts)
  return { registry, result: await createVerifyAgainstPaper(options)({ paperId: PAPER, claims, registry, signal: signal(), progress: noProgress }) }
}

function idOf(user: string, pattern: RegExp): string {
  const m = user.match(pattern)
  if (!m) throw new Error(`no passage matching ${pattern} in the prompt:\n${user}`)
  return m[1]!
}

describe('verifyAgainstPaper — deterministic', () => {
  it('verifies an abstract number from the results table, never from the abstract or the conclusions', async () => {
    const fake = fakeAsker([])
    const { result } = await verify([mainClaim(1, ABSTRACT_OR)], paperDrafts(), { ask: fake.ask, maxLlmCalls: 5 })
    const [v] = result
    expect(v!.verdict).toBe('verified')
    expect(fake.calls).toHaveLength(0)
    expect(v!.citations.length).toBeGreaterThan(0)
    expect(v!.citations[0]!.label).toMatch(/^P001 · p\. 7 · Table 3 · row "Model 1: adjusted for sex › Genotype score › (?:Odds ratio|95% CI)"/)
    expect(v!.citations.every((c) => c.location.type === 'paper' && c.location.page === 7)).toBe(true)
    expect(v!.evidenceKinds).toEqual(['paper'])
    expect(v!.rationale).toMatch(/1\.12/)
  })

  it('stays cannot_assess when only the claim itself and summary sections report it', async () => {
    const drafts = [sentence(ABSTRACT_OR, 1, 'Abstract'), sentence('In conclusion, the odds ratio was 1.12 (1.07 to 1.17) per risk allele.', 11, 'Conclusions')]
    const { result } = await verify([mainClaim(1, ABSTRACT_OR)], drafts)
    expect(result[0]!.verdict).toBe('cannot_assess')
    expect(result[0]!.citations).toEqual([])
    expect(result[0]!.rationale).toMatch(/excluding the claim's own sentence and the summary sections/)
    expect(result[0]!.rationale).toMatch(/disabled/)
  })

  it('never passes the claim sentence to the judge, and rejects an answer quoting it', async () => {
    const drafts = [
      sentence(ABSTRACT_OR, 1, 'Abstract'),
      sentence('Odds ratios per risk allele were estimated with pooled logistic regression.', 3, 'Methods: Statistical Analysis'),
    ]
    const fake = fakeAsker([
      { subclaims: [{ id: `${PAPER}-M1.1`, relation: 'supports', evidenceIds: [`${PAPER}-E0001`], quote: 'odds ratio for diabetes was 1.12 per risk allele', explanation: 'Stated.' }] },
    ])
    const { result } = await verify([mainClaim(1, ABSTRACT_OR)], drafts, { ask: fake.ask, maxLlmCalls: 5 })
    expect(fake.calls).toHaveLength(1)
    expect(fake.calls[0]!.user).not.toContain(`[${PAPER}-E0001]`)
    expect(fake.calls[0]!.user).toContain(`[${PAPER}-E0002]`)
    expect(result[0]!.verdict).toBe('cannot_assess')
    expect(result[0]!.rationale).toMatch(/rejected \(quote not found/)
  })
})

describe('verifyAgainstPaper — judge', () => {
  it('backs a qualitative conclusion with the specific results (C statistics in Table 3)', async () => {
    const fake = fakeAsker([
      (call: { user: string }) => ({
        subclaims: [
          {
            id: `${PAPER}-M1.1`,
            relation: 'supports',
            evidenceIds: [idOf(call.user, /\[(P001-E\d+)\] Table 3 \(p\. 7\), row "Model 3/)],
            quote: 'C statistic 0.900 0.901',
            explanation: 'Table 3 reports C statistics of 0.900 without and 0.901 with the score.',
          },
        ],
      }),
    ])
    const { result } = await verify([mainClaim(1, CONCLUSION, { type: 'conclusion' })], paperDrafts(), { ask: fake.ask, maxLlmCalls: 5 })
    const user = fake.calls[0]!.user
    // Recuperación: los resultados concretos están; ni la propia frase ni la Discusión que la repite sin datos.
    expect(user).toMatch(/Table 3 \(p\. 7\), row "Model 3: adjusted for simple clinical risk factors/)
    expect(user).toContain('the C statistic was excellent without the genotype score (0.900)')
    expect(user).not.toContain(RESTATED)
    expect(user).not.toContain(`Text: ${CONCLUSION}`)
    const v = result[0]!
    expect(v.verdict).toBe('verified')
    expect(v.citations[0]!.label).toBe('P001 · p. 7 · Table 3 · row "Model 3: adjusted for simple clinical risk factors › Discriminatory capability › C statistic"')
    expect(v.citations[0]!.quote).toBe('C statistic 0.900 0.901')
    expect(v.rationale).toMatch(/0\.900 without and 0\.901/)
  })

  it('marks a same-quantity contradiction with a verbatim quote as contradicted', async () => {
    const claim = mainClaim(1, 'With the clinical risk factors, the C statistic was 0.950 with the genotype score.')
    const fake = fakeAsker([
      (call: { user: string }) => ({
        subclaims: [
          {
            id: `${PAPER}-M1.1`,
            relation: 'contradicts',
            evidenceIds: [idOf(call.user, /\[(P001-E\d+)\] Table 3 \(p\. 7\), row "Model 3/)],
            quote: 'C statistic 0.900 0.901',
            explanation: 'Table 3 reports 0.901 with the score, not 0.950.',
          },
        ],
      }),
    ])
    const { result } = await verify([claim], paperDrafts(), { ask: fake.ask, maxLlmCalls: 5 })
    expect(result[0]!.verdict).toBe('contradicted')
    expect(result[0]!.citations[0]!.label).toContain('Table 3')
    expect(result[0]!.rationale).toMatch(/reports a different result for the same quantity/)
  })

  it('rejects a contradiction between different quantities (unadjusted vs adjusted model)', async () => {
    const claim = mainClaim(1, 'In the unadjusted model, the C statistic was 0.950 with the genotype score.')
    const fake = fakeAsker([
      (call: { user: string }) => ({
        subclaims: [
          {
            id: `${PAPER}-M1.1`,
            relation: 'contradicts',
            evidenceIds: [idOf(call.user, /\[(P001-E\d+)\] Table 3 \(p\. 7\), row "Model 3/)],
            quote: 'C statistic 0.900 0.901',
            explanation: 'Different value.',
          },
        ],
      }),
    ])
    const { result } = await verify([claim], paperDrafts(), { ask: fake.ask, maxLlmCalls: 5 })
    expect(result[0]!.verdict).toBe('cannot_assess')
    expect(result[0]!.rationale).toMatch(/different quantity/)
  })

  it('returns cannot_assess when the judge finds nothing or paraphrases the quote', async () => {
    const notFound = fakeAsker([{ subclaims: [{ id: `${PAPER}-M1.1`, relation: 'not_found', evidenceIds: [], quote: '', explanation: 'Nothing.' }] }])
    const a = await verify([mainClaim(1, CONCLUSION)], paperDrafts(), { ask: notFound.ask, maxLlmCalls: 5 })
    expect(a.result[0]!.verdict).toBe('cannot_assess')

    const paraphrase = fakeAsker([
      { subclaims: [{ id: `${PAPER}-M1.1`, relation: 'supports', evidenceIds: [], quote: 'C statistics of 0.900 and 0.901', explanation: 'Close.' }] },
    ])
    const b = await verify([mainClaim(1, CONCLUSION)], paperDrafts(), { ask: paraphrase.ask, maxLlmCalls: 5 })
    expect(b.result[0]!.verdict).toBe('cannot_assess')
  })

  it('respects VERIFY_LLM_MAX_CALLS', async () => {
    const fake = fakeAsker([{ subclaims: [{ id: `${PAPER}-M1.1`, relation: 'not_found', evidenceIds: [], quote: '', explanation: 'Nothing.' }] }])
    const claims = [mainClaim(1, CONCLUSION), mainClaim(2, 'The genotype score improved the prediction of diabetes in younger adults.')]
    const { result } = await verify(claims, paperDrafts(), { ask: fake.ask, maxLlmCalls: 1 })
    expect(fake.calls).toHaveLength(1)
    expect(result[1]!.rationale).toMatch(/call limit \(1\) was reached/)
  })
})

describe('verifyAgainstPaper — published corrections', () => {
  it('a value changed by a published correction is contradicted, citing the correction', async () => {
    const correction: EvidenceDraft = {
      source: { kind: 'correction', path: 'supplements/correction.pdf' },
      location: { type: 'supplement', path: 'supplements/correction.pdf', page: 1, table: 'Table 3', row: 'Odds ratio', column: 'With Genotype Score' },
      type: 'numeric',
      text: 'In Table 3, in the data for Odds ratio, the value under With Genotype Score should read 1.21.',
      context: 'Correction notice.',
      section: 'Correction',
      correction: { target: 'Table 3, Odds ratio, With Genotype Score', table: 'Table 3', row: 'Odds ratio', column: 'With Genotype Score', newValue: '1.21' },
    }
    const claim = mainClaim(1, 'The odds ratio for the genotype score was 1.12 (Table 3).')
    const { result } = await verify([claim], [...paperDrafts(), correction])
    expect(result[0]!.verdict).toBe('contradicted')
    expect(result[0]!.citations[0]!.label).toBe('P001 · published correction supplements/correction.pdf · p. 1 · Table 3 · row "Odds ratio" · column "With Genotype Score"')
    expect(result[0]!.evidenceKinds).toContain('correction')
  })
})
