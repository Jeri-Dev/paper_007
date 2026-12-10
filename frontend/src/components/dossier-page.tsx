import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowLeftIcon, BotIcon, CalendarIcon, DownloadIcon, ExternalLinkIcon, FileTextIcon, FolderOpenIcon, RefreshCwIcon } from 'lucide-react'
import {
  DataCodeSection,
  EvidenceSection,
  MainClaimsSection,
  QuestionsSection,
  ReportingGapsSection,
  SummarySection,
} from '@/components/dossier-sections'
import { RecommendationSection } from '@/components/recommendation-card'
import { LegacyBanner, ReevaluateButton } from '@/components/reevaluation'
import { PageMessage } from '@/components/review-page'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ConfidenceMeter, DecisionBadge, VerdictCounts } from '@/components/verdict'
import { DossierContext, type DossierContextValue } from '@/hooks/use-dossier'
import {
  ApiError,
  dossierMdUrl,
  fileUrl,
  getDossier,
  getReview,
  type LegacyDossier,
  type PaperDossier,
  type PaperState,
  type ReviewDossierV4,
  type SubmissionFile,
} from '@/lib/api'
import { normalizeDossierV4, SECTION_TITLES, sectionId } from '@/lib/dossier'
import { downloadText, formatDateTime } from '@/lib/format'
import { useT } from '@/lib/i18n'
import { isV4Dossier, normalizeReview, paperFormatOf } from '@/lib/review'
import { reviewHref } from '@/lib/router'

type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string | null; notReady: boolean }
  | { status: 'ready'; dossier: PaperDossier; paper: PaperState | null }

export function DossierPage({ reviewId, paperId }: { reviewId: string; paperId: string }) {
  const { t } = useT()
  const key = `${reviewId}/${paperId}`
  const [state, setState] = useState<LoadState & { key: string }>({ status: 'loading', key })
  const [attempt, setAttempt] = useState(0)
  if (state.key !== key) setState({ status: 'loading', key })

  useEffect(() => {
    const controller = new AbortController()
    // The review state gives the paper's file (citation links) and the files reviewed; the dossier works without it.
    const review = getReview(reviewId, controller.signal)
      .then((r) => normalizeReview(r).papers.find((p) => p.paperId === paperId) ?? null)
      .catch(() => null)
    Promise.all([getDossier(reviewId, paperId, controller.signal), review])
      .then(([dossier, paper]) => setState({ status: 'ready', dossier: isV4Dossier(dossier) ? normalizeDossierV4(dossier) : dossier, paper, key }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const notReady = error instanceof ApiError && error.status === 404
        setState({
          status: 'error',
          notReady,
          // Server messages are shown as received; the fixed ones are translated at render.
          message: !notReady && error instanceof Error ? error.message : null,
          key,
        })
      })
    return () => controller.abort()
  }, [reviewId, paperId, key, attempt])

  if (state.status === 'loading') return <DossierSkeleton />
  if (state.status === 'error') {
    return (
      <PageMessage title={state.notReady ? t('Dossier not ready') : t('Could not load the dossier')}>
        <p role="alert">
          {state.notReady
            ? t('This paper has no dossier yet — it may still be under review, or it failed.')
            : (state.message ?? t('Could not load the dossier.'))}
        </p>
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href={reviewHref(reviewId)}>{t('See the review')}</a>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            <RefreshCwIcon />
            {t('Retry')}
          </Button>
        </div>
      </PageMessage>
    )
  }
  if (!isV4Dossier(state.dossier)) return <LegacyDossierView dossier={state.dossier} paper={state.paper} reviewId={reviewId} paperId={paperId} />
  return <Dossier dossier={state.dossier} paper={state.paper} />
}

function DossierSkeleton() {
  const { t } = useT()
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-16" aria-busy="true">
      <p className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <Spinner className="size-3.5 text-teal-300" aria-hidden role={undefined} />
        {t('Loading the dossier…')}
      </p>
      <div className="mt-3 animate-pulse rounded-3xl border border-white/[0.07] bg-white/[0.02] p-5 sm:p-8 motion-reduce:animate-none">
        <div className="h-3 w-32 rounded-full bg-white/[0.07]" />
        <div className="mt-4 h-8 w-4/5 rounded-lg bg-white/[0.08]" />
        <div className="mt-3 h-4 w-2/3 rounded bg-white/[0.05]" />
        <div className="mt-6 h-10 rounded-xl bg-white/[0.04]" />
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="mt-6 h-24 animate-pulse rounded-xl bg-white/[0.02] motion-reduce:animate-none" />
      ))}
    </div>
  )
}

