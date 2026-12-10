// Informe de reevaluación (CONTRACT v3.3): compara los estados de la revisión anterior con la
// auditoría v3 de la reevaluación. Secciones B (afirmación por afirmación), C (estadísticas antes /
// después, niveles por separado) y D (afirmaciones que siguen sin evidencia y qué haría falta).

import { join } from 'node:path'
import { AUDIT_STATUSES, type ClaimAudit } from '../audit/types.js'
import {
  auditEvidenceIds,
  cell,
  CHECK_LABELS,
  formatEvidenceLocation,
  LEVEL_LABELS,
  LEVEL_NAMES,
  LEVEL_VALUES,
  plural,
  STATUS_LABELS,
  truncateText,
} from '../dossier.js'
import type { Evidence } from '../evidence/types.js'
import { paperDir, readJson } from './store.js'
import { AUDIT_VERSION, type PaperDossier } from './types.js'
import { VERACITY_LABELS } from './veracity-v2.js'

/** Estados anteriores que significaban "no se pudo evaluar" (v2 y v1). */
const UNASSESSED = new Set(['cannot_assess', 'unverifiable'])
/** Fragmentos de evidencia por fila de la tabla B. */
const MAX_EVIDENCE_PER_ROW = 3
const EXCERPT_CHARS = 180
const NO_PREVIOUS = '(none)'

export function wasUnassessed(status: string | undefined): boolean {
  return status !== undefined && UNASSESSED.has(status.trim().toLowerCase())
}

/**
 * Estados de la revisión anterior por afirmación, tal cual: `audits[].status` si era una auditoría
 * v3, o `assessments[].verdict` (v2, o los veredictos v1 sin traducir). null si no hay dossier.
 */
export async function readPreviousStatuses(reviewId: string, paperId: string): Promise<Record<string, string> | null> {
  const stored = await readJson<Partial<PaperDossier>>(join(paperDir(reviewId, paperId), 'dossier.json'))
  if (!stored) return null
  return previousStatusesOf(stored)
}

export function previousStatusesOf(stored: Partial<PaperDossier>): Record<string, string> {
  const out: Record<string, string> = {}
  if (stored.auditVersion === AUDIT_VERSION && Array.isArray(stored.audits)) {
    for (const a of stored.audits) if (a?.claimId && typeof a.status === 'string') out[a.claimId] = a.status
  } else if (Array.isArray(stored.assessments)) {
    for (const a of stored.assessments) if (a?.claimId && typeof a.verdict === 'string') out[a.claimId] = a.verdict
  }
  return out
}

export type ReevaluationOptions = {
  /** `?all=1`: la sección B incluye todas las afirmaciones, no solo las que antes no se pudieron evaluar. */
  all?: boolean
}

