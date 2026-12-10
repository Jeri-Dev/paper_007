import { describe, expect, it } from 'vitest'
import { localeOf, pluralize, translate } from '@/lib/i18n'
import { ES } from '@/lib/i18n/es'

describe('i18n', () => {
  it('returns the English text in English and when a Spanish entry is missing', () => {
    expect(translate('en', 'How it works')).toBe('How it works')
    expect(translate('es', 'A text nobody translated')).toBe('A text nobody translated')
  })

  it('fills placeholders in both languages', () => {
    expect(translate('en', '{count} files ignored', { count: 3 })).toBe('3 files ignored')
    expect(translate('es', 'Paper {n} of {total}', { n: 1, total: 2 })).toMatch(/1.*2/)
  })

  it('pluralizes with the English forms as keys', () => {
    expect(pluralize('en', 1, 'main claim')).toBe('1 main claim')
    expect(pluralize('en', 3, 'main claim')).toBe('3 main claims')
  })

  it('keeps every placeholder of the English key in its Spanish entry', () => {
    for (const [en, es] of Object.entries(ES)) {
      const keys = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
      expect(keys(es), en).toEqual(keys(en))
    }
  })

  it('maps languages to locales', () => {
    expect(localeOf('en')).toBe('en-US')
    expect(localeOf('es')).toBe('es-ES')
  })
})
