// Types mirror the backend contract (CONTRACT.md at the repo root and
// backend/src/services/checks/types.ts). Keep them in sync by hand.

import type { ReviewSubmission } from '@/lib/submission'

export const API_URL = import.meta.env.VITE_API_URL ?? '/api'

// --- Claims extraction ---

export type ClaimType = 'result' | 'comparison' | 'conclusion' | 'method' | 'hypothesis' | 'background'

export type References = {
  figures: string[]
  tables: string[]
  equations: string[]
  supplementary: string[]
  citations: string[]
  other: string[]
}

export type Claim = {
  id: string
  paperId: string
  page: number
  section: string | null
  location: string
  type: ClaimType
  importance: 'main' | 'secondary'
  statement: string
  quote: string
  quoteMatch: 'exact' | 'approximate' | 'not_found'
  references: References
  /** Ids of the bibliography entries this claim cites. */
  citedReferences: string[]
}

export type DiscardedClaim = { page: number; statement: string; quote: string; reason: string }

export type PageReport = {
  page: number
  status: 'analyzed' | 'skipped' | 'failed' | 'bibliography'
  reason?: string
  claims: number
  durationMs?: number
  bibliographyEntries?: number
}

export type FileKind = 'paper' | 'supplementary-pdf' | 'csv' | 'xlsx' | 'r-script' | 'markdown' | 'data-other'

export type SubmissionFile = {
  /** Relative path inside the paper's folder, '/' separators. */
  path: string
  kind: FileKind
  sizeBytes: number
  csv?: { delimiter: string; columns: string[]; rowCount: number }
  xlsx?: { sheets: { name: string; columns: string[]; rowCount: number }[] }
  r?: { lines: number; libraries: string[]; dataFiles: { path: string; line: number; found: boolean }[] }
  markdown?: { lines: number; headings: string[] }
}

export type Submission = {
  id: string
  /** Path of the main PDF. */
  paperFile: string
  files: SubmissionFile[]
  ignored: { path: string; reason: string }[]
}

export type BibliographyEntry = {
  /** e.g. "P001-R012" */
  id: string
  /** How the paper cites it: "[12]" or "Vaswani et al., 2017". */
  key: string
  number: number | null
  /** Page where the entry starts. */
  page: number
  /** Exact entry text. */
  raw: string
  authors: string[]
  title: string | null
  year: number | null
  venue: string | null
  doi: string | null
  url: string | null
  arxivId: string | null
  /** Ids of the claims citing it. */
  citedBy: string[]
}

export type ClaimsReport = {
  paperId: string
  fileName: string
  title: string | null
  totalPages: number
  llm: { provider: string; model: string; baseUrl: string }
  durationMs: number
  claims: Claim[]
  discardedClaims: DiscardedClaim[]
  pages: PageReport[]
  warnings: string[]
  submission: Submission
  bibliography: BibliographyEntry[]
}

// --- Checks (backend/src/services/checks/types.ts) ---

export type CheckKind = 'internal' | 'references' | 'data' | 'web'

export type Verdict = 'supported' | 'partially_supported' | 'unsupported' | 'contradicted' | 'unverifiable'

export type Severity = 'info' | 'minor' | 'major' | 'critical'

/** Where the evidence is. Every finding has at least one. `quote` is verbatim from that source. */
export type SourceLocation =
  | { type: 'paper'; page: number; section?: string | null; figure?: string; table?: string; quote?: string }
  | { type: 'supplement'; path: string; page: number; quote?: string }
  | { type: 'reference'; entryId: string; key: string; url?: string | null; title?: string | null; quote?: string }
  | { type: 'file'; path: string; line?: number; sheet?: string; column?: string; quote?: string }
  | { type: 'web'; url: string; title?: string; quote?: string }

export type Finding = {
  /** `${paperId}-F001` */
  id: string
  check: CheckKind
  /** Affected claims ([] for a finding about the paper as a whole). */
  claimIds: string[]
  verdict: Verdict
  severity: Severity
  title: string
  detail: string
  sources: SourceLocation[]
}

export type InternalArtifacts = {
  support: { claimId: string; status: 'supported' | 'weak' | 'none'; sources: SourceLocation[] }[]
  comparedPairs: number
}

export type ReferenceLookup = {
  entryId: string
  status: 'found' | 'mismatch' | 'not_found' | 'skipped' | 'error'
  source: 'crossref' | 'arxiv' | 'openalex' | 'semantic_scholar' | null
  matched: {
    title: string | null
    year: number | null
    authors: string[]
    venue: string | null
    doi: string | null
    url: string | null
    abstract: string | null
  } | null
  /** e.g. "year 2016 vs 2017" */
  mismatches: string[]
  attributions: { claimId: string; verdict: Verdict; explanation: string }[]
}

