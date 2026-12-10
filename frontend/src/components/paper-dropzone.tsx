import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import {
  AlertCircleIcon,
  ArrowRightIcon,
  ChevronRightIcon,
  FileCodeIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTerminalIcon,
  FileTextIcon,
  FileUpIcon,
  FolderIcon,
  FolderUpIcon,
  NotebookTextIcon,
  PaperclipIcon,
  PlusIcon,
  Trash2Icon,
  DatabaseIcon,
  XIcon,
} from 'lucide-react'
import { CheckSelector } from '@/components/check-selector'
import { DepthSelector } from '@/components/depth-selector'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useCheckSelection } from '@/hooks/use-check-selection'
import { useClaimDepth } from '@/hooks/use-claim-depth'
import { useFileDrag } from '@/hooks/use-file-drag'
import { apiErrorText } from '@/lib/api'
import { translate, useT } from '@/lib/i18n'
import {
  addEmptyPaper,
  additionFromInput,
  additionsFromDrop,
  addToCollection,
  baseName,
  buildSubmission,
  commitPaperName,
  emptyCollection,
  FILE_ACCEPT,
  formatBytes,
  isPaperCandidate,
  KIND_LABELS,
  MAX_TOTAL_SIZE,
  paperFormatOf,
  reasonText,
  removeFile,
  removePaper,
  renamePaper,
  setActivePaper,
  setMainPaper,
  summarize,
  uploadBytes,
  validateCollection,
  type Addition,
  type Collection,
  type LocalKind,
  type PaperGroup,
  type ReviewSubmission,
  type SelectedFile,
} from '@/lib/submission'
import { cn } from '@/lib/utils'

const KIND_ICONS: Record<LocalKind, typeof FileIcon> = {
  pdf: FileTextIcon,
  markdown: NotebookTextIcon,
  data: FileSpreadsheetIcon,
  'r-script': FileCodeIcon,
  'python-script': FileTerminalIcon,
  'other-data': DatabaseIcon,
  ignored: FileIcon,
}

const KIND_COLORS: Record<LocalKind, string> = {
  pdf: 'text-teal-300',
  markdown: 'text-amber-200',
  data: 'text-sky-300',
  'r-script': 'text-violet-300',
  'python-script': 'text-lime-300',
  'other-data': 'text-sky-200/70',
  ignored: 'text-muted-foreground',
}

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false

type PaperDropzoneProps = {
  /** Uploads the collection; rejects with a user-facing message on failure. */
  onSubmit: (submission: ReviewSubmission) => Promise<void>
}

