// Client-side handling of what the user drops or picks: folder traversal, relative paths,
// file classification, grouping into papers (a collection) and validation.
// Everything here except the drop/picker readers is pure, so it is unit-tested.
// The backend re-validates everything.

import type { CheckKind } from '@/lib/api'
import { translate, type Lang } from '@/lib/i18n'

export const MAX_TOTAL_SIZE = 200 * 1024 * 1024

/**
 * - pdf: main paper or supplementary PDF
 * - markdown: the main paper (CONTRACT v2.4) or context (README, notes) read by the reviewer
 * - data: CSV/TSV/XLSX, inspected by the data check
 * - r-script: R / R Markdown, executed by the data check
 * - python-script: Python, executed by the data check (CONTRACT v2.5)
 * - other-data: stored so scripts can read it, not inspected
 */
export type LocalKind = 'pdf' | 'markdown' | 'data' | 'r-script' | 'python-script' | 'other-data' | 'ignored'

export const KIND_LABELS: Record<LocalKind, string> = {
  pdf: 'PDF',
  markdown: 'Markdown',
  data: 'Data',
  'r-script': 'R script',
  'python-script': 'Python script',
  'other-data': 'Other data',
  ignored: 'Ignored',
}

export type SelectedFile = {
  /** Path relative to the paper's folder, '/' separators. */
  path: string
  file: File
  kind: LocalKind
  /** Why the file will not be uploaded (only for `ignored`). */
  reason?: string
  /** Replaced a file with the same path that was already in the paper. */
  updated?: boolean
}

export type PaperGroup = {
  /** Local id (not sent). */
  id: string
  /** Becomes the paperId. Defaults to the folder name or the main PDF's name. */
  name: string
  /** The user typed a name: stop deriving it. */
  nameEdited: boolean
  /** Folder the paper came from; null when built from loose files. */
  folder: string | null
  files: SelectedFile[]
  /** Path of the main paper: a PDF or a Markdown file. */
  paperFile: string | null
  /** The user picked the main paper explicitly: don't re-guess it when files change. */
  mainChosen: boolean
}

export type Collection = {
  groups: PaperGroup[]
  /** Where loose files go: the group last added or selected. */
  activeId: string | null
  /** Files of a multi-paper folder that were outside every paper subfolder (shown, never uploaded). */
  outside: SelectedFile[]
}

/** A raw file with its path relative to the folder that was added (or its base name). */
export type RawEntry = { path: string; file: File }

/** One thing the user added: a folder (paths relative to it) or loose files. */
export type Addition = { type: 'folder'; name: string; entries: RawEntry[] } | { type: 'files'; entries: RawEntry[] }

/** What the API client uploads: the `files` field order plus the manifest (CONTRACT §1). */
export type ReviewSubmission = {
  files: { file: File; name: string }[]
  manifest: {
    papers: { paperId?: string; paperFile?: string; files: { index: number; path: string }[] }[]
    /** Checks to run (CONTRACT v2.3); claim extraction always runs. */
    checks?: CheckKind[]
    /** Maximum main claims per paper (1–15; the backend default when absent). */
    maxClaims?: number
  }
}

const KIND_BY_EXTENSION: Record<string, LocalKind> = {
  pdf: 'pdf',
  csv: 'data',
  tsv: 'data',
  xlsx: 'data',
  r: 'r-script',
  rmd: 'r-script',
  py: 'python-script',
  md: 'markdown',
  markdown: 'markdown',
  rds: 'other-data',
  rdata: 'other-data',
  rda: 'other-data',
  xls: 'other-data',
  json: 'other-data',
  txt: 'other-data',
}

/** For the file pickers. */
export const FILE_ACCEPT = [
  ...Object.keys(KIND_BY_EXTENSION).map((ext) => `.${ext}`),
  'application/pdf',
  'text/csv',
  'text/tab-separated-values',
  'text/markdown',
  'text/x-python',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
].join(',')