function BackLink({ reviewId }: { reviewId: string }) {
  const { t } = useT()
  return (
    <a
      href={reviewHref(reviewId)}
      className="inline-flex items-center gap-1.5 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
    >
      <ArrowLeftIcon className="size-3.5" aria-hidden />
      {t('Back to the review')}
    </a>
  )
}

function Dossier({ dossier, paper }: { dossier: ReviewDossierV4; paper: PaperState | null }) {
  const paperFile = paper?.submission?.paperFile ?? paper?.paperFile ?? null
  const paperFormat = paper?.paperFormat ?? (paperFile ? paperFormatOf(paperFile) : 'pdf')
  const files = paper?.submission?.files ?? []
  const rec = dossier.recommendation
  const { t, tp, locale } = useT()

  const context = useMemo<DossierContextValue>(
    () => ({ reviewId: dossier.reviewId, paperId: dossier.paperId, paperFile, paperFormat }),
    [dossier.reviewId, dossier.paperId, paperFile, paperFormat],
  )
  const claims = useMemo(() => new Map(dossier.mainClaims.map((c) => [c.id, c])), [dossier.mainClaims])
  const verdicts = useMemo(() => new Map(dossier.verification.map((v) => [v.claimId, v])), [dossier.verification])

  return (
    <DossierContext value={context}>
      <article className="mx-auto w-full max-w-3xl px-4 pb-20" aria-labelledby="dossier-title">
        <BackLink reviewId={dossier.reviewId} />

        <header className="relative mt-3 overflow-hidden rounded-3xl border border-white/10 bg-neutral-950/70 p-4 animate-in duration-500 fade-in slide-in-from-bottom-2 sm:p-7 motion-reduce:animate-none">
          <div aria-hidden className="pointer-events-none absolute -top-32 -left-24 size-80 rounded-full bg-teal-400/[0.07] blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-teal-300/40 to-transparent" />

          <div className="relative">
            <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
              <span className="font-mono text-teal-300/85">{dossier.paperId}</span>
              <span className="text-white/20" aria-hidden>
                /
              </span>
              <span>{t('Review dossier')}</span>
            </p>
            <h1 id="dossier-title" className="mt-2 text-2xl leading-tight font-semibold tracking-[-0.03em] text-balance sm:text-[2rem]">
              {dossier.title ?? paper?.title ?? dossier.paperId}
            </h1>

            <dl className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
              <Meta icon={CalendarIcon} label={t('Generated')}>
                <time dateTime={dossier.generatedAt}>{formatDateTime(dossier.generatedAt, locale)}</time>
              </Meta>
              <Meta icon={BotIcon} label={t('Model')}>
                <span className="font-mono">{dossier.model.model}</span> <span className="opacity-70">({dossier.model.provider})</span>
              </Meta>
              {files.length > 0 && (
                <Meta icon={FolderOpenIcon} label={t('Files reviewed')}>
                  {tp(files.length, 'file', 'files')}
                </Meta>
              )}
            </dl>

            {/* The answer first: the recommendation, then the sections that justify it. */}
            <a
              href={`#${sectionId(7)}`}
              onClick={(e) => {
                e.preventDefault()
                document.getElementById(sectionId(7))?.scrollIntoView({ behavior: 'smooth', block: 'start' })
              }}
              className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-white/[0.08] bg-white/[0.025] px-3.5 py-3 outline-none hover:border-white/15 focus-visible:ring-2 focus-visible:ring-teal-300/50"
            >
              <DecisionBadge decision={rec.decision} size="md" />
              <ConfidenceMeter confidence={rec.confidence} />
              <VerdictCounts counts={rec.counts} className="sm:ml-auto" />
              <span className="sr-only">{t('Go to the recommendation')}</span>
            </a>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              {paperFile && (
                <Button size="sm" asChild>
                  <a href={fileUrl(dossier.reviewId, dossier.paperId, paperFile)} target="_blank" rel="noreferrer">
                    <ExternalLinkIcon />
                    {t('Open the paper')}
                    <span className="sr-only"> {t('(opens in a new tab)')}</span>
                  </a>
                </Button>
              )}
              <Button variant="outline" size="sm" asChild>
                <a href={dossierMdUrl(dossier.reviewId, dossier.paperId)} download={`${dossier.paperId}-dossier.md`}>
                  <DownloadIcon />
                  dossier.md
                </a>
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => downloadText(JSON.stringify(dossier, null, 2), `${dossier.paperId}-dossier.json`, 'application/json')}
              >
                <DownloadIcon />
                JSON
              </Button>
              <ReevaluateButton reviewId={dossier.reviewId} className="sm:ml-auto" />
            </div>

            {files.length > 0 && <FilesReviewed files={files} reviewId={dossier.reviewId} paperId={dossier.paperId} />}
          </div>
        </header>

        <SectionNav />

        <div className="mt-6 space-y-8 sm:space-y-10">
          <SummarySection summary={dossier.summary} />
          <MainClaimsSection claims={dossier.mainClaims} verdicts={verdicts} />
          <EvidenceSection verification={dossier.verification} claims={claims} references={dossier.references} counts={rec.counts} />
          <DataCodeSection data={dossier.dataCode} />
          <ReportingGapsSection gaps={dossier.reportingGaps} />
          <QuestionsSection questions={dossier.questions} />
          <RecommendationSection recommendation={rec} />
        </div>
      </article>
    </DossierContext>
  )
}