export function PaperDropzone({ onSubmit }: PaperDropzoneProps) {
  const { t, lang } = useT()
  const [collection, setCollection] = useState<Collection>(emptyCollection)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [reading, setReading] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [checks, setChecks] = useCheckSelection()
  const [depth, setDepth] = useClaimDepth()
  const isDragging = useFileDrag()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  // Every change goes through `apply`/`update`, which keep this in sync, so several additions
  // in a row (one drop) always build on the latest collection.
  const collectionRef = useRef(collection)
  // The drop listener is registered once; it reads the current language from here.
  const langRef = useRef(lang)
  useEffect(() => {
    langRef.current = lang
  }, [lang])

  /** Adds to the current selection (never replaces it). */
  const apply = useCallback((additions: Addition[], targetId?: string | null) => {
    if (additions.length === 0) {
      setNotice({ text: translate(langRef.current, 'No files found there.'), error: true })
      return
    }
    const before = collectionRef.current
    let next = before
    const messages: string[] = []
    for (const addition of additions) {
      const result = addToCollection(next, addition, targetId, langRef.current)
      next = result.collection
      messages.push(result.message)
    }
    collectionRef.current = next
    setCollection(next)
    setNotice({ text: messages.join(' · '), error: false })
    // New papers start collapsed (except the active one) once there are several; the paper that received files opens.
    const known = new Set(before.groups.map((g) => g.id))
    const created = next.groups.filter((g) => !known.has(g.id)).map((g) => g.id)
    setCollapsed((prev) => {
      const out = new Set(prev)
      if (created.length > 0 && next.groups.length > 1) next.groups.forEach((g) => out.add(g.id))
      if (next.activeId) out.delete(next.activeId)
      return out
    })
  }, [])

  // Drops are accepted anywhere on the page; dropping on a paper targets it.
  useEffect(() => {
    let dropId = 0
    const onDragOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer || !hasFiles(e)) return
      e.preventDefault()
      const id = ++dropId
      const target = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-paper-id]')?.dataset.paperId : undefined
      // Read the entries synchronously; the walk itself is async.
      const pending = additionsFromDrop(e.dataTransfer)
      setReading(true)
      pending
        .then((additions) => id === dropId && apply(additions, target))
        .catch(() => id === dropId && setNotice({ text: translate(langRef.current, 'Could not read the dropped files.'), error: true }))
        .finally(() => id === dropId && setReading(false))
    }
    document.addEventListener('dragover', onDragOver)
    document.addEventListener('drop', onDrop)
    return () => {
      document.removeEventListener('dragover', onDragOver)
      document.removeEventListener('drop', onDrop)
    }
  }, [apply])

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const addition = additionFromInput(Array.from(e.target.files ?? []))
    e.target.value = '' // allow picking the same folder again
    if (addition) apply([addition])
  }

  const update = (fn: (c: Collection) => Collection) => {
    const next = fn(collectionRef.current)
    collectionRef.current = next
    setCollection(next)
  }

  const validation = validateCollection(collection, lang)
  const submission = buildSubmission(collection, checks, depth)
  const bytes = uploadBytes(collection)
  const paperCount = collection.groups.length
  const active = collection.groups.find((g) => g.id === collection.activeId)

  const openFiles = () => fileInputRef.current?.click()
  const openFolder = () => folderInputRef.current?.click()

  const submit = async () => {
    if (!submission || submitting) return
    setSubmitting(true)
    setNotice(null)
    try {
      await onSubmit(submission)
    } catch (error) {
      setNotice({ text: apiErrorText(error, lang, 'Could not start the review.'), error: true })
    } finally {
      setSubmitting(false)
    }
  }

  const error = notice?.error ? notice.text : collection.groups.length > 0 ? validation.error : null

  return (
    <form
      className="w-full"
      aria-label={t('Papers to review')}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <input ref={fileInputRef} type="file" multiple accept={FILE_ACCEPT} onChange={onPick} className="hidden" tabIndex={-1} />
      <input
        // webkitdirectory isn't a React prop; set it on the DOM node.
        ref={(el) => {
          folderInputRef.current = el
          if (el) el.webkitdirectory = true
        }}
        type="file"
        onChange={onPick}
        className="hidden"
        tabIndex={-1}
      />

      <div className="rounded-2xl border border-white/10 bg-neutral-950/80 shadow-[0_24px_80px_-24px_rgba(0,0,0,0.9)] backdrop-blur-md">
        <div
          className={cn(
            'relative m-2 flex min-h-44 items-stretch rounded-xl border border-dashed transition-colors',
            isDragging ? 'border-teal-300/70 bg-teal-300/[0.04]' : 'border-white/10',
          )}
        >
          {paperCount === 0 ? (
            <EmptyState dragging={isDragging} reading={reading && !isDragging} onFiles={openFiles} onFolder={openFolder} />
          ) : (
            <>
              <CollectionPanel
                collection={collection}
                problems={validation.papers}
                collapsed={collapsed}
                onToggle={(id) =>
                  setCollapsed((prev) => {
                    const out = new Set(prev)
                    if (out.has(id)) out.delete(id)
                    else out.add(id)
                    return out
                  })
                }
                onAddPaper={() => {
                  update(addEmptyPaper)
                  setNotice({ text: t('New paper added — drop or pick its files.'), error: false })
                }}
                onClear={() => {
                  update(() => emptyCollection())
                  setCollapsed(new Set())
                  setNotice(null)
                }}
                onActivate={(id) => update((c) => setActivePaper(c, id))}
                onRemovePaper={(id) => update((c) => removePaper(c, id))}
                onRename={(id, name) => update((c) => renamePaper(c, id, name))}
                onCommitName={(id) => update((c) => commitPaperName(c, id))}
                onRemoveFile={(id, path) => update((c) => removeFile(c, id, path))}
                onSetMain={(id, path) => update((c) => setMainPaper(c, id, path))}
              />
              {(isDragging || reading) && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-neutral-950/85 backdrop-blur-sm">
                  <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                    {reading ? <Spinner className="size-4 text-teal-300" /> : <FileUpIcon className="size-4 text-teal-300" />}
                    {reading
                      ? t('Reading the files…')
                      : t('Drop to add — files go to {target}', { target: active ? active.name || t('the active paper') : t('a new paper') })}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-1 px-3 pb-3">
          <IconAction label={active ? t('Add files to {target}', { target: active.name || t('the active paper') }) : t('Choose files')} onClick={openFiles}>
            <PaperclipIcon />
          </IconAction>
          <IconAction label={t('Add a folder (one paper, or a folder of papers)')} onClick={openFolder}>
            <FolderUpIcon />
          </IconAction>
          <CheckSelector value={checks} onChange={setChecks} disabled={submitting} />
          <DepthSelector value={depth} onChange={setDepth} disabled={submitting} />
          <span className="ml-1 min-w-0 truncate text-xs text-muted-foreground">
            {paperCount > 0 ? (
              <span className={cn('tabular-nums', bytes > MAX_TOTAL_SIZE && 'text-red-400')}>
                {formatBytes(bytes)}
                <span className="hidden sm:inline"> {t('of {size}', { size: formatBytes(MAX_TOTAL_SIZE) })}</span>
              </span>
            ) : (
              <>
                <span className="sm:hidden">{t('Up to {size}', { size: formatBytes(MAX_TOTAL_SIZE) })}</span>
                <span className="hidden sm:inline">{t('Folders or files · up to {size}', { size: formatBytes(MAX_TOTAL_SIZE) })}</span>
              </>
            )}
          </span>
          <Button type="submit" size="sm" disabled={!submission || reading || submitting} className="ml-auto h-8 shrink-0 rounded-lg px-3">
            {submitting ? <Spinner className="size-4" /> : null}
            {paperCount > 1 ? t('Review {count} papers', { count: paperCount }) : t('Review paper')}
            {!submitting && <ArrowRightIcon className="size-4" />}
          </Button>
        </div>
      </div>

      <p role="alert" className="mt-2 min-h-5 text-center text-sm text-red-400">
        {error}
      </p>
      <p aria-live="polite" className="sr-only">
        {notice && !notice.error ? notice.text : ''}
      </p>
    </form>
  )
}

function IconAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} className="text-muted-foreground">
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function EmptyState({
  dragging,
  reading,
  onFiles,
  onFolder,
}: {
  dragging: boolean
  reading: boolean
  onFiles: () => void
  onFolder: () => void
}) {
  const { t } = useT()
  return (
    <div className="flex w-full flex-col items-center justify-center gap-3 px-6 py-8 text-center">
      <span
        className={cn(
          'flex size-12 items-center justify-center rounded-xl border bg-white/[0.04] transition-all',
          dragging ? 'scale-110 border-teal-300/50 text-teal-300' : 'border-white/10 text-foreground',
        )}
      >
        {reading ? <Spinner className="size-5 text-teal-300" /> : <FileUpIcon className="size-5" />}
      </span>
      <span className="text-base font-medium text-foreground" aria-live="polite">
        {dragging ? t('Release to drop it') : reading ? t('Reading the folder…') : t('Drop papers or their folders here')}
      </span>
      <span className="text-sm text-pretty text-muted-foreground">
        {t('or')} <TextButton onClick={onFolder}>{t('choose a folder')}</TextButton>
        {' · '}
        <TextButton onClick={onFiles}>{t('pick files')}</TextButton>
      </span>
      <span className="text-xs text-pretty text-muted-foreground/80">
        {t('Papers as PDF or Markdown, with their data (CSV, XLSX) and R or Python code')}
      </span>
    </div>
  )
}

function TextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-sm text-foreground underline decoration-white/30 underline-offset-4 transition-colors outline-none hover:decoration-teal-300 focus-visible:ring-2 focus-visible:ring-teal-300/50"
    >
      {children}
    </button>
  )
}

