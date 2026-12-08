import { useEffect, useState } from 'react'
import { ArrowRightIcon, CrosshairIcon, HistoryIcon, InfoIcon } from 'lucide-react'
import { Logo } from '@/components/logo'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { StatusBadge } from '@/components/verdict'
import { listReviews, type ReviewListItem } from '@/lib/api'
import { CHECK_ICONS, CHECK_LABELS } from '@/lib/labels'
import { formatDateTime } from '@/lib/format'
import { reviewHref } from '@/lib/router'
import { plural } from '@/lib/submission'

const headerButton =
  'h-8 rounded-full border-white/10 bg-white/[0.04] px-3 text-sm backdrop-blur-sm hover:border-white/20 hover:bg-white/[0.08]'

export function AppHeader() {
  return (
    <header className="relative z-20 flex items-center justify-between gap-2 px-4 py-4 sm:px-8 sm:py-6">
      <Logo />
      <div className="flex items-center gap-2">
        <HistoryDialog />
        <HowItWorksDialog />
      </div>
    </header>
  )
}

function HistoryDialog() {
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; reviews: ReviewListItem[] }>({
    status: 'loading',
  })

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    listReviews(controller.signal)
      .then(({ reviews }) => setState({ status: 'ready', reviews }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ status: 'error', message: error instanceof Error ? error.message : 'Could not load the history.' })
      })
    return () => controller.abort()
  }, [open])

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setState({ status: 'loading' })
        setOpen(next)
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" className={headerButton}>
          <HistoryIcon />
          <span className="hidden sm:inline">History</span>
          <span className="sr-only sm:hidden">History</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="border-white/10 bg-neutral-950 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Review history</DialogTitle>
          <DialogDescription>Reviews stay on the server, so you can come back to them any time.</DialogDescription>
        </DialogHeader>
        <div className="-mx-4 max-h-[min(28rem,65dvh)] overflow-y-auto border-t border-white/[0.06] [scrollbar-width:thin]">
          {state.status === 'loading' ? (
            <p className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
              <Spinner className="text-teal-300" /> Loading…
            </p>
          ) : state.status === 'error' ? (
            <p role="alert" className="px-4 py-10 text-center text-red-400">
              {state.message}
            </p>
          ) : state.reviews.length === 0 ? (
            <p className="px-4 py-10 text-center text-muted-foreground">No reviews yet. Drop a paper to start one.</p>
          ) : (
            <ul className="divide-y divide-white/[0.06]">
              {state.reviews.map((review) => (
                <li key={review.id}>
                  <DialogClose asChild>
                    <a
                      href={reviewHref(review.id)}
                      className="group flex items-center gap-3 px-4 py-3 outline-none hover:bg-white/[0.03] focus-visible:bg-white/[0.05] focus-visible:ring-2 focus-visible:ring-teal-300/50 focus-visible:ring-inset"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-foreground">
                          {review.papers.map((p) => p.title ?? p.paperId).join(' · ') || review.id}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          <time dateTime={review.createdAt}>{formatDateTime(review.createdAt)}</time> · {plural(review.papers.length, 'paper')} ·{' '}
                          <span className="font-mono">{review.id}</span>
                        </p>
                      </div>
                      <StatusBadge status={review.status} />
                      <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                      <span className="sr-only">Open</span>
                    </a>
                  </DialogClose>
                </li>
              ))}
            </ul>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

const CHECK_TEXT = {
  internal: 'Does the paper itself back each claim? We look for the figure, table, caption or method it relies on, and for claims that contradict each other.',
  references: 'Every reference is looked up (Crossref, arXiv, OpenAlex, Semantic Scholar) to catch wrong years, titles or authors, missing works, and claims the cited work does not make.',
  data: 'The submitted R scripts are re-run and the CSV/XLSX data summarized, so the numbers in the claims can be matched against what the data and code actually produce.',
  web: 'Important claims that are still unverifiable are searched on the web and judged against what the sources say.',
} as const

function HowItWorksDialog() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className={headerButton}>
          <InfoIcon className="sm:hidden" />
          <span className="hidden sm:inline">How it works?</span>
          <span className="sr-only sm:hidden">How it works?</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto border-white/10 bg-neutral-950 sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-lg">How it works</DialogTitle>
          <DialogDescription className="text-pretty">
            Drop one or more papers, each with its supplementary PDFs, data and R code. We extract the claims, run four checks on
            each one, and write a review dossier per paper plus a summary of the whole collection.
          </DialogDescription>
        </DialogHeader>
        <ol className="space-y-3">
          {(['internal', 'references', 'data', 'web'] as const).map((kind, i) => {
            const Icon = CHECK_ICONS[kind]
            return (
              <li key={kind} className="flex gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04]">
                  <Icon className="size-4 text-teal-300" aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    <span className="mr-1.5 font-mono text-xs text-teal-300/80">{i + 1}</span>
                    {CHECK_LABELS[kind]}
                  </p>
                  <p className="mt-0.5 text-pretty text-muted-foreground">{CHECK_TEXT[kind]}</p>
                </div>
              </li>
            )
          })}
        </ol>
        <div className="flex gap-3 rounded-xl border border-teal-300/25 bg-teal-300/[0.05] p-3">
          <CrosshairIcon className="mt-0.5 size-4 shrink-0 text-teal-300" aria-hidden />
          <p className="text-pretty text-muted-foreground">
            <span className="font-medium text-foreground">Nothing without a source.</span> Every finding points to where its evidence
            is — page, section, figure or table of the paper, a file and line of the data or code, a reference, or a web page — and
            quotes are checked to be verbatim. Each claim gets a verdict: supported, partially supported, unsupported, contradicted
            or unverifiable.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  )
}
