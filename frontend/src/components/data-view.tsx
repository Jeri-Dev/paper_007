import { useState, type ReactNode } from 'react'
import { DownloadIcon, ExternalLinkIcon, FileCodeIcon, FileSpreadsheetIcon, TerminalIcon } from 'lucide-react'
import { ClaimRef } from '@/components/finding-item'
import { SourceLink } from '@/components/source-link'
import { useDossier } from '@/hooks/use-dossier'
import { fileUrl, type CheckSummary, type ColumnStats, type DataArtifacts, type DatasetStats, type RRun } from '@/lib/api'
import { downloadText, formatDuration, formatNumber } from '@/lib/format'
import { plural } from '@/lib/submission'
import { cn } from '@/lib/utils'

export function EmptyCheck({ summary, what }: { summary: CheckSummary | undefined; what: string }) {
  const text =
    summary?.status === 'skipped'
      ? `${what} was skipped${summary.reason ? `: ${summary.reason}` : '.'}`
      : summary?.status === 'failed'
        ? `${what} failed${summary.reason ? `: ${summary.reason}` : '.'}`
        : `${what} has no results.`
  return (
    <p
      className={cn(
        'mt-6 rounded-xl border px-4 py-6 text-center text-sm text-pretty',
        summary?.status === 'failed' ? 'border-rose-400/25 bg-rose-400/[0.05] text-rose-200' : 'border-dashed border-white/10 text-muted-foreground',
      )}
    >
      {text}
    </p>
  )
}

export function Section({ title, count, children, aside }: { title: string; count?: number; children: ReactNode; aside?: ReactNode }) {
  const id = `section-${title.toLowerCase().replace(/\W+/g, '-')}`
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-3 flex items-center gap-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {title} {count !== undefined && <span className="tabular-nums opacity-60">{count}</span>}
        <span className="h-px flex-1 bg-white/[0.06]" />
        {aside}
      </h2>
      {children}
    </section>
  )
}

