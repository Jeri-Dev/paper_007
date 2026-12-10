// Datos de prueba de la auditoría v3 (sin depender de la implementación real de evidence/audit).

import type { AuditStatus, ClaimAudit, ClaimLevels, SubClaim, VeracityScoreV3 } from '../src/services/audit/types.js'
import type { Claim, ClaimsReport } from '../src/services/claims.js'
import { countLevels } from '../src/services/dossier.js'
import type { Evidence, EvidenceRegistry, EvidenceSourceKind, EvidenceType } from '../src/services/evidence/types.js'
import { emptyStatusCounts } from '../src/services/reviews/types.js'
import { mergeVeracityV3 } from '../src/services/summary.js'

export function claim(n: number, extra: Partial<Claim> = {}, paperId = 'P1'): Claim {
  const id = `${paperId}-C${String(n).padStart(3, '0')}`
  return {
    id,
    paperId,
    page: 2,
    section: 'Results',
    location: 'p. 2, § Results',
    type: 'result',
    importance: 'main',
    statement: `Statement ${n}`,
    quote: `Quote ${n}`,
    quoteMatch: 'exact',
    references: { figures: [], tables: [], equations: [], supplementary: [], citations: [], other: [] },
    citedReferences: [],
    ...extra,
  }
}

export function report(claims: Claim[], paperId = 'P1', paperFile = 'paper.pdf'): ClaimsReport {
  return {
    paperId,
    fileName: paperFile,
    title: 'A Study',
    totalPages: 4,
    llm: { provider: 'ollama', model: 'llama3.2:3b', baseUrl: 'http://localhost:11434' },
    durationMs: 1,
    submission: { id: `rv/${paperId}`, paperFile, files: [{ path: paperFile, kind: 'paper', sizeBytes: 2048 }], ignored: [] },
    bibliography: [],
    claims,
    discardedClaims: [],
    pages: [{ page: 1, status: 'analyzed', claims: claims.length }],
    warnings: [],
  }
}

type LevelInput = { [K in keyof ClaimLevels]?: ClaimLevels[K]['status'] | [ClaimLevels[K]['status'], string[], string?] }

export function levels(input: LevelInput = {}): ClaimLevels {
  const make = <S,>(value: S | [S, string[], string?] | undefined, fallback: S) => {
    const [status, evidenceIds, note] = Array.isArray(value) ? value : [value ?? fallback, [] as string[], undefined]
    return { status, evidenceIds, note: note ?? '' }
  }
  return {
    paper: make(input.paper, 'not_located'),
    consistency: make(input.consistency, 'not_applicable'),
    external: make(input.external, 'not_attempted'),
    reproduction: make(input.reproduction, 'not_attempted'),
  } as ClaimLevels
}

export function audit(
  claimId: string,
  status: AuditStatus,
  opts: { levels?: ClaimLevels; subclaims?: SubClaim[]; evidenceIds?: string[]; justification?: string; missingResource?: string; previousStatus?: string } = {},
): ClaimAudit {
  return {
    claimId,
    original: `Statement of ${claimId}`,
    quote: `Quote of ${claimId}`,
    subclaims: opts.subclaims ?? [],
    levels: opts.levels ?? levels(),
    status,
    methods: ['text-search'],
    evidenceIds: opts.evidenceIds ?? [],
    justification: opts.justification ?? `Justification for ${claimId}.`,
    ...(opts.missingResource ? { missingResource: opts.missingResource } : {}),
    ...(opts.previousStatus ? { previousStatus: opts.previousStatus } : {}),
  }
}

export function evidence(
  id: string,
  kind: EvidenceSourceKind,
  location: Evidence['location'],
  text: string,
  extra: Partial<Evidence> = {},
  type: EvidenceType = 'textual',
): Evidence {
  return { id, source: { kind, path: extra.source?.path ?? 'paper.pdf' }, location, type, text, context: '', claimIds: [], ...extra }
}

/** Puntuación v3 coherente con las auditorías (recuentos, niveles y afirmaciones principales). */
export function fakeVeracity(audits: ClaimAudit[], claims: Claim[] = []): VeracityScoreV3 {
  const raw = (list: ClaimAudit[]) => {
    const counts = emptyStatusCounts()
    for (const a of list) counts[a.status]++
    return counts
  }
  const main = new Set(claims.filter((c) => c.importance === 'main').map((c) => c.id))
  const all = mergeVeracityV3([{ counts: raw(audits), levels: countLevels(audits) } as VeracityScoreV3])
  const mainScore = mergeVeracityV3([{ counts: raw(audits.filter((a) => main.has(a.claimId))), levels: countLevels([]) } as VeracityScoreV3])
  const { counts: _c, levels: _l, main: _m, label: _lb, coverage: _cv, ...mainCounts } = mainScore
  return { ...all, main: mainCounts }
}

/** Registro de evidencias falso: guarda lo que recibe para que los tests lo comprueben. */
export function fakeRegistry(items: Evidence[]): EvidenceRegistry & { added: { kind: string; findingIds: string[] }[] } {
  const added: { kind: string; findingIds: string[] }[] = []
  return {
    items,
    added,
    get: (id) => items.find((e) => e.id === id),
    search: () => [],
    addCheckEvidence: (kind, _result, findings) => {
      added.push({ kind, findingIds: findings.map((f) => f.id) })
      return new Map(findings.map((f) => [f.id, []]))
    },
    link: (evidenceId, claimId) => {
      const e = items.find((x) => x.id === evidenceId)
      if (e && !e.claimIds.includes(claimId)) e.claimIds.push(claimId)
    },
    addEvidence: (item) => {
      const e = { ...item, id: `X-E${String(items.length + 1).padStart(4, '0')}`, claimIds: [] }
      items.push(e)
      return e
    },
  }
}
