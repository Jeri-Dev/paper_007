import { useState, type ReactNode } from 'react'
import { ArrowLeftIcon, ChevronDownIcon, CircleSlashIcon, FileSearchIcon, HistoryIcon, RefreshCwIcon, XIcon } from 'lucide-react'
import { CollectionSummary } from '@/components/collection-summary'
import { LegacyBanner, ReevaluateButton } from '@/components/reevaluation'
import { Bar, PaperProgressCard } from '@/components/review-progress'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { StatusBadge } from '@/components/verdict'
import { useReviewEvents } from '@/hooks/use-review-events'
import { cancelReview, isFinalStatus, summaryMdUrl, type ReviewState } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { CHECK_ICONS, CHECK_LABELS } from '@/lib/labels'
import { isLegacyReview, isV4Summary, reviewProgress, selectedChecks } from '@/lib/review'
import { homeHref, reviewHref } from '@/lib/router'
import { cn } from '@/lib/utils'

export function ReviewPage({ reviewId }: { reviewId: string }) {
  const { review, connection, error, retryIn } = useReviewEvents(reviewId)
  const { t, tp, locale } = useT()
  const [cancel, setCancel] = useState<{ status: 'idle' | 'pending' } | { status: 'error'; message: string }>({ status: 'idle' })

  if (error) {
    return (
      <PageMessage title="Review not available">
        <p role="alert">{error}</p>
      </PageMessage>
    )
  }
  if (!review) return <ReviewSkeleton reconnecting={connection === 'reconnecting'} retryIn={retryIn} />

  const final = isFinalStatus(review.status)
  const done = review.papers.filter((p) => p.status === 'completed').length
  const progress = reviewProgress(review)
  const single = review.papers.length === 1 ? review.papers[0] : null
  const summary = isV4Summary(review.summary) ? review.summary : null
  const legacy = isLegacyReview(review)
  // Re-evaluation reuses the stored files: only once the review is over and a paper got that far.
  const canReevaluate = final && done > 0

  const onCancel = async () => {
    setCancel({ status: 'pending' })
    try {
      await cancelReview(review.id)
      setCancel({ status: 'idle' })
    } catch (e) {
      setCancel({ status: 'error', message: e instanceof Error ? e.message : t('Could not cancel the review.') })
    }
  }

  const cards = (
    <div className="space-y-3">
      {review.papers.map((paper) => (
        <PaperProgressCard key={paper.paperId} paper={paper} reviewId={review.id} selected={review.checks} />
      ))}
    </div>
  )

  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-20">
      <a
        href={homeHref()}
        className="inline-flex items-center gap-1.5 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
      >
        <ArrowLeftIcon className="size-3.5" aria-hidden />
        {t('New review')}
      </a>

      <section className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="truncate font-mono text-xs text-teal-300/80">{review.id}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-[-0.03em] text-balance sm:text-[2.1rem] sm:leading-tight">
            {single ? (single.title ?? single.paperId) : t('Review of {papers}', { papers: tp(review.papers.length, 'paper', 'papers') })}
          </h1>
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <StatusBadge status={review.status} />
            <span>
              <Template text={t('Started {time}')}>
                <time dateTime={review.createdAt}>{formatDateTime(review.createdAt, locale)}</time>
              </Template>
            </span>
            {!single && (
              <span className="tabular-nums">
                · {t('{done} / {total} papers done', { done, total: review.papers.length })}
              </span>
            )}
            <ConnectionNote connection={connection} retryIn={retryIn} final={final} />
          </p>
        </div>
        {!final && (
          <Button variant="outline" size="sm" onClick={onCancel} disabled={cancel.status === 'pending'} className="shrink-0 self-start sm:self-auto">
            {cancel.status === 'pending' ? <Spinner /> : <XIcon />}
            {t('Cancel review')}
          </Button>
        )}
        {canReevaluate && !legacy && <ReevaluateButton reviewId={review.id} className="shrink-0 self-start sm:self-auto" />}
      </section>

      {legacy && final && (
        <LegacyBanner
          reviewId={review.id}
          canReevaluate={canReevaluate}
          markdownHref={review.summary ? summaryMdUrl(review.id) : undefined}
          markdownName={review.summary ? `${review.id}-summary.md` : undefined}
          className="mt-5"
        />
      )}
      {review.basedOn && (
        <p className="mt-4 flex items-center gap-2 text-xs text-muted-foreground">
          <HistoryIcon className="size-3.5 shrink-0" aria-hidden />
          <span>
            <Template text={t('Re-evaluation of {review} on the same files.')}>
              <a href={reviewHref(review.basedOn)} className="font-mono text-teal-200/90 underline decoration-teal-300/30 underline-offset-2 hover:decoration-teal-300">
                {review.basedOn}
              </a>
            </Template>
          </span>
        </p>
      )}

      {!legacy && <SelectedChecks review={review} />}

      {!final && (
        <div className="mt-5">
          <div className="flex items-baseline justify-between text-xs text-muted-foreground">
            <span>{t('Review progress')}</span>
            <span className="text-sm font-medium text-foreground tabular-nums">{Math.round(progress * 100)}%</span>
          </div>
          <Bar value={progress} label={t('Review progress')} className="h-1.5" />
        </div>
      )}
      {cancel.status === 'error' && (
        <p role="alert" className="mt-3 text-sm text-rose-300">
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
          {t('The server restarted while this review was running, so it was stopped. Papers that finished keep their dossiers.')}
        </p>
      )}

      {summary ? (
        <>
          <div className="mt-6">
            <CollectionSummary summary={summary} reviewId={review.id} />
          </div>
          <details className="group mt-6 rounded-2xl border border-white/[0.08] bg-white/[0.015]" open={!final}>
            <summary className="flex cursor-pointer list-none items-center gap-3 rounded-2xl px-4 py-3 text-sm outline-none hover:bg-white/[0.02] focus-visible:ring-2 focus-visible:ring-teal-300/50">
              <span className="font-medium text-foreground/90">{t('Pipeline details')}</span>
              <span className="hidden text-xs text-muted-foreground sm:inline">{t('stages, skipped checks and errors per paper')}</span>
              <ChevronDownIcon className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <div className="px-3 pb-3 sm:px-4 sm:pb-4">{cards}</div>
          </details>
        </>
      ) : (
        <section aria-labelledby="papers-heading" className="mt-8">
          <h2 id="papers-heading" className="mb-3 flex items-center gap-3 text-xs font-medium tracking-[0.12em] text-muted-foreground uppercase">
            {t('Papers')}
            <span className="tabular-nums opacity-60">{review.papers.length}</span>
            <span className="h-px flex-1 bg-white/[0.06]" />
          </h2>
          {cards}
          {final && review.papers.length > 0 && done === 0 && (
            <p className="mt-6 rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-muted-foreground">
              {t('No paper finished, so there is no collection summary for this review.')}
            </p>
          )}
        </section>
      )}
    </div>
  )
}

