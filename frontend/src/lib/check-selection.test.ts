import { describe, expect, it } from 'vitest'
import type { CheckKind } from '@/lib/api'
import { normalizeChecks, parseStoredChecks, toggleCheck } from '@/lib/check-selection'

const ALL: CheckKind[] = ['references', 'data']

describe('check selection', () => {
  it('defaults to both optional checks when nothing (or garbage) was stored', () => {
    expect(parseStoredChecks(null)).toEqual(ALL)
    expect(parseStoredChecks('not json')).toEqual(ALL)
    expect(parseStoredChecks('{"a":1}')).toEqual(ALL)
  })

  it('keeps a stored choice, in pipeline order, dropping kinds that no longer exist', () => {
    expect(parseStoredChecks('["data","references","bogus","data"]')).toEqual(['references', 'data'])
    // A choice stored before v4 (internal and web checks are gone).
    expect(parseStoredChecks('["internal","web","data"]')).toEqual(['data'])
    expect(parseStoredChecks('[]')).toEqual([])
    expect(normalizeChecks('data')).toBeNull()
  })

  it('toggles a check on and off', () => {
    expect(toggleCheck(ALL, 'references', false)).toEqual(['data'])
    expect(toggleCheck(['data'], 'references', true)).toEqual(['references', 'data'])
    expect(toggleCheck(['data'], 'data', true)).toEqual(['data'])
  })
})
