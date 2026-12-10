// Verificación con el artículo completo (modelo simulado) sobre el PDF del paper de prueba: el código
// valida cada cita (literal, no la propia frase, no un resumen que la repite) y la ubica con precisión.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../src/lib/llm.js'
import { readPdf } from '../src/lib/pdf.js'
import type { Claim } from '../src/services/claims.js'
import { buildEvidenceRegistry } from '../src/services/evidence/registry.js'
import type { MainClaim } from '../src/services/review-dossier/types.js'
import type { Submission } from '../src/services/submission.js'
import { createVerifyWholePaper } from '../src/services/verify/whole-paper.js'

const DIR = join(import.meta.dirname, '..', '..', 'eval', 'sleep_app_trial', 'submission')
const refs = { figures: [], tables: [], equations: [], supplementary: [], citations: [], other: [] }
const claim = (number: number, quote: string, section = 'Abstract: Results'): MainClaim => ({
  id: `S-M0${number}`,
  number,
  paperId: 'S',
  page: 1,
  section,
  location: `p. 1, § ${section}`,
  type: 'result',
  importance: 'main',
  statement: quote,
  quote,
  quoteMatch: 'exact',
  references: refs,
  citedReferences: [],
}) satisfies Claim & { number: number }

const CLAIMS = [
  claim(1, 'The PSQI score decreased by 3.17 points with the app and by 0.57 points with usual care, a difference of 2.6 points (95% CI, 2.1 to 3.1; P<0.001).'),
  claim(2, 'Sleep efficiency improved by 9.5 percentage points more with the app than with usual care.'),
  claim(3, 'Greater daily use of the app was correlated with greater improvement (r = 0.41).'),
  claim(4, 'The improvement was maintained at the 6-month follow-up.'),
  claim(5, 'A brief app-based sleep program improved self-reported sleep quality in adults with poor sleep.', 'Abstract: Conclusions'),
]

const ev = (quote: string, page: number, role: 'supports' | 'contradicts' = 'supports') => ({ quote, source: 'paper', page, role })

