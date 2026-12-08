import { ExternalLinkIcon, SearchIcon } from 'lucide-react'
import { EmptyCheck } from '@/components/data-view'
import { ClaimRef } from '@/components/finding-item'
import { useDossier } from '@/hooks/use-dossier'
import { safeHttpUrl, type CheckSummary, type WebArtifacts } from '@/lib/api'
import { plural } from '@/lib/submission'

const hostOf = (url: string) => {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return url
  }
}

export function WebView({ summary }: { summary: CheckSummary | undefined }) {
  const { claimsById } = useDossier()
  const artifacts = summary?.artifacts as WebArtifacts | undefined
  if (!artifacts) return <EmptyCheck summary={summary} what="The web search" />

  // Group the queries by claim, keeping the order of first appearance.
  const byClaim = new Map<string, WebArtifacts['queries']>()
  for (const q of artifacts.queries) byClaim.set(q.claimId, [...(byClaim.get(q.claimId) ?? []), q])

  return (
    <div className="mt-6">
      <p className="mb-4 text-sm text-muted-foreground">
        Searched with <span className="text-foreground/85">{artifacts.provider}</span> · {plural(artifacts.queries.length, 'query', 'queries')} for{' '}
        {plural(byClaim.size, 'claim')}
        {summary?.status === 'skipped' && summary.reason && <> · skipped: {summary.reason}</>}
      </p>
      {byClaim.size === 0 ? (
        <p className="rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-muted-foreground">
          No claim needed a web search.
        </p>
      ) : (
        <ul className="space-y-4">
          {[...byClaim.entries()].map(([claimId, queries]) => (
            <li key={claimId} className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
              <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
                <ClaimRef claimId={claimId} />
                <span className="text-pretty text-foreground/90">{claimsById.get(claimId)?.statement}</span>
              </p>
              <ul className="mt-3 space-y-3">
                {queries.map((q, i) => (
                  <li key={i}>
                    <p className="flex items-center gap-2 text-xs text-muted-foreground">
                      <SearchIcon className="size-3.5 shrink-0" aria-hidden />
                      <span className="min-w-0 font-mono break-words text-foreground/80">{q.query}</span>
                    </p>
                    {q.results.length === 0 ? (
                      <p className="mt-1.5 pl-5.5 text-xs text-muted-foreground/70">No results.</p>
                    ) : (
                      <ol className="mt-2 space-y-2 pl-5.5">
                        {q.results.map((r, j) => {
                          const href = safeHttpUrl(r.url)
                          return (
                            <li key={j} className="min-w-0 text-sm">
                              {href ? (
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex max-w-full items-center gap-1 rounded-sm font-medium text-teal-200/90 outline-none hover:text-teal-100 hover:underline focus-visible:ring-2 focus-visible:ring-teal-300/50"
                                >
                                  <span className="truncate">{r.title || hostOf(href)}</span>
                                  <ExternalLinkIcon className="size-3 shrink-0 opacity-60" aria-hidden />
                                  <span className="sr-only">(opens in a new tab)</span>
                                </a>
                              ) : (
                                <span className="font-medium text-foreground/85">{r.title}</span>
                              )}
                              <p className="truncate text-xs text-muted-foreground/70">{href ? hostOf(href) : r.url}</p>
                              {r.snippet && <p className="mt-0.5 text-xs leading-relaxed text-pretty text-muted-foreground">{r.snippet}</p>}
                            </li>
                          )
                        })}
                      </ol>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
