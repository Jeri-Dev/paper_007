// Single-command review: `npm run review -- <folder> [options]` (from the repo root or backend/).
// Same code path as POST /reviews (parseManifest → groupUploads → createReview), without an HTTP server:
// waits for the review, prints one line per stage change and copies dossier.md/json + summary.md to --out.

import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { format, parseArgs } from 'node:util'
import type { FolderEntry } from './review-plan.js'
import type { ReviewState, V4CheckKind } from '../services/reviews/types.js'

const HELP = `Paper 007: review a paper folder (or a folder of papers) from the command line.

Usage:
  npm run review -- <folder> [options]

  <folder>  A paper folder (PDF or Markdown paper at its top level, plus any data/ and
            code/ subfolders), or a folder whose subfolders are papers (a collection).

Options:
  --out <dir>          Where to copy the results (default: ./paper007-output)
  --checks <list>      references,data (default) · references · data · none
  --max-claims <n>     Maximum main claims per paper, 1-15 (default: MAIN_CLAIMS_MAX, 8)
  --verbose            Show the backend's internal log (it is always saved to backend.log)
  -h, --help           Show this help

Examples:
  npm run review -- eval/sleep_app_trial/submission
  npm run review -- ~/papers --out ./results --checks references --max-claims 5

Exit code: 0 every paper reviewed · 2 some papers failed · 1 none reviewed or usage error.
`

const POLL_MS = 2000
const SELECTABLE_CHECKS: V4CheckKind[] = ['references', 'data']
const API_PROVIDERS = ['openai', 'groq', 'gemini', 'anthropic', 'openai-compatible']

/** Directory the user ran the command from (npm runs scripts inside backend/). */
const callerDir = process.env.INIT_CWD ?? process.cwd()
const backendDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

const out = (line = '') => process.stdout.write(`${line}\n`)
const fail = (message: string): never => {
  process.stderr.write(`Error: ${message}\n`)
  process.exit(1)
}

type Options = { folder: string; outDir: string; checks: V4CheckKind[]; maxClaims?: number; verbose: boolean }

function parseOptions(argv: string[]): Options {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        out: { type: 'string' },
        checks: { type: 'string' },
        'max-claims': { type: 'string' },
        verbose: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    })
  } catch (error) {
    process.stderr.write(`${HELP}\n`)
    return fail((error as Error).message)
  }
  const { values, positionals } = parsed
  if (values.help) {
    out(HELP)
    process.exit(0)
  }
  if (positionals.length !== 1) {
    process.stderr.write(`${HELP}\n`)
    fail(positionals.length === 0 ? 'missing <folder>' : `expected one folder, got ${positionals.length}: ${positionals.join(' ')}`)
  }

  let checks = [...SELECTABLE_CHECKS]
  if (values.checks !== undefined) {
    const list = values.checks.split(',').map((c) => c.trim().toLowerCase()).filter(Boolean)
    if (list.length === 1 && list[0] === 'none') checks = []
    else {
      const unknown = list.filter((c) => !(SELECTABLE_CHECKS as string[]).includes(c))
      if (unknown.length > 0 || list.length === 0) fail(`--checks accepts references, data or none (got "${values.checks}")`)
      checks = SELECTABLE_CHECKS.filter((c) => list.includes(c))
    }
  }

  let maxClaims: number | undefined
  if (values['max-claims'] !== undefined) {
    maxClaims = Number(values['max-claims'])
    if (!Number.isInteger(maxClaims) || maxClaims < 1 || maxClaims > 15) fail(`--max-claims must be an integer from 1 to 15 (got "${values['max-claims']}")`)
  }

  return {
    folder: resolve(callerDir, positionals[0]!),
    outDir: resolve(callerDir, values.out ?? 'paper007-output'),
    checks,
    maxClaims,
    verbose: values.verbose,
  }
}

