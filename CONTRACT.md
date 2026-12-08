# Paper 007 — API contract (source of truth)

Backend (Hono, `backend/`) and frontend (React, `frontend/`) are built in parallel against this file.
Shared check types live in `backend/src/services/checks/types.ts` — the frontend mirrors them in `frontend/src/lib/api.ts`.

**Language:** every user-facing string the API returns (errors, warnings, progress messages, finding titles/details, dossier and summary Markdown) is **English**, to match the UI. Code comments and server logs stay in Spanish, as in the existing code.

## 1. Review jobs

A *review* is a collection of 1..N papers. It runs in the background (in-process queue, one review at a time, papers sequentially), its state is persisted on disk so the page can be reloaded, and it survives navigation. On server start, reviews left `queued`/`running` are marked `interrupted`.

| Method | Path | Description |
|---|---|---|
| `POST` | `/reviews` | multipart upload → `202 { reviewId, review: ReviewState }` |
| `GET` | `/reviews` | `{ reviews: ReviewListItem[] }`, newest first |
| `GET` | `/reviews/:id` | `ReviewState` |
| `GET` | `/reviews/:id/events` | NDJSON stream: `{ type: 'state', review: ReviewState }` immediately and on every change (throttled ~300 ms), then `{ type: 'end', review: ReviewState }` when the review reaches a final status, then the stream closes. If already final: one `end` event. |
| `DELETE` | `/reviews/:id` | Cancels if queued/running (→ `cancelled`), `204`. |
| `GET` | `/reviews/:id/papers/:paperId` | `PaperDossier` (404 until that paper's dossier exists) |
| `GET` | `/reviews/:id/papers/:paperId/dossier.md` | Markdown dossier (download) |
| `GET` | `/reviews/:id/papers/:paperId/files/*` | Raw uploaded file (text/plain for .R/.Rmd/.md/.csv/.tsv; correct type for PDF/xlsx), so the UI can link `file:line` evidence |
| `GET` | `/reviews/:id/summary.md` | Collection summary Markdown |

Errors: JSON `{ error: string }` with a proper status. The old `/papers/claims` and `/papers/claims/stream` endpoints keep working.

### Upload (`POST /reviews`, multipart)
- `files`: repeated field, one per file.
- `manifest`: JSON string:
  ```ts
  type Manifest = {
    papers: {
      paperId?: string          // optional; default derived from main PDF name, made unique in the review
      paperFile?: string        // path (as in `files[].path`) of the main PDF; optional → auto-pick
      files: { index: number; path: string }[]   // index into the `files` field order; path relative to this paper's folder
    }[]
  }
  ```
- If `manifest` is missing: all files form one paper; `paths` (JSON array) and `paperFile` are accepted as in `/papers/claims`.

Accepted kinds (by extension, case-insensitive): `.pdf` (paper / supplementary-pdf), `.csv`/`.tsv` (csv), `.xlsx` (xlsx), `.r`/`.rmd` (r-script), `.md`/`.markdown` (markdown — context for the LLM, e.g. a README describing data and code), `.rds`/`.rdata`/`.rda`/`.xls`/`.json`/`.txt` (data-other: stored so R scripts can read them, not inspected). Hidden files, `__MACOSX/` and anything else → `ignored` with an English reason. Each paper needs exactly one main PDF (others are supplementary). Max total upload `MAX_UPLOAD_MB` (200).

`SubmissionFile` (see `backend/src/lib/inventory.ts`) gains `xlsx?: { sheets: { name; columns; rowCount }[] }` and `markdown?: { lines; headings }`.

### State
```ts
type ReviewStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
type StageName = 'extract' | 'internal' | 'references' | 'data' | 'web' | 'dossier'
type StageState = {
  status: 'pending' | 'running' | 'completed' | 'skipped' | 'failed'
  message?: string            // short English progress text, e.g. "Looking up 12 of 40 references"
  done?: number
  total?: number
  startedAt?: string          // ISO
  finishedAt?: string
}
type PaperState = {
  paperId: string
  title: string | null
  paperFile: string
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
  stages: Record<StageName, StageState>
  extraction: {
    totalPages: number; pagesToAnalyze: number; pagesAnalyzed: number; currentPage: number | null
    claims: number; bibliography: number
  } | null
  latestClaims: { id: string; page: number; statement: string }[]   // last 3, for the live preview
  submission: Submission | null        // inventory, as today
  counts: Record<Verdict, number> | null   // claim verdict counts once the dossier exists
  error?: string
}
type ReviewState = {
  id: string                 // e.g. "rv-20261208-143012-ab12"
  createdAt: string
  updatedAt: string
  status: ReviewStatus
  papers: PaperState[]
  summary: CollectionSummary | null    // once all papers are done
  error?: string
}
type ReviewListItem = Pick<ReviewState, 'id' | 'createdAt' | 'updatedAt' | 'status'> & {
  papers: { paperId: string; title: string | null; status: PaperState['status'] }[]
}
```
Stage rules: `extract` = existing claims + bibliography extraction (also reads supplementary PDFs and markdown context). Then the 4 checks in order `internal` → `references` → `data` → `web`. A check returning `skipped` (e.g. no R scripts and no data files) sets the stage `skipped` with its reason as `message`. A failing check sets the stage `failed` but the paper continues. `dossier` aggregates.

## 2. Checks (backend/src/services/checks)
Interface: `Check = (ctx: CheckContext) => Promise<CheckResult>` — see `types.ts`. Registry: `checks/index.ts`. Every finding has ≥1 `SourceLocation`; quotes in sources must be verbatim from that source (validated, like claim quotes). Artifacts per check: `InternalArtifacts`, `ReferencesArtifacts`, `DataArtifacts`, `WebArtifacts` (in `types.ts`).

1. **internal** — in-paper support for each claim (referenced figure/table/caption/method text found and consistent) + contradictions between claims (same quantity/entity with different values or opposite statements).
2. **references** — look up bibliography entries (Crossref by DOI, arXiv API by id, OpenAlex / Semantic Scholar by title), flag mismatches (year, title, authors) and entries not found, and check what claims attribute to a reference against its abstract.
3. **data** — run R scripts (`Rscript`, timeout, auto-install missing packages into a private library), compute descriptive stats for CSV/XLSX columns, match numbers in claims against R outputs and data stats (with rounding tolerance), report reproduced / not reproduced / script errors with `file`+`line` sources.
4. **web** — for important claims still `unverifiable` after 1–3, search the web (provider configurable) and judge with the snippets/pages as evidence.

## 3. Dossier and collection summary
```ts
type ClaimAssessment = {
  claimId: string
  verdict: Verdict
  confidence: 'low' | 'medium' | 'high'
  findingIds: string[]
  summary: string                       // one English sentence
}
type CheckSummary = {
  status: 'completed' | 'skipped' | 'failed'
  reason?: string
  durationMs: number
  findings: number
  artifacts?: unknown                   // InternalArtifacts | ReferencesArtifacts | DataArtifacts | WebArtifacts
}
type PaperDossier = {
  reviewId: string
  paperId: string
  title: string | null
  generatedAt: string
  claimsReport: ClaimsReport            // existing extraction report (claims, bibliography, submission, pages, warnings)
  findings: Finding[]
  assessments: ClaimAssessment[]        // one per claim
  checks: Record<CheckKind, CheckSummary>
  counts: Record<Verdict, number>
  overview: string                      // short English paragraph
}
type CollectionSummary = {
  generatedAt: string
  papers: { paperId: string; title: string | null; status: PaperState['status']; counts: Record<Verdict, number> | null; topIssues: string[] }[]
  totals: Record<Verdict, number>
  highlights: string[]                  // cross-paper bullet points (English)
  markdown: string                      // same content as summary.md
}
```
Verdict aggregation per claim (deterministic, in `services/dossier.ts`): any `contradicted` finding with severity ≥ major → `contradicted`; else support from ≥1 finding and no `unsupported`/`contradicted` → `supported`; support mixed with `unsupported`/minor `contradicted` → `partially_supported`; only `unsupported` → `unsupported`; nothing → `unverifiable`. Confidence grows with the number of independent checks agreeing (data/references > internal > web).

## 4. Storage
```
DATA_DIR/reviews/<reviewId>/review.json
DATA_DIR/reviews/<reviewId>/summary.md
DATA_DIR/reviews/<reviewId>/papers/<paperId>/files/...        (uploaded files)
DATA_DIR/reviews/<reviewId>/papers/<paperId>/claims.json
DATA_DIR/reviews/<reviewId>/papers/<paperId>/checks/<kind>/   (workDir of each check; result.json)
DATA_DIR/reviews/<reviewId>/papers/<paperId>/dossier.json
DATA_DIR/reviews/<reviewId>/papers/<paperId>/dossier.md
DATA_DIR/cache/...                                             (HTTP caches, R library)
```