export function classifyPath(path: string): { kind: LocalKind; reason?: string } {
  const segments = path.split('/')
  if (segments.includes('__MACOSX')) return { kind: 'ignored', reason: 'macOS metadata' }
  if (segments.some((s) => s.startsWith('.'))) return { kind: 'ignored', reason: 'Hidden file' }
  const name = segments.at(-1) ?? ''
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : ''
  const kind = KIND_BY_EXTENSION[ext]
  if (kind) return { kind }
  return { kind: 'ignored', reason: ext ? `Unsupported file type (.${ext})` : 'File without extension' }
}

/** An ignored file's reason (from `classifyPath` or the collection) in `lang`. */
export function reasonText(reason: string | undefined, lang: Lang): string | undefined {
  if (!reason) return reason
  const unsupported = /^Unsupported file type \((\.[^)]*)\)$/.exec(reason)
  return unsupported ? translate(lang, 'Unsupported file type ({ext})', { ext: unsupported[1] }) : translate(lang, reason)
}

export const baseName = (path: string) => path.split('/').at(-1) ?? path

const stripPaperExtension = (name: string) => name.replace(/\.(pdf|md|markdown)$/i, '')

/** Same rule as the backend's sanitizeId, so the UI shows the id that will be used. */
export const toPaperId = (name: string) =>
  name
    .trim()
    .replace(/[^\w.-]+/g, '_')
    .slice(0, 80)

const SUPPLEMENT_NAME = /supp|supplement|appendix|\bsi\b/i

/** Markdown that describes the submission rather than being the paper (README, notes, changelog…). */
const NOTES_NAME =
  /^((readme|read_me|notes?)(_.*)?|changelog|change_log|changes|history|news|todo|license|licence|contributing|code_of_conduct|authors|citation|install|usage|codebook)$/i

/** README/notes/changelog-like Markdown is never picked as the paper automatically (the user can still choose it). */
export const isNotesMarkdown = (path: string) => NOTES_NAME.test(stripPaperExtension(baseName(path)).replace(/[\s.-]+/g, '_'))

/** Files that can be a paper's main file. */
export const isPaperCandidate = (file: SelectedFile) => file.kind === 'pdf' || file.kind === 'markdown'

/** The main paper's format, from its path. */
export const paperFormatOf = (path: string | null | undefined): 'pdf' | 'markdown' | null =>
  !path ? null : /\.(md|markdown)$/i.test(path) ? 'markdown' : 'pdf'

/**
 * Best guess for the main paper (CONTRACT v2.4):
 * - with PDFs: a PDF that doesn't look supplementary, preferring the shallowest, then the largest;
 * - without PDFs: the largest Markdown file that isn't README/notes/changelog-like.
 */
export function guessMainPaper(files: SelectedFile[]): string | null {
  const pdfs = files.filter((f) => f.kind === 'pdf')
  if (pdfs.length === 0) {
    const markdown = files.filter((f) => f.kind === 'markdown' && !isNotesMarkdown(f.path))
    if (markdown.length === 0) return null
    return markdown.reduce((a, b) => (b.file.size > a.file.size ? b : a)).path
  }
  // Treat _ - . as word boundaries too, so "paper_SI.pdf" counts as supplementary.
  const looksMain = pdfs.filter((f) => !SUPPLEMENT_NAME.test(baseName(f.path).replace(/[_.-]/g, ' ')))
  const pool = looksMain.length > 0 ? looksMain : pdfs
  const depth = (f: SelectedFile) => f.path.split('/').length
  return pool.reduce((a, b) => (depth(b) < depth(a) || (depth(b) === depth(a) && b.file.size > a.file.size) ? b : a)).path
}

const KIND_ORDER: Record<LocalKind, number> = {
  pdf: 0,
  data: 1,
  'r-script': 2,
  'python-script': 3,
  markdown: 4,
  'other-data': 5,
  ignored: 6,
}

const compareFiles = (a: SelectedFile, b: SelectedFile) =>
  KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.path.localeCompare(b.path, undefined, { numeric: true })

/** Files inside hidden folders (.git, .Rproj.user…) are dropped silently rather than listed. */
export const inHiddenFolder = (path: string) =>
  path
    .split('/')
    .slice(0, -1)
    .some((s) => s.startsWith('.'))

const toSelected = ({ path, file }: RawEntry): SelectedFile => ({ path, file, ...classifyPath(path) })

let idCounter = 0
const nextId = () => `paper-${++idCounter}`

