import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { BookOpenIcon, ExternalLinkIcon, SearchIcon, XIcon } from 'lucide-react'
import { ClaimRef } from '@/components/finding-item'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { Input } from '@/components/ui/input'
import { FilterChip, VerdictBadge } from '@/components/verdict'
import { safeHttpUrl, type BibliographyEntry, type ReferenceLookup } from '@/lib/api'
import { entryLinks, formatAuthors, matchesQuery, needsLookup } from '@/lib/bibliography'
import { plural } from '@/lib/submission'
import { cn } from '@/lib/utils'

/** Chip for a bibliography entry cited by a claim: hover/focus previews it, click opens it in the Bibliography tab. */
export function ReferenceChip({ entry, onSelect }: { entry: BibliographyEntry; onSelect: () => void }) {
  return (
    <HoverCard openDelay={200} closeDelay={150}>
      <HoverCardTrigger asChild>
        <button
          type="button"
          onClick={onSelect}
          aria-label={`${entry.key}: ${entry.title ?? entry.raw}. Show in bibliography`}
          className="flex max-w-[16rem] items-center gap-1 rounded-md border border-teal-300/25 bg-teal-300/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-teal-100/90 transition-colors outline-none hover:border-teal-300/50 focus-visible:ring-2 focus-visible:ring-teal-300/50"
        >
          <BookOpenIcon className="size-3 shrink-0 text-teal-300/80" aria-hidden />
          <span className="truncate">{entry.key}</span>
        </button>
      </HoverCardTrigger>
      <HoverCardContent align="start" className="w-80 max-w-[calc(100vw-2rem)] border-white/10 bg-neutral-900 p-3.5">
        <EntryDetails entry={entry} />
        <p className="mt-3 text-[11px] text-muted-foreground/70">Click the chip to open it in the bibliography.</p>
      </HoverCardContent>
    </HoverCard>
  )
}

function EntryDetails({ entry }: { entry: BibliographyEntry }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-center gap-2 text-xs">
        <span className="font-mono text-teal-300/90">{entry.key}</span>
        {needsLookup(entry) && <LookupBadge />}
        <span className="ml-auto shrink-0 text-muted-foreground">p. {entry.page}</span>
      </div>
      <p className={cn('text-sm leading-snug break-words', entry.title ? 'font-medium text-foreground' : 'text-muted-foreground')}>
        {entry.title ?? entry.raw}
      </p>
      <EntryMeta entry={entry} />
      <EntryLinks entry={entry} />
    </div>
  )
}

function EntryMeta({ entry }: { entry: BibliographyEntry }) {
  const parts: ReactNode[] = []
  if (entry.authors.length > 0) parts.push(formatAuthors(entry.authors))
  if (entry.year) parts.push(entry.year)
  if (entry.venue) parts.push(<em>{entry.venue}</em>)
  if (parts.length === 0) return null
  return (
    <p className="text-xs leading-relaxed break-words text-muted-foreground">
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && ' · '}
          {part}
        </Fragment>
      ))}
    </p>
  )
}

function EntryLinks({ entry }: { entry: BibliographyEntry }) {
  const links = entryLinks(entry)
  if (links.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-1.5 pt-0.5">
      {links.map((link) => (
        <li key={link.href} className="min-w-0 max-w-full">
          <a
            href={link.href}
            target="_blank"
            rel="noreferrer"
            className="flex min-w-0 items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[11px] text-foreground/80 transition-colors outline-none hover:border-white/20 hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
          >
            <span className="truncate">{link.label}</span>
            <ExternalLinkIcon className="size-3 shrink-0 opacity-60" aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        </li>
      ))}
    </ul>
  )
}

function LookupBadge() {
  return (
    <span
      title="No title or identifier found: will need a web lookup to verify"
      className="rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-px text-[10px] tracking-wide text-muted-foreground uppercase"
    >
      needs lookup
    </span>
  )
}

type LookupStatus = ReferenceLookup['status']

const LOOKUP_LABELS: Record<LookupStatus, string> = {
  found: 'Found',
  mismatch: 'Mismatch',
  not_found: 'Not found',
  skipped: 'Not looked up',
  error: 'Lookup error',
}

const LOOKUP_STYLES: Record<LookupStatus, string> = {
  found: 'border-emerald-300/30 bg-emerald-300/10 text-emerald-200',
  mismatch: 'border-amber-200/30 bg-amber-200/10 text-amber-100',
  not_found: 'border-rose-400/35 bg-rose-400/10 text-rose-200',
  skipped: 'border-white/15 bg-white/[0.04] text-muted-foreground',
  error: 'border-orange-400/30 bg-orange-400/10 text-orange-200',
}

