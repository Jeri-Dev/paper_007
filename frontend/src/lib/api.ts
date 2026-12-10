// Types mirror the backend contract (CONTRACT.md v4 at the repo root,
// backend/src/services/review-dossier/types.ts and checks/types.ts). Keep them in sync by hand.

import { translate, type Lang, type Params } from '@/lib/i18n'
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
  /** Set when the claim was generated from a row of a table in the paper (not by the model). */
  tableRow?: { table: string; labelHeader: string; label: string; cells: { header: string; value: string }[] }
  /** 1-based line in the .md where the quote starts (always set for Markdown papers). */
  line?: number
}

export type FileKind = 'paper' | 'supplementary-pdf' | 'csv' | 'xlsx' | 'r-script' | 'python-script' | 'markdown' | 'data-other'

export type SubmissionFile = {
  /** Relative path inside the paper's folder, '/' separators. */
  path: string
  kind: FileKind
  sizeBytes: number
  csv?: { delimiter: string; columns: string[]; rowCount: number }
  xlsx?: { sheets: { name: string; columns: string[]; rowCount: number }[] }
  r?: { lines: number; libraries: string[]; dataFiles: { path: string; line: number; found: boolean }[] }
  markdown?: { lines: number; headings: string[] }
  python?: { lines: number; imports: string[]; dataFiles: { path: string; line: number; found: boolean }[] }
}

export type Submission = {
  id: string
  /** Path of the main paper (PDF or Markdown). */
  paperFile: string
  files: SubmissionFile[]
  ignored: { path: string; reason: string }[]
}

// --- Checks (backend/src/services/checks/types.ts) ---

/** Selectable checks (CONTRACT v4): the paper verification always runs. */
export type CheckKind = 'references' | 'data'

export type Verdict = 'verified' | 'contradicted' | 'cannot_assess'

/** Where the evidence is. `quote` is verbatim from that source. */
export type SourceLocation =
  | { type: 'paper'; page: number; line?: number; section?: string | null; figure?: string; table?: string; quote?: string }
  | { type: 'supplement'; path: string; page: number; quote?: string }
  | { type: 'reference'; entryId: string; key: string; url?: string | null; title?: string | null; quote?: string }
  | { type: 'file'; path: string; line?: number; sheet?: string; column?: string; quote?: string }
  | { type: 'web'; url: string; title?: string; quote?: string }

// --- Dossier v4 (CONTRACT v4; backend/src/services/review-dossier/types.ts) ---

/** A main claim of the paper (numbered). */
export type MainClaim = Claim & { number: number }

/** Traceable citation: paper ID + exact location. `label` is preformatted ("P001 · p. 5 · § Results · Table 2"). */
export type Citation = {
  paperId: string
  location: SourceLocation & { row?: string; column?: string; table?: string; figure?: string }
  /** Verbatim fragment of the source (validated). */
  quote?: string
  label: string
}

export type EvidenceKind = 'paper' | 'supplement' | 'correction' | 'data' | 'code' | 'reference'

/** Verification of a main claim ("Evidence verification" section). */
export type ClaimVerification = {
  claimId: string
  number: number
  verdict: Verdict
  /** 1–2 sentences explaining the verdict. */
  rationale: string
  citations: Citation[]
  evidenceKinds: EvidenceKind[]
}

/** "Data and code check" section. */
export type DataCodeCheck = {
  provided: { data: string[]; code: string[] }
  verified: { text: string; citations: Citation[] }[]
  failed: { text: string; citations: Citation[] }[]
  notRun: { text: string; reason: string }[]
}

/** "Reporting gaps": documented problems kept separate from missing information. */
export type ReportingGaps = {
  documentedProblems: { text: string; citations: Citation[] }[]
  missingInformation: { text: string; citations?: Citation[] }[]
}

export type Decision = 'accept' | 'minor_revision' | 'major_revision' | 'reject'

export type Confidence = 'low' | 'medium' | 'high'

export type Recommendation = {
  decision: Decision
  confidence: Confidence
  /** 1–3 sentences. */
  rationale: string
  counts: Record<Verdict, number>
  /** cannot_assess / main claims (0–1). */
  cannotAssessShare: number
}

/** Reference cited by the main claims and fetched through its URL/DOI/arXiv id. */
export type ReferenceLookupV4 = {
  entryId: string
  key: string
  url: string | null
  status: 'fetched' | 'failed' | 'no_url'
  claimIds: string[]
  note?: string
}

