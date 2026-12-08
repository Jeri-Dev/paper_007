import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangleIcon, ArrowLeftIcon, DownloadIcon, RefreshCwIcon } from 'lucide-react'
import { BibliographyView } from '@/components/bibliography-view'
import { ClaimsPanel, type ClaimFilters } from '@/components/claims-view'
import { DataView } from '@/components/data-view'
import { FindingsView } from '@/components/findings-view'
import { MaterialsView } from '@/components/materials-view'
import { PageMessage } from '@/components/review-page'
import { Tabs } from '@/components/tabs'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { VerdictBar } from '@/components/verdict'
import { WebView } from '@/components/web-view'
import { DossierContext, type DossierContextValue } from '@/hooks/use-dossier'
import { ApiError, dossierMdUrl, fileUrl, getDossier, type ClaimsReport, type PaperDossier, type ReferencesArtifacts } from '@/lib/api'
import { formatPageRanges } from '@/lib/bibliography'
import { downloadText, formatDateTime, formatDuration } from '@/lib/format'
import { reviewHref } from '@/lib/router'
import { plural } from '@/lib/submission'
import { cn } from '@/lib/utils'

type Tab = 'claims' | 'findings' | 'bibliography' | 'data' | 'web' | 'materials'

type LoadState = { status: 'loading' } | { status: 'error'; message: string; notReady: boolean } | { status: 'ready'; dossier: PaperDossier }

export function DossierPage({ reviewId, paperId }: { reviewId: string; paperId: string }) {
  const [state, setState] = useState<LoadState & { key: string }>({ status: 'loading', key: `${reviewId}/${paperId}` })
  const [attempt, setAttempt] = useState(0)
  const key = `${reviewId}/${paperId}`
  if (state.key !== key) setState({ status: 'loading', key })

  useEffect(() => {
    const controller = new AbortController()
    getDossier(reviewId, paperId, controller.signal)
      .then((dossier) => setState({ status: 'ready', dossier, key }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return
        const notReady = error instanceof ApiError && error.status === 404
        setState({
          status: 'error',
          notReady,
          message: notReady
            ? 'This paper has no dossier yet — it may still be under review, or it failed.'
            : error instanceof Error
              ? error.message
              : 'Could not load the dossier.',
          key,
        })
      })
    return () => controller.abort()
  }, [reviewId, paperId, key, attempt])

  if (state.status === 'loading') {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <Spinner className="text-teal-300" /> Loading the dossier…
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <PageMessage title={state.notReady ? 'Dossier not ready' : 'Could not load the dossier'}>
        <p role="alert">{state.message}</p>
        <div className="mt-4 flex justify-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <a href={reviewHref(reviewId)}>See the review</a>
          </Button>
          <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            <RefreshCwIcon />
            Retry
          </Button>
        </div>
      </PageMessage>
    )
  }
  return <Dossier dossier={state.dossier} />
}

const NO_FILTERS: ClaimFilters = { importance: 'all', types: new Set(), verdicts: new Set(), citing: null }

