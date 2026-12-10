# Paper 007 — API contract (source of truth)

# v4 — follow the hackathon brief literally (SUPERSEDES v3 statuses, v3/v2 scores and the claim-per-sentence extraction)

Brief: for each paper of a collection, read the paper, its data and code; check whether the evidence supports the **main claims**; produce a **short** dossier where every finding cites the **paper ID + exact location** (section, page, figure, table, or file and line); then a brief collection summary.

## V4.1 Flow (per paper)
1. **extract** — read the paper (PDF or Markdown) + supplements/corrections + tables + bibliography (existing code). No per-page claim extraction any more.
2. **claims** — extract only the **main claims** from the whole paper (`MAIN_CLAIMS_MAX`, default 8; typically 3–8), numbered, each with a verbatim quote validated against the paper text and its location; also the **summary** (≤ 150 words, what the paper claims). Main claims are what the abstract/conclusions present as findings/contributions, not every sentence.
3. **evidence** — build the evidence registry (existing `buildEvidenceRegistry`).
4. **paper** — verify each main claim against the **whole PDF** (results, tables, figures, methods, supplements, corrections) via the registry + an LLM judge with validated verbatim quotes. Never claim-vs-claim. Never the claim's own sentence as its evidence. Verdict: `verified` / `contradicted` (only with same-quantity counter-evidence) / `cannot_assess`.
5. **references** (selectable) — only references **cited by the main claims** that carry a URL, DOI or arXiv id in the paper's bibliography: fetch that URL (DOI → https://doi.org/<doi>, arXiv → https://arxiv.org/abs/<id>), extract its text (direct fetch; Tavily Extract API if `TAVILY_API_KEY` is set and the direct fetch fails), and judge what the claim attributes to it. **No free web search**, no title search. Entries without URL/DOI/arXiv → `no_url` (listed under missing information only if a main claim depends on them).
6. **data** (selectable) — existing data & code check (sandbox, strict matching, R/Python) applied to the main claims; script runs and data/regeneration problems feed the data-and-code section.
7. **dossier** — assemble `ReviewDossierV4` (backend/src/services/review-dossier/types.ts): final verdict per claim combines paper + references + data evidence (any same-quantity contradiction → `contradicted`; else any support → `verified`; else `cannot_assess`), reporting gaps, questions for the authors, recommendation.
Stages: `extract → claims → evidence → paper → references → data → dossier` (`ReviewState.checks` now only `references` and `data`; `paper` always runs). The v2/v3 `internal`, `web` and `audit` stages are removed from the flow.

## V4.2 Dossier sections (exactly these, short)
1. **Summary** — ≤ 150 words.
2. **Main claims** — numbered.
3. **Evidence verification** — per claim: Verified / Contradicted / Cannot be assessed + 1–2 sentence rationale + citations (`Citation.label` like `P001 · p. 5 · § Results · Table 2`).
4. **Data and code check** — what was verified, what failed, what could not be run (with reason).
5. **Reporting gaps** — documented problems (with citations) kept separate from missing information.
6. **Questions for the authors** — 3–6 concrete questions derived from contradictions, cannot-assess claims and gaps.
7. **Recommendation** — Accept / Minor revision / Major revision / Reject + confidence (low/medium/high) + rationale.
dossier.md must be short (target: ≤ ~2 pages for 8 claims); no per-sentence claim lists, no evidence dumps.

## V4.3 Recommendation rules (deterministic; `MAX_UNASSESSED_SHARE`, default 0.5)
Let n = main claims, C = contradicted, U = cannot_assess, u = U / n.
- n = 0 → `major_revision`, low ("no main claims could be identified").
- C / n ≥ 0.5 → `reject`.
- C ≥ 1, or u > MAX_UNASSESSED_SHARE, or any documented problem of major severity (failing analysis script on a reported result, data that contradict a reported value, non-reproducible data generation) → `major_revision`. **More than half unassessed can never be Accept or Minor.**
- u > 0, or any documented problem / relevant missing information → `minor_revision`.
- otherwise → `accept`.
Confidence: `low` if u > MAX_UNASSESSED_SHARE or n < 3; `high` if u ≤ 0.2 and n ≥ 3 and (data/code provided ⇒ the data check ran); otherwise `medium`.

## V4.4 Collection summary (brief)
`CollectionSummaryV4`: one row per paper (decision, confidence, counts, one line) + a short overview paragraph; summary.md ≤ 1 page.

## V4.5 API
`PaperDossier` returned by `GET /reviews/:id/papers/:paperId` is `ReviewDossierV4` for new reviews (`version: 4`); dossier.md / summary.md follow V4.2/V4.4; older reviews still load (legacy, shown as such). `PaperState`: `counts: Record<Verdict, number> | null`, `decision`, `confidence`, `mainClaims: number`. `POST /reviews/:id/reevaluate` re-runs the whole v4 flow on the stored files (re-extracting the main claims).