export type ReviewDossierV4 = {
  version: 4
  reviewId: string
  paperId: string
  title: string | null
  generatedAt: string
  model: { provider: string; model: string }
  /** What the paper claims, ≤ 150 words. */
  summary: string
  mainClaims: MainClaim[]
  verification: ClaimVerification[]
  dataCode: DataCodeCheck
  reportingGaps: ReportingGaps
  questions: string[]
  recommendation: Recommendation
  references: ReferenceLookupV4[]
}

/** A dossier written before v4: only its identity is read; it is shown as legacy. */
export type LegacyDossier = {
  version?: undefined
  reviewId: string
  paperId: string
  title: string | null
  generatedAt: string
  [key: string]: unknown
}

/** What `GET /reviews/:id/papers/:paperId` returns. */
export type PaperDossier = ReviewDossierV4 | LegacyDossier

export type PaperFormat = 'pdf' | 'markdown'

export type PaperStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

export type CollectionSummaryV4 = {
  version: 4
  generatedAt: string
  papers: {
    paperId: string
    title: string | null
    status: PaperStatus
    decision: Decision | null
    confidence: Confidence | null
    counts: Record<Verdict, number> | null
    /** One sentence with the essentials of the dossier. */
    oneLine: string
  }[]
  /** Short paragraph about the collection. */
  overview: string
  markdown: string
}

/** Summary of a review made before v4 (shown as legacy: only its summary.md is offered). */
export type LegacyCollectionSummary = { version?: undefined; generatedAt: string; [key: string]: unknown }

export type CollectionSummary = CollectionSummaryV4 | LegacyCollectionSummary

// --- Review jobs (CONTRACT §1, v4.1) ---

export type ReviewStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'

export type StageName = 'extract' | 'claims' | 'evidence' | 'paper' | 'references' | 'data' | 'dossier'

/** Stages of reviews made before v4 (only shown in their steppers). */
export type LegacyStageName = 'internal' | 'web' | 'audit'

export type AnyStageName = StageName | LegacyStageName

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
  stages: Partial<Record<AnyStageName, StageState>>
  extraction: {
    totalPages: number
    pagesToAnalyze: number
    pagesAnalyzed: number
    currentPage: number | null
    claims: number
    bibliography: number
  } | null
  /** Last 3, for the live preview. `line` is set for Markdown papers. */
  latestClaims: { id: string; page: number; line?: number; statement: string }[]
  submission: Submission | null
  /** Final verdict counts of the main claims once the dossier exists. */
  counts: Record<Verdict, number> | null
  decision: Decision | null
  confidence: Confidence | null
  /** Number of main claims (0 until extracted). */
  mainClaims: number
  paperFormat: PaperFormat
  error?: string
  /** Set by `normalizeReview`: a paper reviewed before v4 (its old results are not shown). */
  legacy?: boolean
}

export type ReviewState = {
  id: string
  createdAt: string
  updatedAt: string
  status: ReviewStatus
  /** Checks selected for this review (the paper verification always runs). */
  checks: CheckKind[]
  papers: PaperState[]
  summary: CollectionSummary | null
  /** Re-evaluation: id of the review whose files were reused. */
  basedOn?: string
  error?: string
}

export type ReviewListItem = Pick<ReviewState, 'id' | 'createdAt' | 'updatedAt' | 'status' | 'basedOn'> & {
  papers: { paperId: string; title: string | null; status: PaperStatus }[]
}

export type ReviewEvent = { type: 'state'; review: ReviewState } | { type: 'end'; review: ReviewState }

export const STAGES: StageName[] = ['extract', 'claims', 'evidence', 'data', 'paper', 'references', 'dossier']

/** Every stage name ever used, in pipeline order (legacy reviews keep their own steppers). */
export const ALL_STAGES: AnyStageName[] = ['extract', 'claims', 'evidence', 'paper', 'internal', 'references', 'data', 'web', 'audit', 'dossier']

export const CHECK_KINDS: CheckKind[] = ['references', 'data']

export const VERDICTS: Verdict[] = ['verified', 'contradicted', 'cannot_assess']

export const DECISIONS: Decision[] = ['accept', 'minor_revision', 'major_revision', 'reject']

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
  /** For messages built here: the English template (the i18n key) and its params, so the UI can translate them. */
  template?: { text: string; params?: Params }
  constructor(message: string, status: number, template?: { text: string; params?: Params }) {
    super(message)
    this.status = status
    this.template = template
  }
}

