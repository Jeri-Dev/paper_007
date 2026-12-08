import type { ReactNode } from 'react'
import { VERDICTS, type CheckKind, type PaperStatus, type ReviewStatus, type Severity, type Verdict } from '@/lib/api'
import { CHECK_ICONS, CHECK_LABELS, SEVERITY_LABELS, SEVERITY_STYLES, STATUS_STYLES, VERDICT_LABELS, VERDICT_STYLES } from '@/lib/labels'
import { cn } from '@/lib/utils'

export function VerdictBadge({ verdict, className }: { verdict: Verdict; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium', VERDICT_STYLES[verdict].badge, className)}>
      <span className={cn('size-1.5 rounded-full', VERDICT_STYLES[verdict].dot)} aria-hidden />
      {VERDICT_LABELS[verdict]}
    </span>
  )
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center rounded-md border px-1.5 py-px text-[10px] font-medium tracking-wide uppercase', SEVERITY_STYLES[severity])}>
      {SEVERITY_LABELS[severity]}
    </span>
  )
}

export function CheckLabel({ check, className }: { check: CheckKind; className?: string }) {
  const Icon = CHECK_ICONS[check]
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground', className)}>
      <Icon className="size-3.5 shrink-0 text-teal-300/80" aria-hidden />
      <span className="truncate">{CHECK_LABELS[check]}</span>
    </span>
  )
}

const total = (counts: Record<Verdict, number>) => VERDICTS.reduce((n, v) => n + (counts[v] ?? 0), 0)

/** Stacked bar of claim verdicts with an optional legend. */
export function VerdictBar({
  counts,
  legend = true,
  className,
}: {
  counts: Record<Verdict, number>
  legend?: boolean
  className?: string
}) {
  const sum = total(counts)
  const label = VERDICTS.filter((v) => counts[v]).map((v) => `${counts[v]} ${VERDICT_LABELS[v].toLowerCase()}`).join(', ')
  return (
    <div className={cn('min-w-0', className)}>
      <div role="img" aria-label={sum ? `Claims: ${label}` : 'No claims'} className="flex h-2 gap-px overflow-hidden rounded-full bg-white/[0.06]">
        {VERDICTS.map((v) =>
          counts[v] ? <span key={v} className={VERDICT_STYLES[v].bar} style={{ width: `${(counts[v] / sum) * 100}%` }} /> : null,
        )}
      </div>
      {legend && (
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground" aria-hidden>
          {VERDICTS.map((v) => (
            <li key={v} className={cn('flex items-center gap-1.5', !counts[v] && 'opacity-40')}>
              <span className={cn('size-2 rounded-full', VERDICT_STYLES[v].dot)} />
              {VERDICT_LABELS[v]}
              <span className="text-foreground tabular-nums">{counts[v] ?? 0}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function StatusBadge({ status, className }: { status: ReviewStatus | PaperStatus; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize', STATUS_STYLES[status], className)}>
      {status === 'running' && <span className="size-1.5 animate-pulse rounded-full bg-teal-300" aria-hidden />}
      {status}
    </span>
  )
}

/** Toggle chip used by the filter bars. */
export function FilterChip({
  pressed,
  onClick,
  children,
  count,
  dot,
}: {
  pressed: boolean
  onClick: () => void
  children: ReactNode
  count?: number
  dot?: string
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50',
        pressed ? 'border-teal-300/50 bg-teal-300/10 text-teal-200' : 'border-white/10 text-muted-foreground hover:border-white/20 hover:text-foreground',
      )}
    >
      {dot && <span className={cn('size-1.5 rounded-full', dot)} aria-hidden />}
      {children}
      {count !== undefined && <span className="tabular-nums opacity-60">{count}</span>}
    </button>
  )
}