type CollectionPanelProps = {
  collection: Collection
  problems: Record<string, string>
  collapsed: Set<string>
  onToggle: (id: string) => void
  onAddPaper: () => void
  onClear: () => void
  onActivate: (id: string) => void
  onRemovePaper: (id: string) => void
  onRename: (id: string, name: string) => void
  onCommitName: (id: string) => void
  onRemoveFile: (id: string, path: string) => void
  onSetMain: (id: string, path: string) => void
}

function CollectionPanel({ collection, problems, collapsed, onToggle, onAddPaper, onClear, ...handlers }: CollectionPanelProps) {
  const { t, tp } = useT()
  const files = collection.groups.reduce((n, g) => n + g.files.filter((f) => f.kind !== 'ignored').length, 0)
  const multiple = collection.groups.length > 1

  return (
    <div className="flex w-full min-w-0 flex-col">
      <div className="flex items-center gap-2 px-3 py-2 sm:px-4">
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{tp(collection.groups.length, 'paper', 'papers')}</span> ·{' '}
          {t('{files} to upload', { files: tp(files, 'file', 'files') })}
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={onAddPaper} className="shrink-0 text-muted-foreground">
          <PlusIcon />
          {t('Add paper')}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClear} className="shrink-0 text-muted-foreground">
          <XIcon />
          <span className="sm:hidden" aria-hidden>
            {t('Clear')}
          </span>
          <span className="sr-only sm:not-sr-only">{t('Clear all')}</span>
        </Button>
      </div>

      <ul
        aria-label={t('Papers')}
        className="max-h-[min(18rem,32dvh)] space-y-1.5 overflow-y-auto border-t border-white/[0.06] p-1.5 [scrollbar-width:thin]"
      >
        {collection.groups.map((group) => (
          <PaperCard
            key={group.id}
            group={group}
            active={group.id === collection.activeId}
            showActive={multiple}
            problem={problems[group.id]}
            expanded={!collapsed.has(group.id)}
            onToggle={() => onToggle(group.id)}
            {...handlers}
          />
        ))}
        {collection.outside.length > 0 && <OutsideFiles files={collection.outside} />}
      </ul>
    </div>
  )
}

