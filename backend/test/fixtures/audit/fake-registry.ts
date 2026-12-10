// Registro de evidencias falso para las pruebas de la auditoría: búsqueda simple por términos y números,
// exclusión de la propia frase y enlaces. Constructores de evidencias, afirmaciones y entradas de runAudit.

import { emptyReferences } from '../../../src/lib/references.js'
import { contentTerms } from '../../../src/lib/text-similarity.js'
import type { RunAuditInput } from '../../../src/services/audit/types.js'
import type { CheckKind, Finding } from '../../../src/services/checks/types.js'
import type { Claim } from '../../../src/services/claims.js'
import type { Evidence, EvidenceQuery, EvidenceRegistry, ScoredEvidence } from '../../../src/services/evidence/types.js'
import type { CheckSummary } from '../../../src/services/reviews/types.js'

export type FakeRegistry = EvidenceRegistry & { links: [string, string][] }

export function fakeRegistry(items: Evidence[]): FakeRegistry {
  const links: [string, string][] = []
  const norm = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim()
  return {
    items,
    links,
    get: (id) => items.find((e) => e.id === id),
    search(query: EvidenceQuery): ScoredEvidence[] {
      const qTerms = new Set(contentTerms(query.text))
      const out: ScoredEvidence[] = []
      for (const e of items) {
        if (query.kinds && !query.kinds.includes(e.source.kind)) continue
        if (query.exclude && e.location.type === 'paper' && e.location.page === query.exclude.page && norm(query.exclude.quote).includes(norm(e.text))) continue
        const terms = new Set(contentTerms(`${e.text} ${e.context}`))
        const sharedTerms = [...qTerms].filter((t) => terms.has(t))
        const matchedNumbers = (query.numbers ?? []).filter((n) => e.text.includes(n)).map((n) => ({ query: n, found: n }))
        const score = sharedTerms.length + 3 * matchedNumbers.length
        if (score > 0) out.push({ evidence: e, score, matchedNumbers, sharedTerms })
      }
      return out.sort((a, b) => b.score - a.score).slice(0, query.limit ?? 8)
    },
    addCheckEvidence: () => new Map(),
    link(evidenceId, claimId) {
      links.push([evidenceId, claimId])
      const e = items.find((x) => x.id === evidenceId)
      if (e && !e.claimIds.includes(claimId)) e.claimIds.push(claimId)
    },
  }
}

let counter = 0
function nextId(): string {
  counter++
  return `P-E${String(counter).padStart(4, '0')}`
}

export function sentence(page: number, section: string, text: string, context = text): Evidence {
  return { id: nextId(), source: { kind: 'paper', path: 'paper.pdf' }, location: { type: 'paper', page, section, quote: text }, type: /\d/.test(text) ? 'numeric' : 'textual', text, context, claimIds: [], section }
}

export function cell(page: number, table: string, row: string, column: string, value: string, title = `${table}. Results.`): Evidence {
  return {
    id: nextId(),
    source: { kind: 'paper', path: 'paper.pdf' },
    location: { type: 'paper', page, table, row, column, quote: value },
    type: 'tabular',
    text: value,
    context: `${title} Row: ${row} Column: ${column}`,
    claimIds: [],
    section: 'Results',
  }
}

export function caption(page: number, figure: string, text: string): Evidence {
  return { id: nextId(), source: { kind: 'paper', path: 'paper.pdf' }, location: { type: 'paper', page, figure, quote: text }, type: 'figure', text, context: text, claimIds: [], section: 'Results' }
}

export function correction(text: string, structured?: Evidence['correction']): Evidence {
  return {
    id: nextId(),
    source: { kind: 'correction', path: 'supplements/correction.pdf' },
    location: { type: 'supplement', path: 'supplements/correction.pdf', page: 1, quote: text },
    type: 'textual',
    text,
    context: `Published correction. Statement: ${text}`,
    claimIds: [],
    section: 'Correction',
    ...(structured ? { correction: structured } : {}),
  }
}

export function contextNote(text: string): Evidence {
  return { id: nextId(), source: { kind: 'context', path: 'README.md' }, location: { type: 'file', path: 'README.md', line: 1 }, type: 'textual', text, context: text, claimIds: [] }
}

export function claim(partial: Partial<Claim> & { id: string; statement: string }): Claim {
  return {
    paperId: 'P',
    page: 1,
    section: 'Results',
    location: 'p. 1',
    type: 'result',
    importance: 'main',
    quote: partial.statement,
    quoteMatch: 'exact',
    citedReferences: [],
    ...partial,
    references: { ...emptyReferences(), ...(partial.references ?? {}) },
  }
}

export function checks(overrides: Partial<Record<CheckKind, Partial<CheckSummary>>> = {}): Record<CheckKind, CheckSummary> {
  const base = (kind: CheckKind): CheckSummary => ({ status: 'completed', durationMs: 1, findings: 0, ...(overrides[kind] ?? {}) })
  return { internal: base('internal'), references: base('references'), data: base('data'), web: base('web') }
}

export function finding(partial: Partial<Finding> & Pick<Finding, 'id' | 'check' | 'verdict' | 'claimIds'>): Finding {
  return { severity: 'info', title: 'Finding', detail: '', sources: [], ...partial }
}

export function auditInput(params: {
  claims: Claim[]
  registry: EvidenceRegistry
  findings?: Finding[]
  findingEvidence?: Map<string, string[]>
  checks?: Record<CheckKind, CheckSummary>
  previousStatuses?: Record<string, string>
}): RunAuditInput {
  return {
    paperId: 'P',
    claims: params.claims,
    registry: params.registry,
    findings: params.findings ?? [],
    findingEvidence: params.findingEvidence ?? new Map(),
    checks: params.checks ?? checks(),
    signal: new AbortController().signal,
    progress: () => {},
    ...(params.previousStatuses ? { previousStatuses: params.previousStatuses } : {}),
  }
}