const UNREACHABLE = 'Could not reach the review server. Is the backend running?'
const SERVER_STATUS = 'The server responded with {status} {statusText}'

/** An ApiError whose message is one of the texts above (translatable with `apiErrorText`). */
const localError = (text: string, status: number, params?: Params) => new ApiError(translate('en', text, params), status, { text, params })

/**
 * User-facing text of an error thrown by this module, in `lang`. Messages written by the server are
 * shown as they come; `fallback` (English) is used when the error has no message.
 */
export function apiErrorText(error: unknown, lang: Lang, fallback: string): string {
  if (error instanceof ApiError && error.template) return translate(lang, error.template.text, error.template.params)
  if (error instanceof Error && error.message) return error.message
  return translate(lang, fallback)
}

async function readError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as { error?: string }
    if (body.error) return new ApiError(body.error, res.status)
  } catch {
    // Not JSON (e.g. the dev proxy could not reach the backend).
  }
  if (res.status === 502 || res.status === 503 || res.status === 504) return localError(UNREACHABLE, res.status)
  return localError(SERVER_STATUS, res.status, { status: res.status, statusText: res.statusText })
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch (error) {
    if (init?.signal?.aborted) throw error
    throw localError(UNREACHABLE, 0)
  }
  if (!res.ok) throw await readError(res)
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

/** The server's upload limit in MB (from /health), or null if it cannot be read. */
export async function getUploadLimitMb(signal?: AbortSignal): Promise<number | null> {
  try {
    const res = await fetch(`${API_URL}/health`, { signal })
    if (!res.ok) return null
    const body = (await res.json()) as { maxUploadMb?: unknown }
    return typeof body.maxUploadMb === 'number' && body.maxUploadMb > 0 ? body.maxUploadMb : null
  } catch {
    return null
  }
}

const UPLOAD_TOO_LARGE =
  'The files add up to {size} MB, more than the server accepts ({limit} MB). Raise MAX_UPLOAD_MB in backend/.env and restart the backend, or remove some files.'

const uploadTooLargeParams = (totalBytes: number, limitMb: number) => ({ size: (totalBytes / 1024 / 1024).toFixed(1), limit: limitMb })

/** Message for an upload larger than the server accepts. */
export function uploadTooLargeMessage(totalBytes: number, limitMb: number, lang: Lang = 'en'): string {
  return translate(lang, UPLOAD_TOO_LARGE, uploadTooLargeParams(totalBytes, limitMb))
}

/** Uploads a collection of papers. The review runs in the background on the server. */
export async function createReview(submission: ReviewSubmission, signal?: AbortSignal): Promise<{ reviewId: string; review: ReviewState }> {
  // The server drops an oversized upload before answering, which the browser reports as a network
  // error: check the limit first so the message says what is wrong.
  const totalBytes = submission.files.reduce((sum, { file }) => sum + file.size, 0)
  const limitMb = await getUploadLimitMb(signal)
  if (limitMb !== null && totalBytes > limitMb * 1024 * 1024) throw localError(UPLOAD_TOO_LARGE, 413, uploadTooLargeParams(totalBytes, limitMb))
  const form = new FormData()
  // The multipart filename is just the base name; the manifest's paths are the source of truth.
  for (const { file, name } of submission.files) form.append('files', file, name)
  form.append('manifest', JSON.stringify(submission.manifest))
  return request(`${API_URL}/reviews`, { method: 'POST', body: form, signal })
}

export const listReviews = (signal?: AbortSignal) => request<{ reviews: ReviewListItem[] }>(`${API_URL}/reviews`, { signal })

export const cancelReview = (reviewId: string) => request<void>(reviewUrl(reviewId), { method: 'DELETE' })

export const getReview = (reviewId: string, signal?: AbortSignal) => request<ReviewState>(reviewUrl(reviewId), { signal })

export const getDossier = (reviewId: string, paperId: string, signal?: AbortSignal) =>
  request<PaperDossier>(paperUrl(reviewId, paperId), { signal })

/**
 * Re-runs the whole v4 flow on a finished review's stored files (main claims are extracted again):
 * a NEW review is created (CONTRACT v4.5). 409 while the review is still running.
 */
export function reevaluateReview(reviewId: string, checks?: CheckKind[]): Promise<{ reviewId: string; review?: ReviewState }> {
  return request(`${reviewUrl(reviewId)}/reevaluate`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(checks ? { checks } : {}),
  })
}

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
      if (res.status >= 400 && res.status < 500) throw await readError(res)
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