describe('verifyWholePaper · validation of the model evidence (simulated model)', () => {
  it('keeps primary evidence, rejects the claim itself and summary restatements, and asks again once', async () => {
    const pdf = await readPdf(new Uint8Array(readFileSync(join(DIR, 'paper.pdf'))))
    const submission = { id: 'S', paperFile: 'paper.pdf', files: [{ path: 'paper.pdf', kind: 'pdf', sizeBytes: 1 }], ignored: [] } as unknown as Submission
    const registry = await buildEvidenceRegistry({ paperId: 'S', pdf, paperFile: 'paper.pdf', supplements: [], contextDocs: [], filesDir: DIR, submission })
    const calls: ChatMessage[][] = []
    const complete = async (messages: ChatMessage[]) => {
      calls.push(messages)
      if (calls.length === 1)
        return JSON.stringify({
          results: [
            { claimId: 'S-M01', verdict: 'verified', rationale: 'Results report the same values.', evidence: [ev('the between-group difference was 2.6 points (95% CI, 2.1 to 3.1; P<0.001)', 1)] },
            {
              claimId: 'S-M02',
              verdict: 'contradicted',
              rationale: 'Results and Table 2 give 6.4, not 9.5.',
              evidence: [ev('Sleep efficiency improved by 6.4 percentage points more in the app group than in the usual-care group', 1, 'contradicts'), ev('Change in sleep efficiency, percentage points 8.1 1.7 6.4', 2, 'contradicts')],
            },
            { claimId: 'S-M03', verdict: 'verified', rationale: 'Stated in the abstract.', evidence: [ev('Greater daily use of the app was correlated with greater improvement (r = 0.41).', 1)] },
            { claimId: 'S-M04', verdict: 'verified', rationale: 'The Discussion says so.', evidence: [ev('a brief app-based program improved self-reported sleep quality, and the improvement was maintained at 6 months', 2)] },
            { claimId: 'S-M05', verdict: 'verified', rationale: 'Supported by the results.', evidence: [ev('The app improved sleep in every participant subgroup we examined', 1)] },
          ],
          issues: [
            { kind: 'problem', text: 'The Discussion says the improvement was maintained at 6 months, but no follow-up results are reported (claim 4)', evidence: [{ quote: 'the improvement was maintained at 6 months', source: 'paper', page: 2 }] },
            { kind: 'problem', text: 'An invented inconsistency', evidence: [{ quote: 'Table 3 shows a different sample size of 250 participants', source: 'paper', page: 2 }] },
            { kind: 'missing', text: 'How and when the 6-month follow-up was done', evidence: [] },
          ],
        })
      return JSON.stringify({
        results: [
          { claimId: 'S-M03', verdict: 'verified', rationale: 'The Results report r = 0.41 in the app group.', evidence: [ev('daily use of the app was correlated with improvement in the PSQI score (r = 0.41)', 1)] },
          { claimId: 'S-M04', verdict: 'verified', rationale: 'The Discussion says so.', evidence: [ev('the improvement was maintained at 6 months', 2)] },
          { claimId: 'S-M05', verdict: 'verified', rationale: 'The primary outcome improved.', evidence: [ev('The mean PSQI score decreased by 3.17 points in the app group and by 0.57 points in the usual-care group', 1)] },
        ],
      })
    }

    const result = (await createVerifyWholePaper(complete)({ paperId: 'S', claims: CLAIMS, pdf, paperFile: 'paper.pdf', supplements: [], contextDocs: [], registry, signal: new AbortController().signal, progress: () => {} }))!
    const out = result.verification
    const v = (id: string) => out.find((x) => x.claimId === id)!

    expect(calls).toHaveLength(2)
    expect(calls[0]![1]!.content).toContain('[Page 2]')
    const retry = calls[1]!.at(-1)!.content
    expect(retry).toContain("claim's own sentence")
    expect(retry).toMatch(/restating the claim/)
    expect(retry).toMatch(/not found verbatim/)

    expect(v('S-M01').verdict).toBe('verified')
    expect(v('S-M01').citations[0]!.label).toMatch(/^S · p\. 1 · § Results/)

    expect(v('S-M02').verdict).toBe('contradicted')
    expect(v('S-M02').citations.map((c) => c.label).join(' | ')).toContain('Table 2')

    // Primera respuesta con la propia frase → segunda con la de Resultados.
    expect(v('S-M03').verdict).toBe('verified')
    expect(v('S-M03').citations[0]!.quote).toContain('r = 0.41')

    // La Discusión repite la afirmación sin datos nuevos: no es evidencia.
    expect(v('S-M04').verdict).toBe('cannot_assess')

    // Conclusión sin cifras: respaldada por el resultado principal.
    expect(v('S-M05').verdict).toBe('verified')

    // Problemas: solo los que tienen una cita literal válida; lo que falta, sin cita.
    expect(result.issues.map((i) => i.kind)).toEqual(['problem', 'missing'])
    expect(result.issues[0]!.citations[0]!.label).toMatch(/^S · p. 2 · § Discussion/)
    expect(result.issues[1]!.text).toBe('How and when the 6-month follow-up was done.')
  })

  it('asks again with structured output when the first answer does not fit the schema', async () => {
    const pdf = await readPdf(new Uint8Array(readFileSync(join(DIR, 'paper.pdf'))))
    const submission = { id: 'S', paperFile: 'paper.pdf', files: [{ path: 'paper.pdf', kind: 'pdf', sizeBytes: 1 }], ignored: [] } as unknown as Submission
    const registry = await buildEvidenceRegistry({ paperId: 'S', pdf, paperFile: 'paper.pdf', supplements: [], contextDocs: [], filesDir: DIR, submission })
    const modes: (boolean | undefined)[] = []
    const complete = async (_m: ChatMessage[], _s: Record<string, unknown>, _signal: AbortSignal, structured?: boolean) => {
      modes.push(structured)
      if (!structured) return 'Here is my analysis, sorry: not JSON'
      return JSON.stringify({ results: [{ claimId: 'S-M01', verdict: 'verified', rationale: 'Results report it.', evidence: [ev('the between-group difference was 2.6 points (95% CI, 2.1 to 3.1; P<0.001)', 1)] }] })
    }
    const out = await createVerifyWholePaper(complete)({ paperId: 'S', claims: [CLAIMS[0]!], pdf, paperFile: 'paper.pdf', supplements: [], contextDocs: [], registry, signal: new AbortController().signal, progress: () => {} })
    expect(modes).toEqual([false, true])
    expect(out!.verification[0]!.verdict).toBe('verified')
  })

  it('returns null when the model does not answer (the pipeline falls back to the fragment verification)', async () => {
    const pdf = await readPdf(new Uint8Array(readFileSync(join(DIR, 'paper.pdf'))))
    const submission = { id: 'S', paperFile: 'paper.pdf', files: [{ path: 'paper.pdf', kind: 'pdf', sizeBytes: 1 }], ignored: [] } as unknown as Submission
    const registry = await buildEvidenceRegistry({ paperId: 'S', pdf, paperFile: 'paper.pdf', supplements: [], contextDocs: [], filesDir: DIR, submission })
    const failing = async () => {
      throw new Error('model unavailable')
    }
    const out = await createVerifyWholePaper(failing)({ paperId: 'S', claims: CLAIMS, pdf, paperFile: 'paper.pdf', supplements: [], contextDocs: [], registry, signal: new AbortController().signal, progress: () => {} })
    expect(out).toBeNull()
  })
})
