import { useMemo } from 'react'
import { QuoteIcon, StarIcon, XIcon } from 'lucide-react'
import { ReferenceChip } from '@/components/bibliography-view'
import { FindingItem } from '@/components/finding-item'
import { FilterChip, VerdictBadge } from '@/components/verdict'
import { useDossier } from '@/hooks/use-dossier'
import { fileUrl, VERDICTS, type Claim, type ClaimType, type References, type Verdict } from '@/lib/api'
import { normalizeKey } from '@/lib/bibliography'
import { CONFIDENCE_LABELS, VERDICT_LABELS, VERDICT_STYLES } from '@/lib/labels'
import { plural } from '@/lib/submission'
import { cn } from '@/lib/utils'

const TYPE_LABELS: Record<ClaimType, string> = {
  result: 'Result',
  comparison: 'Comparison',
  conclusion: 'Conclusion',
  method: 'Method',
  hypothesis: 'Hypothesis',
  background: 'Background',
}

const REFERENCE_LABELS: Record<keyof References, string> = {
  figures: 'Figure',
  tables: 'Table',
  equations: 'Equation',
  supplementary: 'Supplement',
  citations: 'Citation',
  other: 'Other',
}

export type ImportanceFilter = 'all' | 'main' | 'secondary'

export type ClaimFilters = {
  importance: ImportanceFilter
  types: Set<ClaimType>
  verdicts: Set<Verdict>
  /** Bibliography entry whose citing claims are shown. */
  citing: string | null
}

const toggle = <T,>(set: Set<T>, value: T) => {
  const next = new Set(set)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  return next
}

type ClaimsPanelProps = {
  claims: Claim[]
  filters: ClaimFilters
  onFiltersChange: (filters: ClaimFilters) => void
  /** Claim to highlight (after jumping from a finding). */
  focusedClaimId: string | null
}

