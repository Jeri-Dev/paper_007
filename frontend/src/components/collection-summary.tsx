import { ArrowRightIcon, DownloadIcon, SparklesIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { StatusBadge, VerdictBar } from '@/components/verdict'
import { summaryMdUrl, VERDICTS, type CollectionSummary as Summary } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { VERDICT_LABELS, VERDICT_STYLES } from '@/lib/labels'
import { dossierHref } from '@/lib/router'
import { plural } from '@/lib/submission'
import { cn } from '@/lib/utils'

export function CollectionSummary({ summary, reviewId }: { summary: Summary; reviewId: string }) {
  const totalClaims = VERDICTS.reduce((n, v) => n + (summary.totals[v] ?? 0), 0)

  return (
    <section aria-labelledby="collection-summary" className="rounded-2xl border border-white/10 bg-neutral-950/70 p-4 sm:p-6">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="collection-summary" className="text-lg font-semibold tracking-tight">
            Collection summary
          </h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {plural(summary.papers.length, 'paper')} · {plural(totalClaims, 'claim')} · generated{' '}
            <time dateTime={summary.generatedAt}>{formatDateTime(summary.generatedAt)}</time>
          </p>
        </div>
        <Button asChild variant="outline" size="sm">
          <a href={summaryMdUrl(reviewId)} download={`${reviewId}-summary.md`}>
            <DownloadIcon />
            summary.md
          </a>
        </Button>
      </div>

      <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-white/10 bg-white/10 sm:grid-cols-5">
        {VERDICTS.map((v) => (
          <div key={v} className="bg-neutral-950 px-3 py-2.5 last:col-span-2 sm:last:col-span-1">
            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className={cn('size-2 shrink-0 rounded-full', VERDICT_STYLES[v].dot)} aria-hidden />
              <span className="truncate">{VERDICT_LABELS[v]}</span>
            </dt>
            <dd className={cn('mt-1 text-xl font-semibold tracking-tight tabular-nums', summary.totals[v] ? VERDICT_STYLES[v].text : 'text-muted-foreground/60')}>
              {summary.totals[v] ?? 0}
            </dd>
          </div>
        ))}
      </dl>
      {totalClaims > 0 && <VerdictBar counts={summary.totals} legend={false} className="mt-3" />}

      {summary.highlights.length > 0 && (
        <div className="mt-6">
          <h3 className="mb-2 flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
            <SparklesIcon className="size-3.5 text-teal-300/80" aria-hidden />
            Highlights
          </h3>
          <ul className="space-y-1.5 text-sm text-pretty text-foreground/90">
            {summary.highlights.map((h, i) => (
              <li key={i} className="flex gap-2.5">
                <span className="mt-2 size-1 shrink-0 rounded-full bg-teal-300/70" aria-hidden />
                {h}
              </li>
            ))}
          </ul>
        </div>
      )}

      <h3 className="mt-6 mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">Papers</h3>
      <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/10">
        {summary.papers.map((paper) => (
          <li key={paper.paperId} className="grid gap-3 p-3 sm:grid-cols-[minmax(0,1fr)_14rem] sm:p-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="truncate font-mono text-xs text-teal-300/80">{paper.paperId}</span>
                <StatusBadge status={paper.status} />
              </div>
              <p className="mt-1 text-sm font-medium text-pretty text-foreground">{paper.title ?? paper.paperId}</p>
              {paper.topIssues.length > 0 && (
                <ul className="mt-2 space-y-1 text-xs text-muted-foreground" aria-label="Top issues">
                  {paper.topIssues.map((issue, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="mt-1.5 size-1 shrink-0 rounded-full bg-orange-400/80" aria-hidden />
                      {issue}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-2">
              {paper.counts ? (
                <>
                  <VerdictBar counts={paper.counts} legend={false} />
                  <ul className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground tabular-nums" aria-label="Verdicts">
                    {VERDICTS.filter((v) => paper.counts?.[v]).map((v) => (
                      <li key={v} className="flex items-center gap-1 whitespace-nowrap">
                        <span className={cn('size-1.5 rounded-full', VERDICT_STYLES[v].dot)} aria-hidden />
                        {paper.counts![v]} {VERDICT_LABELS[v].toLowerCase()}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-xs text-muted-foreground">No verdicts</p>
              )}
              {paper.status === 'completed' && (
                <a
                  href={dossierHref(reviewId, paper.paperId)}
                  className="flex w-fit items-center gap-1 rounded-sm text-xs text-teal-300/90 underline decoration-teal-300/30 underline-offset-4 outline-none hover:decoration-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/50"
                >
                  Open dossier
                  <ArrowRightIcon className="size-3" aria-hidden />
                </a>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
