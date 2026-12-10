// Re-evaluation (CONTRACT v4.5): re-run the whole v4 flow on a finished review's stored files, and the
// banner shown on reviews and dossiers made before v4.

import { useState, type ReactNode } from 'react'
import { DownloadIcon, HistoryIcon, RotateCcwIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { navigate } from '@/hooks/use-route'
import { reevaluateReview } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { reviewHref } from '@/lib/router'
import { cn } from '@/lib/utils'

/** A translated sentence with one highlighted part: `text` holds a single `{placeholder}` where `children` goes. */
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

/** "Re-evaluate": confirm, start a new review on the same files, go to it. */
export function ReevaluateButton({
  reviewId,
  variant = 'outline',
  className,
  label = 'Re-evaluate',
}: {
  reviewId: string
  variant?: 'outline' | 'default'
  className?: string
  /** English text, translated here. */
  label?: string
}) {
  const { t } = useT()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<{ status: 'idle' | 'pending' } | { status: 'error'; message: string }>({ status: 'idle' })

  const start = async () => {
    setState({ status: 'pending' })
    try {
      const { reviewId: next } = await reevaluateReview(reviewId)
      setOpen(false)
      setState({ status: 'idle' })
      navigate(reviewHref(next))
    } catch (error) {
      setState({ status: 'error', message: error instanceof Error ? error.message : t('Could not start the re-evaluation.') })
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (state.status === 'pending') return
        setOpen(next)
        if (next) setState({ status: 'idle' })
      }}
    >
      <DialogTrigger asChild>
        <Button variant={variant} size="sm" className={className}>
          <RotateCcwIcon />
          {t(label)}
        </Button>
      </DialogTrigger>
      <DialogContent className="border-white/10 bg-neutral-950 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('Re-evaluate this review?')}</DialogTitle>
          <DialogDescription>{t('A new review is created on the same files; this one stays as it is.')}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2 text-sm leading-relaxed text-pretty text-muted-foreground">
          <li className="flex gap-2.5">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-teal-300/70" aria-hidden />
            <span>
              <Template text={t('It {reuses} of every paper — nothing is uploaded again.')}>
                <span className="text-foreground">{t('reuses the stored files')}</span>
              </Template>
            </span>
          </li>
          <li className="flex gap-2.5">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-teal-300/70" aria-hidden />
            <span>
              <Template text={t('It runs the whole flow again: {steps}, and a new short dossier with its recommendation.')}>
                <span className="text-foreground">{t('main claims, checks against the paper, data & code, reference URLs')}</span>
              </Template>
            </span>
          </li>
          <li className="flex gap-2.5">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-amber-300/80" aria-hidden />
            <span>
              <Template text={t('It {calls} and fetches reference URLs, which can use API credits.')}>
                <span className="text-foreground">{t('calls the configured language model')}</span>
              </Template>
            </span>
          </li>
        </ul>
        {state.status === 'error' && (
          <p role="alert" className="rounded-lg border border-rose-400/25 bg-rose-400/[0.06] px-3 py-2 text-sm text-rose-200">
            {state.message}
          </p>
        )}
        <DialogFooter className="gap-2 sm:justify-end">
          <DialogClose asChild>
            <Button variant="outline" size="sm" disabled={state.status === 'pending'}>
              {t('Cancel')}
            </Button>
          </DialogClose>
          <Button size="sm" onClick={start} disabled={state.status === 'pending'}>
            {state.status === 'pending' ? <Spinner /> : <RotateCcwIcon />}
            {t('Re-evaluate')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Shown on reviews and dossiers made before v4: their results use the old format and are not displayed here. */
export function LegacyBanner({
  reviewId,
  canReevaluate = true,
  markdownHref,
  markdownName,
  className,
}: {
  reviewId: string
  canReevaluate?: boolean
  /** The old dossier.md / summary.md, still downloadable as it was. */
  markdownHref?: string
  markdownName?: string
  className?: string
}) {
  const { t } = useT()
  return (
    <aside
      aria-label={t('Legacy review')}
      className={cn('flex flex-col gap-3 rounded-2xl border border-amber-200/20 bg-amber-200/[0.045] px-4 py-3 sm:flex-row sm:items-center', className)}
    >
      <HistoryIcon className="hidden size-5 shrink-0 text-amber-200/90 sm:block" aria-hidden />
      <p className="min-w-0 flex-1 text-sm leading-relaxed text-pretty text-amber-50/90">
        <span className="font-medium text-amber-100">{t('Legacy review — re-evaluate.')}</span>{' '}
        {t(
          'It was made with an earlier version of the reviewer, so its results are not shown here. Re-evaluate to get the short dossier: main claims, evidence, data & code, gaps, questions and a recommendation.',
        )}
      </p>
      <div className="flex shrink-0 flex-wrap items-center gap-2 self-start sm:self-auto">
        {markdownHref && (
          <Button variant="ghost" size="sm" asChild>
            <a href={markdownHref} download={markdownName}>
              <DownloadIcon />
              {markdownName?.replace(/^.*-/, '') ?? 'Markdown'}
            </a>
          </Button>
        )}
        {canReevaluate && <ReevaluateButton reviewId={reviewId} />}
      </div>
    </aside>
  )
}
