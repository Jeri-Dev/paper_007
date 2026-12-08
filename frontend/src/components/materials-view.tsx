import { createContext, useContext, useState, type ReactNode } from 'react'
import { CheckIcon, DatabaseIcon, FileCodeIcon, FileIcon, FileSpreadsheetIcon, FileTextIcon, NotebookTextIcon, XIcon } from 'lucide-react'
import type { Submission, SubmissionFile } from '@/lib/api'
import { formatBytes, plural } from '@/lib/submission'
import { cn } from '@/lib/utils'

const COLUMN_PREVIEW = 12

const DELIMITER_LABELS: Record<string, string> = {
  ',': 'comma-separated',
  ';': 'semicolon-separated',
  '\t': 'tab-separated',
  '|': 'pipe-separated',
  ' ': 'space-separated',
}

/** Builds a link to an uploaded file (the files endpoint), when available. */
type FileHref = (path: string) => string

const FileHrefContext = createContext<FileHref | null>(null)

export function MaterialsView({ submission, fileHref }: { submission: Submission; fileHref?: FileHref }) {
  const pdfs = submission.files
    .filter((f) => f.kind === 'paper' || f.kind === 'supplementary-pdf')
    .sort((a, b) => Number(b.kind === 'paper') - Number(a.kind === 'paper'))
  const csvs = submission.files.filter((f) => f.kind === 'csv' || f.kind === 'xlsx')
  const scripts = submission.files.filter((f) => f.kind === 'r-script')
  const context = submission.files.filter((f) => f.kind === 'markdown')
  const other = submission.files.filter((f) => f.kind === 'data-other')

  return (
    <FileHrefContext value={fileHref ?? null}>
    <div className="mt-6 space-y-8">
      <Group title="Papers" count={pdfs.length}>
        <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/10 bg-white/[0.02]">
          {pdfs.map((f) => (
            <li key={f.path} className="flex items-center gap-3 px-4 py-3 text-sm">
              <FileTextIcon className="size-4 shrink-0 text-teal-300" aria-hidden />
              <Path path={f.path} />
              <span
                className={cn(
                  'shrink-0 rounded-full border px-2 py-0.5 text-[11px]',
                  f.kind === 'paper' ? 'border-teal-300/40 text-teal-200' : 'border-white/10 text-muted-foreground',
                )}
              >
                {f.kind === 'paper' ? 'Main paper' : 'Supplementary'}
              </span>
              <Size bytes={f.sizeBytes} />
            </li>
          ))}
        </ul>
      </Group>

      {csvs.length === 0 && scripts.length === 0 ? (
        <p className="rounded-xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-pretty text-muted-foreground">
          No data or code was submitted, so the data &amp; code check had nothing to run.
        </p>
      ) : (
        <>
          {csvs.length > 0 && (
            <Group title="Data" count={csvs.length}>
              <ul className="space-y-3">
                {csvs.map((f) => (f.kind === 'xlsx' ? <XlsxCard key={f.path} file={f} /> : <CsvCard key={f.path} file={f} />))}
              </ul>
            </Group>
          )}
          {scripts.length > 0 && (
            <Group title="R scripts" count={scripts.length}>
              <ul className="space-y-3">
                {scripts.map((f) => (
                  <ScriptCard key={f.path} file={f} />
                ))}
              </ul>
            </Group>
          )}
        </>
      )}

      {context.length > 0 && (
        <Group title="Context" count={context.length}>
          <ul className="space-y-3">
            {context.map((f) => (
              <MarkdownCard key={f.path} file={f} />
            ))}
          </ul>
        </Group>
      )}

      {other.length > 0 && (
        <Group title="Other data" count={other.length}>
          <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/10 bg-white/[0.02]">
            {other.map((f) => (
              <li key={f.path} className="flex items-center gap-3 px-4 py-3 text-sm">
                <DatabaseIcon className="size-4 shrink-0 text-sky-200/70" aria-hidden />
                <Path path={f.path} />
                <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">stored for the scripts, not inspected</span>
                <Size bytes={f.sizeBytes} />
              </li>
            ))}
          </ul>
        </Group>
      )}

      {submission.ignored.length > 0 && (
        <Group title="Ignored" count={submission.ignored.length}>
          <ul className="divide-y divide-white/[0.06] rounded-xl border border-white/10 text-sm">
            {submission.ignored.map((f) => (
              <li key={f.path} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-muted-foreground">
                <FileIcon className="size-4 shrink-0 opacity-60" aria-hidden />
                <span className="min-w-0 flex-1 truncate" title={f.path}>
                  {f.path}
                </span>
                <span className="text-xs">{f.reason}</span>
              </li>
            ))}
          </ul>
        </Group>
      )}
    </div>
    </FileHrefContext>
  )
}

