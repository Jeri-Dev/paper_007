import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import {
  AlertCircleIcon,
  ArrowRightIcon,
  ChevronRightIcon,
  FileCodeIcon,
  FileIcon,
  FileSpreadsheetIcon,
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
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useFileDrag } from '@/hooks/use-file-drag'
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
  KIND_LABELS,
  MAX_TOTAL_SIZE,
  plural,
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
  data: FileSpreadsheetIcon,
  'r-script': FileCodeIcon,
  context: NotebookTextIcon,
  'other-data': DatabaseIcon,
  ignored: FileIcon,
}

const KIND_COLORS: Record<LocalKind, string> = {
  pdf: 'text-teal-300',
  data: 'text-sky-300',
  'r-script': 'text-violet-300',
  context: 'text-amber-200',
  'other-data': 'text-sky-200/70',
  ignored: 'text-muted-foreground',
}

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false

type PaperDropzoneProps = {
  /** Uploads the collection; rejects with a user-facing message on failure. */
  onSubmit: (submission: ReviewSubmission) => Promise<void>
}

export function PaperDropzone({ onSubmit }: PaperDropzoneProps) {
  const [collection, setCollection] = useState<Collection>(emptyCollection)
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [reading, setReading] = useState(false)
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const isDragging = useFileDrag()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  // Every change goes through `apply`/`update`, which keep this in sync, so several additions
  // in a row (one drop) always build on the latest collection.
  const collectionRef = useRef(collection)

  /** Adds to the current selection (never replaces it). */
  const apply = useCallback((additions: Addition[], targetId?: string | null) => {
    if (additions.length === 0) {
      setNotice({ text: 'No files found there.', error: true })
      return
    }
    const before = collectionRef.current
    let next = before
    const messages: string[] = []
    for (const addition of additions) {
      const result = addToCollection(next, addition, targetId)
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
        .catch(() => id === dropId && setNotice({ text: 'Could not read the dropped files.', error: true }))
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

  const validation = validateCollection(collection)
  const submission = buildSubmission(collection)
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
      setNotice({ text: error instanceof Error ? error.message : 'Could not start the review.', error: true })
    } finally {
      setSubmitting(false)
    }
  }

  const error = notice?.error ? notice.text : collection.groups.length > 0 ? validation.error : null

  return (
    <form
      className="w-full"
      aria-label="Papers to review"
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
                  setNotice({ text: 'New paper added — drop or pick its files.', error: false })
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
                    {reading ? 'Reading the files…' : `Drop to add — files go to ${active ? active.name || 'the active paper' : 'a new paper'}`}
                  </span>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center gap-1 px-3 pb-3">
          <IconAction label={active ? `Add files to ${active.name || 'the active paper'}` : 'Choose files'} onClick={openFiles}>
            <PaperclipIcon />
          </IconAction>
          <IconAction label="Add a folder (one paper, or a folder of papers)" onClick={openFolder}>
            <FolderUpIcon />
          </IconAction>
          <span className="ml-1 min-w-0 truncate text-xs text-muted-foreground">
            {paperCount > 0 ? (
              <span className={cn('tabular-nums', bytes > MAX_TOTAL_SIZE && 'text-red-400')}>
                {formatBytes(bytes)} of {formatBytes(MAX_TOTAL_SIZE)}
              </span>
            ) : (
              <>
                <span className="sm:hidden">PDF, data, R · up to 200 MB</span>
                <span className="hidden sm:inline">Folders or files · PDF, CSV, XLSX, R, Markdown · up to 200 MB</span>
              </>
            )}
          </span>
          <Button type="submit" size="sm" disabled={!submission || reading || submitting} className="ml-auto h-8 shrink-0 rounded-lg px-3">
            {submitting ? <Spinner className="size-4" /> : null}
            {paperCount > 1 ? `Review ${paperCount} papers` : 'Review paper'}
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
        {dragging ? 'Release to drop it' : reading ? 'Reading the folder…' : 'Drop papers or their folders here'}
      </span>
      <span className="text-sm text-pretty text-muted-foreground">
        or <TextButton onClick={onFolder}>choose a folder</TextButton>
        {' · '}
        <TextButton onClick={onFiles}>pick files</TextButton>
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
  const files = collection.groups.reduce((n, g) => n + g.files.filter((f) => f.kind !== 'ignored').length, 0)
  const multiple = collection.groups.length > 1

  return (
    <div className="flex w-full min-w-0 flex-col">
      <div className="flex items-center gap-2 px-3 py-2 sm:px-4">
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{plural(collection.groups.length, 'paper')}</span> · {plural(files, 'file')} to upload
        </p>
        <Button type="button" variant="ghost" size="sm" onClick={onAddPaper} className="shrink-0 text-muted-foreground">
          <PlusIcon />
          Add paper
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onClear} className="shrink-0 text-muted-foreground">
          <XIcon />
          Clear<span className="sr-only sm:not-sr-only"> all</span>
        </Button>
      </div>

      <ul
        aria-label="Papers"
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
  return (
    <li>
      <details className="group rounded-lg border border-white/[0.06] px-3 py-1.5 text-xs text-muted-foreground">
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-teal-300/50">
          <ChevronRightIcon className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
          {plural(files.length, 'file')} outside the paper folders — not uploaded
        </summary>
        <ul className="mt-1 space-y-0.5 pl-5.5 opacity-70">
          {files.map((f) => (
            <li key={f.path} className="truncate" title={`${f.path} — ${f.reason}`}>
              {f.path} <span className="opacity-70">· {f.reason}</span>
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
  const summary = summarize(group.files)
  const multiplePdfs = summary.pdf > 1
  const listId = `paper-files-${group.id}`
  const counts = [
    summary.pdf > 0 && plural(summary.pdf, 'PDF'),
    summary.data > 0 && plural(summary.data, 'data file'),
    summary['r-script'] > 0 && plural(summary['r-script'], 'R script'),
    summary.context > 0 && `${summary.context} context`,
    summary['other-data'] > 0 && `${summary['other-data']} other`,
    summary.ignored > 0 && `${summary.ignored} ignored`,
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
          aria-label={`${expanded ? 'Collapse' : 'Expand'} ${group.name || 'paper'}`}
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
            aria-label="Paper ID"
            title="Paper ID — click to rename"
            spellCheck={false}
            className="w-full min-w-0 truncate rounded-sm bg-transparent px-1 text-sm font-medium text-foreground outline-none hover:bg-white/[0.04] focus-visible:bg-white/[0.06] focus-visible:ring-2 focus-visible:ring-teal-300/50"
          />
          <p className="truncate px-1 text-[11px] text-muted-foreground">{counts.length > 0 ? counts.join(' · ') : 'No files yet'}</p>
        </div>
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
            title="New loose files are added to this paper"
          >
            <input type="radio" name="active-paper" checked={active} onChange={() => onActivate(group.id)} className="sr-only" />
            {active ? 'Adding here' : 'Add here'}
            <span className="sr-only">: {group.name}</span>
          </label>
        )}
        <button
          type="button"
          onClick={() => onRemovePaper(group.id)}
          aria-label={`Remove paper ${group.name}`}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors outline-none hover:bg-white/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
        >
          <Trash2Icon className="size-3.5" />
        </button>
      </div>

      {expanded && (
        <ul id={listId} aria-label={`Files of ${group.name}`} className="border-t border-white/[0.06] py-1">
          {group.files.length === 0 ? (
            <li className="px-3 py-1.5 text-xs text-muted-foreground">Drop files here, or use the paperclip below.</li>
          ) : (
            group.files.map((f) => (
              <FileRow
                key={f.path}
                file={f}
                groupId={group.id}
                isMain={f.path === group.paperFile}
                choosable={multiplePdfs}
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
        <span className="shrink-0 rounded-full border border-sky-300/30 px-1.5 py-px text-[10px] text-sky-200/90" title="Replaced the file with the same path">
          updated
        </span>
      )}
      {file.kind === 'pdf' &&
        (choosable ? (
          <label
            className={cn(
              'shrink-0 cursor-pointer rounded-full border px-2 py-0.5 text-[11px] transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-teal-300/50',
              isMain ? 'border-teal-300/50 bg-teal-300/10 text-teal-200' : 'border-white/10 text-muted-foreground hover:border-white/20 hover:text-foreground',
            )}
          >
            <input type="radio" name={`main-paper-${groupId}`} checked={isMain} onChange={onSetMain} className="sr-only" />
            {isMain ? 'Main paper' : 'Supplementary'}
            <span className="sr-only">: {file.path}</span>
          </label>
        ) : (
          <span className="shrink-0 rounded-full border border-teal-300/30 px-2 py-0.5 text-[11px] text-teal-200/90">Main paper</span>
        ))}
      {(file.kind === 'context' || file.kind === 'other-data') && (
        <span className="hidden shrink-0 text-[11px] text-muted-foreground sm:inline">{KIND_LABELS[file.kind]}</span>
      )}
      {ignored && (
        <span className="shrink-0 text-[11px] text-muted-foreground" title={file.reason}>
          ignored
        </span>
      )}

      <span className="hidden w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums sm:block">{formatBytes(file.file.size)}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${file.path}`}
        className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/70 transition-colors outline-none hover:bg-white/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-teal-300/50"
      >
        <XIcon className="size-3.5" />
      </button>
    </li>
  )
}
