import { memo, type ReactNode } from 'react'
import { ArrowRightIcon, CheckIcon, CircleSlashIcon, HistoryIcon, MinusIcon, NotebookTextIcon, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { ConfidenceMeter, DecisionBadge, StatusBadge, VerdictBar } from '@/components/verdict'
import { CHECK_KINDS, type AnyStageName, type CheckKind, type PaperFormat, type PaperState, type StageState } from '@/lib/api'
import { useT } from '@/lib/i18n'
import { STAGE_ICONS, STAGE_LABELS } from '@/lib/labels'
import { isNotSelected, paperProgress, stagesOf } from '@/lib/review'
import { dossierHref } from '@/lib/router'
import { baseName } from '@/lib/submission'
import { cn } from '@/lib/utils'

const paperName = (paper: PaperState) => paper.title ?? baseName(paper.paperFile)

/** "p. 3" for PDFs, "part 3" for Markdown (same as pageLabel in lib/sources, but translated). */
const PAGE_LABEL: Record<PaperFormat, string> = { pdf: 'p. {page}', markdown: 'part {page}' }

const isCheck = (name: AnyStageName): name is CheckKind => (CHECK_KINDS as string[]).includes(name)

/** Status of a stage for display: a check the user did not select is "off", never a failure. */
type StepStatus = StageState['status'] | 'off'

function stepStatus(name: AnyStageName, stage: StageState, selected: CheckKind[]): StepStatus {
  if (isNotSelected(stage)) return 'off'
  if (isCheck(name) && !selected.includes(name) && (stage.status === 'pending' || stage.status === 'skipped')) return 'off'
  return stage.status
}

export const PaperProgressCard = memo(function PaperProgressCard({
  paper,
  reviewId,
  selected,
}: {
  paper: PaperState
  reviewId: string
  /** Checks selected for the review. */
  selected: CheckKind[]
}) {
  // Reviews made before v4 keep their own stages.
  const stages = stagesOf(paper)
  const running = stages.find((s) => paper.stages[s]?.status === 'running')
  const runningStage = running ? paper.stages[running]! : null
  const statuses = Object.fromEntries(stages.map((s) => [s, stepStatus(s, paper.stages[s]!, selected)])) as Record<AnyStageName, StepStatus>
  const off = stages.filter((s) => statuses[s] === 'off')
  const skipped = stages.filter((s) => statuses[s] === 'skipped')
  const failed = stages.filter((s) => statuses[s] === 'failed')
  const extraction = paper.extraction
  const showClaims = paper.status === 'running' && paper.latestClaims.length > 0
  const headingId = `paper-${paper.paperId}`
  const markdown = paper.paperFormat === 'markdown'
  const unit = markdown ? 'section' : 'page'
  const progress = Math.round(paperProgress(paper) * 100)
  const { t, tp } = useT()
  const pageLabel = (page: number) => t(PAGE_LABEL[paper.paperFormat] ?? PAGE_LABEL.pdf, { page })

  return (
    <article
      aria-labelledby={headingId}
      className={cn(
        'relative overflow-hidden rounded-2xl border bg-neutral-950/60 p-4 transition-colors sm:p-5',
        paper.status === 'running' ? 'border-teal-300/25' : paper.status === 'failed' ? 'border-rose-400/25' : 'border-white/10',
      )}
    >
      {paper.status === 'running' && (
        <span aria-hidden className="absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-teal-300/60 to-transparent" />
      )}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-xs">
            <span className="truncate font-mono text-teal-300/80">{paper.paperId}</span>
            {markdown && (
              <span className="inline-flex items-center gap-1 rounded-full border border-white/10 px-1.5 py-px text-[10px] text-muted-foreground">
                <NotebookTextIcon className="size-3" aria-hidden />
                Markdown
              </span>
            )}
          </p>
          <h3 id={headingId} className="mt-0.5 text-[15px] leading-snug font-medium text-pretty text-foreground">
            {paperName(paper)}
          </h3>
        </div>
        <div className="flex items-center gap-2">
          {paper.status === 'running' && <span className="text-xs text-teal-200/90 tabular-nums">{progress}%</span>}
          <StatusBadge status={paper.status} />
        </div>
      </div>

      <Stepper paper={paper} stages={stages} statuses={statuses} />

      {runningStage && running && (
        <div className="mt-4" aria-live="polite">
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner className="size-3.5 shrink-0 text-teal-300" aria-hidden role={undefined} />
            <span className="min-w-0 truncate">
              <span className="text-foreground">{t(STAGE_LABELS[running])}</span>
              {' · '}
              {runningStage.message ?? t('Working…')}
            </span>
            {runningStage.total ? (
              <span className="ml-auto shrink-0 text-xs tabular-nums">
                {runningStage.done ?? 0} / {runningStage.total}
              </span>
            ) : null}
          </p>
          {runningStage.total ? <Bar value={(runningStage.done ?? 0) / runningStage.total} label={t('{stage} progress', { stage: t(STAGE_LABELS[running]) })} /> : null}
        </div>
      )}

      {extraction && (
        <ul className="mt-3 flex flex-wrap gap-1.5 text-[11px] text-muted-foreground tabular-nums" aria-label={t('Extraction')}>
          {extraction.pagesToAnalyze > 0 && (
            <Pill>
              {t(markdown ? '{done} / {total} sections read' : '{done} / {total} pages read', {
                done: extraction.pagesAnalyzed,
                total: extraction.pagesToAnalyze,
              })}
              {extraction.currentPage !== null &&
                paper.stages.extract?.status === 'running' &&
                ` · ${t('reading {where}', { where: pageLabel(extraction.currentPage) })}`}
            </Pill>
          )}
          {paper.mainClaims > 0 && <Pill>{tp(paper.mainClaims, 'main claim', 'main claims')}</Pill>}
          <Pill>{tp(extraction.bibliography, 'reference', 'references')}</Pill>
          <Pill muted>
            {t(markdown ? '{count} in the Markdown file' : '{count} in the PDF', { count: tp(extraction.totalPages, unit, `${unit}s`) })}
          </Pill>
        </ul>
      )}

      {showClaims && (
        <ul className="mt-3 space-y-1.5 border-t border-white/[0.06] pt-3" aria-label={t('Latest claims found')}>
          {paper.latestClaims
            .slice()
            .reverse()
            .map((claim) => (
              <li key={claim.id} className="flex gap-3 text-sm animate-in fade-in slide-in-from-bottom-1 motion-reduce:animate-none">
                <span className="w-12 shrink-0 font-mono text-xs leading-5 text-teal-300/80">{claim.line ? `L${claim.line}` : pageLabel(claim.page)}</span>
                <span className="line-clamp-2 text-muted-foreground">{claim.statement}</span>
              </li>
            ))}
        </ul>
      )}

      {(skipped.length > 0 || failed.length > 0 || off.length > 0) && (
        <ul className="mt-3 space-y-1 text-xs">
          {failed.map((s) => (
            <li key={s} className="flex gap-2 text-rose-300/90">
              <XIcon className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>
                <span className="font-medium">{t('{stage} failed', { stage: t(STAGE_LABELS[s]) })}</span>
                {paper.stages[s]?.message && ` — ${paper.stages[s]?.message}`}
              </span>
            </li>
          ))}
          {skipped.map((s) => (
            <li key={s} className="flex gap-2 text-muted-foreground">
              <MinusIcon className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>
                <span className="text-foreground/80">{t('{stage} skipped', { stage: t(STAGE_LABELS[s]) })}</span>
                {paper.stages[s]?.message && ` — ${paper.stages[s]?.message}`}
              </span>
            </li>
          ))}
          {off.length > 0 && (
            <li className="flex gap-2 text-muted-foreground/80">
              <CircleSlashIcon className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>{t('Not selected: {stages}', { stages: off.map((s) => t(STAGE_LABELS[s])).join(', ') })}</span>
            </li>
          )}
        </ul>
      )}

      {paper.error && (
        <p role="alert" className="mt-3 rounded-lg border border-rose-400/25 bg-rose-400/[0.06] px-3 py-2 text-sm text-rose-200">
          {paper.error}
        </p>
      )}

      {paper.status === 'completed' && (
        <div className="mt-4 flex flex-col gap-3 border-t border-white/[0.06] pt-4 sm:flex-row sm:items-center">
          {paper.legacy ? (
            <p className="flex flex-1 items-center gap-2 text-xs text-muted-foreground">
              <HistoryIcon className="size-3.5 shrink-0 text-amber-200/80" aria-hidden />
              {t('Legacy review — re-evaluate to get the v4 dossier.')}
            </p>
          ) : (
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2">
              {paper.decision && <DecisionBadge decision={paper.decision} />}
              {paper.confidence && <ConfidenceMeter confidence={paper.confidence} />}
              {paper.counts && <VerdictBar counts={paper.counts} className="w-full basis-full sm:basis-auto sm:flex-1" />}
            </div>
          )}
          <Button asChild size="sm" className="shrink-0 self-start sm:self-auto">
            <a href={dossierHref(reviewId, paper.paperId)}>
              {t('Open dossier')}
              <ArrowRightIcon />
            </a>
          </Button>
        </div>
      )}
    </article>
  )
})

function Pill({ children, muted = false }: { children: ReactNode; muted?: boolean }) {
  return <li className={cn('rounded-full border border-white/[0.08] bg-white/[0.02] px-2 py-0.5', muted && 'text-muted-foreground/70')}>{children}</li>
}

const STEP_STYLES: Record<StepStatus, string> = {
  pending: 'border-dashed border-white/15 text-muted-foreground/60',
  running: 'border-teal-300/60 bg-teal-300/10 text-teal-200 shadow-[0_0_0_4px_rgb(94_234_212/0.08)]',
  completed: 'border-teal-300/35 bg-teal-300/10 text-teal-200',
  skipped: 'border-white/10 bg-white/[0.03] text-muted-foreground',
  failed: 'border-rose-400/50 bg-rose-400/10 text-rose-200',
  off: 'border-dashed border-white/10 text-muted-foreground/45',
}

const STATUS_TEXT: Record<StepStatus, string> = {
  pending: 'pending',
  running: 'in progress',
  completed: 'done',
  skipped: 'skipped',
  failed: 'failed',
  off: 'not selected',
}

function Stepper({ paper, stages, statuses }: { paper: PaperState; stages: AnyStageName[]; statuses: Record<AnyStageName, StepStatus> }) {
  const { t } = useT()
  return (
    <ol className="mt-4 grid gap-1" style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }} aria-label={t('Stages')}>
      {stages.map((name, i) => (
        <Step key={name} name={name} stage={paper.stages[name]!} status={statuses[name]} next={i < stages.length - 1 ? statuses[stages[i + 1]] : null} />
      ))}
    </ol>
  )
}

