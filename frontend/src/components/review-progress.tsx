import { ArrowRightIcon, CheckIcon, MinusIcon, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { StatusBadge, VerdictBar } from '@/components/verdict'
import { STAGES, type PaperState, type StageName, type StageState } from '@/lib/api'
import { STAGE_ICONS, STAGE_LABELS } from '@/lib/labels'
import { dossierHref } from '@/lib/router'
import { baseName, plural } from '@/lib/submission'
import { cn } from '@/lib/utils'

const paperName = (paper: PaperState) => paper.title ?? baseName(paper.paperFile)

export function PaperProgressCard({ paper, reviewId }: { paper: PaperState; reviewId: string }) {
  const running = STAGES.find((s) => paper.stages[s].status === 'running')
  const runningStage = running ? paper.stages[running] : null
  const skipped = STAGES.filter((s) => paper.stages[s].status === 'skipped')
  const failed = STAGES.filter((s) => paper.stages[s].status === 'failed')
  const extraction = paper.extraction
  const showClaims = paper.status === 'running' && paper.latestClaims.length > 0
  const headingId = `paper-${paper.paperId}`

  return (
    <article
      aria-labelledby={headingId}
      className={cn(
        'rounded-2xl border bg-neutral-950/60 p-4 sm:p-5',
        paper.status === 'running' ? 'border-teal-300/25' : 'border-white/10',
      )}
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="truncate font-mono text-xs text-teal-300/80">{paper.paperId}</p>
          <h3 id={headingId} className="mt-0.5 text-[15px] leading-snug font-medium text-pretty text-foreground">
            {paperName(paper)}
          </h3>
        </div>
        <StatusBadge status={paper.status} />
      </div>

      <Stepper paper={paper} />

      {runningStage && running && (
        <div className="mt-3" aria-live="polite">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-3.5 shrink-0 text-teal-300" />
            <span className="min-w-0 truncate">
              <span className="text-foreground">{STAGE_LABELS[running]}</span>
              {' · '}
              {runningStage.message ?? 'Working…'}
            </span>
            {runningStage.total ? (
              <span className="ml-auto shrink-0 text-xs tabular-nums">
                {runningStage.done ?? 0} / {runningStage.total}
              </span>
            ) : null}
          </p>
          {runningStage.total ? <Bar value={(runningStage.done ?? 0) / runningStage.total} label={`${STAGE_LABELS[running]} progress`} /> : null}
        </div>
      )}

      {extraction && (
        <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
          <span>
            {extraction.pagesAnalyzed} / {extraction.pagesToAnalyze} pages analyzed
            {extraction.currentPage !== null && paper.stages.extract.status === 'running' && ` · reading p. ${extraction.currentPage}`}
          </span>
          <span>{plural(extraction.claims, 'claim')}</span>
          <span>{plural(extraction.bibliography, 'reference')}</span>
          <span className="text-muted-foreground/70">{plural(extraction.totalPages, 'page')} in the PDF</span>
        </p>
      )}

      {showClaims && (
        <ul className="mt-3 space-y-1.5 border-t border-white/[0.06] pt-3" aria-label="Latest claims found">
          {paper.latestClaims
            .slice()
            .reverse()
            .map((claim) => (
              <li key={claim.id} className="flex gap-3 text-sm animate-in fade-in slide-in-from-bottom-1">
                <span className="shrink-0 font-mono text-xs leading-5 text-teal-300/80">p. {claim.page}</span>
                <span className="line-clamp-2 text-muted-foreground">{claim.statement}</span>
              </li>
            ))}
        </ul>
      )}

      {(skipped.length > 0 || failed.length > 0) && (
        <ul className="mt-3 space-y-1 text-xs">
          {failed.map((s) => (
            <li key={s} className="flex gap-2 text-rose-300/90">
              <XIcon className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>
                <span className="font-medium">{STAGE_LABELS[s]} failed</span>
                {paper.stages[s].message && ` — ${paper.stages[s].message}`}
              </span>
            </li>
          ))}
          {skipped.map((s) => (
            <li key={s} className="flex gap-2 text-muted-foreground">
              <MinusIcon className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>
                <span className="text-foreground/80">{STAGE_LABELS[s]} skipped</span>
                {paper.stages[s].message && ` — ${paper.stages[s].message}`}
              </span>
            </li>
          ))}
        </ul>
      )}

      {paper.error && (
        <p role="alert" className="mt-3 rounded-lg border border-rose-400/25 bg-rose-400/[0.06] px-3 py-2 text-sm text-rose-200">
          {paper.error}
        </p>
      )}

      {paper.status === 'completed' && (
        <div className="mt-4 flex flex-col gap-3 border-t border-white/[0.06] pt-4 sm:flex-row sm:items-end">
          {paper.counts ? <VerdictBar counts={paper.counts} className="flex-1" /> : <span className="flex-1" />}
          <Button asChild size="sm" className="shrink-0 self-start sm:self-auto">
            <a href={dossierHref(reviewId, paper.paperId)}>
              Open dossier
              <ArrowRightIcon />
            </a>
          </Button>
        </div>
      )}
    </article>
  )
}

const STEP_STYLES: Record<StageState['status'], string> = {
  pending: 'border-dashed border-white/15 text-muted-foreground/60',
  running: 'border-teal-300/60 bg-teal-300/10 text-teal-200',
  completed: 'border-emerald-300/40 bg-emerald-300/10 text-emerald-200',
  skipped: 'border-white/10 bg-white/[0.03] text-muted-foreground',
  failed: 'border-rose-400/50 bg-rose-400/10 text-rose-200',
}

const STATUS_TEXT: Record<StageState['status'], string> = {
  pending: 'pending',
  running: 'in progress',
  completed: 'done',
  skipped: 'skipped',
  failed: 'failed',
}

function Stepper({ paper }: { paper: PaperState }) {
  return (
    <ol className="mt-4 grid grid-cols-6 gap-1" aria-label="Stages">
      {STAGES.map((name, i) => (
        <Step key={name} name={name} stage={paper.stages[name]} last={i === STAGES.length - 1} />
      ))}
    </ol>
  )
}

function Step({ name, stage, last }: { name: StageName; stage: StageState; last: boolean }) {
  const Icon = STAGE_ICONS[name]
  const title = [STAGE_LABELS[name], STATUS_TEXT[stage.status], stage.message].filter(Boolean).join(' — ')
  return (
    <li className="relative flex min-w-0 flex-col items-center gap-1.5 text-center" title={title}>
      {!last && (
        <span
          aria-hidden
          className={cn(
            'absolute top-3.5 left-[calc(50%+1rem)] h-px w-[calc(100%-2rem+0.25rem)]',
            stage.status === 'completed' || stage.status === 'skipped' ? 'bg-white/20' : 'bg-white/[0.07]',
          )}
        />
      )}
      <span className={cn('relative flex size-7 items-center justify-center rounded-full border', STEP_STYLES[stage.status])}>
        {stage.status === 'running' ? (
          <Spinner className="size-3.5" aria-hidden role={undefined} />
        ) : stage.status === 'completed' ? (
          <CheckIcon className="size-3.5" aria-hidden />
        ) : stage.status === 'failed' ? (
          <XIcon className="size-3.5" aria-hidden />
        ) : stage.status === 'skipped' ? (
          <MinusIcon className="size-3.5" aria-hidden />
        ) : (
          <Icon className="size-3.5" aria-hidden />
        )}
      </span>
      <span className={cn('hidden w-full truncate text-[11px] sm:block', stage.status === 'pending' ? 'text-muted-foreground/60' : 'text-muted-foreground')}>
        {STAGE_LABELS[name]}
      </span>
      <span className="sr-only">
        {STAGE_LABELS[name]}: {STATUS_TEXT[stage.status]}
        {stage.message ? ` — ${stage.message}` : ''}
      </span>
    </li>
  )
}

export function Bar({ value, label, className }: { value: number; label: string; className?: string }) {
  const percent = Math.round(Math.min(1, Math.max(0, value)) * 100)
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn('mt-2 h-1 overflow-hidden rounded-full bg-white/[0.06]', className)}
    >
      <div className="h-full rounded-full bg-teal-300 transition-[width] duration-500" style={{ width: `${percent}%` }} />
    </div>
  )
}
