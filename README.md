# Paper 007

Paper 007 reviews scientific papers together with their data and code. Point it at a folder containing a paper (PDF or Markdown) and, optionally, its datasets (CSV, TSV, XLSX…) and analysis scripts (R, Python). It reads the whole paper, identifies the **main claims**, and checks each one against the evidence: the paper's own results, tables and supplements; the references those claims cite (fetched through their DOI, URL or arXiv id); and the submitted data and code, which it runs in a sandbox and compares with the reported numbers. The output is a short **dossier** per paper. Every finding cites the paper ID and an exact location (page, section, table, or file and line). A brief **collection summary** covers all the papers.

## Requirements

| | |
| --- | --- |
| **Node.js 22.12 or newer** (tested with Node 24) | required |
| An LLM API key (Anthropic recommended) | required for a full review (see below) |
| **R** (`Rscript` on the PATH) | optional, recommended: without it, submitted R scripts are not run |
| **Python 3** | optional, recommended: without it, submitted Python scripts and the data reanalysis are skipped |
| A Tavily API key | optional: a fallback for fetching cited references when the direct download fails |

Without R or Python the review still completes. Claims that depend on the skipped scripts are reported as *cannot be assessed*. The CLI warns you at startup when either one is missing. If they are installed somewhere unusual, set `RSCRIPT_PATH` or `PYTHON_PATH` in `backend/.env`.

## Setup

1. **Clone** the repository and open a terminal in it.
   ```bash
   git clone <repository-url> paper_007
   cd paper_007
   ```
2. **Install** the dependencies:
   ```bash
   npm run setup
   ```
3. **Create the configuration file** from the example:
   ```bash
   # macOS / Linux / Git Bash
   cp backend/.env.example backend/.env
   ```
   ```powershell
   # Windows (PowerShell)
   Copy-Item backend\.env.example backend\.env
   ```
4. **Choose the model.** Edit `backend/.env` and set these lines. Later lines override earlier ones, so you can add them at the end of the file:
   ```ini
   LLM_PROVIDER=anthropic
   LLM_API_KEY=sk-ant-...
   LLM_MODEL=claude-sonnet-5-5
   # optional
   TAVILY_API_KEY=tvly-...
   ```
   Other providers also work: `openai`, `groq`, `gemini`, `openai-compatible`, and a local `ollama` model. See the comments in `backend/.env.example`. A small local model gives much weaker reviews.

## Review papers: one command

From the repository root (or any folder inside it):

```bash
npm run review -- <folder> [options]
```

**One paper.** The folder holds the paper at its top level, plus any subfolders with data and code:

```
sleep_app_trial/submission/
├── paper.pdf          ← the paper (PDF or Markdown)
├── README.md          ← context notes (README/notes files are never taken as the paper)
├── data/sleep_trial.csv
└── analysis/01_analysis.R
```

```bash
npm run review -- eval/sleep_app_trial/submission
```

**A collection.** The folder has no paper at its top level, and each subfolder holds one paper and its materials. The subfolder names become the paper IDs.

```
my_papers/
├── trial_a/  (paper.pdf, data/, code/)
└── trial_b/  (article.md, data.xlsx)
```

```bash
npm run review -- path/to/my_papers
```

**Options**

| Option | Default | Meaning |
| --- | --- | --- |
| `--out <dir>` | `./paper007-output` | Where to copy the results (relative to where you ran the command) |
| `--checks <list>` | `references,data` | Which optional checks to run: `references`, `data`, both, or `none`. Verification against the paper itself always runs. |
| `--max-claims <n>` | `8` | Maximum number of main claims per paper (1–15) |
| `--verbose` | off | Also print the backend's internal log |
| `--help` | | Show the help |

```bash
# macOS / Linux
npm run review -- ~/papers/my_papers --out ~/results --checks references --max-claims 5
```
```powershell
# Windows (PowerShell)
npm run review -- C:\papers\my_papers --out C:\results --checks data
```

The command prints one line per stage as each paper moves through it (`extract → claims → evidence → data → paper → references → dossier`). At the end it prints each paper's recommendation, the number of claims that were verified, contradicted or could not be assessed, and where the files were written. Exit code: `0` if every paper was reviewed, `2` if some failed, `1` if none could be reviewed or the command was used incorrectly. Hidden files and folders (`.git`, `.DS_Store`) and `node_modules` are skipped. If a folder has several PDFs, the main paper is picked as in the web upload: a PDF that does not look like a supplement, the shallowest one, then the largest.

### What you get

```
paper007-output/<reviewId>/
├── <paperId>/dossier.md     ← the review, readable as-is
├── <paperId>/dossier.json   ← the same, structured
├── summary.md               ← collection summary
└── backend.log              ← detailed log of the run
```

Each `dossier.md` has seven short sections:

1. **Summary**: what the paper claims (at most 150 words).
2. **Main claims**: numbered, each with a verbatim quote and its location.
3. **Evidence verification**: for each claim, *Verified*, *Contradicted* or *Cannot be assessed*, with a short rationale and citations such as `P001 · p. 5 · § Results · Table 2`.
4. **Data and code check**: what was reproduced, what failed, and what could not be run (with the reason).
5. **Reporting gaps**: documented problems, kept separate from missing information.
6. **Questions for the authors**: 3–6 concrete questions.
7. **Recommendation**: *Accept*, *Minor revision*, *Major revision* or *Reject*, with a confidence level (low/medium/high) and a rationale.

`summary.md` has one row per paper (decision, confidence, counts, key point) and a short overview paragraph.

### Time and cost per paper

At the end of every run the command prints, **for each paper**, its run time, its size (pages, references, data and code files, main claims), its token usage and an estimated cost at list prices. Use the guide below to know what to expect before running.

**Quick guide** (Claude Sonnet 5.5, default settings: up to 8 main claims, references and data checks on):

| Paper profile | Typical time | Typical cost |
|---|---|---|
| Short paper (≤ 5 pages), a CSV and a few scripts | about 1 min | $0.13–0.20 |
| Standard article (7–13 pages), a few data files or one workbook | 1.5–3 min | $0.25–0.40 |
| Long article (20+ pages) with many large spreadsheets | 3–4 min | about $0.60 |

Rule of thumb: **cost ≈ $0.10 + $0.02 per page** (±$0.10), and **time ≈ 1 min + 1–2 min if the data are large** (workbooks of several MB, R data objects, many sheets). When a folder holds several papers they run two at a time, so a collection takes roughly half the sum of its papers.

**Measured** on the papers in `eval/` (one run, Claude Sonnet 5.5, list prices of December 2026):

| Paper | Pages | Refs | Data / code files | Claims | Time | Model calls | Cost |
|---|---|---|---|---|---|---|---|
| Sleepwise trial (synthetic) | 2 | 2 | 1 CSV / 2 R scripts | 6 | 67 s | 6 | $0.15 |
| Biochar trial (synthetic) | 3 | 2 | 1 CSV / 1 R script | 5 | 62 s | 5 | $0.13 |
| Strittmatter 1993 (scanned) | 5 | — | 2 CSV | 6 | 72 s | 7 | $0.20 |
| Cohen 2018 | 7 | 30 | 1 workbook, 11 sheets (1.2 MB) | 8 | 98 s | 17 | $0.31 |
| Meigs 2008 | 12 | 39 | 2 CSV + 1 correction PDF | 7 | 79 s | 9 | $0.24 |
| Parsons 2008 | 13 | 51 | 2 CSV + 1 R data file (1.8 MB) | 6 | 161 s | 15 | $0.37 |
| Mathys 2019 | 24 | — | 8 workbooks (25 MB) + 3 supplement PDFs | 6 | 204 s | 5 | $0.60 |

All seven together: 6 min 37 s and about $2.0.

**What drives the numbers**

- **Pages.** The whole paper is read by the model about three times (main claims, verification, reanalysis). After the first call, the text is read from the prompt cache at a twentieth of the input price, so length matters less than it would otherwise.
- **Main claims.** Each claim adds a verdict with quotes and a recomputation script. More than half of the cost is the text the model writes. `--max-claims 12` or `15` raises cost and time roughly in proportion.
- **Data.** Large workbooks and R data files add preparation time (converting every sheet to a clean table), not much cost. Authors' scripts run locally and cost nothing; the first run that needs to install R or Python packages takes longer (they are cached in `backend/data/cache`).
- **References.** Only references cited by the main claims are fetched. Tavily credits are used only when a direct download fails.
- **Other models.** With another provider or model, the command prints tokens but no cost estimate. A local model (Ollama) costs nothing but gives much weaker reviews.

## Optional: web interface

The same reviews can be run and browsed in a browser. Use two terminals:

```bash
# terminal 1: API on http://localhost:3000
cd backend
npm run dev
```
```bash
# terminal 2: UI on http://localhost:5173
cd frontend
npm install
npm run dev
```

Drag a paper folder (or a folder of papers) onto the page. Reviews started from the CLI are stored in the same place (`backend/data/reviews`), so they also appear in the web interface.

## Tests

```bash
npm test               # backend tests, from the repository root
cd frontend && npm install && npm test   # frontend tests
```

The tests never call a paid API: they point the model at an unreachable local endpoint and use the deterministic fallbacks.

## More

- `WRITEUP.md`: design write-up (how the claims are chosen and verified, and why).
- `CONTRACT.md`: the API contract between the backend and the web interface.
- `eval/`: example submissions with their expected findings (`eval/sleep_app_trial/EXPECTED.md`).