export const emptyCollection = (): Collection => ({ groups: [], activeId: null, outside: [] })

function newGroup(folder: string | null = null): PaperGroup {
  return { id: nextId(), name: folder ?? '', nameEdited: false, folder, files: [], paperFile: null, mainChosen: false }
}

/** Name used when the user hasn't typed one. */
function defaultName(group: PaperGroup, index: number): string {
  if (group.folder) return group.folder
  if (group.paperFile) return stripPaperExtension(baseName(group.paperFile))
  return `Paper ${index + 1}`
}

/** Re-derives the main paper and the default name after the files changed. */
function settle(group: PaperGroup, index: number): PaperGroup {
  const chosenStillThere = group.mainChosen && group.files.some((f) => f.path === group.paperFile && isPaperCandidate(f))
  const paperFile = chosenStillThere ? group.paperFile : guessMainPaper(group.files)
  // The main paper first, then by kind and path.
  const files = [...group.files].sort((a, b) => Number(b.path === paperFile) - Number(a.path === paperFile) || compareFiles(a, b))
  const next = { ...group, files, paperFile, mainChosen: chosenStillThere }
  return group.nameEdited ? next : { ...next, name: defaultName(next, index) }
}

const settleAll = (groups: PaperGroup[]) => groups.map(settle)

/** Adds files to a group; a file with the same path replaces the old one and is marked as updated. */
export function mergeFiles(group: PaperGroup, incoming: SelectedFile[]): { group: PaperGroup; added: number; updated: number } {
  const byPath = new Map(group.files.map((f) => [f.path, f]))
  let added = 0
  let updated = 0
  for (const file of incoming) {
    if (byPath.has(file.path)) {
      updated += 1
      byPath.set(file.path, { ...file, updated: true })
    } else {
      added += 1
      byPath.set(file.path, file)
    }
  }
  return { group: { ...group, files: [...byPath.values()] }, added, updated }
}

/** A PDF anywhere, or a Markdown paper (not README/notes-like) directly in the folder. */
function holdsPaper(paths: string[]): boolean {
  return paths.some((path) => {
    const { kind } = classifyPath(path)
    return kind === 'pdf' || (kind === 'markdown' && !path.includes('/') && !isNotesMarkdown(path))
  })
}

/**
 * A folder holds several papers when its root has no paper (PDF or Markdown) but at least two
 * subfolders contain one. Returns one entry list per paper subfolder (paths relative to it)
 * plus the files outside them.
 */
export function splitPapers(entries: RawEntry[]): { papers: { name: string; entries: RawEntry[] }[]; outside: RawEntry[] } | null {
  if (holdsPaper(entries.filter((e) => !e.path.includes('/')).map((e) => e.path))) return null

  const bySubfolder = new Map<string, RawEntry[]>()
  const outside: RawEntry[] = []
  for (const entry of entries) {
    const slash = entry.path.indexOf('/')
    if (slash < 0) outside.push(entry)
    else {
      const folder = entry.path.slice(0, slash)
      bySubfolder.set(folder, [...(bySubfolder.get(folder) ?? []), entry])
    }
  }
  const papers: { name: string; entries: RawEntry[] }[] = []
  for (const [folder, list] of bySubfolder) {
    const relative = list.map((e) => ({ ...e, path: e.path.slice(folder.length + 1) }))
    if (holdsPaper(relative.map((e) => e.path))) papers.push({ name: folder, entries: relative })
    else outside.push(...list)
  }
  if (papers.length < 2) return null
  papers.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  return { papers, outside }
}

export type AddResult = {
  collection: Collection
  /** Short description of what happened (in `lang`), for a polite live region. */
  message: string
}

const isEmpty = (group: PaperGroup | undefined) => !!group && group.files.length === 0