export function renderReevaluationMarkdown(d: PaperDossier, options: ReevaluationOptions = {}): string {
  const audits = d.audits ?? []
  const evidenceById = new Map((d.evidence ?? []).map((e) => [e.id, e]))
  const claimsById = new Map(d.claimsReport.claims.map((c) => [c.id, c]))
  const unassessed = audits.filter((a) => wasUnassessed(a.previousStatus))
  const scope = options.all ? audits : unassessed
  const scopeLabel = options.all ? 'all claims' : 'claims previously `cannot_assess` / `unverifiable`'

  const out: string[] = []
  out.push(`# Re-evaluation report: ${d.title ?? d.paperId}`, '')
  out.push(`- **Paper ID:** ${d.paperId}`)
  out.push(`- **Review:** ${d.reviewId}`)
  out.push(`- **Re-evaluation of:** ${d.basedOn ?? 'unknown'}`)
  out.push(`- **Generated:** ${d.generatedAt}`)
  out.push(`- **Checks run:** ${d.selectedChecks.length ? d.selectedChecks.map((k) => CHECK_LABELS[k]).join(', ') : 'none'} (evidence registry and audit always run)`)
  out.push(`- **Claims:** ${audits.length} (${unassessed.length} previously \`cannot_assess\` / \`unverifiable\`)`)
  out.push(`- **Section B scope:** ${scopeLabel} (${scope.length})`, '')

  // --- B ---
  out.push('## B. Claim-by-claim re-evaluation', '')
  if (scope.length === 0) {
    out.push(options.all ? '_No claims were audited._' : '_No claim was previously `cannot_assess` or `unverifiable`._', '')
  } else {
    out.push('| Claim ID | Previous status | New status | Evidence found | Location | Justification |', '| --- | --- | --- | --- | --- | --- |')
    for (const a of scope) {
      const evidence = rowEvidence(a, evidenceById)
      const found = evidence.length ? evidence.map((e) => `${e.id}: "${cell(truncateText(e.text, EXCERPT_CHARS))}"`).join('<br>') : '—'
      const where = evidence.length ? evidence.map((e) => `${e.id}: ${cell(formatEvidenceLocation(e))}`).join('<br>') : '—'
      out.push(
        `| ${cell(a.claimId)} | ${cell(a.previousStatus ?? NO_PREVIOUS)} | ${STATUS_LABELS[a.status] ?? cell(a.status)} | ${found} | ${where} | ${cell(a.justification || '—')} |`,
      )
    }
    out.push('')
  }

  // --- C ---
  out.push('## C. Before / after statistics', '')
  const located = (list: ClaimAudit[]) => list.filter((a) => a.status !== 'NOT_LOCATED').length
  const pct = (n: number, total: number) => (total > 0 ? `${Math.round((100 * n) / total)}%` : 'n/a')
  out.push('### C.1 Totals', '')
  out.push(`- **Claims audited:** ${audits.length}`)
  out.push(`- **Previously \`cannot_assess\` / \`unverifiable\`:** ${unassessed.length}`)
  out.push(`- **Of those, now with located evidence:** ${located(unassessed)} (${pct(located(unassessed), unassessed.length)})`)
  out.push(`- **Of those, now contradicted:** ${unassessed.filter((a) => a.status === 'CONTRADICTED').length}`)
  out.push(`- **Of those, still not located:** ${unassessed.filter((a) => a.status === 'NOT_LOCATED').length}`)
  out.push(`- **All claims with located evidence now:** ${located(audits)} of ${audits.length} (${pct(located(audits), audits.length)})`, '')

  out.push('### C.2 Previous status vs new status', '')
  out.push('_Rows: status in the previous review (as stored). Columns: new audit status (v3). The last row is the new distribution._', '')
  const previousKeys = [...new Set(audits.map((a) => a.previousStatus ?? NO_PREVIOUS))]
  const rowCount = (key: string) => audits.filter((a) => (a.previousStatus ?? NO_PREVIOUS) === key).length
  previousKeys.sort((x, y) => rowCount(y) - rowCount(x) || x.localeCompare(y))
  out.push(`| Previous status | Claims | ${AUDIT_STATUSES.map((s) => STATUS_LABELS[s]).join(' | ')} |`)
  out.push(`| --- | ---: | ${AUDIT_STATUSES.map(() => '---:').join(' | ')} |`)
  for (const key of previousKeys) {
    const rows = audits.filter((a) => (a.previousStatus ?? NO_PREVIOUS) === key)
    out.push(`| ${cell(key)} | ${rows.length} | ${AUDIT_STATUSES.map((s) => rows.filter((a) => a.status === s).length).join(' | ')} |`)
  }
  out.push(`| **New total** | **${audits.length}** | ${AUDIT_STATUSES.map((s) => `**${audits.filter((a) => a.status === s).length}**`).join(' | ')} |`, '')

  out.push('### C.3 Per-level results (reported separately)', '')
  out.push(
    '_Documentary support in the paper (L1), consistency (L2), external corroboration (L3) and computational reproduction (L4) are independent questions. A reproduced number is never presented as documentary support, and a missing data file never counts as evidence against a claim._',
    '',
  )
  for (const name of LEVEL_NAMES) {
    out.push(`#### ${LEVEL_LABELS[name]}`, '')
    out.push('| Result | All claims | Previously cannot_assess / unverifiable |', '| --- | ---: | ---: |')
    for (const value of LEVEL_VALUES[name]) {
      const count = (list: ClaimAudit[]) => list.filter((a) => a.levels?.[name]?.status === value).length
      out.push(`| ${value.replace(/_/g, ' ')} | ${count(audits)} | ${count(unassessed)} |`)
    }
    out.push('')
  }

  const v = d.veracity
  if (v) {
    out.push('### C.4 Veracity score (v3)', '')
    out.push(`- **Score:** ${v.score === null ? 'n/a' : `${v.score}/100`} (${VERACITY_LABELS[v.label] ?? v.label})`)
    out.push(`- **Coverage:** evidence located for ${pct(v.total - v.notLocated, v.total)} of the claims`)
    out.push('- _The score only uses the final statuses; reproduction and external corroboration are reported in C.3 and are not folded into it._', '')
  }

  // --- D ---
  out.push('## D. Claims still without evidence', '')
  const notLocated = audits.filter((a) => a.status === 'NOT_LOCATED')
  out.push('### D.1 Claims still not located', '')
  if (notLocated.length === 0) out.push('_Every claim has located evidence._', '')
  else {
    out.push('| Claim ID | Previous status | Statement | Where it searched | Resource needed |', '| --- | --- | --- | --- | --- |')
    for (const a of notLocated) {
      const statement = a.original || claimsById.get(a.claimId)?.statement || ''
      out.push(
        `| ${cell(a.claimId)} | ${cell(a.previousStatus ?? NO_PREVIOUS)} | ${cell(truncateText(statement, 200))} | ${cell(a.justification || '—')} | ${cell(a.missingResource || 'not specified')} |`,
      )
    }
    out.push('')
  }

  out.push('### D.2 Quantities not reproduced for lack of data or code', '')
  out.push('_Reproduction not attempted: the submitted data/code do not contain these quantities. This is absence of data, not evidence against the claims._', '')
  const notAttempted = scope.filter((a) => a.levels?.reproduction?.status === 'not_attempted')
  if (notAttempted.length === 0) out.push(`_None among ${scopeLabel}._`, '')
  else {
    const groups = new Map<string, string[]>()
    for (const a of notAttempted) {
      const key = (a.missingResource || a.levels.reproduction.note || 'not specified').trim()
      groups.set(key, [...(groups.get(key) ?? []), a.claimId])
    }
    out.push('| Resource needed | Claims | Claim IDs |', '| --- | ---: | --- |')
    for (const [resource, ids] of [...groups.entries()].sort((x, y) => y[1].length - x[1].length || x[0].localeCompare(y[0]))) {
      const shown = ids.slice(0, 25).join(', ') + (ids.length > 25 ? ` …and ${ids.length - 25} more` : '')
      out.push(`| ${cell(resource)} | ${ids.length} | ${cell(shown)} |`)
    }
    out.push('')
  }
  out.push(`_${plural(notLocated.length, 'claim')} not located; ${plural(notAttempted.length, 'claim')} in scope without a reproduction attempt._`, '')

  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`
}

/** Evidencias de una fila de la tabla B: primero las del nivel paper, luego el resto de niveles y subafirmaciones. */
function rowEvidence(a: ClaimAudit, byId: Map<string, Evidence>): Evidence[] {
  const ordered = [...LEVEL_NAMES.flatMap((name) => a.levels?.[name]?.evidenceIds ?? []), ...auditEvidenceIds(a)]
  const out: Evidence[] = []
  for (const id of new Set(ordered)) {
    const e = byId.get(id)
    if (e) out.push(e)
    if (out.length >= MAX_EVIDENCE_PER_ROW) break
  }
  return out
}
