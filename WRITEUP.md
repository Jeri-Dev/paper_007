# Paper 007 — design write-up

Paper 007 reviews scientific papers the way a careful referee would: it reads the paper, its supplements, data and code, checks whether the evidence supports the **main** claims, re-runs or recomputes the analyses it can, and writes a short dossier in which every finding cites the paper ID and an exact location. This document explains how it works, why it is built this way, how we evaluated it, and one failure we documented and fixed.

## 1. What happens to a paper

```
your folder ─► 00 read ─► 01 main claims ─┬─► 02 whole paper (always) ─────────┬─► 05 combine ─► 06 dossier
               (PDF/MD,    (LLM + verbatim │                                    │    (rules)       + recommendation
               tables,      quote check)   ├─► 03 data & code (optional) ───────┤                   (rules)
               bibliography)               │     authors' scripts re-run,       │
                                           │     LLM-written recomputation      │
                                           └─► 04 reference URLs (optional) ────┘
```

| Step | What it does | Who decides |
|---|---|---|
| **00 Read** | Classifies the folder (paper, supplements/corrections, README, CSV/XLSX/RDA data, R/Python code); extracts text page by page, tables and the bibliography. | Code |
| **01 Main claims** | The model reads the whole paper and lists only what the abstract and conclusions headline (3–8 by default; up to 12 or 15 on request). Every claim must quote a sentence that the code finds verbatim in the paper; two-sentence quotes are split; a Results sentence is swapped for the abstract one when they disagree, because the abstract is what is being checked. | Model proposes, code validates |
| **02 Whole paper** | One call with the full text, supplements, corrections, README and the list of submitted files. For each claim the model returns a verdict with verbatim evidence and a list of documented problems / missing information. The code rejects any quote that is not in the paper, that is the claim's own sentence, the abstract, or a summary sentence restating the claim, locates the rest to page, section, table and row, and asks once more with the rejection reasons. A "verified" whose cited passages contain none of the claim's figures is downgraded to "cannot be assessed". | Model judges, code validates |
| **03 Data & code** | (a) The authors' R/Python scripts run in an isolated copy; each printed number is traced to the script line that printed it; missing files and failures are reported with their line. (b) **Reanalysis:** every table (CSV, each Excel sheet, each object in an `.rda`) becomes a clean CSV with a column summary; the model writes one Python script per claim (standard library only, no file writes) that recomputes the claim's numbers and the key supporting numbers in Results/tables; the code runs it and compares deterministically (rounding, ±1 in the last digit or 1 %, exact integers, thresholds such as P<0.001, percent vs fraction, sign). A mismatch is a contradiction only after a second round in which the model either fixes its script or confirms it is the same quantity. | Model writes code, code runs and compares |
| **04 References** | Only references cited by the main claims that have a URL, DOI or arXiv id are fetched (direct fetch, Tavily Extract as fallback) and read against what the claim attributes to them. No open web search. | Model judges, code validates quotes |
| **05 Combine** | Per claim: a confirmed contradiction → Contradicted; otherwise any support → Verified; otherwise Cannot be assessed. | Rules |
| **06 Dossier** | Seven sections (summary ≤150 words, main claims, evidence verification, data and code check, reporting gaps split into documented problems and missing information, questions, recommendation) plus a collection summary. | Rules (questions by a smaller model) |

The recommendation is a fixed rule: Reject if half or more of the claims are contradicted; Major revision if any is contradicted, more than half cannot be assessed, or the data check found a major problem; Minor revision if anything is unassessed, documented or missing; Accept otherwise. Confidence is low when more than half of the claims are unassessed or there are fewer than three; high when at most 20 % are unassessed and the submitted data were actually checked.

## 2. Design choices

1. **The model judges, the code validates.** Every quote, location and number that reaches the dossier has been checked by code: quotes must exist verbatim (whitespace, hyphenation and ligatures normalised), locations come from the parsed document, recomputed numbers come from scripts that actually ran. A fabricated citation cannot be shown, because there is nothing to locate it to.
2. **Read the whole paper, not fragments.** The first version targeted a 3B local model and compared numbers with regular expressions over retrieved snippets. It missed evidence on other pages and could not compute anything. With a long-context API model the paper is read in one go; the fragment-based verifier remains as the fallback (very long papers, API failure) and for local models.
3. **Recompute with code written for the claim.** Matching published numbers against data cells cannot answer "the median across tumour types of the share of positive tests". Asking the model to write a small script, and judging only the script's output, turns the data check into a real reanalysis while keeping the comparison deterministic. Scripts that hard-code the reported value, import anything beyond the standard library, or write files are rejected.
4. **Contradicting is expensive.** A false accusation is worse than a missed problem, so contradictions need the same quantity and a second confirmation; differences under 10 % (typically one sample missing from a data object) are reported as "not reproduced", not as errors; statistics that depend on unreported choices (P values of enrichment tests, for example) are not called wrong when they differ. The exception: when the other figures of the same claim reproduce and one differs a lot, the paper is inconsistent with its own inputs (a Z statistic in supplied data 3).
5. **"Cannot be assessed" is a real answer.** Claims about mechanism or a "key role" backed only by association, novelty that depends on tables that were not submitted, or "required" when only sufficiency was tested are not verified. Absence of evidence is never a contradiction.
6. **Provenance matters.** If the README says a CSV transcribes the paper's own table, reproducing it is a consistency check, not independent evidence, and the dossier says so.
7. **Rules for the recommendation, not the model.** It is reproducible, explainable and enforces the requirement that a paper whose claims mostly cannot be checked never gets Accept or Minor revision.
8. **Cost and speed.** The paper text is sent as a shared, cached prefix (Anthropic prompt caching) to the whole-paper check and the reanalysis, so after the first call it is read from cache; the authors' scripts and table preparation run while the model reads the paper; papers of a collection run two at a time; author questions use a smaller model.