/** What runs in this review: the paper verification always, plus the selected checks (unselected ones shown as such, not as failures). */
function SelectedChecks({ review }: { review: ReviewState }) {
  const { t } = useT()
  const checks = selectedChecks(review)
  return (
    <ul className="mt-4 flex flex-wrap items-center gap-1.5" aria-label={t('Checks in this review')}>
      <li className="flex items-center gap-1.5 rounded-full border border-teal-300/20 bg-teal-300/[0.05] px-2.5 py-1 text-xs text-foreground/85">
        <FileSearchIcon className="size-3.5 text-teal-300/90" aria-hidden />
        {t('Main claims vs. the paper')}
        <span className="text-[11px] text-muted-foreground">· {t('always')}</span>
      </li>
      {checks.map(({ kind, selected }) => {
        const Icon = CHECK_ICONS[kind]
        return (
          <li
            key={kind}
            className={cn(
              'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs',
              selected ? 'border-teal-300/20 bg-teal-300/[0.05] text-foreground/85' : 'border-dashed border-white/10 text-muted-foreground/70',
            )}
          >
            {selected ? <Icon className="size-3.5 text-teal-300/90" aria-hidden /> : <CircleSlashIcon className="size-3.5" aria-hidden />}
            <span className={cn(!selected && 'line-through decoration-white/25')}>{t(CHECK_LABELS[kind])}</span>
            {!selected && <span className="text-[11px] no-underline">· {t('Not selected')}</span>}
          </li>
        )
      })}
    </ul>
  )
}

function ReviewSkeleton({ reconnecting, retryIn }: { reconnecting: boolean; retryIn: number | null }) {
  const { t } = useT()
  return (
    <div className="mx-auto w-full max-w-4xl px-4 pb-16" aria-busy="true">
      <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <Spinner className="size-3.5 text-teal-300" aria-hidden role={undefined} />
        {reconnecting ? t('Server unreachable — retrying in {seconds}s', { seconds: retryIn ?? 1 }) : t('Loading the review…')}
      </p>
      <div className="mt-4 animate-pulse space-y-3 motion-reduce:animate-none">
        <div className="h-8 w-2/3 rounded-lg bg-white/[0.07]" />
        <div className="h-4 w-1/3 rounded bg-white/[0.05]" />
        <div className="h-1.5 rounded-full bg-white/[0.05]" />
        {[0, 1].map((i) => (
          <div key={i} className="h-40 rounded-2xl border border-white/[0.06] bg-white/[0.02]" />
        ))}
      </div>
    </div>
  )
}

function ConnectionNote({ connection, retryIn, final }: { connection: string; retryIn: number | null; final: boolean }) {
  const { t } = useT()
  if (final) return null
  if (connection === 'reconnecting')
    return (
      <span className="flex items-center gap-1 text-amber-200/90" role="status">
        <RefreshCwIcon className="size-3" aria-hidden />
        {t('Connection lost — retrying in {seconds}s', { seconds: retryIn ?? 1 })}
      </span>
    )
  if (connection === 'connecting')
    return (
      <span className="flex items-center gap-1" role="status">
        <Spinner className="size-3" aria-hidden role={undefined} />
        {t('Reconnecting…')}
      </span>
    )
  return (
    <span className="flex items-center gap-1.5">
      <span className="size-1.5 animate-pulse rounded-full bg-teal-300" aria-hidden />
      {t('Live')}
    </span>
  )
}

/** A translated sentence with one element in it: `text` holds a single `{placeholder}` where `children` goes. */
function Template({ text, children }: { text: string; children: ReactNode }) {
  const match = /\{\w+\}/.exec(text)
  if (!match) return <>{text}</>
  return (
    <>
      {text.slice(0, match.index)}
      {children}
      {text.slice(match.index + match[0].length)}
    </>
  )
}

/** Full-page message. `title` is English text, translated here. */
export function PageMessage({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useT()
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center px-4 py-24 text-center">
      <h1 className="text-xl font-semibold tracking-tight">{t(title)}</h1>
      <div className="mt-3 text-sm text-muted-foreground">{children}</div>
      <Button asChild variant="outline" size="sm" className="mt-6">
        <a href={homeHref()}>
          <ArrowLeftIcon />
          {t('Back to start')}
        </a>
      </Button>
    </div>
  )
}
