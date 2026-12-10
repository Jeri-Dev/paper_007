import { afterEach, describe, expect, it } from 'vitest'
import { CLAIM_DEPTHS, DEFAULT_DEPTH, isClaimDepth, loadDepth, saveDepth } from '@/lib/claim-depth'

const store = new Map<string, string>()
globalThis.localStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
  key: () => null,
  length: 0,
} as Storage

afterEach(() => store.clear())

describe('claim depth', () => {
  it('offers 8, 12 and 15 claims, never more than the backend accepts', () => {
    expect(CLAIM_DEPTHS.map((d) => d.value)).toEqual([8, 12, 15])
    expect(Math.max(...CLAIM_DEPTHS.map((d) => d.value))).toBeLessThanOrEqual(15)
  })

  it('remembers the choice and ignores invalid stored values', () => {
    expect(loadDepth()).toBe(DEFAULT_DEPTH)
    saveDepth(12)
    expect(loadDepth()).toBe(12)
    store.set('paper007.maxClaims', '40')
    expect(loadDepth()).toBe(DEFAULT_DEPTH)
    expect(isClaimDepth(15)).toBe(true)
    expect(isClaimDepth(9)).toBe(false)
  })
})