function OutsideFiles({ files }: { files: SelectedFile[] }) {
  const { t, tp, lang } = useT()
  return (
    <li>
      <details className="group rounded-lg border border-white/[0.06] px-3 py-1.5 text-xs text-muted-foreground">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50">
          <ChevronRightIcon className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
          {t('{files} outside the paper folders — not uploaded', { files: tp(files.length, 'file', 'files') })}
        </summary>
        <ul className="mt-1 space-y-0.5 pl-5.5 opacity-70">
          {files.map((f) => (
            <li key={f.path} className="truncate" title={`${f.path} — ${reasonText(f.reason, lang)}`}>
              {f.path} <span className="opacity-70">· {reasonText(f.reason, lang)}</span>
            </li>
          ))}
        </ul>
      </details>
    </li>
  )
}

type PaperCardProps = {
  group: PaperGroup
  active: boolean
  showActive: boolean
  problem: string | undefined
  expanded: boolean
  onToggle: () => void
  onActivate: (id: string) => void
  onRemovePaper: (id: string) => void
  onRename: (id: string, name: string) => void
  onCommitName: (id: string) => void
  onRemoveFile: (id: string, path: string) => void
  onSetMain: (id: string, path: string) => void
}

function PaperCard({
  group,
  active,
  showActive,
  problem,
  expanded,
  onToggle,
  onActivate,
  onRemovePaper,
  onRename,
  onCommitName,
  onRemoveFile,
  onSetMain,
}: PaperCardProps) {
  const { t, tp } = useT()
  const summary = summarize(group.files)
  // The main paper can be chosen among the PDFs and Markdown files (CONTRACT v2.4).
  const choosable = group.files.filter(isPaperCandidate).length > 1 || !group.paperFile
  const markdownPaper = paperFormatOf(group.paperFile) === 'markdown'
  const listId = `paper-files-${group.id}`
  const counts = [
    summary.pdf > 0 && tp(summary.pdf, 'PDF', 'PDFs'),
    summary.markdown > 0 && tp(summary.markdown, 'Markdown file', 'Markdown files'),
    summary.data > 0 && tp(summary.data, 'data file', 'data files'),
    summary['r-script'] > 0 && tp(summary['r-script'], 'R script', 'R scripts'),
    summary['python-script'] > 0 && tp(summary['python-script'], 'Python script', 'Python scripts'),
    summary['other-data'] > 0 && t('{count} other', { count: summary['other-data'] }),
    summary.ignored > 0 && t('{count} ignored', { count: summary.ignored }),
  ].filter(Boolean)
  const HeaderIcon = group.folder ? FolderIcon : FileTextIcon

  return (
    <li
      data-paper-id={group.id}
      className={cn(
        'rounded-lg border transition-colors',
        active && showActive ? 'border-teal-300/35 bg-teal-300/[0.03]' : 'border-white/[0.08] bg-white/[0.015]',
      )}
    >
      <div className="flex items-center gap-1.5 py-1.5 pr-1.5 pl-1">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          aria-controls={listId}
          aria-label={t(expanded ? 'Collapse {name}' : 'Expand {name}', { name: group.name || t('paper') })}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-white/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
        >
          <ChevronRightIcon className={cn('size-4 transition-transform', expanded && 'rotate-90')} />
        </button>
        <HeaderIcon className="size-4 shrink-0 text-teal-300" aria-hidden />
        <div className="min-w-0 flex-1">
          <input
            value={group.name}
            onChange={(e) => onRename(group.id, e.target.value)}
            onBlur={() => onCommitName(group.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                e.currentTarget.blur()
              }
            }}
            onFocus={() => onActivate(group.id)}
            aria-label={t('Paper ID')}
            title={t('Paper ID — click to rename')}
            spellCheck={false}
            className="w-full min-w-0 truncate rounded-sm bg-transparent px-1 text-sm font-medium text-foreground outline-none hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-teal-300/50"
          />
          <p className="truncate px-1 text-[11px] text-muted-foreground">{counts.length > 0 ? counts.join(' · ') : t('No files yet')}</p>
        </div>
        {markdownPaper && <MarkdownBadge />}
        {problem && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={0} className="shrink-0 rounded-sm text-red-400 outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50" aria-label={problem}>
                <AlertCircleIcon className="size-4" />
              </span>
            </TooltipTrigger>
            <TooltipContent>{problem}</TooltipContent>
          </Tooltip>
        )}
        {showActive && (
          <label
            className={cn(
              'shrink-0 cursor-pointer rounded-full border px-2 py-0.5 text-[11px] whitespace-nowrap transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal-300/50',
              active ? 'border-teal-300/50 bg-teal-300/10 text-teal-200' : 'border-white/10 text-muted-foreground hover:border-white/20 hover:text-foreground',
            )}
            title={t('New loose files are added to this paper')}
          >
            <input type="radio" name="active-paper" checked={active} onChange={() => onActivate(group.id)} className="sr-only" />
            {active ? t('Adding here') : t('Add here')}
            <span className="sr-only">: {group.name}</span>
          </label>
        )}
        <button
          type="button"
          onClick={() => onRemovePaper(group.id)}
          aria-label={t('Remove paper {name}', { name: group.name })}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors outline-none hover:bg-white/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
        >
          <Trash2Icon className="size-3.5" />
        </button>
      </div>

      {expanded && (
        <ul id={listId} aria-label={t('Files of {name}', { name: group.name })} className="border-t border-white/[0.06] py-1">
          {group.files.length === 0 ? (
            <li className="px-3 py-1.5 text-xs text-muted-foreground">{t('Drop files here, or use the paperclip below.')}</li>
          ) : (
            group.files.map((f) => (
              <FileRow
                key={f.path}
                file={f}
                groupId={group.id}
                isMain={f.path === group.paperFile}
                choosable={choosable}
                onRemove={() => onRemoveFile(group.id, f.path)}
                onSetMain={() => onSetMain(group.id, f.path)}
              />
            ))
          )}
        </ul>
      )}
    </li>
  )
}

