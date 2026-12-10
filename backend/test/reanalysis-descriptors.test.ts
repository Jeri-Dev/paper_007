// Números de una afirmación que no son resultados (rangos, duraciones, diseños): no se recalculan ni se
// listan como "no calculables".

import { describe, expect, it } from 'vitest'
import { boundOf, isDescriptorNumber } from '../src/services/reanalysis/descriptors.js'

describe('isDescriptorNumber', () => {
  it('treats ranges, durations and design figures as descriptors', () => {
    expect(isDescriptorNumber('12-28', 'Amino acids 12-28 of the βA4 peptide are required.')).toBe(true)
    expect(isDescriptorNumber('6', 'The improvement was maintained at the 6-month follow-up.')).toBe(true)
    expect(isDescriptorNumber('10', 'Sensitivity was estimated with 10-fold cross-validation.')).toBe(true)
  })

  it('keeps results', () => {
    expect(isDescriptorNumber('55%', 'We estimate the sensitivity of CancerSEEK to be 55% among all eight cancer types.')).toBe(false)
    expect(isDescriptorNumber('2.44', 'The frequency was 0.50 ± 0.06 in 30 patients (Z = 2.44, P = 0.014).')).toBe(false)
    expect(isDescriptorNumber('30', 'The frequency was 0.50 ± 0.06 in 30 patients (Z = 2.44, P = 0.014).')).toBe(false)
  })
})

describe('boundOf', () => {
  it('reads lower and upper bounds written before the number', () => {
    expect(boundOf('50', 'we wanted to evaluate at least 50 examples of each cancer type')).toBe('>=')
    expect(boundOf('5', 'fewer than 5 patients withdrew')).toBe('<=')
    expect(boundOf('70%', 'positive in a median of 70% of the eight cancer types')).toBeNull()
  })
})