function describe(parts: { added: number; updated: number; target: string }[], papersCreated: number, lang: Lang): string {
  const added = parts.reduce((n, p) => n + p.added, 0)
  const updated = parts.reduce((n, p) => n + p.updated, 0)
  const bits: string[] = []
  if (papersCreated > 1) bits.push(translate(lang, '{count} papers added', { count: papersCreated }))
  else if (added > 0) {
    const target = parts.at(-1)?.target ?? translate(lang, 'the paper')
    bits.push(translate(lang, added === 1 ? '{count} file added to {target}' : '{count} files added to {target}', { count: added, target }))
  }
  if (updated > 0) bits.push(translate(lang, updated === 1 ? '{count} file updated' : '{count} files updated', { count: updated }))
  return bits.join(' · ') || translate(lang, 'Nothing new to add')
}

/** Adds a folder or loose files to the collection, accumulating instead of replacing. `lang` only affects the message. */
export function addToCollection(collection: Collection, addition: Addition, targetId?: string | null, lang: Lang = 'en'): AddResult {
  const entries = addition.entries.filter((e) => !inHiddenFolder(e.path))
  let groups = [...collection.groups]
  let activeId = collection.activeId
  let outside = collection.outside
  const parts: { added: number; updated: number; target: string }[] = []
  let papersCreated = 0

  const indexOf = (id: string | null | undefined) => groups.findIndex((g) => g.id === id)

  /** Merges into an existing group (by index) and settles it. */
  const mergeInto = (index: number, files: SelectedFile[], folder?: string) => {
    let group = groups[index]
    if (folder !== undefined && !group.folder) group = { ...group, folder }
    const merged = mergeFiles(group, files)
    groups[index] = settle(merged.group, index)
    parts.push({ added: merged.added, updated: merged.updated, target: groups[index].name })
    activeId = groups[index].id
  }

  const createGroup = (folder: string | null, files: SelectedFile[]) => {
    groups.push(newGroup(folder))
    papersCreated += 1
    mergeInto(groups.length - 1, files)
  }

  if (addition.type === 'files') {
    const files = entries.map((e) => toSelected({ ...e, path: baseName(e.path) }))
    if (files.length === 0) return { collection, message: translate(lang, 'Nothing new to add') }
    const index = indexOf(targetId ?? activeId)
    if (index >= 0) mergeInto(index, files)
    else createGroup(null, files)
    return { collection: { groups, activeId, outside }, message: describe(parts, papersCreated, lang) }
  }

  if (entries.length === 0) return { collection, message: translate(lang, 'No files found there') }
  const activeIndex = indexOf(targetId ?? activeId)
  const split = splitPapers(entries)

  if (split) {
    // One paper per subfolder; an empty placeholder paper takes the first one.
    split.papers.forEach((paper, i) => {
      const files = paper.entries.map(toSelected)
      if (i === 0 && isEmpty(groups[activeIndex])) {
        groups[activeIndex] = { ...groups[activeIndex], folder: paper.name }
        mergeInto(activeIndex, files)
        papersCreated += 1
      } else createGroup(paper.name, files)
    })
    outside = [
      ...outside,
      ...split.outside.map((e) => {
        const selected = toSelected({ ...e, path: `${addition.name}/${e.path}` })
        return selected.kind === 'ignored' ? selected : { ...selected, kind: 'ignored' as const, reason: 'Not inside a paper folder' }
      }),
    ]
    return { collection: { groups, activeId, outside }, message: describe(parts, papersCreated, lang) }
  }

  if (!holdsPaper(entries.map((e) => e.path)) && activeIndex >= 0) {
    // A folder without a paper holds materials (data/, code/…) of the active paper: keep it as a subfolder.
    mergeInto(
      activeIndex,
      entries.map((e) => toSelected({ ...e, path: `${addition.name}/${e.path}` })),
    )
    return { collection: { groups, activeId, outside }, message: describe(parts, papersCreated, lang) }
  }

  // One paper: fill an empty paper, or the only paper when it was built from loose files.
  const files = entries.map(toSelected)
  const fillIndex = isEmpty(groups[activeIndex])
    ? activeIndex
    : groups.length === 1 && groups[0].folder === null
      ? 0
      : -1
  if (fillIndex >= 0) mergeInto(fillIndex, files, addition.name)
  else createGroup(addition.name, files)
  return { collection: { groups, activeId, outside }, message: describe(parts, papersCreated, lang) }
}