function FileRow({
  file,
  groupId,
  isMain,
  choosable,
  onRemove,
  onSetMain,
}: {
  file: SelectedFile
  groupId: string
  isMain: boolean
  choosable: boolean
  onRemove: () => void
  onSetMain: () => void
}) {
  const { t, lang } = useT()
  const Icon = KIND_ICONS[file.kind]
  const name = baseName(file.path)
  const dir = file.path.slice(0, file.path.length - name.length)
  const ignored = file.kind === 'ignored'

  return (
    <li className={cn('group flex items-center gap-2 py-0.5 pr-1.5 pl-3 text-[13px]', ignored && 'opacity-50')}>
      <Icon className={cn('size-3.5 shrink-0', KIND_COLORS[file.kind])} aria-hidden />
      <span className="min-w-0 flex-1 truncate" title={file.path}>
        {dir && <span className="text-muted-foreground">{dir}</span>}
        <span className={ignored ? 'text-muted-foreground line-through decoration-white/30' : 'text-foreground'}>{name}</span>
      </span>

      {file.updated && (
        <span className="shrink-0 rounded-full border border-sky-300/30 px-1.5 py-px text-[10px] text-sky-200/90" title={t('Replaced the file with the same path')}>
          {t('updated')}
        </span>
      )}
      {isMain && file.kind === 'markdown' && <MarkdownBadge />}
      {isPaperCandidate(file) &&
        (choosable ? (
          <label
            className={cn(
              'shrink-0 cursor-pointer rounded-full border px-2 py-0.5 text-[11px] transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal-300/50',
              isMain ? 'border-teal-300/50 bg-teal-300/10 text-teal-200' : 'border-white/10 text-muted-foreground hover:border-white/20 hover:text-foreground',
            )}
            title={isMain ? t('The main paper') : t('Use as the main paper')}
          >
            <input type="radio" name={`main-paper-${groupId}`} checked={isMain} onChange={onSetMain} className="sr-only" />
            {isMain ? t('Main paper') : file.kind === 'pdf' ? t('Supplementary') : t('Context')}
            <span className="sr-only">: {file.path}</span>
          </label>
        ) : isMain ? (
          <span className="shrink-0 rounded-full border border-teal-300/30 px-2 py-0.5 text-[11px] text-teal-200/90">{t('Main paper')}</span>
        ) : null)}
      {file.kind === 'other-data' && (
        <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">{t(KIND_LABELS[file.kind])}</span>
      )}
      {ignored && (
        <span className="shrink-0 text-[11px] text-muted-foreground" title={reasonText(file.reason, lang)}>
          {t('ignored')}
        </span>
      )}

      <span className="hidden w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums sm:block">{formatBytes(file.file.size)}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={t('Remove {path}', { path: file.path })}
        className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors outline-none hover:bg-white/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
      >
        <XIcon className="size-3.5" />
      </button>
    </li>
  )
}

function MarkdownBadge() {
  const { t } = useT()
  return (
    <span
      className="shrink-0 rounded-md border border-amber-200/30 bg-amber-200/[0.07] px-1.5 py-px font-mono text-[10px] font-medium tracking-wide text-amber-100"
      title={t('The main paper is a Markdown file')}
    >
      MD<span className="sr-only"> — {t('Markdown paper')}</span>
    </span>
  )
}