export type ReferencesArtifacts = { lookups: ReferenceLookup[] }

export type RRun = {
  script: string
  status: 'ok' | 'error' | 'timeout' | 'skipped'
  exitCode: number | null
  durationMs: number
  /** Trimmed output (last ~20k characters). */
  stdout: string
  stderr: string
  /** Files created or modified by the script (relative to the paper's folder). */
  outputs: string[]
  installedPackages: string[]
  missingPackages: string[]
  reason?: string
  /** Full log (stdout + stderr), relative to the paper folder. */
  logPath?: string
  /** Line of the full log where `stdout` starts (file+line sources point at the full log). */
  stdoutStartLine?: number
}

export type ColumnStats = {
  name: string
  type: 'numeric' | 'text'
  count: number
  missing: number
  mean?: number
  sd?: number
  min?: number
  max?: number
  median?: number
  levels?: { value: string; count: number; percent: number }[]
}

export type DatasetStats = { path: string; sheet?: string; rowCount: number; columns: ColumnStats[] }

export type NumberMatch = {
  claimId: string
  /** The number as written in the claim. */
  value: string
  source: SourceLocation
}

export type DataArtifacts = {
  rAvailable: boolean
  rVersion: string | null
  runs: RRun[]
  datasets: DatasetStats[]
  matches: NumberMatch[]
}

export type WebArtifacts = {
  provider: string
  queries: { claimId: string; query: string; results: { title: string; url: string; snippet: string }[] }[]
}

export type CheckArtifacts = {
  internal: InternalArtifacts
  references: ReferencesArtifacts
  data: DataArtifacts
  web: WebArtifacts
}

// --- Dossier and collection summary (CONTRACT §3) ---

export type ClaimAssessment = {
  claimId: string
  verdict: Verdict
  confidence: 'low' | 'medium' | 'high'
  findingIds: string[]
  summary: string
}

export type CheckSummary = {
  status: 'completed' | 'skipped' | 'failed'
  reason?: string
  durationMs: number
  findings: number
  artifacts?: unknown
}

export type PaperDossier = {
  reviewId: string
  paperId: string
  title: string | null
  generatedAt: string
  claimsReport: ClaimsReport
  findings: Finding[]
  assessments: ClaimAssessment[]
  checks: Record<CheckKind, CheckSummary>
  counts: Record<Verdict, number>
  overview: string
}

export type PaperStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export type CollectionSummary = {
  generatedAt: string
  papers: {
    paperId: string
    title: string | null
    status: PaperStatus
    counts: Record<Verdict, number> | null
    topIssues: string[]
  }[]
  totals: Record<Verdict, number>
  highlights: string[]
  markdown: string
}

// --- Review jobs (CONTRACT §1) ---

export type ReviewStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export type StageName = 'extract' | 'internal' | 'references' | 'data' | 'web' | 'dossier'

export type StageState = {
  status: 'pending' | 'running' | 'completed' | 'skipped' | 'failed'
  message?: string
  done?: number
  total?: number
  startedAt?: string
  finishedAt?: string
}

export type PaperState = {
  paperId: string
  title: string | null
  paperFile: string
  status: PaperStatus
  stages: Record<StageName, StageState>
  extraction: {
    totalPages: number
    pagesToAnalyze: number
    pagesAnalyzed: number
    currentPage: number | null
    claims: number
    bibliography: number
  } | null
  /** Last 3, for the live preview. */
  latestClaims: { id: string; page: number; statement: string }[]
  submission: Submission | null
  counts: Record<Verdict, number> | null
  error?: string
}

export type ReviewState = {
  id: string
  createdAt: string
  updatedAt: string
  status: ReviewStatus
  papers: PaperState[]
  summary: CollectionSummary | null
  error?: string
}

export type ReviewListItem = Pick<ReviewState, 'id' | 'createdAt' | 'updatedAt' | 'status'> & {
  papers: { paperId: string; title: string | null; status: PaperStatus }[]
}

export type ReviewEvent = { type: 'state'; review: ReviewState } | { type: 'end'; review: ReviewState }

export const STAGES: StageName[] = ['extract', 'internal', 'references', 'data', 'web', 'dossier']

export const CHECK_KINDS: CheckKind[] = ['internal', 'references', 'data', 'web']

export const VERDICTS: Verdict[] = ['supported', 'partially_supported', 'unsupported', 'contradicted', 'unverifiable']

export const SEVERITIES: Severity[] = ['critical', 'major', 'minor', 'info']

export const isFinalStatus = (status: ReviewStatus) => status !== 'queued' && status !== 'running'

// --- URLs ---