/** Every file under `root` (relative '/' paths), skipping hidden folders, node_modules and `exclude`. */
async function listFolder(root: string, exclude: string, isSkippedPath: (path: string) => boolean): Promise<FolderEntry[]> {
  const entries: FolderEntry[] = []
  const walk = async (dir: string, prefix: string) => {
    for (const dirent of await readdir(dir, { withFileTypes: true })) {
      const path = prefix + dirent.name
      const abs = join(dir, dirent.name)
      if (isSkippedPath(path) || samePath(abs, exclude)) continue
      if (dirent.isDirectory()) await walk(abs, `${path}/`)
      else if (dirent.isFile()) entries.push({ path, size: (await stat(abs)).size })
    }
  }
  await walk(root, '')
  return entries
}

const samePath = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b)

/** Backend logs (Spanish, very detailed) go to a buffer saved as backend.log, unless --verbose. */
function captureBackendLog(verbose: boolean): string[] {
  const lines: string[] = []
  const capture =
    (stream: 'log' | 'error') =>
    (...args: unknown[]) => {
      const text = format(...args)
      lines.push(text)
      if (verbose) process[stream === 'log' ? 'stdout' : 'stderr'].write(`  · ${text}\n`)
    }
  console.log = console.info = console.debug = capture('log')
  console.warn = console.error = capture('error')
  return lines
}

/** English checks of the model configuration before config.ts loads (it throws in Spanish). */
function preflightEnv(): void {
  const provider = (process.env.LLM_PROVIDER?.trim() || (process.env.LLM_API_KEY?.trim() ? 'openai-compatible' : 'ollama')).toLowerCase()
  if (provider === 'ollama') return
  if (!API_PROVIDERS.includes(provider)) fail(`LLM_PROVIDER="${provider}" is not valid (use ollama, ${API_PROVIDERS.join(', ')}) — set it in backend/.env`)
  if (!process.env.LLM_API_KEY?.trim() && provider !== 'openai-compatible') {
    fail(`LLM_PROVIDER=${provider} needs an API key: set LLM_API_KEY in backend/.env (copy backend/.env.example)`)
  }
  if (!(process.env.LLM_MODEL?.trim() || process.env.LLM_API_MODEL?.trim())) {
    fail(`LLM_PROVIDER=${provider} needs a model: set LLM_MODEL in backend/.env (for example claude-sonnet-5-5)`)
  }
}

async function ollamaReachable(baseUrl: string): Promise<boolean> {
  try {
    const res = await fetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(2000) })
    return res.ok
  } catch {
    return false
  }
}