## 3. How we evaluated it

We built an evaluation set of seven papers with written expected reviews and 30-point rubrics. The two synthetic papers and their expected reviews are in `eval/`; the supplied papers and their expected reviews are not redistributed in this repository.

- the five papers supplied with the challenge, called **supplied data 1–5** here: a 12-page genetic risk study with two CSV tables and a published correction (1); a 7-page diagnostic test study with an 11-sheet workbook (2); a scanned 5-page 1993 binding study with two CSV tables (3); a 13-page tumour genomics study of 22 samples with an R data object (4); a 24-page single-cell study with eight large workbooks and three supplement PDFs (5). For each, an agent read the paper and **recomputed every number it could from the delivered data** before writing the expected dossier, the acceptable alternatives and the traps;
- `eval/sleep_app_trial`, a synthetic randomized trial with planted errors (an abstract value that disagrees with Results and Table 2, a correlation the data do not reproduce, a follow-up claim whose data file is missing);
- `eval/biochar_trial`, a synthetic field trial in which everything is correct, to check that the system does not invent problems.

Every change was validated on all papers, and dossiers were scored against the rubrics by agents that only read files. Scores on the five starter papers rose from about 105/150 after the redesign's first pass to **134/150 (89 %)**; the synthetic trial with planted errors scores 30/30.

**Final run** — the command-line runner (`npm run review -- <folder>`, the same pipeline as the web app started with `npm run app`) on the seven papers as one collection, Claude Sonnet, two papers at a time:

| Paper | Expected | System | |
|---|---|---|---|
| Supplied data 1 | Minor revision, high | Minor revision, high (7 V) | ✓ |
| Supplied data 2 | Minor revision, high | Minor revision, high (5 V) | ✓ |
| Supplied data 3 | Major revision, medium | Major revision, **low** (1 V · 1 C · 4 CA) | the Z = 2.44 contradiction is found; one borderline claim more is left unassessed |
| Supplied data 4 | Minor revision, high | Minor revision, **medium** (4 V · 2 CA) | two claims depend on supplementary tables that were not submitted |
| Supplied data 5 | Minor revision, high | Minor revision, high (5 V · 1 CA) | ✓ ("key role" of myelination unassessed, an accepted alternative) |
| Sleepwise (planted errors) | Major revision, high; 3 V · 2 C · 1 CA | Major revision, high; 3 V · 2 C · 1 CA | ✓ |
| Biochar (no errors) | Accept or Minor revision, high; all V | Minor revision, high; 5 V | ✓ (only author-stated limitations listed) |

All seven reviews were produced (exit code 0) in **7 min 06 s**. Model usage for the seven papers: 57 Sonnet calls with 325 k input tokens, 200 k tokens read from the prompt cache, 114 k written to it and 121 k output tokens, plus 7 small-model calls for the questions. Compared with the run before prompt caching was fixed, the input side costs about a third less.

## 4. A documented failure: the TP53 pathway in supplied data 4

**What happened.** Supplied data 4 reports that the TP53 pathway is altered in 64 % of 22 glioblastomas (Table 3: TP53 0.55, MDM2 0.05, MDM4 0.05). Our reanalysis recomputed it from the delivered Bioconductor data object (`.rda`) and obtained 13/22 = 59.1 % (TP53 alone 0.50). In one run the system reported the 64 % as *not reproduced* and listed "Table 3 reports 0.55 for TP53, the data give 0.50" as a **documented problem** — an accusation against the authors.

**Why.** The data object does not contain the hypermutated tumour Br27P, whose TP53 mutation the paper lists in its own Table 4. Counting it gives 12/22 = 0.55 and 14/22 = 64 %: the paper was right, the data object was incomplete. The model had been told to complete the data with the paper's own tables but did not do it, and the comparison treated a one-sample gap as an error.

**Fix.** Two general rules, not specific to this paper: (1) a difference under 10 % — in a claim's own figure or in a supporting figure — is reported as "not reproduced", with the note that it may reflect samples or exclusions the paper does not detail, never as a documented problem; (2) the exception is an integer count that the paper itself gives elsewhere with the recomputed value (supplied data 5 writes 41 subpopulations in Results and 40 in the Discussion): that is an inconsistency of the paper and stays a documented problem. We re-ran all seven papers after the fix; the false TP53 problem disappeared while the real CDKN2A discrepancy (Table 2 50 % vs Table 3 0.45) is still reported.

**What remains.** The model can still choose a different sample set than the authors when the data object and the paper disagree. The dossier is honest about it ("not reproduced", with the recomputed value and its script), but it does not explain the missing sample unless the model finds it.

## 5. Limitations

- **Run-to-run variation at the boundary.** With the same inputs the model sometimes reads a borderline claim differently (e.g. "80,660 nuclei analysed" in supplied data 5, which is the pre-QC count). Both readings are defensible and the evidence is cited either way, but the recommendation can change.
- **Secondary problems.** The system targets the main claims; inconsistencies elsewhere (a gene called "neuron-only" in the Discussion but not in the supplementary table) are found only if the model notices them while reading.
- **Figures.** Values that exist only inside figure images cannot be checked; claims that rest on them are marked "cannot be assessed".
- **Privacy.** With an API provider, the paper's text is sent to that provider. A fully local mode (Ollama) exists but is much weaker.
- **Dependence on the API.** Network errors are retried; if the model still fails, the fragment-based verifier is used and the dossier is weaker, but a review is always produced.
