import { describe, expect, it } from 'vitest'
import type { LlmAsker } from '../src/lib/llm-ask.js'
import { createRunAudit, auditLlmMaxCalls } from '../src/services/audit/run.js'
import { qualifierConflict } from '../src/services/audit/judge.js'
import { auditInput, caption, cell, claim, fakeRegistry, sentence } from './fixtures/audit/fake-registry.js'

/** Modelo falso: registra las llamadas y responde con lo que devuelva `reply`. */
function fakeAsk(reply: (user: string) => unknown) {
  const calls: { system: string; user: string }[] = []
  const ask: LlmAsker = async ({ system, user, schema }) => {
    calls.push({ system, user })
    const parsed = schema.safeParse(reply(user))
    return parsed.success ? parsed.data : null
  }
  return { ask, calls }
}

const ABSTRACT = 'There were 255 new cases of diabetes during 28 years of follow-up.'

describe('level 1: own location vs summary', () => {
  it('a Results sentence documents itself (evidence = own location in the registry)', async () => {
    const own = sentence(5, 'Results', 'Through the end of follow-up, 255 cases of diabetes accumulated over 6130 person-examinations.')
    const registry = fakeRegistry([own])
    const c = claim({ id: 'C1', page: 5, section: 'Results', statement: 'Through the end of follow-up, 255 cases of diabetes accumulated over 6130 person-examinations.' })
    const { audits } = await createRunAudit({ maxLlmCalls: 0 })(auditInput({ claims: [c], registry }))
    expect(audits[0]!.status).toBe('SUPPORTED_IN_PAPER')
    expect(audits[0]!.levels.paper.status).toBe('supported')
    expect(audits[0]!.evidenceIds).toContain(own.id)
    expect(audits[0]!.original).toBe(c.statement)
    expect(registry.links).toContainEqual([own.id, 'C1'])
  })

  it('an Abstract claim is never supported by its own sentence (NOT_LOCATED with where it searched)', async () => {
    const own = sentence(1, 'Abstract', ABSTRACT)
    const registry = fakeRegistry([own, sentence(2, 'Methods', 'Participants gave written informed consent.')])
    const c = claim({ id: 'C1', page: 1, section: 'Abstract', statement: ABSTRACT })
    const { audits } = await createRunAudit({ maxLlmCalls: 0 })(auditInput({ claims: [c], registry }))
    expect(audits[0]!.status).toBe('NOT_LOCATED')
    expect(audits[0]!.evidenceIds).not.toContain(own.id)
    expect(audits[0]!.subclaims[0]!.justification).toMatch(/Searched the full text .*excluding the claim's own sentence/)
  })

  it('supports each part of an Abstract claim from different places of the paper', async () => {
    const registry = fakeRegistry([
      sentence(1, 'Abstract', ABSTRACT),
      sentence(5, 'Results', 'Through the end of follow-up, 255 cases of diabetes accumulated over 6130 person-examinations.'),
      caption(6, 'Figure 1', 'Panel A shows participants in whom diabetes developed over a period of 28 years of follow-up.'),
    ])
    const c = claim({ id: 'C1', page: 1, section: 'Abstract', statement: ABSTRACT })
    const { audits } = await createRunAudit({ maxLlmCalls: 0 })(auditInput({ claims: [c], registry }))
    expect(audits[0]!.subclaims.map((s) => s.status)).toEqual(['SUPPORTED_IN_PAPER', 'SUPPORTED_IN_PAPER'])
    expect(audits[0]!.status).toBe('SUPPORTED_IN_PAPER')
    expect(audits[0]!.methods).toEqual(expect.arrayContaining(['text-search', 'figure-lookup']))
  })

  it('finds an estimate and its CI in neighbouring table cells; partial when only some numbers are found', async () => {
    const t = 'Table 3'
    const registry = fakeRegistry([
      cell(7, t, 'Model 1: adjusted for sex › Genotype score › Odds ratio', 'With genotype score', '1.12'),
      cell(7, t, 'Model 1: adjusted for sex › Genotype score › 95% CI', 'With genotype score', '1.07–1.17'),
    ])
    const full = claim({ id: 'C1', page: 1, section: 'Abstract', statement: 'The sex-adjusted odds ratio for diabetes was 1.12 per genotype score point (95% CI, 1.07 to 1.17).' })
    const partial = claim({ id: 'C2', page: 1, section: 'Abstract', statement: 'The sex-adjusted odds ratio for diabetes was 1.12 per genotype score point (95% CI, 1.04 to 1.21).' })
    const { audits } = await createRunAudit({ maxLlmCalls: 0 })(auditInput({ claims: [full, partial], registry }))
    expect(audits[0]!.status).toBe('SUPPORTED_IN_PAPER')
    expect(audits[0]!.methods).toContain('table-lookup')
    expect(audits[1]!.status).toBe('PARTIALLY_SUPPORTED')
    expect(audits[1]!.subclaims[0]!.justification).toMatch(/Only 1\.12 found/)
  })

  it('does not accept a number that only matches by chance (shared terms required)', async () => {
    const registry = fakeRegistry([sentence(4, 'Methods', 'Blood samples were stored at 255 sites in total freezers.')])
    const c = claim({ id: 'C1', page: 1, section: 'Abstract', statement: 'There were 255 new cases of diabetes.' })
    const { audits } = await createRunAudit({ maxLlmCalls: 0 })(auditInput({ claims: [c], registry }))
    expect(audits[0]!.status).toBe('NOT_LOCATED')
  })
})

describe('LLM judge', () => {
  const results = sentence(6, 'Results', 'The genotype score did not improve discrimination in the model adjusted for clinical risk factors.')
  const other = sentence(7, 'Results', 'Parental diabetes and the genotype score were independently associated with risk.')

  it('asks once per claim for all unresolved subclaims and validates the quotes', async () => {
    const registry = fakeRegistry([sentence(10, 'Discussion', 'x'), results, other])
    const c = claim({
      id: 'C1',
      page: 10,
      section: 'Discussion',
      statement: 'The genotype score did not improve discrimination with clinical risk factors; parental diabetes and the genotype score were independently associated with risk.',
    })
    // Dos proposiciones cualitativas separadas por ";" no se dividen (sin números): se fuerza con un número en cada una.
    const c2 = { ...c, statement: 'The genotype score did not improve discrimination in 3 clinical models; parental diabetes and the genotype score were independently associated with risk in 2 analyses.' }
    const { ask, calls } = fakeAsk(() => ({
      subclaims: [
        { id: 'C1.1', relation: 'supports', evidenceIds: [results.id], quote: 'did not improve discrimination in the model', explanation: 'States it.' },
        { id: 'C1.2', relation: 'supports', evidenceIds: [other.id], quote: 'invented sentence that is not in the passage', explanation: 'Made up.' },
      ],
    }))
    const { audits } = await createRunAudit({ ask, maxLlmCalls: 5 })(auditInput({ claims: [c2], registry }))
    expect(calls).toHaveLength(1)
    expect(calls[0]!.user).toContain('C1.1')
    expect(calls[0]!.user).toContain('C1.2')
    expect(calls[0]!.user).toContain(results.id)
    expect(calls[0]!.system).toMatch(/adjusted and an unadjusted model/)
    expect(calls[0]!.system).toMatch(/General knowledge/)
    const [s1, s2] = audits[0]!.subclaims
    expect(s1!.levels.paper.status).toBe('partial') // "supports" sin los números de la subafirmación → parcial
    expect(s1!.levels.paper.evidenceIds).toContain(results.id)
    expect(s2!.levels.paper.status).toBe('not_located') // cita inventada → rechazada
    expect(s2!.justification).toMatch(/quote not found/)
    expect(audits[0]!.methods).toContain('llm-judge')
    expect(audits[0]!.status).toBe('PARTIALLY_SUPPORTED')
  })

  it('accepts a validated qualitative support', async () => {
    const registry = fakeRegistry([results])
    const c = claim({ id: 'C1', page: 10, section: 'Discussion', statement: 'Adding the genotype score to clinical risk factors did not improve discrimination.' })
    const { ask } = fakeAsk(() => ({
      subclaims: [{ id: 'C1.1', relation: 'supports', evidenceIds: [results.id], quote: 'The genotype score did not improve discrimination', explanation: 'Same finding.' }],
    }))
    const { audits } = await createRunAudit({ ask, maxLlmCalls: 5 })(auditInput({ claims: [c], registry }))
    expect(audits[0]!.status).toBe('SUPPORTED_IN_PAPER')
    expect(audits[0]!.justification).toContain('did not improve discrimination')
  })

  it('downgrades a contradiction between different models (adjusted vs unadjusted is not the same quantity)', async () => {
    const t3 = cell(8, 'Table 3', 'Model 3: adjusted for simple clinical risk factors › Family history › Odds ratio', 'Without genotype score', '1.72')
    const registry = fakeRegistry([t3])
    const c = claim({ id: 'C1', page: 1, section: 'Abstract', statement: 'The unadjusted odds ratio for family history was 2.27.' })
    const { ask } = fakeAsk(() => ({ subclaims: [{ id: 'C1.1', relation: 'contradicts', evidenceIds: [t3.id], quote: '1.72', explanation: 'Different value.' }] }))
    // La cita "1.72" es demasiado corta; con una cita válida del contexto también se rechaza por el modelo distinto.
    const { ask: ask2 } = fakeAsk(() => ({
      subclaims: [{ id: 'C1.1', relation: 'contradicts', evidenceIds: [t3.id], quote: 'adjusted for simple clinical risk factors', explanation: 'Different value.' }],
    }))
    for (const a of [ask, ask2]) {
      const { audits } = await createRunAudit({ ask: a, maxLlmCalls: 5 })(auditInput({ claims: [c], registry }))
      expect(audits[0]!.status).not.toBe('CONTRADICTED')
      expect(audits[0]!.levels.consistency.status).not.toBe('inconsistent')
    }
    expect(qualifierConflict('The unadjusted odds ratio was 2.27', 'Model 3: adjusted for clinical risk factors')).toMatch(/unadjusted vs adjusted/)
    expect(qualifierConflict('In Model 1 the OR was 1.12', 'Model 3 › Odds ratio')).toMatch(/model 1 vs model 3/)
    expect(qualifierConflict('The sex-adjusted OR', 'Model 1: adjusted for sex')).toBeNull()
  })

  it('a validated same-quantity contradiction makes the claim CONTRADICTED (paper + consistency)', async () => {
    const t3 = cell(7, 'Table 3', 'Model 1: adjusted for sex › Genotype score › Odds ratio', 'With genotype score', '1.12')
    const registry = fakeRegistry([t3])
    const c = claim({ id: 'C1', page: 1, section: 'Abstract', statement: 'In the sex-adjusted model the genotype score odds ratio was 1.21.' })
    const { ask } = fakeAsk(() => ({
      subclaims: [{ id: 'C1.1', relation: 'contradicts', evidenceIds: [t3.id], quote: 'Model 1: adjusted for sex › Genotype score › Odds ratio', explanation: 'Table says 1.12.' }],
    }))
    const { audits } = await createRunAudit({ ask, maxLlmCalls: 5 })(auditInput({ claims: [c], registry }))
    expect(audits[0]!.levels.paper.status).toBe('contradicted')
    expect(audits[0]!.levels.consistency.status).toBe('inconsistent')
    expect(audits[0]!.status).toBe('CONTRADICTED')
  })

  it('respects the call cap (0 = deterministic only) and reads AUDIT_LLM_MAX_CALLS', async () => {
    const registry = fakeRegistry([results])
    const claims = ['A', 'B', 'C'].map((x) => claim({ id: x, page: 10, section: 'Discussion', statement: `Claim ${x}: genetic testing adds little to the genotype score discrimination.` }))
    const { ask, calls } = fakeAsk(() => ({ subclaims: [] }))
    await createRunAudit({ ask, maxLlmCalls: 2 })(auditInput({ claims, registry }))
    expect(calls).toHaveLength(2)
    const none = fakeAsk(() => ({ subclaims: [] }))
    await createRunAudit({ ask: none.ask, maxLlmCalls: 0 })(auditInput({ claims, registry }))
    expect(none.calls).toHaveLength(0)
    expect(auditLlmMaxCalls({})).toBe(150)
    expect(auditLlmMaxCalls({ AUDIT_LLM_MAX_CALLS: '0' })).toBe(0)
    expect(auditLlmMaxCalls({ AUDIT_LLM_MAX_CALLS: 'x' })).toBe(150)
  })

  it('reports progress and carries the previous status', async () => {
    const registry = fakeRegistry([])
    const updates: unknown[] = []
    const input = auditInput({ claims: [claim({ id: 'C1', statement: 'x' })], registry, previousStatuses: { C1: 'cannot_assess' } })
    input.progress = (u) => updates.push(u)
    const { audits } = await createRunAudit({ maxLlmCalls: 0 })(input)
    expect(updates[0]).toEqual({ message: 'Auditing 1 of 1 claims', done: 0, total: 1 })
    expect(audits[0]!.previousStatus).toBe('cannot_assess')
  })
})