/** "Add paper": a new empty paper that receives the next loose files. Reuses a trailing empty one. */
export function addEmptyPaper(collection: Collection): Collection {
  const last = collection.groups.at(-1)
  if (last && last.files.length === 0) return { ...collection, activeId: last.id }
  const group = settle(newGroup(), collection.groups.length)
  return { ...collection, groups: [...collection.groups, group], activeId: group.id }
}

export function setActivePaper(collection: Collection, groupId: string): Collection {
  return collection.groups.some((g) => g.id === groupId) ? { ...collection, activeId: groupId } : collection
}

export function removeFile(collection: Collection, groupId: string, path: string): Collection {
  const groups = collection.groups.map((g, i) => (g.id === groupId ? settle({ ...g, files: g.files.filter((f) => f.path !== path) }, i) : g))
  return { ...collection, groups }
}

export function removePaper(collection: Collection, groupId: string): Collection {
  const index = collection.groups.findIndex((g) => g.id === groupId)
  if (index < 0) return collection
  const groups = settleAll(collection.groups.filter((g) => g.id !== groupId))
  const activeId =
    collection.activeId === groupId ? (groups[Math.min(index, groups.length - 1)]?.id ?? null) : collection.activeId
  return { ...collection, groups, activeId }
}

export function renamePaper(collection: Collection, groupId: string, name: string): Collection {
  const groups = collection.groups.map((g) => (g.id === groupId ? { ...g, name, nameEdited: true } : g))
  return { ...collection, groups }
}

/** Commits a typed name: sanitized like the backend does; an empty name goes back to the default. */
export function commitPaperName(collection: Collection, groupId: string): Collection {
  const groups = collection.groups.map((g, i) => {
    if (g.id !== groupId) return g
    const id = toPaperId(g.name)
    return id ? { ...g, name: id } : settle({ ...g, nameEdited: false }, i)
  })
  return { ...collection, groups }
}

export function setMainPaper(collection: Collection, groupId: string, path: string): Collection {
  const groups = collection.groups.map((g) => (g.id === groupId ? { ...g, paperFile: path, mainChosen: true } : g))
  return { ...collection, groups }
}

export type SelectionSummary = Record<LocalKind, number> & { uploadBytes: number }

export function summarize(files: SelectedFile[]): SelectionSummary {
  const summary: SelectionSummary = {
    pdf: 0,
    markdown: 0,
    data: 0,
    'r-script': 0,
    'python-script': 0,
    'other-data': 0,
    ignored: 0,
    uploadBytes: 0,
  }
  for (const f of files) {
    summary[f.kind] += 1
    if (f.kind !== 'ignored') summary.uploadBytes += f.file.size
  }
  return summary
}

export const uploadBytes = (collection: Collection) =>
  collection.groups.reduce((n, g) => n + summarize(g.files).uploadBytes, 0)

export function validatePaper(group: PaperGroup, lang: Lang = 'en'): string | null {
  const label = group.name.trim() || translate(lang, 'This paper')
  if (group.files.length === 0) return translate(lang, '{label} is empty — add its PDF or Markdown paper, or remove it.', { label })
  const candidates = group.files.filter(isPaperCandidate)
  if (candidates.length === 0) return translate(lang, '{label} has no paper — add it as a PDF or Markdown file.', { label })
  if (!group.paperFile || !candidates.some((f) => f.path === group.paperFile))
    return translate(lang, 'Choose the main paper of {label} (PDF or Markdown).', { label })
  if (!toPaperId(group.name)) return translate(lang, 'Every paper needs a name.')
  return null
}

export type CollectionValidation = {
  /** Per-paper problems, by group id. */
  papers: Record<string, string>
  /** First problem to show under the dropzone, if any. */
  error: string | null
}

export function validateCollection(collection: Collection, lang: Lang = 'en'): CollectionValidation {
  const papers: Record<string, string> = {}
  for (const g of collection.groups) {
    const problem = validatePaper(g, lang)
    if (problem) papers[g.id] = problem
  }
  const bytes = uploadBytes(collection)
  const sizeError =
    bytes > MAX_TOTAL_SIZE
      ? translate(lang, "That's {size} of files; the limit is {limit}.", { size: formatBytes(bytes), limit: formatBytes(MAX_TOTAL_SIZE) })
      : null
  return { papers, error: sizeError ?? Object.values(papers)[0] ?? null }
}