export function ClaimsPanel({ claims, filters, onFiltersChange, focusedClaimId }: ClaimsPanelProps) {
  const { assessmentsById, entriesById } = useDossier()
  const verdictOf = (claim: Claim): Verdict => assessmentsById.get(claim.id)?.verdict ?? 'unverifiable'
  const { importance, types, verdicts, citing } = filters
  const citingEntry = citing ? entriesById.get(citing) : undefined

  const typeCounts = useMemo(() => {
    const counts = new Map<ClaimType, number>()
    for (const c of claims) counts.set(c.type, (counts.get(c.type) ?? 0) + 1)
    return counts
  }, [claims])

  const verdictCounts = useMemo(() => {
    const counts = new Map<Verdict, number>()
    for (const c of claims) {
      const v = assessmentsById.get(c.id)?.verdict ?? 'unverifiable'
      counts.set(v, (counts.get(v) ?? 0) + 1)
    }
    return counts
  }, [claims, assessmentsById])

  const pages = useMemo(() => {
    const visible = claims.filter(
      (c) =>
        (importance === 'all' || c.importance === importance) &&
        (types.size === 0 || types.has(c.type)) &&
        (verdicts.size === 0 || verdicts.has(assessmentsById.get(c.id)?.verdict ?? 'unverifiable')) &&
        (!citing || c.citedReferences.includes(citing)),
    )
    const byPage = new Map<number, Claim[]>()
    for (const c of visible) byPage.set(c.page, [...(byPage.get(c.page) ?? []), c])
    return [...byPage.entries()].sort((a, b) => a[0] - b[0])
  }, [claims, importance, types, verdicts, citing, assessmentsById])

  const visibleCount = pages.reduce((n, [, list]) => n + list.length, 0)
  const set = (patch: Partial<ClaimFilters>) => onFiltersChange({ ...filters, ...patch })

  return (
    <>
      <div className="sticky top-0 z-10 -mx-4 space-y-2 border-b border-white/[0.06] bg-background/85 px-4 py-3 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by verdict">
          {VERDICTS.filter((v) => verdictCounts.get(v)).map((v) => (
            <FilterChip key={v} pressed={verdicts.has(v)} onClick={() => set({ verdicts: toggle(verdicts, v) })} count={verdictCounts.get(v)} dot={VERDICT_STYLES[v].dot}>
              {VERDICT_LABELS[v]}
            </FilterChip>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-white/10 p-0.5" role="radiogroup" aria-label="Importance">
            {(['all', 'main', 'secondary'] as const).map((value) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={importance === value}
                onClick={() => set({ importance: value })}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50',
                  importance === value ? 'bg-white/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {value}
              </button>
            ))}
          </div>
          {[...typeCounts.entries()].map(([type, count]) => (
            <FilterChip key={type} pressed={types.has(type)} onClick={() => set({ types: toggle(types, type) })} count={count}>
              {TYPE_LABELS[type]}
            </FilterChip>
          ))}
          <span className="ml-auto text-xs text-muted-foreground tabular-nums">{visibleCount} shown</span>
        </div>
        {citing && (
          <div className="flex w-full min-w-0 items-center gap-2 rounded-lg border border-teal-300/30 bg-teal-300/[0.06] px-3 py-1.5 text-xs">
            <span className="min-w-0 flex-1 truncate text-teal-100/90">
              Claims citing <span className="font-mono">{citingEntry?.key ?? citing}</span>
              {citingEntry?.title && <span className="text-muted-foreground"> · {citingEntry.title}</span>}
            </span>
            <button
              type="button"
              onClick={() => set({ citing: null })}
              className="flex shrink-0 items-center gap-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
            >
              <XIcon className="size-3.5" />
              Show all
            </button>
          </div>
        )}
      </div>

      {pages.length === 0 ? (
        <p className="mt-12 text-center text-sm text-muted-foreground">
          {claims.length === 0 ? 'No claims were found in this paper.' : 'No claims match these filters.'}
        </p>
      ) : (
        <div className="mt-6 space-y-10">
          {pages.map(([page, list]) => (
            <section key={page} aria-labelledby={`page-${page}`}>
              <h2 id={`page-${page}`} className="mb-3 flex items-center gap-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                Page {page}
                <span className="h-px flex-1 bg-white/[0.06]" />
              </h2>
              <ol className="space-y-3">
                {list.map((claim) => (
                  <ClaimCard key={claim.id} claim={claim} verdict={verdictOf(claim)} focused={claim.id === focusedClaimId} />
                ))}
              </ol>
            </section>
          ))}
        </div>
      )}
    </>
  )
}

function ClaimCard({ claim, verdict, focused }: { claim: Claim; verdict: Verdict; focused: boolean }) {
  const { reviewId, paperId, paperFile, entriesById, assessmentsById, findingsById, showEntry } = useDossier()
  const assessment = assessmentsById.get(claim.id)
  const findings = (assessment?.findingIds ?? []).flatMap((id) => findingsById.get(id) ?? [])
  const cited = [...new Set(claim.citedReferences)].flatMap((id) => entriesById.get(id) ?? [])
  // Citations already resolved to a bibliography entry are shown as entry chips instead.
  const citedKeys = new Set(cited.map((e) => normalizeKey(e.key)))
  const refs = (Object.keys(REFERENCE_LABELS) as (keyof References)[]).flatMap((kind) =>
    claim.references[kind].filter((ref) => kind !== 'citations' || !citedKeys.has(normalizeKey(ref))).map((ref) => ({ kind, ref })),
  )

  return (
    <li
      id={`claim-${claim.id}`}
      className={cn(
        'scroll-mt-40 rounded-xl border bg-white/[0.02] p-4 transition-colors sm:p-5',
        focused ? 'border-teal-300/50 bg-teal-300/[0.03]' : 'border-white/10 hover:border-white/15',
      )}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span className="font-mono text-teal-300/80">{claim.id}</span>
        <span className="rounded-md border border-white/10 px-1.5 py-0.5 text-muted-foreground">{TYPE_LABELS[claim.type]}</span>
        {claim.importance === 'main' && (
          <span className="flex items-center gap-1 text-amber-200/90">
            <StarIcon className="size-3 fill-current" />
            Main
          </span>
        )}
        <span className="ml-auto max-w-full truncate text-muted-foreground" title={claim.location}>
          {claim.section ? `§ ${claim.section}` : `p. ${claim.page}`}
        </span>
      </div>

      <p className="mt-3 text-[15px] leading-relaxed text-pretty text-foreground">{claim.statement}</p>

      <div className={cn('mt-3 rounded-lg border px-3 py-2.5', VERDICT_STYLES[verdict].panel)}>
        <div className="flex flex-wrap items-center gap-2">
          <VerdictBadge verdict={verdict} />
          {assessment && <span className="text-xs text-muted-foreground">{CONFIDENCE_LABELS[assessment.confidence]}</span>}
          {findings.length > 0 && <span className="ml-auto text-xs text-muted-foreground">{plural(findings.length, 'finding')}</span>}
        </div>
        {assessment?.summary && <p className="mt-1.5 text-sm leading-relaxed text-pretty text-foreground/85">{assessment.summary}</p>}
      </div>

      <blockquote className="mt-3 flex gap-2.5 rounded-lg bg-white/[0.03] px-3 py-2.5 text-sm leading-relaxed text-muted-foreground">
        <QuoteIcon className="mt-0.5 size-3.5 shrink-0 text-white/25" />
        <div className="min-w-0">
          <p className="break-words">{claim.quote}</p>
          <p className="mt-1.5 text-xs text-muted-foreground/70">
            <a
              href={fileUrl(reviewId, paperId, paperFile, claim.page)}
              target="_blank"
              rel="noreferrer"
              className="rounded-sm underline decoration-white/20 underline-offset-4 outline-none hover:text-foreground hover:decoration-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/50"
            >
              p. {claim.page}
              <span className="sr-only"> (opens the paper in a new tab)</span>
            </a>{' '}
            ·{' '}
            {claim.quoteMatch === 'exact' ? (
              <span className="text-teal-300/80">exact match in source</span>
            ) : claim.quoteMatch === 'approximate' ? (
              <span className="text-amber-200/80">approximate match in source</span>
            ) : (
              <span className="text-rose-300/80">quote not found in source</span>
            )}
          </p>
        </div>
      </blockquote>

      {cited.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-1.5" aria-label="Bibliography cited">
          {cited.map((entry) => (
            <li key={entry.id} className="max-w-full min-w-0">
              <ReferenceChip entry={entry} onSelect={() => showEntry(entry.id)} />
            </li>
          ))}
        </ul>
      )}

      {refs.length > 0 && (
        <ul className={cn('flex flex-wrap gap-1.5', cited.length > 0 ? 'mt-1.5' : 'mt-3')} aria-label="Evidence referenced">
          {refs.map(({ kind, ref }) => (
            <li
              key={`${kind}-${ref}`}
              title={REFERENCE_LABELS[kind]}
              className="max-w-full truncate rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[11px] text-foreground/80"
            >
              {ref}
            </li>
          ))}
        </ul>
      )}

      {findings.length > 0 && (
        <details className="group mt-4" open={verdict !== 'supported' || focused}>
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-sm text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50">
            <span className="group-open:hidden">Show {plural(findings.length, 'finding')}</span>
            <span className="hidden group-open:inline">Hide findings</span>
          </summary>
          <ul className="mt-2 space-y-2">
            {findings.map((f) => (
              <li key={f.id}>
                <FindingItem finding={f} showClaims={f.claimIds.length > 1} compact />
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  )
}