export function DataView({ summary }: { summary: CheckSummary | undefined }) {
  const artifacts = summary?.artifacts as DataArtifacts | undefined
  if (!artifacts) return <EmptyCheck summary={summary} what="The data & code check" />

  return (
    <div className="mt-6 space-y-10">
      {summary && summary.status !== 'completed' && summary.reason && (
        <p className="rounded-lg border border-dashed border-white/10 px-3 py-2 text-sm text-muted-foreground">
          {summary.status === 'failed' ? 'Failed: ' : 'Skipped: '}
          {summary.reason}
        </p>
      )}
      <Section title="R scripts" count={artifacts.runs.length}>
        <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
          <TerminalIcon className="size-4 shrink-0 text-violet-300" aria-hidden />
          {artifacts.rAvailable ? (
            <span>
              Run with <span className="font-mono text-foreground/85">{artifacts.rVersion ?? 'R'}</span>
            </span>
          ) : (
            <span>R is not available on the server, so the scripts were not run.</span>
          )}
        </p>
        {artifacts.runs.length === 0 ? (
          <p className="text-sm text-muted-foreground">No R scripts were submitted.</p>
        ) : (
          <ul className="space-y-3">
            {artifacts.runs.map((run) => (
              <RunCard key={run.script} run={run} />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Datasets" count={artifacts.datasets.length}>
        {artifacts.datasets.length === 0 ? (
          <p className="text-sm text-muted-foreground">No CSV or XLSX data were summarized.</p>
        ) : (
          <ul className="space-y-3">
            {artifacts.datasets.map((d) => (
              <DatasetCard key={`${d.path}#${d.sheet ?? ''}`} dataset={d} />
            ))}
          </ul>
        )}
      </Section>

      <Section title="Numbers matched" count={artifacts.matches.length}>
        {artifacts.matches.length === 0 ? (
          <p className="text-sm text-muted-foreground">No number in the claims was found in the R outputs or the data.</p>
        ) : (
          <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/10">
            {artifacts.matches.map((m, i) => (
              <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5 sm:px-4">
                <ClaimRef claimId={m.claimId} />
                <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 font-mono text-xs text-foreground">{m.value}</span>
                <span className="text-xs text-muted-foreground" aria-hidden>
                  ↔
                </span>
                <span className="sr-only">found in</span>
                <div className="min-w-0 basis-full sm:basis-auto sm:flex-1">
                  <SourceLink source={m.source} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  )
}

const RUN_STYLES: Record<RRun['status'], string> = {
  ok: 'border-emerald-300/30 bg-emerald-300/10 text-emerald-200',
  error: 'border-rose-400/35 bg-rose-400/10 text-rose-200',
  timeout: 'border-orange-400/30 bg-orange-400/10 text-orange-200',
  skipped: 'border-white/15 bg-white/[0.04] text-muted-foreground',
}

const RUN_LABELS: Record<RRun['status'], string> = { ok: 'Ran OK', error: 'Error', timeout: 'Timed out', skipped: 'Skipped' }

function RunCard({ run }: { run: RRun }) {
  const { reviewId, paperId } = useDossier()
  const [stream, setStream] = useState<'stdout' | 'stderr'>(run.stderr && run.status !== 'ok' ? 'stderr' : 'stdout')
  const text = run[stream]
  const logName = `${run.script.replace(/[/\\]/g, '_')}.${stream}.log`

  return (
    <li className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
        <FileCodeIcon className="size-4 shrink-0 text-violet-300" aria-hidden />
        <a
          href={fileUrl(reviewId, paperId, run.script)}
          target="_blank"
          rel="noreferrer"
          className="min-w-0 truncate rounded-sm font-mono text-foreground underline decoration-white/20 underline-offset-4 outline-none hover:decoration-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/50"
        >
          {run.script}
        </a>
        <span className={cn('rounded-full border px-2 py-0.5 text-[11px] font-medium', RUN_STYLES[run.status])}>{RUN_LABELS[run.status]}</span>
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {run.exitCode !== null && <>exit {run.exitCode} · </>}
          {formatDuration(run.durationMs)}
        </span>
      </div>
      {run.reason && <p className="mt-2 text-sm text-pretty text-muted-foreground">{run.reason}</p>}

      <div className="mt-3 grid gap-3 text-xs sm:grid-cols-2">
        <PackageList label="Installed packages" items={run.installedPackages} empty="None needed" />
        <PackageList label="Missing packages" items={run.missingPackages} empty="None" warn />
      </div>

      {run.outputs.length > 0 && (
        <div className="mt-3 text-xs">
          <p className="mb-1.5 text-muted-foreground">Outputs</p>
          <ul className="flex flex-wrap gap-1.5">
            {run.outputs.map((o) => (
              <li key={o} className="max-w-full min-w-0">
                <a
                  href={fileUrl(reviewId, paperId, o)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-w-0 items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 font-mono text-[11px] text-foreground/85 outline-none hover:border-white/25 focus-visible:ring-2 focus-visible:ring-teal-300/50"
                >
                  <span className="truncate">{o}</span>
                  <ExternalLinkIcon className="size-3 shrink-0 opacity-60" aria-hidden />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(run.stdout || run.stderr) && (
        <div className="mt-4">
          <div className="flex items-center gap-2">
            <div className="flex rounded-lg border border-white/10 p-0.5" role="radiogroup" aria-label={`Output of ${run.script}`}>
              {(['stdout', 'stderr'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={stream === s}
                  onClick={() => setStream(s)}
                  className={cn(
                    'rounded-md px-2.5 py-1 font-mono text-[11px] whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50',
                    stream === s ? 'bg-white/10 text-foreground' : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {s}
                  {!run[s] && <span className="opacity-50"> (empty)</span>}
                </button>
              ))}
            </div>
            {text && (
              <button
                type="button"
                onClick={() => downloadText(text, logName)}
                className="ml-auto flex items-center gap-1 rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
              >
                <DownloadIcon className="size-3.5" aria-hidden />
                {logName}
              </button>
            )}
          </div>
          <LogViewer
            text={text}
            label={`${stream} of ${run.script}`}
            error={stream === 'stderr'}
            startLine={stream === 'stdout' ? (run.stdoutStartLine ?? 1) : 1}
          />
          {run.logPath && (
            <a
              href={fileUrl(reviewId, paperId, run.logPath)}
              target="_blank"
              rel="noreferrer"
              className="mt-1.5 inline-flex items-center gap-1 rounded-sm text-xs text-muted-foreground underline decoration-white/20 underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
            >
              <ExternalLinkIcon className="size-3" aria-hidden />
              Full log ({run.logPath})
            </a>
          )}
        </div>
      )}
    </li>
  )
}

function PackageList({ label, items, empty, warn = false }: { label: string; items: string[]; empty: string; warn?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-muted-foreground">{label}</p>
      {items.length === 0 ? (
        <p className="text-muted-foreground/60">{empty}</p>
      ) : (
        <ul className="flex flex-wrap gap-1.5" aria-label={label}>
          {items.map((p) => (
            <li
              key={p}
              className={cn(
                'rounded-md border px-1.5 py-0.5 font-mono text-[11px]',
                warn ? 'border-rose-400/30 bg-rose-400/[0.06] text-rose-200' : 'border-white/10 bg-white/[0.03] text-foreground/80',
              )}
            >
              {p}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Monospace output with line numbers; scrolls inside itself. */
function LogViewer({ text, label, error, startLine = 1 }: { text: string; label: string; error: boolean; startLine?: number }) {
  if (!text) return <p className="mt-2 rounded-lg bg-black/40 px-3 py-3 font-mono text-xs text-muted-foreground">(no output)</p>
  const lines = text.replace(/\n$/, '').split('\n')
  const width = String(startLine + lines.length).length
  return (
    <pre
      tabIndex={0}
      aria-label={label}
      className="mt-2 max-h-80 overflow-auto rounded-lg border border-white/[0.06] bg-black/40 py-2 font-mono text-[11.5px] leading-5 outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50 [scrollbar-width:thin]"
    >
      <code className="table min-w-full">
        {lines.map((line, i) => (
          <span key={i} className="table-row">
            <span
              className="sticky left-0 table-cell bg-neutral-950 pr-3 pl-3 text-right text-muted-foreground/50 select-none"
              style={{ minWidth: `${width + 2}ch` }}
            >
              {startLine + i}
            </span>
            <span className={cn('table-cell w-full pr-4 whitespace-pre', error ? 'text-rose-200/90' : 'text-foreground/85')}>{line || ' '}</span>
          </span>
        ))}
      </code>
    </pre>
  )
}

function DatasetCard({ dataset }: { dataset: DatasetStats }) {
  const { reviewId, paperId } = useDossier()
  const hasLevels = dataset.columns.filter((c) => c.levels && c.levels.length > 0)
  return (
    <li className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <FileSpreadsheetIcon className="size-4 shrink-0 text-sky-300" aria-hidden />
        <a
          href={fileUrl(reviewId, paperId, dataset.path)}
          target="_blank"
          rel="noreferrer"
          className="min-w-0 truncate rounded-sm font-mono text-foreground underline decoration-white/20 underline-offset-4 outline-none hover:decoration-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/50"
        >
          {dataset.path}
        </a>
        {dataset.sheet && <span className="rounded-md border border-white/10 px-1.5 py-0.5 text-xs text-muted-foreground">sheet {dataset.sheet}</span>}
        <span className="ml-auto text-xs text-muted-foreground tabular-nums">
          {dataset.rowCount.toLocaleString('en-US')} rows · {plural(dataset.columns.length, 'column')}
        </span>
      </div>
      <div className="mt-3 overflow-x-auto rounded-lg border border-white/[0.06] [scrollbar-width:thin]">
        <table className="w-full min-w-[40rem] text-left text-xs tabular-nums">
          <caption className="sr-only">Column statistics of {dataset.path}</caption>
          <thead className="bg-white/[0.03] text-muted-foreground">
            <tr>
              {['Column', 'Type', 'Count', 'Missing', 'Mean', 'SD', 'Min', 'Median', 'Max'].map((h, i) => (
                <th key={h} scope="col" className={cn('px-2.5 py-1.5 font-medium', i > 1 && 'text-right')}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.04]">
            {dataset.columns.map((c) => (
              <ColumnRow key={c.name} column={c} />
            ))}
          </tbody>
        </table>
      </div>
      {hasLevels.length > 0 && (
        <div className="mt-3 space-y-2">
          {hasLevels.map((c) => (
            <div key={c.name} className="text-xs">
              <p className="mb-1 font-mono text-muted-foreground">{c.name}</p>
              <ul className="flex flex-wrap gap-1.5" aria-label={`Levels of ${c.name}`}>
                {c.levels!.map((l) => (
                  <li key={l.value} className="rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[11px] text-foreground/85">
                    {l.value || <span className="italic opacity-60">(empty)</span>}{' '}
                    <span className="text-muted-foreground tabular-nums">
                      {l.count} · {formatNumber(l.percent)}%
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </li>
  )
}

function ColumnRow({ column: c }: { column: ColumnStats }) {
  const numeric = c.type === 'numeric'
  const cell = 'px-2.5 py-1.5 text-right'
  return (
    <tr>
      <th scope="row" className="max-w-[12rem] truncate px-2.5 py-1.5 font-mono font-normal text-foreground" title={c.name}>
        {c.name}
      </th>
      <td className="px-2.5 py-1.5 text-muted-foreground">{c.type}</td>
      <td className={cell}>{formatNumber(c.count)}</td>
      <td className={cn(cell, c.missing > 0 && 'text-amber-200/90')}>{formatNumber(c.missing)}</td>
      <td className={cell}>{numeric ? formatNumber(c.mean) : '—'}</td>
      <td className={cell}>{numeric ? formatNumber(c.sd) : '—'}</td>
      <td className={cell}>{numeric ? formatNumber(c.min) : '—'}</td>
      <td className={cell}>{numeric ? formatNumber(c.median) : '—'}</td>
      <td className={cell}>{numeric ? formatNumber(c.max) : '—'}</td>
    </tr>
  )
}
