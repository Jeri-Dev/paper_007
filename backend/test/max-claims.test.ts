// Profundidad elegida al subir: máximo de afirmaciones principales por artículo (1–15).

import { describe, expect, it } from 'vitest'
import { mainClaimsSystemPrompt } from '../src/prompts/main-claims.js'
import { MAX_CLAIMS_LIMIT, parseManifest } from '../src/services/submission.js'

const manifest = (extra: Record<string, unknown>) => JSON.stringify({ papers: [{ files: [{ index: 0, path: 'paper.pdf' }] }], ...extra })

describe('maxClaims in the manifest', () => {
  it('accepts 1 to 15 and leaves it out when absent', () => {
    expect(parseManifest(manifest({ maxClaims: 12 }), 1).maxClaims).toBe(12)
    expect(parseManifest(manifest({ maxClaims: MAX_CLAIMS_LIMIT }), 1).maxClaims).toBe(15)
    expect(parseManifest(manifest({}), 1).maxClaims).toBeUndefined()
  })

  it('rejects values above the limit or not integers', () => {
    expect(() => parseManifest(manifest({ maxClaims: 16 }), 1)).toThrow(/maxClaims/)
    expect(() => parseManifest(manifest({ maxClaims: 7.5 }), 1)).toThrow(/maxClaims/)
  })
})

describe('main-claims prompt by depth', () => {
  it('keeps the headline-only instructions up to 8 claims', () => {
    expect(mainClaimsSystemPrompt(8)).not.toMatch(/Broader review/)
    expect(mainClaimsSystemPrompt(8)).toMatch(/Never return more than 8 claims/)
  })

  it('asks for important secondary findings with numbers above 8, without padding', () => {
    const p = mainClaimsSystemPrompt(15)
    expect(p).toMatch(/Broader review requested \(up to 15 claims\)/)
    expect(p).toMatch(/Never return more than 15 claims/)
    expect(p).toMatch(/Never pad the list/)
  })
})