function Dossier({ dossier }: { dossier: PaperDossier }) {
  const report = dossier.claimsReport
  const [tab, setTab] = useState<Tab>('claims')
  const [filters, setFilters] = useState<ClaimFilters>(NO_FILTERS)
  const [bibQuery, setBibQuery] = useState('')
  const [focusedEntry, setFocusedEntry] = useState<string | null>(null)
  const [focusedClaim, setFocusedClaim] = useState<string | null>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const pendingScroll = useRef<{ kind: 'tabs' } | { kind: 'claim'; id: string } | null>(null)

  const lookups = useMemo(() => {
    const artifacts = dossier.checks.references?.artifacts as ReferencesArtifacts | undefined
    return new Map((artifacts?.lookups ?? []).map((l) => [l.entryId, l]))
  }, [dossier])

  const context = useMemo<DossierContextValue>(
    () => ({
      reviewId: dossier.reviewId,
      paperId: dossier.paperId,
      paperFile: report.submission.paperFile,
      claimsById: new Map(report.claims.map((c) => [c.id, c])),
      entriesById: new Map(report.bibliography.map((e) => [e.id, e])),
      findingsById: new Map(dossier.findings.map((f) => [f.id, f])),
      assessmentsById: new Map(dossier.assessments.map((a) => [a.claimId, a])),
      showEntry: (entryId) => {
        setBibQuery('')
        setFocusedEntry(entryId)
        setTab('bibliography')
      },
      showClaim: (claimId) => {
        setFilters(NO_FILTERS)
        setFocusedClaim(claimId)
        setTab('claims')
        pendingScroll.current = { kind: 'claim', id: claimId }
      },
    }),
    [dossier, report],
  )

  // After jumping to another tab, bring the target into view.
  useEffect(() => {
    const target = pendingScroll.current
    if (!target) return
    pendingScroll.current = null
    const el = target.kind === 'claim' ? document.getElementById(`claim-${target.id}`) : tabsRef.current
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [tab, filters, focusedClaim])

  const showCiting = (entryId: string) => {
    setFilters({ ...NO_FILTERS, citing: entryId })
    setFocusedClaim(null)
    setTab('claims')
    pendingScroll.current = { kind: 'tabs' }
  }

  const mainCount = report.claims.filter((c) => c.importance === 'main').length
  const analyzedPages = report.pages.filter((p) => p.status === 'analyzed').length
  const data = dossier.checks.data
  const web = dossier.checks.web

  const tabs: { value: Tab; label: string; count?: string }[] = [
    { value: 'claims', label: 'Claims', count: String(report.claims.length) },
    { value: 'findings', label: 'Findings', count: String(dossier.findings.length) },
    { value: 'bibliography', label: 'Bibliography', count: String(report.bibliography.length) },
    { value: 'data', label: 'Data & code', count: data?.status === 'skipped' ? '—' : String(data?.findings ?? 0) },
    { value: 'web', label: 'Web', count: web?.status === 'skipped' ? '—' : String(web?.findings ?? 0) },
    { value: 'materials', label: 'Materials', count: String(report.submission.files.length) },
  ]

  return (
    <DossierContext value={context}>
      <div className="mx-auto w-full max-w-3xl px-4 pb-16">
        <a
          href={reviewHref(dossier.reviewId)}
          className="inline-flex items-center gap-1.5 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
        >
          <ArrowLeftIcon className="size-3.5" aria-hidden />
          Back to the review
        </a>

        <section className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <p className="truncate font-mono text-xs text-teal-300/80">{dossier.paperId}</p>
            <h1 className="mt-1 text-2xl font-semibold tracking-[-0.03em] text-balance sm:text-3xl">{dossier.title ?? report.title ?? report.fileName}</h1>
          </div>
          <div className="flex shrink-0 gap-2">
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
          </div>
        </section>

        {dossier.overview && <p className="mt-4 text-[15px] leading-relaxed text-pretty text-foreground/85">{dossier.overview}</p>}

        <div className="mt-5 rounded-xl border border-white/10 bg-white/[0.02] p-4">
          <p className="mb-2.5 text-xs text-muted-foreground">
            Verdicts for {plural(report.claims.length, 'claim')} · generated <time dateTime={dossier.generatedAt}>{formatDateTime(dossier.generatedAt)}</time>
          </p>
          <VerdictBar counts={dossier.counts} />
        </div>

        <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-white/10 bg-white/10 sm:grid-cols-5">
          <Stat label="Main claims" value={`${mainCount} / ${report.claims.length}`} />
          <Stat label="Findings" value={dossier.findings.length} />
          <Stat label="References" value={report.bibliography.length} />
          <Stat label="Pages analyzed" value={`${analyzedPages} / ${report.totalPages}`} />
          <Stat label="Extraction" value={formatDuration(report.durationMs)} className="col-span-2 sm:col-span-1" />
        </dl>
        <p className="mt-2 text-xs text-muted-foreground/70">
          Claims extracted with {report.llm.model} ({report.llm.provider}).{' '}
          <a
            href={fileUrl(dossier.reviewId, dossier.paperId, report.submission.paperFile)}
            target="_blank"
            rel="noreferrer"
            className="rounded-sm underline decoration-white/20 underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
          >
            Open the paper
            <span className="sr-only"> (opens in a new tab)</span>
          </a>
        </p>

        <Notices report={report} />

        <div ref={tabsRef} className="mt-8 scroll-mt-4">
          <Tabs value={tab} onChange={setTab} tabs={tabs} label="Dossier sections" idPrefix="dossier-tab" />
        </div>

        <div role="tabpanel" id="dossier-tab-panel" aria-labelledby={`dossier-tab-${tab}`} className="mt-4">
          {tab === 'claims' && <ClaimsPanel claims={report.claims} filters={filters} onFiltersChange={setFilters} focusedClaimId={focusedClaim} />}
          {tab === 'findings' && <FindingsView findings={dossier.findings} checks={dossier.checks} />}
          {tab === 'bibliography' && (
            <BibliographyView
              entries={report.bibliography}
              lookups={lookups}
              query={bibQuery}
              onQueryChange={setBibQuery}
              focusedId={focusedEntry}
              onShowCiting={showCiting}
            />
          )}
          {tab === 'data' && <DataView summary={data} />}
          {tab === 'web' && <WebView summary={web} />}
          {tab === 'materials' && (
            <MaterialsView submission={report.submission} fileHref={(path) => fileUrl(dossier.reviewId, dossier.paperId, path)} />
          )}
        </div>
      </div>
    </DossierContext>
  )
}

function Notices({ report }: { report: ClaimsReport }) {
  const failed = report.pages.filter((p) => p.status === 'failed')
  const skipped = report.pages.filter((p) => p.status === 'skipped')
  const bibliographyPages = report.pages.filter((p) => p.status === 'bibliography')
  const hasNotes = report.warnings.length > 0 || failed.length > 0 || skipped.length > 0 || bibliographyPages.length > 0 || report.discardedClaims.length > 0
  if (!hasNotes) return null

  const summary = [
    failed.length > 0 && `${plural(failed.length, 'page')} failed`,
    skipped.length > 0 && `${plural(skipped.length, 'page')} skipped`,
    report.discardedClaims.length > 0 && `${plural(report.discardedClaims.length, 'claim')} discarded`,
    report.warnings.length > 0 && plural(report.warnings.length, 'warning'),
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <details className="group mt-6 rounded-xl border border-white/10 bg-white/[0.02] text-sm">
      <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-3 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50">
        <AlertTriangleIcon className={cn('size-4 shrink-0', failed.length > 0 ? 'text-amber-300' : 'text-muted-foreground')} />
        <span className="min-w-0">{summary || 'Notes'}</span>
        <span className="ml-auto text-xs group-open:hidden">Show</span>
        <span className="ml-auto hidden text-xs group-open:inline">Hide</span>
      </summary>
      <div className="space-y-4 border-t border-white/[0.06] px-4 py-3 text-muted-foreground">
        {bibliographyPages.length > 0 && (
          <p>
            Bibliography: {formatPageRanges(bibliographyPages.map((p) => p.page))}{' '}
            <span className="text-muted-foreground/70">(read for references, not for claims)</span>
          </p>
        )}
        {failed.length > 0 && <p>Failed: {failed.map((p) => `p. ${p.page}${p.reason ? ` (${p.reason})` : ''}`).join(', ')}</p>}
        {skipped.length > 0 && <p>Skipped: {skipped.map((p) => `p. ${p.page}${p.reason ? ` (${p.reason})` : ''}`).join(', ')}</p>}
        {report.warnings.length > 0 && (
          <ul className="list-disc space-y-1 pl-5">
            {report.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        {report.discardedClaims.length > 0 && (
          <div>
            <p className="text-foreground/80">Discarded because their quote was not found on the page:</p>
            <ul className="mt-2 space-y-2">
              {report.discardedClaims.map((c, i) => (
                <li key={i} className="rounded-lg bg-white/[0.03] px-3 py-2">
                  <span className="font-mono text-xs text-muted-foreground/70">p. {c.page}</span> {c.statement}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  )
}

function Stat({ label, value, className }: { label: string; value: string | number; className?: string }) {
  return (
    <div className={cn('bg-neutral-950 px-4 py-3', className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tracking-tight tabular-nums">{value}</dd>
    </div>
  )
}