---

# v3 — evidence-first audit (SUPERSEDES v2.1 statuses and v2.2 score; everything else in v2 still applies)

Motivation (measured on review rv-20261208-171257-9f62, supplied data 1, 124 of 150 claims "cannot_assess"): 50 were the paper's own table rows that no check evaluated, 37 got no evaluation at all (only claims citing a table/figure or main claims were examined), ~30 were "not found in the submitted data" without searching the paper's full text, partial support collapsed into cannot_assess, and the published correction was treated as an ordinary supplement.

## V3.1 Four layers
1. **Ingest** every source: paper (all pages, paragraphs, sentences, sections), tables (cells with row/column), figures (captions, labels/legend text), supplements, **corrections/errata** (detected by file name or content: "Correction", "Erratum", "Corrigendum"; they take precedence over the original), README/context, data (CSV/XLSX stats), code outputs, references found online, web results. Keep exact locations.
2. **Evidence registry** (`backend/src/services/evidence/types.ts`) built BEFORE evaluating claims; checks add their evidence to it (`addCheckEvidence`). One evidence can support many claims; one claim can need many evidences.
3. **Claims → atomic subclaims** (`backend/src/services/audit/types.ts`): a claim with several independent propositions/numbers is split into subclaims (each with its verbatim span) without losing the original claim (`ClaimAudit.original` = unchanged statement). Table-row claims → one subclaim per cell. CIs and p-values stay with the estimate they qualify. Claims organise the work but never limit where evidence is searched: every subclaim queries the whole registry.
4. **Differentiated verification** — four levels reported separately per claim and subclaim:
   - `paper` (L1, explicit in the paper): `supported` | `partial` | `contradicted` | `not_located`. A claim located in a primary reporting location (Results/Methods text, a table, a figure caption) documents itself (evidence = its own location). A claim in Abstract/Introduction/Discussion/Conclusion (a summary or interpretation) needs evidence elsewhere in the paper (results text, tables, figures, methods, supplements, corrections) — never its own sentence.
   - `consistency` (L2, coherent with tables/figures/other mentions/corrections): `consistent` | `inconsistent` | `corrected` (a published correction changes it) | `not_applicable`.
   - `external` (L3, independent source: cited reference text or web): `corroborated` | `contradicted` | `not_found` | `not_attempted`.
   - `reproduction` (L4, data/code): `reproduced` | `not_reproduced` (data/code for that quantity were available and the value was not reproduced) | `contradicted` (same quantity computed with a different value) | `not_attempted` (no data/code for that quantity — absence of data is not evidence of absence).

