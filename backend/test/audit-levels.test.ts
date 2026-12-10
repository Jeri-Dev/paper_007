import { describe, expect, it } from 'vitest'
import { createRunAudit } from '../src/services/audit/run.js'
import { aggregateExternal, aggregatePaper, aggregateReproduction, decideStatus, type ClaimLevelStatuses } from '../src/services/audit/status.js'
import type { DataArtifacts, ReferencesArtifacts } from '../src/services/checks/types.js'
import { auditInput, caption, cell, checks, claim, contextNote, correction, fakeRegistry, finding, sentence } from './fixtures/audit/fake-registry.js'

const run = createRunAudit({ maxLlmCalls: 0 })

describe('level 2: published corrections', () => {
  const row = (value: string) =>
    claim({
      id: 'C1',
      page: 3,
      section: 'Table 2. Genetic loci.',
      statement: `Table 2 — rs864745: Published P Value = ${value}`,
      quote: `rs864745 JAZF1 1.10 ${value}`,
      tableRow: { table: 'Table 2. Genetic loci.', labelHeader: 'SNP', label: 'rs864745', cells: [{ header: 'Published P Value', value }] },
    })
  const fix = correction('in the data for rs864745, the value under Published P Value should read 4.6×10−5.', {
    target: 'Table 2, rs864745, Published P Value',
    table: 'Table 2',
    row: 'rs864745',
    column: 'Published P Value',
    newValue: '4.6×10−5',
  })

  it('a correction that changes the value → corrected → CONTRADICTED, quoting the correction', async () => {
    const registry = fakeRegistry([cell(3, 'Table 2', 'rs864745', 'Published P Value', '4.6×10−6'), fix])
    const { audits } = await run(auditInput({ claims: [row('4.6×10−6')], registry }))
    expect(audits[0]!.levels.consistency.status).toBe('corrected')
    expect(audits[0]!.status).toBe('CONTRADICTED')
    expect(audits[0]!.justification).toContain('should read 4.6×10−5')
    expect(audits[0]!.methods).toContain('correction-check')
  })

  it('a claim that already shows the corrected value is consistent, not corrected', async () => {
    const registry = fakeRegistry([cell(3, 'Table 2', 'rs864745', 'Published P Value', '4.6×10−5'), fix])
    const { audits } = await run(auditInput({ claims: [row('4.6×10−5')], registry }))
    expect(audits[0]!.levels.consistency.status).toBe('consistent')
    expect(audits[0]!.status).toBe('SUPPORTED_IN_PAPER')
  })

  it('parses unstructured correction text too', async () => {
    const plain = correction('In Table 2, the footnote symbol should be deleted, and in the data for rs864745, the value under Published P Value should read 4.6×10−5.')
    const registry = fakeRegistry([plain])
    const { audits } = await run(auditInput({ claims: [row('4.6×10−6')], registry }))
    expect(audits[0]!.levels.consistency.status).toBe('corrected')
  })

  it('a figure panel declared incorrect without values is noted, not counted as a contradiction', async () => {
    const fig = correction('In Figure 1, Panel A, the curves are incorrect relative to the y axis.', { target: 'Figure 1, Panel A', figure: 'Figure 1' })
    const registry = fakeRegistry([caption(6, 'Figure 1', 'Panel A shows the distribution of the genotype score.'), fig])
    const c = claim({ id: 'C1', page: 6, section: 'Results', statement: 'Panel A of Figure 1 shows the distribution of the genotype score.', references: { figures: ['Figure 1'] } as never })
    const { audits } = await run(auditInput({ claims: [c], registry }))
    expect(audits[0]!.status).not.toBe('CONTRADICTED')
    expect(audits[0]!.justification).toMatch(/published correction concerns this/)
  })
})

