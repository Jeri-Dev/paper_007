import { memo } from 'react'
import { VERDICTS, type Confidence, type Decision, type PaperStatus, type ReviewStatus, type Verdict } from '@/lib/api'
import {
  CONFIDENCE_LABELS,
  DECISION_ICONS,
  DECISION_LABELS,
  DECISION_STYLES,
  STATUS_STYLES,
  VERDICT_HINTS,
  VERDICT_ICONS,
  VERDICT_LABELS,
  VERDICT_SHORT,
  VERDICT_STYLES,
} from '@/lib/labels'
import { useT } from '@/lib/i18n'
import { describeCounts, totalOf } from '@/lib/review'
import { cn } from '@/lib/utils'

const STATUS_TEXT: Record<ReviewStatus | PaperStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
}

const CONFIDENCE_LEVEL: Record<Confidence, string> = { low: 'Low', medium: 'Medium', high: 'High' }

export function VerdictIcon({ verdict, className }: { verdict: Verdict; className?: string }) {
  const Icon = VERDICT_ICONS[verdict]
  return <Icon className={cn('size-3.5 shrink-0', VERDICT_STYLES[verdict].text, className)} aria-hidden />
}

export function VerdictBadge({ verdict, short = false, className }: { verdict: Verdict; short?: boolean; className?: string }) {
  const { t } = useT()
  return (
    <span
      title={t(VERDICT_HINTS[verdict])}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border py-0.5 pr-2 pl-1 text-[11px] font-medium whitespace-nowrap',
        VERDICT_STYLES[verdict].badge,
        className,
      )}
    >
      <VerdictIcon verdict={verdict} className="size-3.5" />
      {t(short ? VERDICT_SHORT[verdict] : VERDICT_LABELS[verdict])}
    </span>
  )
}

/** Accept / Minor revision / Major revision / Reject, always with its icon. */
export function DecisionBadge({ decision, size = 'sm', className }: { decision: Decision; size?: 'sm' | 'md'; className?: string }) {
  const { t } = useT()
  const Icon = DECISION_ICONS[decision]
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full border font-medium whitespace-nowrap',
        size === 'md' ? 'py-1 pr-3 pl-2 text-sm' : 'py-0.5 pr-2 pl-1.5 text-[11px]',
        DECISION_STYLES[decision].badge,
        className,
      )}
    >
      <Icon className={cn('shrink-0', size === 'md' ? 'size-4' : 'size-3.5', DECISION_STYLES[decision].text)} aria-hidden />
      {t(DECISION_LABELS[decision])}
    </span>
  )
}

/** Compact V / C / U counts with icons (tables and cards). */
export function VerdictCounts({ counts, className }: { counts: Record<Verdict, number>; className?: string }) {
  const { t, lang } = useT()
  return (
    <span role="img" className={cn('inline-flex items-center gap-2.5 text-xs tabular-nums', className)} aria-label={describeCounts(counts, lang)}>
      {VERDICTS.map((v) => (
        <span key={v} className={cn('inline-flex items-center gap-1', !counts[v] && 'opacity-45')} title={`${t(VERDICT_LABELS[v])}: ${counts[v] ?? 0}`} aria-hidden>
          <VerdictIcon verdict={v} className="size-3.5" />
          <span className="font-medium text-foreground">{counts[v] ?? 0}</span>
        </span>
      ))}
    </span>
  )
}

const pct = (n: number, total: number) => (total > 0 ? Math.round((n / total) * 100) : 0)

/**
 * Proportional bar of the three verdicts. Segments are separated by a 2px gap, "cannot be assessed"
 * is hatched (a second channel besides hue) and the legend always names each verdict.
 */
export const VerdictBar = memo(function VerdictBar({
  counts,
  legend = true,
  size = 'sm',
  className,
}: {
  counts: Record<Verdict, number>
  legend?: boolean | 'percent'
  size?: 'sm' | 'md' | 'lg'
  className?: string
}) {
  const { t, lang } = useT()
  const sum = totalOf(counts)
  return (
    <div className={cn('min-w-0', className)}>
      <div
        role="img"
        aria-label={sum ? t('Main claims: {counts}', { counts: describeCounts(counts, lang) }) : t('No main claims')}
        className={cn('flex gap-0.5 overflow-hidden rounded-full bg-white/[0.06]', size === 'lg' ? 'h-3' : size === 'md' ? 'h-2.5' : 'h-2')}
      >
        {VERDICTS.map((v) =>
          counts[v] ? (
            <span
              key={v}
              className={cn('h-full transition-[width] duration-700 ease-out first:rounded-l-full last:rounded-r-full motion-reduce:transition-none', VERDICT_STYLES[v].bar)}
              style={{ width: `${(counts[v] / sum) * 100}%` }}
            />
          ) : null,
        )}
      </div>
      {legend && (
        <ul className="mt-2 flex flex-wrap gap-x-3.5 gap-y-1 text-xs text-muted-foreground" aria-hidden>
          {VERDICTS.map((v) => (
            <li key={v} className={cn('flex items-center gap-1.5 whitespace-nowrap', !counts[v] && 'opacity-45')}>
              <VerdictIcon verdict={v} className="size-3" />
              {t(VERDICT_LABELS[v])}
              <span className="font-medium text-foreground tabular-nums">{counts[v] ?? 0}</span>
              {legend === 'percent' && sum > 0 && <span className="tabular-nums opacity-70">{pct(counts[v] ?? 0, sum)}%</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
})

export function StatusBadge({ status, className }: { status: ReviewStatus | PaperStatus; className?: string }) {
  const { t } = useT()
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize', STATUS_STYLES[status], className)}>
      {status === 'running' && <span className="size-1.5 animate-pulse rounded-full bg-teal-300" aria-hidden />}
      {t(STATUS_TEXT[status] ?? status)}
    </span>
  )
}

/** Three bars: the recommendation's confidence. */
export function ConfidenceMeter({ confidence, className }: { confidence: Confidence; className?: string }) {
  const { t } = useT()
  const level = confidence === 'high' ? 3 : confidence === 'medium' ? 2 : 1
  const label = t(CONFIDENCE_LABELS[confidence])
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-[11px] text-muted-foreground', className)} title={label}>
      <span className="flex items-end gap-0.5" aria-hidden>
        {[1, 2, 3].map((i) => (
          <span key={i} className={cn('w-1 rounded-full', i === 1 ? 'h-1.5' : i === 2 ? 'h-2' : 'h-2.5', i <= level ? 'bg-teal-300/85' : 'bg-white/12')} />
        ))}
      </span>
      <span aria-hidden>{t(CONFIDENCE_LEVEL[confidence] ?? confidence)}</span>
      <span className="sr-only">{label}</span>
    </span>
  )
}