const SOURCE_LABELS: Record<NonNullable<ReferenceLookup['source']>, string> = {
  crossref: 'Crossref',
  arxiv: 'arXiv',
  openalex: 'OpenAlex',
  semantic_scholar: 'Semantic Scholar',
}

const LOOKUP_ORDER: LookupStatus[] = ['not_found', 'mismatch', 'error', 'found', 'skipped']

type BibliographyViewProps = {
  entries: BibliographyEntry[]
  /** Results of the references check, by entry id. */
  lookups?: Map<string, ReferenceLookup>
  query: string
  onQueryChange: (query: string) => void
  /** Entry to scroll to and highlight. */
  focusedId: string | null
  onShowCiting: (entryId: string) => void
}

export function BibliographyView({ entries, lookups, query, onQueryChange, focusedId, onShowCiting }: BibliographyViewProps) {
  const [statuses, setStatuses] = useState<Set<LookupStatus>>(new Set())
  // The focused entry must stay visible: jumping to an entry clears the status filter.
  const [lastFocused, setLastFocused] = useState(focusedId)
  if (focusedId !== lastFocused) {
    setLastFocused(focusedId)
    if (focusedId) setStatuses(new Set())
  }
  const visible = useMemo(
    () =>
      entries.filter((e) => {
        if (!matchesQuery(e, query)) return false
        if (statuses.size === 0) return true
        const status = lookups?.get(e.id)?.status
        return status !== undefined && statuses.has(status)
      }),
    [entries, query, statuses, lookups],
  )
  const unchecked = useMemo(() => (lookups && lookups.size > 0 ? 0 : entries.filter(needsLookup).length), [entries, lookups])
  const statusCounts = useMemo(() => {
    const counts = new Map<LookupStatus, number>()
    for (const l of lookups?.values() ?? []) counts.set(l.status, (counts.get(l.status) ?? 0) + 1)
    return counts
  }, [lookups])
  const toggleStatus = (status: LookupStatus) =>
    setStatuses((prev) => {
      const next = new Set(prev)
      if (next.has(status)) next.delete(status)
      else next.add(status)
      return next
    })

  useEffect(() => {
    if (!focusedId) return
    document.getElementById(`bib-${focusedId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [focusedId])

  if (entries.length === 0) {
    return <p className="mt-12 text-center text-sm text-muted-foreground">No bibliography was found in this paper.</p>
  }

  return (
    <div>
      <div className="sticky top-0 z-10 -mx-4 flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-white/[0.06] bg-background/85 px-4 py-3 backdrop-blur-md">
        <div className="relative w-full sm:max-w-xs">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search authors, titles, DOIs…"
            aria-label="Search the bibliography"
            className="h-8 border-white/10 pr-8 pl-8"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
            >
              <XIcon className="size-3.5" />
            </button>
          )}
        </div>
        {unchecked > 0 && (
          <span className="text-xs text-muted-foreground" title="Entries with no title or identifier">
            {unchecked} need{unchecked === 1 ? 's' : ''} lookup
          </span>
        )}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {visible.length === entries.length ? plural(entries.length, 'entry', 'entries') : `${visible.length} of ${entries.length}`}
        </span>
        {statusCounts.size > 0 && (
          <div className="flex w-full flex-wrap gap-2" role="group" aria-label="Filter by lookup result">
            {LOOKUP_ORDER.filter((s) => statusCounts.get(s)).map((s) => (
              <FilterChip key={s} pressed={statuses.has(s)} onClick={() => toggleStatus(s)} count={statusCounts.get(s)}>
                {LOOKUP_LABELS[s]}
              </FilterChip>
            ))}
          </div>
        )}
      </div>

      {visible.length === 0 ? (
        <p className="mt-12 text-center text-sm text-muted-foreground">
          {query ? `No references match “${query}”.` : 'No references match these filters.'}
        </p>
      ) : (
        <ol className="mt-6 space-y-3">
          {visible.map((entry) => (
            <BibliographyItem
              key={entry.id}
              entry={entry}
              lookup={lookups?.get(entry.id)}
              focused={entry.id === focusedId}
              onShowCiting={() => onShowCiting(entry.id)}
            />
          ))}
        </ol>
      )}
    </div>
  )
}

function BibliographyItem({
  entry,
  lookup,
  focused,
  onShowCiting,
}: {
  entry: BibliographyEntry
  lookup: ReferenceLookup | undefined
  focused: boolean
  onShowCiting: () => void
}) {
  const cited = entry.citedBy.length
  return (
    <li
      id={`bib-${entry.id}`}
      className={cn(
        'scroll-mt-24 rounded-xl border bg-white/[0.02] p-4 transition-colors sm:p-5',
        focused ? 'border-teal-300/50 bg-teal-300/[0.04]' : 'border-white/10 hover:border-white/15',
      )}
    >
      <EntryDetails entry={entry} />
      {lookup && <LookupDetails lookup={lookup} />}

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {cited > 0 ? (
          <button
            type="button"
            onClick={onShowCiting}
            title={entry.citedBy.join(', ')}
            className="rounded-sm text-teal-300/90 underline decoration-teal-300/30 underline-offset-4 outline-none hover:decoration-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/50"
          >
            Cited by {plural(cited, 'claim')}
          </button>
        ) : (
          <span className="text-muted-foreground/70">Not cited by any extracted claim</span>
        )}
        {entry.title && (
          <details className="group w-full">
            <summary className="w-fit cursor-pointer list-none rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50">
              <span className="group-open:hidden">Show source text</span>
              <span className="hidden group-open:inline">Hide source text</span>
            </summary>
            <p className="mt-2 rounded-lg bg-white/[0.03] px-3 py-2 font-mono text-[11px] leading-relaxed break-words text-muted-foreground">
              {entry.raw}
            </p>
          </details>
        )}
      </div>
    </li>
  )
}

function matchedHref(matched: NonNullable<ReferenceLookup['matched']>): string | null {
  const url = safeHttpUrl(matched.url)
  if (url) return url
  if (!matched.doi) return null
  const doi = matched.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '')
  return `https://doi.org/${doi}`
}

function LookupDetails({ lookup }: { lookup: ReferenceLookup }) {
  const matched = lookup.matched
  const href = matched ? matchedHref(matched) : null
  const meta = matched ? [matched.authors.length > 0 ? formatAuthors(matched.authors) : null, matched.year, matched.venue].filter(Boolean) : []
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-medium', LOOKUP_STYLES[lookup.status])}>{LOOKUP_LABELS[lookup.status]}</span>
        {lookup.source && <span className="text-muted-foreground">via {SOURCE_LABELS[lookup.source]}</span>}
        {href && (
          <a
            href={href}
            target="_blank"
            rel="noreferrer"
            className="ml-auto flex min-w-0 items-center gap-1 rounded-sm text-teal-300/90 outline-none hover:text-teal-200 focus-visible:ring-2 focus-visible:ring-teal-300/50"
          >
            <span className="truncate">Matched record</span>
            <ExternalLinkIcon className="size-3 shrink-0" aria-hidden />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        )}
      </div>
      {matched?.title && lookup.status === 'mismatch' && (
        <p className="text-muted-foreground">
          <span className="text-foreground/85">{matched.title}</span>
          {meta.map((part, i) => (
            <Fragment key={i}> · {part}</Fragment>
          ))}
        </p>
      )}
      {lookup.mismatches.length > 0 && (
        <ul className="space-y-0.5 text-amber-100/90" aria-label="Differences with the matched record">
          {lookup.mismatches.map((m, i) => (
            <li key={i} className="flex gap-2">
              <span className="mt-1.5 size-1 shrink-0 rounded-full bg-amber-200/80" aria-hidden />
              {m}
            </li>
          ))}
        </ul>
      )}
      {lookup.attributions.length > 0 && (
        <ul className="space-y-2 border-t border-white/[0.06] pt-2" aria-label="What the paper attributes to this reference">
          {lookup.attributions.map((a) => (
            <li key={a.claimId} className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <ClaimRef claimId={a.claimId} />
              <VerdictBadge verdict={a.verdict} />
              <span className="w-full text-pretty text-muted-foreground">{a.explanation}</span>
            </li>
          ))}
        </ul>
      )}
      {matched?.abstract && (
        <details className="group">
          <summary className="w-fit cursor-pointer list-none rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50">
            <span className="group-open:hidden">Show abstract</span>
            <span className="hidden group-open:inline">Hide abstract</span>
          </summary>
          <p className="mt-1.5 leading-relaxed text-pretty text-muted-foreground">{matched.abstract}</p>
        </details>
      )}
    </div>
  )
}
