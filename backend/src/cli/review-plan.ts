// Pure part of the review CLI: turns the file list of a folder into papers + the POST /reviews manifest.
// Mirrors the web upload (frontend/src/lib/submission.ts: splitPapers + guessMainPaper) so a folder
// reviewed from the command line is grouped exactly as if it had been dropped on the dropzone.

import { posix } from 'node:path'
import { classifyPath } from '../lib/inventory.js'
import type { V4CheckKind } from '../services/reviews/types.js'
import { isContextMarkdownName, type Manifest } from '../services/submission.js'

/** A file of the folder: path relative to the folder ('/' separators) and size in bytes. */
export type FolderEntry = { path: string; size: number }

export type PlannedPaper = {
  /** Folder name used as the paper id (the backend sanitizes it). */
  paperId: string
  /** Prefix of the paper's folder inside the reviewed folder ('' = the folder itself). */
  dir: string
  /** Main paper, relative to the paper's folder. */
  paperFile: string
  /** Files to upload, relative to the paper's folder (the main paper first). */
  files: FolderEntry[]
  /** Files of the paper that are not uploaded (unsupported type), relative to the paper's folder. */
  ignored: { path: string; reason: string }[]
}

export type ReviewPlan = {
  mode: 'single' | 'collection'
  papers: PlannedPaper[]
  /** Collection mode: files outside every paper subfolder (not uploaded), relative to the reviewed folder. */
  outside: string[]
}

export class PlanError extends Error {}

/** Directory names never walked or uploaded (besides hidden ones). */
const SKIPPED_DIRS = new Set(['node_modules', '__MACOSX'])

/** Same rule as the upload: names like "paper_SI.pdf" or "supplement.pdf" are supplementary. */
const SUPPLEMENT_NAME = /supp|supplement|appendix|\bsi\b/i

/** Hidden files/folders (.git, .DS_Store…), node_modules and macOS metadata are skipped silently. */
export function isSkippedPath(path: string): boolean {
  return path.split('/').some((segment) => segment.startsWith('.') || SKIPPED_DIRS.has(segment))
}

const kindOf = (path: string) => {
  const kind = classifyPath(path)
  return 'kind' in kind ? kind.kind : null
}

/** A PDF anywhere, or a Markdown paper (not README/notes-like) directly in the folder. */
function holdsPaper(paths: string[]): boolean {
  return paths.some((path) => {
    const kind = kindOf(path)
    return kind === 'pdf' || (kind === 'markdown' && !path.includes('/') && !isContextMarkdownName(path))
  })
}

/**
 * Main paper, as the upload guesses it: with PDFs, a PDF that doesn't look supplementary, the
 * shallowest, then the largest; without PDFs, the largest Markdown that isn't README/notes-like.
 */
export function guessMainPaper(files: FolderEntry[]): string | null {
  const pdfs = files.filter((f) => kindOf(f.path) === 'pdf')
  if (pdfs.length === 0) {
    const markdown = files.filter((f) => kindOf(f.path) === 'markdown' && !isContextMarkdownName(f.path))
    if (markdown.length === 0) return null
    return markdown.reduce((a, b) => (b.size > a.size || (b.size === a.size && b.path < a.path) ? b : a)).path
  }
  const looksMain = pdfs.filter((f) => !SUPPLEMENT_NAME.test(posix.basename(f.path).replace(/[_.-]/g, ' ')))
  const pool = looksMain.length > 0 ? looksMain : pdfs
  const depth = (f: FolderEntry) => f.path.split('/').length
  return pool.reduce((a, b) =>
    depth(b) < depth(a) || (depth(b) === depth(a) && (b.size > a.size || (b.size === a.size && b.path < a.path))) ? b : a,
  ).path
}

function planPaper(paperId: string, dir: string, entries: FolderEntry[]): PlannedPaper {
  const files: FolderEntry[] = []
  const ignored: PlannedPaper['ignored'] = []
  for (const entry of entries) {
    const kind = classifyPath(entry.path)
    if ('ignored' in kind) ignored.push({ path: entry.path, reason: kind.ignored })
    else files.push(entry)
  }
  const paperFile = guessMainPaper(files)
  if (!paperFile) throw new PlanError(`"${dir || paperId}" does not contain a paper (a PDF, or a Markdown file that is not a README/notes)`)
  files.sort((a, b) => Number(b.path === paperFile) - Number(a.path === paperFile) || a.path.localeCompare(b.path, undefined, { numeric: true }))
  return { paperId, dir, paperFile, files, ignored }
}

/**
 * Groups the files of a folder into papers:
 * - the folder holds a paper at its top level (a PDF, or a Markdown that is not README/notes) → ONE
 *   paper with every file of the folder (data/, analysis/… keep their relative paths);
 * - otherwise, every subfolder holding a paper is one paper of a collection (files outside them are
 *   listed in `outside`). With a single such subfolder the whole folder is one paper, like the upload.
 * Hidden files/folders and node_modules are skipped; unsupported file types are listed as ignored.
 */
export function planReview(folderName: string, entries: FolderEntry[]): ReviewPlan {
  const visible = entries.filter((e) => e.path && !isSkippedPath(e.path))
  if (visible.length === 0) throw new PlanError(`"${folderName}" has no files to review`)

  const topLevel = visible.filter((e) => !e.path.includes('/')).map((e) => e.path)
  if (!holdsPaper(topLevel)) {
    const bySubfolder = new Map<string, FolderEntry[]>()
    const outside: string[] = []
    for (const entry of visible) {
      const slash = entry.path.indexOf('/')
      if (slash < 0) {
        outside.push(entry.path)
        continue
      }
      const folder = entry.path.slice(0, slash)
      bySubfolder.set(folder, [...(bySubfolder.get(folder) ?? []), { ...entry, path: entry.path.slice(slash + 1) }])
    }
    const paperFolders = [...bySubfolder.entries()]
      .filter(([, list]) => holdsPaper(list.map((e) => e.path)))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))

    if (paperFolders.length >= 2) {
      for (const [folder, list] of bySubfolder) {
        if (!paperFolders.some(([name]) => name === folder)) outside.push(...list.map((e) => `${folder}/${e.path}`))
      }
      return {
        mode: 'collection',
        papers: paperFolders.map(([folder, list]) => planPaper(folder, folder, list)),
        outside: outside.sort(),
      }
    }
    if (paperFolders.length === 0) {
      throw new PlanError(
        `No paper found in "${folderName}": put the paper (PDF or Markdown) at the top of the folder, or one paper per subfolder for a collection`,
      )
    }
  }
  return { mode: 'single', papers: [planPaper(folderName, '', visible)], outside: [] }
}

/** Upload order (`files` field) + manifest, exactly what the web client sends to POST /reviews. */
export function buildManifest(
  plan: ReviewPlan,
  options: { checks?: V4CheckKind[]; maxClaims?: number } = {},
): { uploads: { source: string; path: string }[]; manifest: Manifest } {
  const uploads: { source: string; path: string }[] = []
  const papers = plan.papers.map((paper) => ({
    paperId: paper.paperId,
    paperFile: paper.paperFile,
    files: paper.files.map((f) => {
      uploads.push({ source: paper.dir ? `${paper.dir}/${f.path}` : f.path, path: f.path })
      return { index: uploads.length - 1, path: f.path }
    }),
  }))
  return {
    uploads,
    manifest: {
      ...(options.checks ? { checks: [...options.checks] } : {}),
      ...(options.maxClaims ? { maxClaims: options.maxClaims } : {}),
      papers,
    },
  }
}