function Group({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  const id = `materials-${title.toLowerCase().replace(/\W+/g, '-')}`
  return (
    <section aria-labelledby={id}>
      <h2 id={id} className="mb-3 flex items-center gap-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        {title} <span className="tabular-nums opacity-60">{count}</span>
        <span className="h-px flex-1 bg-white/[0.06]" />
      </h2>
      {children}
    </section>
  )
}

function Path({ path }: { path: string }) {
  const fileHref = useContext(FileHrefContext)
  const slash = path.lastIndexOf('/')
  const content = (
    <>
      {slash >= 0 && <span className="text-muted-foreground">{path.slice(0, slash + 1)}</span>}
      <span className="text-foreground">{path.slice(slash + 1)}</span>
    </>
  )
  if (!fileHref) {
    return (
      <span className="min-w-0 flex-1 truncate" title={path}>
        {content}
      </span>
    )
  }
  return (
    <span className="min-w-0 flex-1 truncate">
      <a
        href={fileHref(path)}
        target="_blank"
        rel="noreferrer"
        title={`Open ${path}`}
        className="rounded-sm underline decoration-white/15 underline-offset-4 outline-none hover:decoration-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/50"
      >
        {content}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    </span>
  )
}

function Size({ bytes }: { bytes: number }) {
  return <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatBytes(bytes)}</span>
}

function Chips({ items, label, mono = false }: { items: string[]; label: string; mono?: boolean }) {
  const [expanded, setExpanded] = useState(false)
  const shown = expanded ? items : items.slice(0, COLUMN_PREVIEW)
  const hidden = items.length - shown.length
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label={label}>
      {shown.map((item, i) => (
        <li
          key={`${i}-${item}`}
          className={cn(
            'max-w-full truncate rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[11px] text-foreground/80',
            mono && 'font-mono',
          )}
        >
          {item || <span className="text-muted-foreground italic">(empty)</span>}
        </li>
      ))}
      {items.length > COLUMN_PREVIEW && (
        <li>
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className="rounded-md px-1.5 py-0.5 text-[11px] text-teal-300/90 outline-none hover:text-teal-200 focus-visible:ring-2 focus-visible:ring-teal-300/50"
          >
            {expanded ? 'Show fewer' : `+${hidden} more`}
          </button>
        </li>
      )}
    </ul>
  )
}

function CardShell({ icon, file, meta, children }: { icon: ReactNode; file: SubmissionFile; meta: string; children?: ReactNode }) {
  return (
    <li className="rounded-xl border border-white/10 bg-white/[0.02] p-4">
      <div className="flex items-center gap-3 text-sm">
        {icon}
        <Path path={file.path} />
        <Size bytes={file.sizeBytes} />
      </div>
      {meta && <p className="mt-1 pl-7 text-xs text-muted-foreground">{meta}</p>}
      {children && <div className="mt-3 space-y-3 pl-7">{children}</div>}
    </li>
  )
}