function Meta({ icon: Icon, label, children }: { icon: typeof CalendarIcon; label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Icon className="size-3.5 shrink-0 opacity-70" aria-hidden />
      <dt className="sr-only">{label}</dt>
      <dd className="min-w-0 truncate">{children}</dd>
    </div>
  )
}

/** Numbered jump links to the seven sections (scrolls; the URL hash is the router's). */
function SectionNav() {
  const { t } = useT()
  return (
    <nav aria-label={t('Dossier sections')} className="mt-4 -mx-1 overflow-x-auto px-1 pb-1">
      <ol className="flex w-max gap-1.5 sm:w-auto sm:flex-wrap">
        {SECTION_TITLES.map((title, i) => (
          <li key={title}>
            <button
              type="button"
              onClick={() => document.getElementById(sectionId(i + 1))?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="flex items-center gap-1.5 rounded-full border border-white/10 px-2.5 py-1 text-xs whitespace-nowrap text-muted-foreground transition-colors outline-none hover:border-white/25 hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
            >
              <span className="font-mono text-[10px] text-teal-300/80">{i + 1}</span>
              {t(title)}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  )
}

function FilesReviewed({ files, reviewId, paperId }: { files: SubmissionFile[]; reviewId: string; paperId: string }) {
  const { t } = useT()
  return (
    <details className="group mt-4 text-xs">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50">
        <FolderOpenIcon className="size-3.5" aria-hidden />
        <span className="group-open:hidden">
          {files.length === 1 ? t('Show the file reviewed') : t('Show the {count} files reviewed', { count: files.length })}
        </span>
        <span className="hidden group-open:inline">{t('Hide the files')}</span>
      </summary>
      <ul className="mt-2 grid gap-1 sm:grid-cols-2">
        {files.map((f) => (
          <li key={f.path} className="min-w-0">
            <a
              href={fileUrl(reviewId, paperId, f.path)}
              target="_blank"
              rel="noreferrer"
              className="flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-foreground/80 outline-none hover:bg-white/[0.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
            >
              <FileTextIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate font-mono">{f.path}</span>
              <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{f.kind}</span>
            </a>
          </li>
        ))}
      </ul>
    </details>
  )
}

/** A dossier written before v4: identity, a banner to re-evaluate, and its old dossier.md. */
function LegacyDossierView({ dossier, paper, reviewId, paperId }: { dossier: LegacyDossier; paper: PaperState | null; reviewId: string; paperId: string }) {
  const { t, locale } = useT()
  const title = (typeof dossier.title === 'string' && dossier.title) || paper?.title || paperId
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-20">
      <BackLink reviewId={reviewId} />
      <header className="mt-3 rounded-3xl border border-white/10 bg-neutral-950/70 p-4 sm:p-7">
        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
          <span className="font-mono text-teal-300/85">{paperId}</span>
          <span className="rounded-full border border-white/15 px-2 py-px text-[11px]">{t('Legacy')}</span>
          {typeof dossier.generatedAt === 'string' && (
            <span>
              {t('Generated')} <time dateTime={dossier.generatedAt}>{formatDateTime(dossier.generatedAt, locale)}</time>
            </span>
          )}
        </p>
        <h1 className="mt-2 text-2xl leading-tight font-semibold tracking-[-0.03em] text-balance sm:text-[2rem]">{title}</h1>
      </header>
      <LegacyBanner reviewId={reviewId} markdownHref={dossierMdUrl(reviewId, paperId)} markdownName={`${paperId}-dossier.md`} className="mt-3" />
    </div>
  )
}