const elapsed = (start: number) => {
  const s = Math.round((Date.now() - start) / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

async function main(): Promise<number> {
  const options = parseOptions(process.argv.slice(2))
  const started = Date.now()

  // config.ts reads `.env` and DATA_DIR relative to the working directory: always backend/.
  process.chdir(backendDir)
  if (existsSync('.env')) process.loadEnvFile('.env')
  preflightEnv()

  const folderStat = await stat(options.folder).catch(() => null)
  if (!folderStat?.isDirectory()) fail(`"${options.folder}" is not a folder`)

  const backendLog = captureBackendLog(options.verbose)
  await import('../config.js').catch((error: Error) => fail(`invalid model configuration in backend/.env: ${error.message}`))
  const { describeLlm } = await import('../lib/llm.js')
  const { detectR } = await import('../lib/r-runner.js')
  const { detectPython } = await import('../lib/py-runner.js')
  const { buildManifest, isSkippedPath, planReview, PlanError } = await import('./review-plan.js')
  const { groupUploads, parseManifest, SubmissionError } = await import('../services/submission.js')
  const { cancelReview, createReview, getReview } = await import('../services/reviews/manager.js')
  const { paperDir, reviewDir } = await import('../services/reviews/store.js')
  const { isFinal } = await import('../services/reviews/types.js')

  // --- Preflight ---
  const llm = describeLlm()
  out(`Paper 007 · model: ${llm.provider} / ${llm.model}`)
  if (llm.provider === 'ollama' && !(await ollamaReachable(llm.baseUrl))) {
    out(`  ! Ollama is not reachable at ${llm.baseUrl}: the review will only use its deterministic fallbacks.`)
    out('    For the full review set LLM_PROVIDER=anthropic, LLM_API_KEY and LLM_MODEL in backend/.env.')
  }
  const [r, python] = await Promise.all([detectR(), detectPython()])
  if (!r) out('  ! R not found: submitted R scripts will not be run (set RSCRIPT_PATH if R is installed).')
  if (!python) out('  ! Python 3 not found: submitted Python scripts and the data reanalysis will be skipped (set PYTHON_PATH).')

  // --- Folder → papers → manifest ---
  const entries = await listFolder(options.folder, options.outDir, isSkippedPath)
  let plan
  try {
    plan = planReview(basename(options.folder), entries)
  } catch (error) {
    if (error instanceof PlanError) return fail(error.message)
    throw error
  }
  const { uploads, manifest } = buildManifest(plan, { checks: options.checks, maxClaims: options.maxClaims })
  out(`Folder: ${options.folder}`)
  out(`${plan.mode === 'collection' ? `Collection of ${plan.papers.length} papers` : 'One paper'} · checks: ${options.checks.join(', ') || 'none'}${options.maxClaims ? ` · max claims: ${options.maxClaims}` : ''}`)
  for (const paper of plan.papers) {
    const skipped = paper.ignored.length > 0 ? `, ${paper.ignored.length} skipped (unsupported type)` : ''
    out(`  [${paper.paperId}] ${paper.paperFile} + ${paper.files.length - 1} file(s)${skipped}`)
  }
  if (plan.outside.length > 0) out(`  ! ${plan.outside.length} file(s) outside the paper subfolders are not included`)

  const files = await Promise.all(
    uploads.map(async (u) => ({ path: u.path, file: new File([await readFile(join(options.folder, u.source))], basename(u.path)) })),
  )

  let review: ReviewState
  try {
    const parsed = parseManifest(JSON.stringify(manifest), files.length)
    review = await createReview(groupUploads(files, parsed), parsed.checks, parsed.maxClaims)
  } catch (error) {
    if (error instanceof SubmissionError) return fail(error.message)
    throw error
  }
  const id = review.id
  out(`Review ${id} started (working files: ${reviewDir(id)})`)
  out()

  let interrupted = false
  process.on('SIGINT', () => {
    if (interrupted) process.exit(130)
    interrupted = true
    out('\nCancelling the review (Ctrl+C again to quit immediately)…')
    void cancelReview(id)
  })

  // --- Progress ---
  const seen = new Map<string, string>()
  for (;;) {
    const state = await getReview(id)
    if (!state) return fail(`review ${id} disappeared`)
    for (const paper of state.papers) {
      for (const [name, stage] of Object.entries(paper.stages)) {
        const key = `${paper.paperId}/${name}`
        const previous = seen.get(key)
        seen.set(key, stage.status)
        if (previous === undefined ? stage.status === 'pending' || stage.status === 'skipped' : previous === stage.status) continue
        out(`${elapsed(started).padStart(5)} [${paper.paperId}] ${name}: ${stage.status}${stage.message ? ` — ${stage.message}` : ''}`)
      }
      const key = `${paper.paperId}`
      if (seen.get(key) !== paper.status && (paper.status === 'failed' || paper.status === 'cancelled')) {
        out(`${elapsed(started).padStart(5)} [${paper.paperId}] ${paper.status}${paper.error ? `: ${paper.error}` : ''}`)
      }
      seen.set(key, paper.status)
    }
    if (isFinal(state.status)) {
      review = state
      break
    }
    await new Promise((done) => setTimeout(done, POLL_MS))
  }

  // --- Outputs ---
  const target = join(options.outDir, id)
  await mkdir(target, { recursive: true })
  const written: string[] = []
  const copy = async (from: string, to: string) => {
    if (!existsSync(from)) return
    await mkdir(dirname(to), { recursive: true })
    await copyFile(from, to)
    written.push(to)
  }
  for (const paper of review.papers) {
    for (const name of ['dossier.md', 'dossier.json']) await copy(join(paperDir(id, paper.paperId), name), join(target, paper.paperId, name))
  }
  await copy(join(reviewDir(id), 'summary.md'), join(target, 'summary.md'))
  await writeFile(join(target, 'backend.log'), `${backendLog.join('\n')}\n`)

  out()
  out(`Review ${review.status} in ${elapsed(started)} (m:ss)`)
  for (const paper of review.papers) {
    if (paper.status === 'completed') {
      const c = paper.counts
      const counts = c ? ` · verified ${c.verified} / contradicted ${c.contradicted} / cannot assess ${c.cannot_assess}` : ''
      out(`  [${paper.paperId}] ${paper.decision?.replace('_', ' ') ?? 'no decision'} (${paper.confidence ?? '?'} confidence)${counts}`)
    } else {
      out(`  [${paper.paperId}] ${paper.status}${paper.error ? `: ${paper.error}` : ''}`)
    }
  }
  // Tokens por modelo (solo proveedores que los informan, como Anthropic): para medir el coste.
  const { tokenUsage } = await import('../lib/llm.js')
  const usage = Object.entries(tokenUsage())
  if (usage.length > 0) {
    out()
    out('Per paper (time · size · tokens · estimated cost at list prices)')
    for (const paper of review.papers) {
      const files = paper.submission?.files ?? []
      const data = files.filter((f) => f.kind === 'csv' || f.kind === 'xlsx' || f.kind === 'data-other').length
      const code = files.filter((f) => f.kind === 'r-script' || f.kind === 'python-script').length
      const size = `${paper.extraction?.totalPages ?? '?'} pages · ${paper.extraction?.bibliography ?? '?'} refs · ${data} data / ${code} code files · ${paper.mainClaims} claims`
      const tokens = Object.values(paper.usage ?? {}).reduce(
        (t, u) => ({ calls: t.calls + u.calls, input: t.input + u.input, cacheRead: t.cacheRead + u.cacheRead, cacheWrite: t.cacheWrite + u.cacheWrite, output: t.output + u.output }),
        { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
      )
      const cost = estimateCost(paper.usage ?? {})
      const time = paper.durationMs ? `${Math.round(paper.durationMs / 1000)} s` : '?'
      out(`  [${paper.paperId}] ${time} · ${size}`)
      out(`      ${tokens.calls} calls · input ${tokens.input} · cache read ${tokens.cacheRead} · cache write ${tokens.cacheWrite} · output ${tokens.output}${cost === null ? '' : ` · ≈ $${cost.toFixed(2)}`}`)
    }
    out()
    out('Model usage, whole run (tokens)')
    for (const [model, u] of usage) {
      out(`  ${model}: ${u.calls} calls · input ${u.input} · cache read ${u.cacheRead} · cache write ${u.cacheWrite} · output ${u.output}`)
    }
    const total = estimateCost(Object.fromEntries(usage))
    if (total !== null) out(`  ≈ $${total.toFixed(2)} at list prices`)
  }

  out()
  out(`Results in ${target}`)
  for (const path of written) out(`  ${relative(target, path)}`)
  out('  backend.log')

  const completed = review.papers.filter((p) => p.status === 'completed').length
  if (completed === review.papers.length) return 0
  return completed > 0 ? 2 : 1
}

/** Exits once stdout/stderr are flushed (pipes are asynchronous on POSIX); no timer can keep the process alive. */
const flushAndExit = (code: number) => process.stdout.write('', () => process.stderr.write('', () => process.exit(code)))

main().then(flushAndExit, (error) => {
  process.stderr.write(`Error: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`)
  flushAndExit(1)
})

/**
 * Precios de lista (USD por millón de tokens) de los modelos de Anthropic usados por defecto: entrada,
 * escritura y lectura de la caché de prompts, salida. Otros modelos: sin estimación (solo tokens).
 */
const PRICES: { match: RegExp; input: number; cacheWrite: number; cacheRead: number; output: number }[] = [
  { match: /^claude-sonnet-5/, input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
  { match: /^claude-haiku-4-5/, input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 },
]

/** Coste estimado; null si algún modelo usado no tiene precio conocido. */
function estimateCost(usage: Record<string, { input: number; cacheRead: number; cacheWrite: number; output: number }>): number | null {
  let total = 0
  for (const [model, u] of Object.entries(usage)) {
    const p = PRICES.find((x) => x.match.test(model))
    if (!p) return null
    total += (u.input * p.input + u.cacheWrite * p.cacheWrite + u.cacheRead * p.cacheRead + u.output * p.output) / 1_000_000
  }
  return total
}