function CsvCard({ file }: { file: SubmissionFile }) {
  const csv = file.csv
  const meta = csv
    ? [
        DELIMITER_LABELS[csv.delimiter] ?? `delimiter “${csv.delimiter}”`,
        `${csv.rowCount.toLocaleString('en-US')} ${csv.rowCount === 1 ? 'row' : 'rows'}`,
        plural(csv.columns.length, 'column'),
      ].join(' · ')
    : 'Could not be parsed'
  return (
    <CardShell icon={<FileSpreadsheetIcon className="size-4 shrink-0 text-sky-300" aria-hidden />} file={file} meta={meta}>
      {csv && csv.columns.length > 0 && <Chips items={csv.columns} label={`Columns of ${file.path}`} mono />}
    </CardShell>
  )
}

function ScriptCard({ file }: { file: SubmissionFile }) {
  const r = file.r
  const meta = r ? plural(r.lines, 'line') : 'Could not be read'
  const missing = r?.dataFiles.filter((d) => !d.found).length ?? 0
  return (
    <CardShell icon={<FileCodeIcon className="size-4 shrink-0 text-violet-300" aria-hidden />} file={file} meta={meta}>
      {r && r.libraries.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs text-muted-foreground">Libraries</p>
          <Chips items={r.libraries} label={`Libraries used by ${file.path}`} />
        </div>
      )}
      {r && r.dataFiles.length > 0 && (
        <div>
          <p className="mb-1.5 text-xs text-muted-foreground">
            Data files read{missing > 0 && <span className="text-amber-200/90"> · {missing} missing</span>}
          </p>
          <ul className="space-y-1 text-xs">
            {r.dataFiles.map((d, i) => (
              <li key={`${i}-${d.path}`} className="flex items-center gap-2">
                {d.found ? (
                  <CheckIcon className="size-3.5 shrink-0 text-teal-300" aria-hidden />
                ) : (
                  <XIcon className="size-3.5 shrink-0 text-red-400" aria-hidden />
                )}
                <span className="sr-only">{d.found ? 'Found:' : 'Missing:'}</span>
                <span className={cn('min-w-0 truncate font-mono', d.found ? 'text-foreground/80' : 'text-red-300/90')} title={d.path}>
                  {d.path}
                </span>
                <span className="shrink-0 text-muted-foreground">line {d.line}</span>
                {!d.found && <span className="shrink-0 text-red-300/80">not submitted</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </CardShell>
  )
}

function XlsxCard({ file }: { file: SubmissionFile }) {
  const sheets = file.xlsx?.sheets ?? []
  const meta = file.xlsx ? `Excel workbook · ${plural(sheets.length, 'sheet')}` : 'Could not be parsed'
  return (
    <CardShell icon={<FileSpreadsheetIcon className="size-4 shrink-0 text-emerald-300" aria-hidden />} file={file} meta={meta}>
      {sheets.map((sheet) => (
        <div key={sheet.name}>
          <p className="mb-1.5 text-xs text-muted-foreground">
            <span className="text-foreground/85">{sheet.name}</span> · {sheet.rowCount.toLocaleString('en-US')}{' '}
            {sheet.rowCount === 1 ? 'row' : 'rows'} · {plural(sheet.columns.length, 'column')}
          </p>
          {sheet.columns.length > 0 && <Chips items={sheet.columns} label={`Columns of ${file.path}, sheet ${sheet.name}`} mono />}
        </div>
      ))}
    </CardShell>
  )
}

function MarkdownCard({ file }: { file: SubmissionFile }) {
  const md = file.markdown
  const meta = md ? `${plural(md.lines, 'line')} · read by the reviewer as context` : 'Read by the reviewer as context'
  return (
    <CardShell icon={<NotebookTextIcon className="size-4 shrink-0 text-amber-200" aria-hidden />} file={file} meta={meta}>
      {md && md.headings.length > 0 && <Chips items={md.headings} label={`Headings of ${file.path}`} />}
    </CardShell>
  )
}
