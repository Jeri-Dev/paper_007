import { useState, type ReactNode } from 'react'
import { ArrowLeftIcon, RefreshCwIcon, XIcon } from 'lucide-react'
import { CollectionSummary } from '@/components/collection-summary'
import { Bar, PaperProgressCard } from '@/components/review-progress'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { StatusBadge } from '@/components/verdict'
import { useReviewEvents } from '@/hooks/use-review-events'
import { cancelReview, isFinalStatus } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { reviewProgress } from '@/lib/review'
import { homeHref } from '@/lib/router'
import { plural } from '@/lib/submission'

export function ReviewPage({ reviewId }: { reviewId: string }) {
  const { review, connection, error, retryIn } = useReviewEvents(reviewId)
  const [cancel, setCancel] = useState<{ status: 'idle' | 'pending' } | { status: 'error'; message: string }>({ status: 'idle' })

  if (error) {
    return (
      <PageMessage title="Review not available">
        <p role="alert">{error}</p>
      </PageMessage>
    )
  }
  if (!review) {
    return (
      <PageMessage title="Loading the review…">
        <p className="flex items-center justify-center gap-2">
          <Spinner className="text-teal-300" />
          {connection === 'reconnecting' ? `Server unreachable — retrying in ${retryIn ?? 1}s` : 'Connecting…'}
        </p>
      </PageMessage>
    )
  }

  const final = isFinalStatus(review.status)
  const done = review.papers.filter((p) => p.status === 'completed').length
  const progress = reviewProgress(review)
  const single = review.papers.length === 1 ? review.papers[0] : null

  const onCancel = async () => {
    setCancel({ status: 'pending' })
    try {
      await cancelReview(review.id)
      setCancel({ status: 'idle' })
    } catch (e) {
      setCancel({ status: 'error', message: e instanceof Error ? e.message : 'Could not cancel the review.' })
    }
  }

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-16">
      <a
        href={homeHref()}
        className="inline-flex items-center gap-1.5 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
      >
        <ArrowLeftIcon className="size-3.5" aria-hidden />
        New review
      </a>

      <section className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="truncate font-mono text-xs text-teal-300/80">{review.id}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-[-0.03em] text-balance sm:text-3xl">
            {single ? (single.title ?? single.paperId) : `Review of ${plural(review.papers.length, 'paper')}`}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <StatusBadge status={review.status} />
            <span>
              Started <time dateTime={review.createdAt}>{formatDateTime(review.createdAt)}</time>
            </span>
            {!single && (
              <span className="tabular-nums">
                · {done} / {review.papers.length} papers done
              </span>
            )}
            <ConnectionNote connection={connection} retryIn={retryIn} final={final} />
          </p>
        </div>
        {!final && (
          <Button variant="outline" size="sm" onClick={onCancel} disabled={cancel.status === 'pending'} className="shrink-0 self-start sm:self-auto">
            {cancel.status === 'pending' ? <Spinner /> : <XIcon />}
            Cancel review
          </Button>
        )}
      </section>

      {!final && <Bar value={progress} label="Review progress" className="mt-5 h-1.5" />}
      {cancel.status === 'error' && (
        <p role="alert" className="mt-3 text-sm text-red-400">
          {cancel.message}
        </p>
      )}
      {review.error && (
        <p role="alert" className="mt-4 rounded-xl border border-rose-400/25 bg-rose-400/[0.06] px-4 py-3 text-sm text-rose-200">
          {review.error}
        </p>
      )}
      {review.status === 'interrupted' && (
        <p className="mt-4 rounded-xl border border-amber-200/20 bg-amber-200/[0.05] px-4 py-3 text-sm text-amber-100/90">
          The server restarted while this review was running, so it was stopped. Papers that finished keep their dossiers.
        </p>
      )}

      {review.summary && (
        <div className="mt-6">
          <CollectionSummary summary={review.summary} reviewId={review.id} />
        </div>
      )}

      <section aria-labelledby="papers-heading" className="mt-8">
        <h2 id="papers-heading" className="mb-3 flex items-center gap-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {review.summary ? 'Progress' : 'Papers'}
          <span className="tabular-nums opacity-60">{review.papers.length}</span>
          <span className="h-px flex-1 bg-white/[0.06]" />
        </h2>
        <div className="space-y-3">
          {review.papers.map((paper) => (
            <PaperProgressCard key={paper.paperId} paper={paper} reviewId={review.id} />
          ))}
        </div>
      </section>
    </div>
  )
}

function ConnectionNote({ connection, retryIn, final }: { connection: string; retryIn: number | null; final: boolean }) {
  if (final) return null
  if (connection === 'reconnecting')
    return (
      <span className="flex items-center gap-1 text-amber-200/90" role="status">
        <RefreshCwIcon className="size-3" aria-hidden />
        Connection lost — retrying in {retryIn ?? 1}s
      </span>
    )
  if (connection === 'connecting')
    return (
      <span className="flex items-center gap-1" role="status">
        <Spinner className="size-3" aria-hidden role={undefined} />
        Reconnecting…
      </span>
    )
  return (
    <span className="flex items-center gap-1.5">
      <span className="size-1.5 animate-pulse rounded-full bg-teal-300" aria-hidden />
      Live
    </span>
  )
}

export function PageMessage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center px-4 py-24 text-center">
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <div className="mt-3 text-sm text-muted-foreground">{children}</div>
      <Button asChild variant="outline" size="sm" className="mt-6">
        <a href={homeHref()}>
          <ArrowLeftIcon />
          Back to start
        </a>
      </Button>
    </div>
  )
}
