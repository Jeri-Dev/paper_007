import { useEffect, useState } from 'react'
import { ArrowRightIcon, HistoryIcon, InfoIcon, type LucideIcon } from 'lucide-react'
import { Logo } from '@/components/logo'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { StatusBadge } from '@/components/verdict'
import { apiErrorText, listReviews, type ReviewListItem } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { useRoute } from '@/hooks/use-route'
import { howItWorksHref, reviewHref } from '@/lib/router'
import { LANGS, useLang, useT } from '@/lib/i18n'
import { cn } from '@/lib/utils'

const headerButton =
  'h-8 rounded-full border-white/10 bg-white/[0.04] px-2.5 text-sm sm:px-3 backdrop-blur-sm hover:border-white/20 hover:bg-white/[0.08]'

export function AppHeader() {
  const route = useRoute()
  const { t } = useT()
  return (
    <header className="relative z-20 flex items-center justify-between gap-2 px-4 py-4 sm:px-8 sm:py-6">
      <Logo />
      <nav aria-label={t('Main')} className="flex items-center gap-1.5 sm:gap-2">
        <NavLink href={howItWorksHref()} icon={InfoIcon} label={t('How it works')} current={route.name === 'how-it-works'} />
        <HistoryDialog />
        <LanguageSelector />
      </nav>
    </header>
  )
}

function NavLink({ href, icon: Icon, label, current }: { href: string; icon: LucideIcon; label: string; current: boolean }) {
  return (
    <a
      href={href}
      aria-current={current ? 'page' : undefined}
      title={label}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-full border px-2.5 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50 sm:px-3',
        current
          ? 'border-teal-300/40 bg-teal-300/[0.08] text-teal-100'
          : 'border-white/10 bg-white/[0.04] text-foreground backdrop-blur-sm hover:border-white/20 hover:bg-white/[0.08]',
      )}
    >
      <Icon className={cn('size-4', current ? 'text-teal-300' : 'text-muted-foreground')} aria-hidden />
      <span className="sr-only sm:not-sr-only">{label}</span>
    </a>
  )
}

function HistoryDialog() {
  const { t, tp, lang, locale } = useT()
  const [open, setOpen] = useState(false)
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; reviews: ReviewListItem[] }>({
    status: 'loading',
  })

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    listReviews(controller.signal)
      .then(({ reviews }) => setState({ status: 'ready', reviews }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ status: 'error', error })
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
          <span className="hidden sm:inline">{t('History')}</span>
          <span className="sr-only sm:hidden">{t('History')}</span>
        </Button>
      </DialogTrigger>
      <DialogContent className="border-white/10 bg-neutral-950 sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('Review history')}</DialogTitle>
          <DialogDescription>{t('Reviews stay on the server, so you can come back to them any time.')}</DialogDescription>
        </DialogHeader>
        <div className="-mx-4 max-h-[min(28rem,65dvh)] overflow-y-auto border-t border-white/[0.06] [scrollbar-width:thin]">
          {state.status === 'loading' ? (
            <p className="flex items-center justify-center gap-2 py-10 text-muted-foreground">
              <Spinner className="text-teal-300" /> {t('Loading…')}
            </p>
          ) : state.status === 'error' ? (
            <p role="alert" className="px-4 py-10 text-center text-red-400">
              {apiErrorText(state.error, lang, 'Could not load the history.')}
            </p>
          ) : state.reviews.length === 0 ? (
            <p className="px-4 py-10 text-center text-muted-foreground">{t('No reviews yet. Drop a paper to start one.')}</p>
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
                          <time dateTime={review.createdAt}>{formatDateTime(review.createdAt, locale)}</time> · {tp(review.papers.length, 'paper', 'papers')} ·{' '}
                          <span className="font-mono">{review.id}</span>
                        </p>
                        {review.basedOn && (
                          <p className="mt-1 flex flex-wrap gap-1 text-[10px] text-muted-foreground">
                            <span className="rounded-full border border-teal-300/25 px-1.5 py-px text-teal-100/90">{t('Re-evaluation of {id}', { id: review.basedOn })}</span>
                          </p>
                        )}
                      </div>
                      <StatusBadge status={review.status} />
                      <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
                      <span className="sr-only">{t('Open')}</span>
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

/** EN / ES: the interface language (saved in this browser). */
function LanguageSelector() {
  const { lang, setLang } = useLang()
  const { t } = useT()
  return (
    <div role="group" aria-label={t('Language')} className="flex h-8 items-center rounded-full border border-white/10 bg-white/[0.04] p-0.5 backdrop-blur-sm">
      {LANGS.map((l) => (
        <button
          key={l.value}
          type="button"
          title={t(l.name)}
          aria-pressed={lang === l.value}
          onClick={() => setLang(l.value)}
          className={cn(
            'h-7 rounded-full px-2.5 font-mono text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-teal-300/60',
            lang === l.value ? 'bg-white/[0.12] text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {l.label}
        </button>
      ))}
    </div>
  )
}
