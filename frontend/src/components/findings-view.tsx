import { useMemo, useState } from 'react'
import { FindingItem } from '@/components/finding-item'
import { FilterChip } from '@/components/verdict'
import { CHECK_KINDS, SEVERITIES, VERDICTS, type CheckKind, type CheckSummary, type Finding, type Severity, type Verdict } from '@/lib/api'
import { formatDuration } from '@/lib/format'
import { CHECK_ICONS, CHECK_LABELS, SEVERITY_LABELS, VERDICT_LABELS, VERDICT_STYLES } from '@/lib/labels'
import { plural } from '@/lib/submission'
import { cn } from '@/lib/utils'

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, major: 1, minor: 2, info: 3 }

const toggle = <T,>(set: Set<T>, value: T) => {
  const next = new Set(set)
  if (next.has(value)) next.delete(value)
  else next.add(value)
  return next
}

export function FindingsView({ findings, checks }: { findings: Finding[]; checks: Record<CheckKind, CheckSummary> }) {
  const [severities, setSeverities] = useState<Set<Severity>>(new Set())
  const [verdicts, setVerdicts] = useState<Set<Verdict>>(new Set())

  const visible = useMemo(
    () =>
      findings
        .filter((f) => (severities.size === 0 || severities.has(f.severity)) && (verdicts.size === 0 || verdicts.has(f.verdict)))
        .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]),
    [findings, severities, verdicts],
  )
  const count = <K extends keyof Finding>(key: K, value: Finding[K]) => findings.filter((f) => f[key] === value).length

  return (
    <>
      <div className="sticky top-0 z-10 -mx-4 space-y-2 border-b border-white/[0.06] bg-background/85 px-4 py-3 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by severity">
          {SEVERITIES.filter((s) => count('severity', s)).map((s) => (
            <FilterChip key={s} pressed={severities.has(s)} onClick={() => setSeverities(toggle(severities, s))} count={count('severity', s)}>
              {SEVERITY_LABELS[s]}
            </FilterChip>
          ))}
          <span className="ml-auto text-xs text-muted-foreground tabular-nums">
            {visible.length === findings.length ? plural(findings.length, 'finding') : `${visible.length} of ${findings.length}`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by verdict">
          {VERDICTS.filter((v) => count('verdict', v)).map((v) => (
            <FilterChip key={v} pressed={verdicts.has(v)} onClick={() => setVerdicts(toggle(verdicts, v))} count={count('verdict', v)} dot={VERDICT_STYLES[v].dot}>
              {VERDICT_LABELS[v]}
            </FilterChip>
          ))}
        </div>
      </div>

      <div className="mt-6 space-y-10">
        {CHECK_KINDS.map((kind) => (
          <CheckSection key={kind} kind={kind} summary={checks[kind]} findings={visible.filter((f) => f.check === kind)} filtered={severities.size + verdicts.size > 0} />
        ))}
      </div>
    </>
  )
}

const CHECK_STATUS_STYLES: Record<CheckSummary['status'], string> = {
  completed: 'text-emerald-300/90',
  skipped: 'text-muted-foreground',
  failed: 'text-rose-300',
}

function CheckSection({ kind, summary, findings, filtered }: { kind: CheckKind; summary: CheckSummary | undefined; findings: Finding[]; filtered: boolean }) {
  const Icon = CHECK_ICONS[kind]
  const id = `check-${kind}`
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        <span className="flex items-center gap-2 text-foreground/90">
          <Icon className="size-3.5 text-teal-300/80" aria-hidden />
          {CHECK_LABELS[kind]}
        </span>
        <span className="tabular-nums opacity-60">{findings.length}</span>
        <span className="h-px min-w-8 flex-1 bg-white/[0.06]" />
        {summary && (
          <span className="normal-case tracking-normal">
            <span className={cn('font-medium', CHECK_STATUS_STYLES[summary.status])}>{summary.status}</span>
            {summary.durationMs > 0 && <span className="font-normal"> · {formatDuration(summary.durationMs)}</span>}
          </span>
        )}
      </h2>
      {summary && summary.status !== 'completed' && summary.reason && (
        <p
          className={cn(
            'mb-3 rounded-lg border px-3 py-2 text-sm',
            summary.status === 'failed' ? 'border-rose-400/25 bg-rose-400/[0.05] text-rose-200' : 'border-dashed border-white/10 text-muted-foreground',
          )}
        >
          {summary.status === 'failed' ? 'Failed: ' : 'Skipped: '}
          {summary.reason}
        </p>
      )}
      {findings.length === 0 ? (
        summary?.status === 'completed' && (
          <p className="text-sm text-muted-foreground">{filtered ? 'No findings match these filters.' : 'No findings from this check.'}</p>
        )
      ) : (
        <ul className="space-y-3">
          {findings.map((f) => (
            <li key={f.id}>
              <FindingItem finding={f} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