describe('level 4: reproduction', () => {
  const registry = fakeRegistry([sentence(5, 'Results', 'The C statistic was 0.534 without the score and 0.581 with the score, and 255 cases occurred.')])
  const c = claim({ id: 'C1', page: 5, statement: 'The C statistic was 0.534 without the score and 0.581 with the score, and 255 cases occurred.' })
  const artifacts = (matches: string[]): DataArtifacts => ({
    rAvailable: false, rVersion: null, pythonAvailable: false, pythonVersion: null, runs: [], datasets: [],
    matches: matches.map((value) => ({ claimId: 'C1', value, source: { type: 'file', path: 'data/t3.csv' } })),
  })

  it('maps verified, contradicted and partial data findings per subclaim', async () => {
    const verified = finding({ id: 'F1', check: 'data', verdict: 'verified', claimIds: ['C1'], title: 'Numbers reproduced from the submitted data' })
    let { audits } = await run(auditInput({ claims: [c], registry, findings: [verified], findingEvidence: new Map([['F1', ['P-X']]]), checks: checks({ data: { artifacts: artifacts(['0.534', '0.581', '255']) } }) }))
    expect(audits[0]!.subclaims.map((s) => s.levels.reproduction.status)).toEqual(['reproduced', 'reproduced', 'reproduced'])
    expect(audits[0]!.status).toBe('REPRODUCED')

    const contradicted = finding({ id: 'F2', check: 'data', verdict: 'contradicted', claimIds: ['C1'], title: 'Reported 0.581 differs', detail: 'The paper reports 0.581 for the mean of c, but line 3 gives 0.612.\n0.534 matches the mean of column a' })
    ;({ audits } = await run(auditInput({ claims: [c], registry, findings: [contradicted], checks: checks({ data: { artifacts: artifacts(['0.534']) } }) })))
    expect(audits[0]!.subclaims.map((s) => s.levels.reproduction.status)).toEqual(['reproduced', 'contradicted', 'not_attempted'])
    expect(audits[0]!.status).toBe('CONTRADICTED')

    const partial = finding({ id: 'F3', check: 'data', verdict: 'cannot_assess', claimIds: ['C1'], title: 'Only 1 of 3 numbers reproduced from the submitted data' })
    const c2 = claim({ id: 'C1', page: 5, statement: 'The C statistic was 0.534 (95% CI 0.502 to 0.565).' })
    const reg2 = fakeRegistry([sentence(5, 'Results', c2.statement)])
    ;({ audits } = await run(auditInput({ claims: [c2], registry: reg2, findings: [partial], checks: checks({ data: { artifacts: artifacts(['0.534']) } }) })))
    expect(audits[0]!.levels.reproduction.status).toBe('not_reproduced')
    expect(audits[0]!.status).toBe('NOT_INDEPENDENTLY_REPRODUCED')
  })

  it('numbers absent from unrelated data, or no data check, are not_attempted (never not_reproduced)', async () => {
    const absent = finding({ id: 'F4', check: 'data', verdict: 'cannot_assess', claimIds: ['C1'], title: 'Numbers not found in the submitted data or code outputs' })
    let { audits } = await run(auditInput({ claims: [c], registry, findings: [absent] }))
    expect(audits[0]!.levels.reproduction.status).toBe('not_attempted')
    expect(audits[0]!.status).toBe('SUPPORTED_IN_PAPER')
    ;({ audits } = await run(auditInput({ claims: [c], registry, checks: checks({ data: { status: 'skipped', reason: 'Not selected for this review' } }) })))
    expect(audits[0]!.levels.reproduction.status).toBe('not_attempted')
    expect(audits[0]!.levels.reproduction.note).toMatch(/Not selected/)
  })

  it('names the missing resource and explains transcribed data from the README', async () => {
    const reg = fakeRegistry([
      sentence(5, 'Results', 'The C statistic was 0.534 in the sex-adjusted model.'),
      contextNote('data/ contains CSVs made from the paper’s published summary numbers. Participant-level data are under controlled access in dbGaP.'),
    ])
    const c3 = claim({ id: 'C1', page: 5, statement: 'The C statistic was 0.534 in the sex-adjusted model.' })
    const absent = finding({ id: 'F4', check: 'data', verdict: 'cannot_assess', claimIds: ['C1'], title: 'Numbers not found in the submitted data or code outputs' })
    const { audits } = await run(auditInput({ claims: [c3], registry: reg, findings: [absent] }))
    expect(audits[0]!.missingResource).toBe('participant-level data (controlled access)')
    expect(audits[0]!.levels.reproduction.note).toMatch(/transcriptions of the paper's published summary numbers/)
  })
})

describe('level 3: external sources', () => {
  const registry = fakeRegistry([sentence(5, 'Results', 'The mean score was 17.7 in cases.')])
  const c = claim({ id: 'C1', page: 5, statement: 'The mean score was 17.7 in cases.' })

  it('web verified → corroborated → EXTERNALLY_CORROBORATED; contradicted → CONTRADICTED; inconclusive → not_found', async () => {
    const web = finding({ id: 'F1', check: 'web', verdict: 'verified', claimIds: ['C1'], title: 'Independent web source supports the claim', sources: [{ type: 'web', url: 'https://x', quote: 'mean genotype score of 17.7' }] })
    let { audits } = await run(auditInput({ claims: [c], registry, findings: [web] }))
    expect(audits[0]!.levels.external.status).toBe('corroborated')
    expect(audits[0]!.status).toBe('EXTERNALLY_CORROBORATED')
    expect(audits[0]!.methods).toContain('web-search')

    const contra = finding({ id: 'F2', check: 'references', verdict: 'contradicted', claimIds: ['C1'], title: 'Cited work states the opposite' })
    ;({ audits } = await run(auditInput({ claims: [c], registry, findings: [contra] })))
    expect(audits[0]!.status).toBe('CONTRADICTED')
    expect(audits[0]!.methods).toContain('reference-lookup')

    const refs: ReferencesArtifacts = {
      lookups: [{ entryId: 'R1', status: 'found', source: 'web', matched: { title: 'Prior work', year: 2007, authors: [], venue: null, doi: null, url: null, abstract: 'x' }, mismatches: [], attributions: [{ claimId: 'C1', verdict: 'cannot_assess', explanation: 'Not covered.' }] }],
    }
    ;({ audits } = await run(auditInput({ claims: [c], registry, checks: checks({ references: { artifacts: refs } }) })))
    expect(audits[0]!.levels.external.status).toBe('not_found')
    expect(audits[0]!.status).toBe('SUPPORTED_IN_PAPER')

    ;({ audits } = await run(auditInput({ claims: [c], registry })))
    expect(audits[0]!.levels.external.status).toBe('not_attempted')
  })
})

describe('status precedence (CONTRACT v3.2)', () => {
  const base: ClaimLevelStatuses = { paper: 'supported', consistency: 'not_applicable', external: 'not_attempted', reproduction: 'not_attempted' }
  const cases: [Partial<ClaimLevelStatuses>, string][] = [
    [{ paper: 'contradicted' }, 'CONTRADICTED'],
    [{ consistency: 'inconsistent' }, 'CONTRADICTED'],
    [{ consistency: 'corrected' }, 'CONTRADICTED'],
    [{ reproduction: 'contradicted' }, 'CONTRADICTED'],
    [{ external: 'contradicted', reproduction: 'reproduced' }, 'CONTRADICTED'],
    [{ reproduction: 'reproduced', external: 'corroborated' }, 'REPRODUCED'],
    [{ external: 'corroborated' }, 'EXTERNALLY_CORROBORATED'],
    [{ external: 'corroborated', reproduction: 'not_reproduced' }, 'EXTERNALLY_CORROBORATED'],
    [{ reproduction: 'not_reproduced' }, 'NOT_INDEPENDENTLY_REPRODUCED'],
    [{ consistency: 'consistent', external: 'not_found' }, 'SUPPORTED_IN_PAPER'],
    [{ paper: 'partial', reproduction: 'reproduced' }, 'PARTIALLY_SUPPORTED'],
    [{ paper: 'not_located', external: 'corroborated' }, 'NOT_LOCATED'],
    [{ paper: 'not_located' }, 'NOT_LOCATED'],
  ]
  it.each(cases)('%o → %s', (levels, expected) => {
    expect(decideStatus({ ...base, ...levels })).toBe(expected)
  })

  it('aggregates subclaim levels into the claim', () => {
    const l = <S>(status: S) => ({ status, evidenceIds: [], note: '' })
    expect(aggregatePaper([l('supported'), l('supported')]).status).toBe('supported')
    expect(aggregatePaper([l('supported'), l('not_located')]).status).toBe('partial')
    expect(aggregatePaper([l('partial'), l('not_located')]).status).toBe('partial')
    expect(aggregatePaper([l('supported'), l('contradicted')]).status).toBe('contradicted')
    expect(aggregatePaper([l('not_located'), l('not_located')]).status).toBe('not_located')
    expect(aggregateReproduction([l('reproduced'), l('reproduced')]).status).toBe('reproduced')
    expect(aggregateReproduction([l('reproduced'), l('not_attempted')]).status).toBe('not_attempted')
    expect(aggregateReproduction([l('reproduced'), l('not_reproduced')]).status).toBe('not_reproduced')
    expect(aggregateExternal([l('corroborated'), l('not_found')]).status).toBe('not_found')
    expect(aggregateExternal([l('corroborated'), l('corroborated')]).status).toBe('corroborated')
  })
})