## V3.2 Statuses (claims and subclaims)
`SUPPORTED_IN_PAPER` · `PARTIALLY_SUPPORTED` · `CONTRADICTED` · `NOT_LOCATED` · `NOT_INDEPENDENTLY_REPRODUCED` · `REPRODUCED` · `EXTERNALLY_CORROBORATED`.
Final status precedence (claim from its levels, claim levels from subclaims):
1. any level contradicted (`paper` contradicted, `consistency` inconsistent or corrected, `reproduction` contradicted, `external` contradicted) → `CONTRADICTED` — only with evidence that is the SAME variable, model, population and analysis (rounding-aware); a correction that changes the value counts.
2. `paper` supported and `reproduction` reproduced → `REPRODUCED`
3. `paper` supported and `external` corroborated → `EXTERNALLY_CORROBORATED`
4. `paper` supported and `reproduction` not_reproduced → `NOT_INDEPENDENTLY_REPRODUCED`
5. `paper` supported → `SUPPORTED_IN_PAPER`
6. `paper` partial (or subclaims mixed supported / not located) → `PARTIALLY_SUPPORTED`
7. otherwise → `NOT_LOCATED` (with `justification` saying where it searched and `missingResource` naming what would be needed).
`NOT_LOCATED` is never a synonym of `CONTRADICTED`; a number missing from an auxiliary CSV never makes a claim `NOT_LOCATED` by itself (L1 is decided on the paper's full text, tables, figures, supplements and corrections).
Findings keep their per-check relation `verdict` (`verified` / `contradicted` / `cannot_assess`) as evidence relations; UI labels them "supports" / "contradicts" / "inconclusive". The claim status shown everywhere is the `AuditStatus`.

## V3.3 Pipeline and API
- Stages: `extract` → `evidence` (new: build registry) → `internal` → `references` → `data` → `web` → `audit` (new: subclaims + levels + statuses) → `dossier`. `evidence` and `audit` always run (not selectable); selecting/deselecting the four checks still works.
- `PaperDossier` gains: `audits: ClaimAudit[]`, `evidence: Evidence[]` (only items linked to at least one claim, plus correction items), `veracity: VeracityScoreV3`, `auditVersion: 3`. `assessments`/`counts` (v2) are kept for backward compatibility but the UI and Markdown use `audits`/`veracity`. `PaperState.counts` becomes `Record<AuditStatus, number>`; `PaperState.veracity` is `VeracityScoreV3`.
- **Re-evaluation**: `POST /reviews/:id/reevaluate` (optional JSON body `{ checks?: CheckKind[] }`) → `202 { reviewId }` of a NEW review that reuses the stored files and `claims.json` of every paper (no re-extraction), runs evidence → checks → audit → dossier, and stores `previousStatus` per claim (from the old dossier: v3 status, or the v2 verdict as-is). `ReviewState.basedOn?: string`.
- `GET /reviews/:id/papers/:paperId/reevaluation.md` (only for re-evaluations): section B (table `Claim ID | Previous status | New status | Evidence found | Location | Justification` for every claim whose previous status was `cannot_assess`/`unverifiable`, or all claims with `?all=1`), section C (before/after statistics per category, levels reported separately, never mixing documentary support with computational reproduction), section D (claims still without evidence + the resource that would be needed).
- dossier.md / summary.md: per-claim status + four levels + evidence list with exact locations; overall section with the v3 score and per-level counts.

## V3.4 Veracity score v3
`positive` = SUPPORTED_IN_PAPER + REPRODUCED + EXTERNALLY_CORROBORATED + NOT_INDEPENDENTLY_REPRODUCED; `partial` = PARTIALLY_SUPPORTED (weight 0.5); `score = round(100 × (positive + 0.5·partial) / (positive + partial + contradicted))`, null if that denominator is 0; `coverage = (total − NOT_LOCATED) / total`; label: insufficient if coverage < 0.15 or fewer than 3 assessed, else high ≥ 85, mixed ≥ 60, low < 60. Per-level counts are always reported next to the score (reproduction and external corroboration rates are NOT folded into the score).

---

# v2 changes — these SUPERSEDE anything below

## V2.8 External services: only the LLM (local or API) and Tavily
- **No scholarly APIs.** OpenAlex, Crossref, arXiv and Semantic Scholar are removed (code, cache, env vars `SCHOLARLY_MAILTO`, `SEMANTIC_SCHOLAR_API_KEY`, `OPENALEX_API_KEY`). The references check (2) looks up each bibliography entry with **Tavily** web search and the LLM compares what it finds. No Tavily key → the references check and the web check are `skipped` with reason `"Set TAVILY_API_KEY in backend/.env to enable web lookups"`.
- **Web search is Tavily only** (DuckDuckGo and Brave removed; `WEB_SEARCH_PROVIDER` removed). Key: `TAVILY_API_KEY` (the old `WEB_SEARCH_API_KEY` is accepted as a fallback). `REFERENCE_LOOKUP_MAX` default 20 (each lookup costs Tavily credits), `WEB_SEARCH_MAX_CLAIMS` 5, `HTTP_TIMEOUT_MS` 20000.
- `ReferenceLookup` becomes:
  ```ts
  type ReferenceLookup = {
    entryId: string
    status: 'found' | 'mismatch' | 'not_found' | 'skipped' | 'error'
    source: 'web' | null
    matched: { title: string | null; year: number | null; authors: string[]; venue: string | null; doi: string | null; url: string | null; abstract: string | null } | null
    // `abstract` = the most relevant text found on the web for this work (snippet/page excerpt, ≤ 1500 chars)
    mismatches: string[]
    attributions: { claimId: string; verdict: Verdict; explanation: string }[]
  }
  ```
- **LLM providers** (one setting): `LLM_PROVIDER` = `ollama` (default, local) | `openai` | `groq` | `gemini` | `anthropic` | `openai-compatible`; `LLM_API_KEY`; `LLM_MODEL` (required for API providers); `LLM_BASE_URL` (optional override; required for `openai-compatible`). Ollama keeps `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_NUM_CTX`, `OLLAMA_NUM_PREDICT`. Backward compatible: no `LLM_PROVIDER` but `LLM_API_KEY` set → `openai-compatible` with the old `LLM_API_BASE_URL`/`LLM_API_MODEL`. `GET /health` and `describeLlm()` return `{ provider, model, baseUrl }` with the provider name.


## V2.1 Only three statuses, system-wide
```ts
type Verdict = 'verified' | 'contradicted' | 'cannot_assess'
// UI labels: "Verified" · "Contradicted" · "Cannot be assessed"
```
Used for findings, claim assessments, reference attributions, counts, summaries, Markdown, UI. The old values (`supported`, `partially_supported`, `unsupported`, `unverifiable`) must disappear from API output, dossier.md/summary.md and UI.
- A finding is `verified` when the evidence positively matches the claim (number reproduced, table value found, abstract supports it, web source confirms it).
- A finding is `contradicted` ONLY with positive counter-evidence: a different value for the same quantity (data/R/Python output, table, another sentence of the paper), or a source that states the opposite. The finding must show that evidence in its sources/detail.
- Everything else — no evidence, missing table, abstract doesn't cover it, script failed, partial reproduction, not found — is `cannot_assess` (explain why in `detail`).
- `severity` stays as is (info/minor/major/critical) to rank issues.

Aggregation per claim (`services/dossier.ts`): any `contradicted` finding → `contradicted`; else any `verified` finding → `verified`; else `cannot_assess`. `confidence` as before (counting checks that agree with the final verdict). `counts` / `totals`: `Record<Verdict, number>` with exactly these 3 keys.

## V2.2 Veracity score
```ts
type VeracityScore = {
  score: number | null          // 0–100 = round(100 * verified / (verified + contradicted)); null if no claim could be assessed
  verified: number; contradicted: number; cannotAssess: number; total: number
  coverage: number              // (verified + contradicted) / total, 0–1
  main: { score: number | null; verified: number; contradicted: number; cannotAssess: number; total: number }  // importance === 'main' only
  label: 'high' | 'mixed' | 'low' | 'insufficient'   // insufficient if coverage < 0.15 or assessed < 3; else high ≥ 85, mixed ≥ 60, low < 60
}
```
- `PaperDossier.veracity: VeracityScore`, `PaperState.veracity: VeracityScore | null` (set with `counts`), `CollectionSummary.veracity: VeracityScore` (over all claims of completed papers) and each `CollectionSummary.papers[i].veracity: VeracityScore | null`.
- dossier.md and summary.md show the score (and coverage) at the end, in an "Overall veracity" section. The UI shows a general veracity overview at the END of the results (dossier page and collection summary).

## V2.3 Check selection
- Manifest gains `checks?: CheckKind[]` (review-level; default: all four). `ReviewState.checks: CheckKind[]`.
- A check not selected → its stage is `skipped` with message `"Not selected for this review"`, it is not run, and the dossier's `checks[kind]` has `status: 'skipped'` with that reason. Extraction always runs.

## V2.4 Paper as Markdown
- A paper's main file can be `.md`/`.markdown` instead of a PDF. Rules: if the paper has a PDF, the main paper is a PDF unless `paperFile` points to a Markdown file; if it has no PDF, `paperFile` (if Markdown) or else the largest Markdown file whose name is not README/notes/changelog-like. Other Markdown files remain `markdown` context. `SubmissionFile.kind` for the main Markdown paper is `'paper'` (as for PDFs).
- `PaperState.paperFormat: 'pdf' | 'markdown'` and `PaperDossier.paperFormat` likewise.
- Markdown papers are split into numbered sections ("pages" = consecutive chunks split at headings, ~3,000 chars max) so the existing pipeline works; `PdfPage` gains `startLine: number` (1-based line of the .md where that chunk starts). Claims gain `line?: number` (1-based line in the .md where the quote starts — always set for Markdown papers, optional for PDFs). `SourceLocation` of type `paper` gains `line?: number`.
- Display: Markdown paper locations are shown as `line 120 · § Results` (no page); links go to the files endpoint (`…/files/<paper.md>`), labelled with the line.

## V2.5 Python scripts
- New file kind `'python-script'` (`.py`). `SubmissionFile.python?: { lines: number; imports: string[]; dataFiles: { path: string; line: number; found: boolean }[] }`.
- The data check runs Python scripts like R scripts (same `RRun` shape, which gains `language: 'r' | 'python'`). `DataArtifacts` gains `pythonAvailable: boolean` and `pythonVersion: string | null`. Missing packages are pip-installed into a private target dir when `PY_AUTO_INSTALL=true`. Env: `PYTHON_ENABLED` (true), `PYTHON_PATH` (empty = auto-detect; never the Microsoft Store alias), `PY_TIMEOUT_MS` (180000), `PY_AUTO_INSTALL` (true).
- Output lines are attributed to the script line that produced them (as for R).

## V2.6 Web search provider
- Default `WEB_SEARCH_PROVIDER=tavily` with empty `WEB_SEARCH_API_KEY` (the user will paste the key). Without a key the web check is `skipped` with reason `"Set WEB_SEARCH_API_KEY in backend/.env to enable Tavily web search"`.

## V2.7 Model benchmark (removed)
The model benchmark (`backend/bench/`, `GET /benchmarks`) was removed; the review flow does not depend on it.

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