function Step({ name, stage, status, next }: { name: AnyStageName; stage: StageState; status: StepStatus; next: StepStatus | null }) {
  const { t } = useT()
  const Icon = STAGE_ICONS[name]
  const message = status === 'off' ? undefined : stage.message
  const label = t(STAGE_LABELS[name])
  const statusText = t(STATUS_TEXT[status])
  const title = [label, statusText, message].filter(Boolean).join(' — ')
  // The connector lights up once the pipeline has moved past this step (an unselected check is passed through).
  const passed = status === 'completed' || status === 'skipped' || status === 'failed' || (status === 'off' && next !== null && next !== 'pending' && next !== 'off')
  const last = next === null
  return (
    <li className="relative flex min-w-0 flex-col items-center gap-1.5 text-center" title={title}>
      {!last && (
        <span
          aria-hidden
          className={cn(
            'absolute top-3.5 left-[calc(50%+1rem)] h-px w-[calc(100%-2rem+0.25rem)] transition-colors duration-500',
            passed ? 'bg-teal-300/35' : 'bg-white/[0.07]',
          )}
        />
      )}
      <span className={cn('relative flex size-7 items-center justify-center rounded-full border transition-colors duration-300', STEP_STYLES[status])}>
        {status === 'running' ? (
          <Spinner className="size-3.5" aria-hidden role={undefined} />
        ) : status === 'completed' ? (
          <CheckIcon className="size-3.5" aria-hidden />
        ) : status === 'failed' ? (
          <XIcon className="size-3.5" aria-hidden />
        ) : status === 'skipped' ? (
          <MinusIcon className="size-3.5" aria-hidden />
        ) : status === 'off' ? (
          <CircleSlashIcon className="size-3.5" aria-hidden />
        ) : (
          <Icon className="size-3.5" aria-hidden />
        )}
      </span>
      <span
        className={cn(
          'hidden w-full truncate text-[11px] sm:block',
          status === 'pending' || status === 'off' ? 'text-muted-foreground/55' : 'text-muted-foreground',
          status === 'off' && 'line-through decoration-white/20',
        )}
      >
        {label}
      </span>
      <span className="sr-only">
        {label}: {statusText}
        {message ? ` — ${message}` : ''}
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
      <div
        className="h-full rounded-full bg-gradient-to-r from-teal-400 to-teal-200 transition-[width] duration-500 motion-reduce:transition-none"
        style={{ width: `${percent}%` }}
      />
    </div>
  )
}
