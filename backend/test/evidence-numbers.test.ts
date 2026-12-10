// Números de las evidencias: notación científica con ×10, menos unicode, miles, intervalos de confianza.

import { describe, expect, it } from 'vitest'
import { hasReportedNumber, matchQuality, numberMatches, numberWeight, parseNumbers } from '../src/services/evidence/numbers.js'

const one = (s: string) => {
  const p = parseNumbers(s)
  expect(p, s).toHaveLength(1)
  return p[0]!
}

describe('parseNumbers', () => {
  it('reads scientific notation written with ×10 and a unicode minus', () => {
    const n = one('P = 4.6×10−5')
    expect(n).toMatchObject({ raw: '4.6×10−5', scientific: true, decimals: 6 })
    expect(n.value).toBeCloseTo(4.6e-5, 12)
    expect(one('1.0×10−48').value).toBeCloseTo(1e-48, 60)
    expect(one('6.7 x 10^-6').value).toBeCloseTo(6.7e-6, 12)
    expect(one('2 x 10^5').value).toBe(200000)
    expect(one('4.6E−5').value).toBeCloseTo(4.6e-5, 12)
    // "×10 5" sin signo ni "^" es ambiguo: no es notación científica.
    expect(parseNumbers('2 x 10 cm').map((n) => n.value)).toEqual([2, 10])
  })

  it('reads thousands, decimals, ranges and "28-year"', () => {
    expect(one('1,562 participants').value).toBe(1562)
    expect(one('C statistic 0.534').value).toBe(0.534)
    expect(one('the 28-year cumulative incidence').value).toBe(28)
    expect(parseNumbers('17.7±2.7').map((n) => n.value)).toEqual([17.7, 2.7])
  })

  it('parses confidence intervals as positive bounds and flags the confidence level', () => {
    const p = parseNumbers('(95% CI 1.12–1.61)')
    expect(p.map((n) => n.value)).toEqual([95, 1.12, 1.61])
    expect(p[0]!.ciLevel).toBe(true)
    expect(p[1]!.ciLevel).toBe(false)
    expect(parseNumbers('1.07 to 1.17 (95% confidence interval)')[2]!.ciLevel).toBe(true)
    expect(numberWeight(p[0]!)).toBeLessThan(numberWeight(p[1]!))
  })

  it('detects reported numbers (not years, small integers or CI levels)', () => {
    expect(hasReportedNumber(parseNumbers('type 2 diabetes in 2008'))).toBe(false)
    expect(hasReportedNumber(parseNumbers('95% CI'))).toBe(false)
    expect(hasReportedNumber(parseNumbers('255 cases'))).toBe(true)
  })
})

describe('number matching', () => {
  it('is rounding-aware in the direction of the query', () => {
    expect(numberMatches(one('0.53'), one('0.534'))).toBe(true)
    expect(numberMatches(one('0.534'), one('0.53'))).toBe(false)
    expect(numberMatches(one('4.6×10−5'), one('0.000046'))).toBe(true)
    expect(numberMatches(one('4.6×10−5'), one('4.9×10−5'))).toBe(false)
    expect(numberMatches(one('1,562'), one('1562'))).toBe(true)
  })

  it('does not match an integer against a decimal, except percentages (weakly)', () => {
    expect(numberMatches(one('1'), one('1.12'))).toBe(false)
    expect(matchQuality(one('4%'), one('4.1%'))).toBe(0.7)
    expect(matchQuality(one('4.1%'), one('4.1'))).toBe(0.4)
    expect(matchQuality(one('4%'), one('4'))).toBe(0.4)
    expect(matchQuality(one('65.0%'), one('0.650'))).toBe(1)
    expect(matchQuality(one('0.649'), one('64.9%'))).toBe(1)
  })
})
