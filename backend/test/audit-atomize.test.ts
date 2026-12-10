import { describe, expect, it } from 'vitest'
import { atomize } from '../src/services/audit/atomize.js'
import { dataNumbers, sameValue, extractAuditNumbers } from '../src/services/audit/numbers.js'
import { claim } from './fixtures/audit/fake-registry.js'

const num = (s: string) => extractAuditNumbers(s)[0]!

describe('numbers', () => {
  it('keeps scientific notation as one number and drops identifiers and CI levels', () => {
    expect(dataNumbers('rs864745 P = 4.6×10−5 in Model 3 (95% CI, 1.07 to 1.17)').map((n) => n.raw)).toEqual(['4.6×10−5', '1.07', '1.17'])
    expect(dataNumbers('examinations 1 and 2, 3 and 4, and type 2 diabetes').map((n) => n.raw)).toEqual([])
    expect(dataNumbers('In Model 3, 20 of 24 cases').map((n) => n.raw)).toEqual(['20', '24'])
  })

  it('matches rounded values but not extreme roundings or p-values as percents', () => {
    expect(sameValue(num('0.6'), num('0.62'))).toBe(true)
    expect(sameValue(num('4%'), num('4.1%'))).toBe(true)
    expect(sameValue(num('2.27'), num('2.26'))).toBe(false)
    expect(sameValue(num('1'), num('0.58'))).toBe(false)
    expect(sameValue(num('2'), num('2.2'))).toBe(false)
    expect(sameValue(num('0.11'), num('11%'))).toBe(false)
    expect(sameValue(num('23.4%'), num('0.234'))).toBe(true)
    expect(sameValue(num('4.6×10−5'), num('4.6×10−5'))).toBe(true)
    expect(sameValue(num('4.6×10−5'), num('4.7×10−5'))).toBe(false)
  })
})

describe('atomize', () => {
  it('splits a compound claim into independent propositions with verbatim quotes, keeping the original', () => {
    const c = claim({ id: 'C1', statement: 'There were 255 new cases of diabetes during 28 years of follow-up.' })
    const atoms = atomize(c)
    expect(atoms.map((a) => a.text)).toEqual(['There were 255 new cases of diabetes', 'During 28 years of follow-up.'])
    expect(atoms.map((a) => a.numbers)).toEqual([['255'], ['28']])
    for (const a of atoms) expect(c.quote).toContain(a.quote)
    expect(atoms.map((a) => a.id)).toEqual(['C1.1', 'C1.2'])
  })

  it('keeps an estimate together with its CI and p-value, and completes elliptical parts', () => {
    const atoms = atomize(claim({ id: 'C2', statement: 'The C statistic was 0.534 without the genotype score and 0.581 with the score (P = 0.01).' }))
    expect(atoms).toHaveLength(2)
    expect(atoms[1]!.text).toBe('The C statistic was 0.581 with the score (P = 0.01).')
    expect(atoms[1]!.numbers).toEqual(['0.581', '0.01'])
    const or = atomize(claim({ id: 'C3', statement: 'The sex-adjusted odds ratio for diabetes was 1.12 per risk allele (95% CI, 1.07 to 1.17).' }))
    expect(or).toHaveLength(1)
    expect(or[0]!.numbers).toEqual(['1.12', '1.07', '1.17'])
  })

  it('keeps comparisons and counts with their base together', () => {
    const cmp = atomize(claim({ id: 'C4', statement: 'The mean score was higher among cases (17.7±2.7) than among controls (17.1±2.6) (P<0.001).' }))
    expect(cmp).toHaveLength(1)
    const count = atomize(claim({ id: 'C5', statement: 'The incidence was based on 41 cases among 605 participants.' }))
    expect(count).toHaveLength(1)
  })

  it('does not split "respectively" lists or ranges', () => {
    expect(atomize(claim({ id: 'C6', statement: 'Ages were 35, 42 and 50 years in periods 1, 2 and 3, respectively.' }))).toHaveLength(1)
    expect(atomize(claim({ id: 'C7', statement: 'Participants were between 28 and 62 years of age.' }))).toHaveLength(1)
  })

  it('turns a table-row claim into one subclaim per cell', () => {
    const c = claim({
      id: 'C8',
      statement: 'Table 1 — Age (yr): ...',
      quote: 'Age (yr) 35±9.1 42±9.6 —',
      tableRow: {
        table: 'Table 1. Characteristics of Participants.',
        labelHeader: 'Characteristic',
        label: 'Age (yr)',
        cells: [
          { header: 'Period 1', value: '35±9.1' },
          { header: 'Period 2', value: '42±9.6' },
          { header: 'Period 3', value: '—' },
        ],
      },
    })
    const atoms = atomize(c)
    expect(atoms.map((a) => a.text)).toEqual(['Table 1 — Age (yr), Period 1: 35±9.1', 'Table 1 — Age (yr), Period 2: 42±9.6'])
    expect(atoms[0]!.quote).toBe('35±9.1')
    expect(atoms[0]!.numbers).toEqual(['35', '9.1'])
    expect(atoms[0]!.cell?.tableLabel).toBe('Table 1')
  })

  it('keeps a purely qualitative claim as a single subclaim', () => {
    const s = 'Genetic information appeared useful in youth, and it did not help refine prediction in adulthood.'
    const atoms = atomize(claim({ id: 'C9', statement: s }))
    expect(atoms).toHaveLength(1)
    expect(atoms[0]!.text).toBe(s)
  })
})