const seg = encodeURIComponent

export const reviewUrl = (reviewId: string) => `${API_URL}/reviews/${seg(reviewId)}`
export const paperUrl = (reviewId: string, paperId: string) => `${reviewUrl(reviewId)}/papers/${seg(paperId)}`
export const summaryMdUrl = (reviewId: string) => `${reviewUrl(reviewId)}/summary.md`
export const dossierMdUrl = (reviewId: string, paperId: string) => `${paperUrl(reviewId, paperId)}/dossier.md`

/** Raw uploaded file, with an optional `#page=N` for PDFs. */
export function fileUrl(reviewId: string, paperId: string, path: string, page?: number): string {
  const encoded = path.split('/').filter(Boolean).map(seg).join('/')
  return `${paperUrl(reviewId, paperId)}/files/${encoded}${page ? `#page=${page}` : ''}`
}

/** Only http(s) URLs are ever rendered as links. */
export function safeHttpUrl(url: string | null | undefined): string | null {
  if (!url) return null
  const trimmed = url.trim()
  if (!/^https?:\/\//i.test(trimmed)) return null
  try {
    return new URL(trimmed).href
  } catch {
    return null
  }
}

// --- Requests ---

export class ApiError extends Error {
  status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string }
    if (body.error) return body.error
  } catch {
    // Not JSON (e.g. the dev proxy could not reach the backend).
  }
  if (res.status === 502 || res.status === 503 || res.status === 504)
    return 'Could not reach the review server. Is the backend running?'
  return `The server responded with ${res.status} ${res.statusText}`
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch (error) {
    if (init?.signal?.aborted) throw error
    throw new ApiError('Could not reach the review server. Is the backend running?', 0)
  }
  if (!res.ok) throw new ApiError(await readError(res), res.status)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** Uploads a collection of papers. The review runs in the background on the server. */
export async function createReview(submission: ReviewSubmission, signal?: AbortSignal): Promise<{ reviewId: string; review: ReviewState }> {
  const form = new FormData()
  // The multipart filename is just the base name; the manifest's paths are the source of truth.
  for (const { file, name } of submission.files) form.append('files', file, name)
  form.append('manifest', JSON.stringify(submission.manifest))
  return request(`${API_URL}/reviews`, { method: 'POST', body: form, signal })
}

export const listReviews = (signal?: AbortSignal) => request<{ reviews: ReviewListItem[] }>(`${API_URL}/reviews`, { signal })

export const cancelReview = (reviewId: string) => request<void>(reviewUrl(reviewId), { method: 'DELETE' })

export const getDossier = (reviewId: string, paperId: string, signal?: AbortSignal) =>
  request<PaperDossier>(paperUrl(reviewId, paperId), { signal })

/**
 * Reads the review's NDJSON event stream until the server closes it.
 * Resolves with true if an `end` event arrived, false if the stream dropped before that
 * (including a stream silent for longer than `idleTimeoutMs`: a half-open connection
 * behind a proxy never closes by itself, and reconnecting is cheap — the server sends
 * the current state first).
 */
export async function readReviewEvents(
  reviewId: string,
  { signal, onEvent, idleTimeoutMs = 45_000 }: { signal: AbortSignal; onEvent: (event: ReviewEvent) => void; idleTimeoutMs?: number },
): Promise<boolean> {
  const attempt = new AbortController()
  const forward = () => attempt.abort()
  signal.addEventListener('abort', forward)
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const touch = () => {
    clearTimeout(idleTimer)
    idleTimer = setTimeout(() => attempt.abort(), idleTimeoutMs)
  }

  try {
    let res: Response
    try {
      touch()
      res = await fetch(`${reviewUrl(reviewId)}/events`, { signal: attempt.signal, headers: { accept: 'application/x-ndjson' } })
    } catch (error) {
      if (signal.aborted) throw error
      return false
    }
    if (!res.ok || !res.body) {
      // 404 and other client errors are final; 5xx (e.g. backend restarting) are retried.
      if (res.status >= 400 && res.status < 500) throw new ApiError(await readError(res), res.status)
      return false
    }

    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader()
    let buffer = ''
    let ended = false
    const handleLine = (line: string) => {
      if (!line.trim()) return
      let event: ReviewEvent
      try {
        event = JSON.parse(line) as ReviewEvent
      } catch {
        return
      }
      if (event.type === 'end') ended = true
      onEvent(event)
    }

    try {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        touch()
        buffer += value
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? ''
        lines.forEach(handleLine)
      }
      handleLine(buffer)
    } catch (error) {
      if (signal.aborted) throw error
    }
    return ended
  } finally {
    clearTimeout(idleTimer)
    signal.removeEventListener('abort', forward)
  }
}