/** Multipart order + manifest (CONTRACT §1, v2.3). Null while the collection is empty or invalid. */
export function buildSubmission(collection: Collection, checks?: readonly CheckKind[], maxClaims?: number): ReviewSubmission | null {
  if (collection.groups.length === 0 || validateCollection(collection).error) return null
  const files: ReviewSubmission['files'] = []
  const papers = collection.groups.map((group) => {
    const entries = group.files
      .filter((f) => f.kind !== 'ignored')
      .map((f) => {
        files.push({ file: f.file, name: baseName(f.path) })
        return { index: files.length - 1, path: f.path }
      })
    return { paperId: toPaperId(group.name), paperFile: group.paperFile ?? undefined, files: entries }
  })
  return { files, manifest: { papers, ...(checks ? { checks: [...checks] } : {}), ...(maxClaims ? { maxClaims } : {}) } }
}

// --- Reading what the user added (browser APIs) ---

/** Files from an `<input type="file">`, with or without `webkitdirectory`. */
export function additionFromInput(fileList: FileList | File[]): Addition | null {
  const files = Array.from(fileList)
  if (files.length === 0) return null
  const entries = files.map((file) => ({ path: file.webkitRelativePath || file.name, file }))
  const roots = new Set(entries.map((e) => (e.path.includes('/') ? e.path.split('/')[0] : null)))
  const [root] = roots
  if (roots.size === 1 && root) {
    return { type: 'folder', name: root, entries: entries.map((e) => ({ ...e, path: e.path.slice(root.length + 1) })) }
  }
  return { type: 'files', entries: entries.map((e) => ({ ...e, path: baseName(e.path) })) }
}

/**
 * Must be called synchronously inside the `drop` handler: the drag data store is only readable
 * then. Returns a promise that walks dropped directories: one addition per folder, plus one for
 * the loose files.
 */
export function additionsFromDrop(dataTransfer: DataTransfer): Promise<Addition[]> {
  const roots: FileSystemEntry[] = []
  for (const item of Array.from(dataTransfer.items)) {
    if (item.kind !== 'file') continue
    const entry = item.webkitGetAsEntry()
    if (entry) roots.push(entry)
  }
  // No entry API (very old browsers): plain files only.
  if (roots.length === 0) {
    const addition = additionFromInput(Array.from(dataTransfer.files))
    return Promise.resolve(addition ? [addition] : [])
  }

  return (async () => {
    const additions: Addition[] = []
    const loose: RawEntry[] = []
    for (const root of roots) {
      if (isDirectory(root)) {
        if (root.name.startsWith('.')) continue
        const entries = await walkFolder(root)
        additions.push({ type: 'folder', name: root.name, entries })
      } else if (isFile(root)) {
        loose.push(...(await walkEntry(root, '')))
      }
    }
    if (loose.length > 0) additions.push({ type: 'files', entries: loose })
    return additions
  })()
}

async function readChildren(dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = dir.createReader()
  const children: FileSystemEntry[] = []
  // readEntries returns batches (100 at a time in Chromium); call until it returns [].
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (batch.length === 0) break
    children.push(...batch)
  }
  return children
}

/** Walks a dropped folder; paths are relative to it (its own name is not included). */
async function walkFolder(dir: FileSystemDirectoryEntry, prefix = ''): Promise<RawEntry[]> {
  const children = await readChildren(dir)
  return (await Promise.all(children.map((child) => walkEntry(child, prefix)))).flat()
}

async function walkEntry(entry: FileSystemEntry, prefix: string): Promise<RawEntry[]> {
  if (isFile(entry)) {
    const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject))
    return [{ path: prefix + entry.name, file }]
  }
  // Skip hidden folders early so we don't walk a whole .git tree.
  if (isDirectory(entry) && !entry.name.startsWith('.')) return walkFolder(entry, `${prefix}${entry.name}/`)
  return []
}

const isFile = (e: FileSystemEntry): e is FileSystemFileEntry => e.isFile
const isDirectory = (e: FileSystemEntry): e is FileSystemDirectoryEntry => e.isDirectory

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  const mb = bytes / (1024 * 1024)
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
