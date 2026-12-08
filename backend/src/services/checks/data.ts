// Verificación 3: datos y código R. Ejecuta los scripts de R del envío (con eco, para atribuir cada
// línea de salida a su línea de código), calcula estadísticas de los CSV/XLSX y busca los números
// de las afirmaciones en las salidas y en los datos.

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, posix } from 'node:path'
import * as z from 'zod'
import { config, env, envBool, envInt } from '../../config.js'
import {
  claimNumbers,
  contextVariables,
  dataRelatedness,
  findInOutput,
  findInOutputTables,
  findInStats,
  mentionedNames,
  statCandidates,
  statHint,
  type ClaimNumber,
  type Evidence,
  type OutputLine,
  type StatCandidate,
} from '../../lib/data-match.js'
import { datasetStats, readTables, roundStats, type Table } from '../../lib/data-stats.js'
import { completeJson } from '../../lib/llm.js'
import {
  attributeOutput,
  buildWrapper,
  changedFiles,
  detectR,
  findMissingPackages,
  findScriptError,
  installPackages,
  rEnv,
  rmdToR,
  runProcess,
  snapshotDir,
  type AttributedLine,
  type RInfo,
} from '../../lib/r-runner.js'
import { buildDataRelatedPrompt, DATA_RELATED_SYSTEM_PROMPT } from '../../prompts/data.js'
import type { Claim } from '../claims.js'
import type { Check, CheckContext, DataArtifacts, NewFinding, RRun, SourceLocation } from './types.js'

/** Carpeta (dentro de la del artículo) con los logs de R; la interfaz los sirve como archivos. */
export const LOG_DIR = '_paper007'
const MAX_ARTIFACT_OUTPUT = 20_000
const MAX_LLM_CALLS = 15
const MAX_SOURCES = 8
/** Filas máximas de una tabla generada por R para tratarla como tabla de resultados. */
const MAX_RESULT_ROWS = 50
const TABLE_EXT = /\.(?:csv|tsv|xlsx)$/i
const WRITE_CALL = /\b(?:write\.csv2?|write_csv2?|write\.table|write_delim|write_tsv|fwrite|saveRDS|write_rds|save|ggsave|write_xlsx|writexl::write_xlsx|sink|png|pdf|jpeg|svg)\s*\(/

type ScriptRun = {
  run: RRun
  /** Líneas del script original (para citar código). */
  scriptLines: string[]
  logPath: string | null
  attributed: AttributedLine[]
}

export const runDataCheck: Check<DataArtifacts> = async (ctx) => {
  const files = ctx.submission.files.filter((f) => !isInternal(f.path))
  const scripts = files.filter((f) => f.kind === 'r-script').sort((a, b) => naturalCompare(a.path, b.path))
  const dataFiles = files.filter((f) => f.kind === 'csv' || f.kind === 'xlsx' || (f.kind === 'data-other' && TABLE_EXT.test(f.path)))
  if (scripts.length === 0 && dataFiles.length === 0) {
    return { status: 'skipped', reason: 'No R scripts or data files (CSV/XLSX) were submitted', findings: [] }
  }

  const artifacts: DataArtifacts = { rAvailable: false, rVersion: null, runs: [], datasets: [], matches: [] }
  const findings: NewFinding[] = []

  // 1) Ejecutar los scripts de R.
  const runs = scripts.length > 0 ? await runScripts(ctx, scripts, artifacts, findings) : []
  ctx.signal.throwIfAborted()

  // 2) Estadísticas de los datos de entrada y de las tablas que generó R.
  const outputTables = [...new Set(runs.flatMap((r) => r.run.outputs))].filter((p) => TABLE_EXT.test(p) && !isInternal(p))
  const inputPaths = dataFiles.map((f) => f.path).filter((p) => !outputTables.includes(p))
  ctx.progress({ message: `Computing statistics for ${inputPaths.length + outputTables.length} data file(s)` })
  const inputTables = await loadTables(ctx, inputPaths)
  const generated = await loadTables(ctx, outputTables)
  for (const t of [...inputTables, ...generated]) artifacts.datasets.push(roundStats(datasetStats(t.table)))

  // 3) Archivos de datos que piden los scripts y no están (ni los generó otro script).
  findings.push(...missingDataFindings(ctx, scripts, runs))

  // 4) Números de las afirmaciones frente a salidas y datos.
  const outputLines: OutputLine[] = runs.flatMap((r) =>
    r.logPath
      ? r.attributed
          .filter((l) => l.kind === 'output' && l.text.trim() !== '' && !/^Error\b/.test(l.text))
          .map((l) => ({
            logPath: r.logPath!,
            line: l.line,
            text: l.text,
            script: r.run.script,
            scriptLine: l.scriptLine,
            scriptCode: l.scriptLine ? (r.scriptLines[l.scriptLine - 1] ?? null) : null,
          }))
      : [],
  )
  // Tablas pequeñas generadas por R son resultados (se buscan celda a celda); las grandes son datos
  // derivados (p. ej. un CSV limpio) y se usan, como los de entrada, a través de sus estadísticas.
  const resultTables = generated.filter((t) => t.table.rows.length <= MAX_RESULT_ROWS)
  const derivedTables = generated.filter((t) => t.table.rows.length > MAX_RESULT_ROWS)
  const stats: StatCandidate[] = [...inputTables, ...derivedTables].flatMap((t) => safeCandidates(t.table))
  const variables = contextVariables(ctx.contextDocs)
  const names = [
    ...new Set([
      ...artifacts.datasets.flatMap((d) => d.columns.map((c) => c.name)),
      ...variables.map((v) => v.name),
      ...dataFiles.map((f) => posix.basename(f.path).replace(/\.[^.]+$/, '')),
    ]),
  ]
  const anyRunOk = runs.some((r) => r.run.status === 'ok')
  const canJudgeMissing = scripts.length === 0 || anyRunOk

  ctx.progress({ message: `Matching numbers for ${ctx.claims.length} claims`, done: 0, total: ctx.claims.length })
  let llmCalls = 0
  for (const [i, claim] of ctx.claims.entries()) {
    ctx.signal.throwIfAborted()
    let text = claim.quote
    let numbers = claimNumbers(text)
    if (numbers.length === 0) numbers = claimNumbers((text = claim.statement))
    if (numbers.length === 0) continue
    const mentions = mentionedNames(`${claim.statement} ${claim.quote}`, names, variables)

    const reproduced: { n: ClaimNumber; evidence: Evidence }[] = []
    const notReproduced: ClaimNumber[] = []
    for (const n of numbers) {
      const evidence = findInOutput(n, outputLines) ?? findInOutputTables(n, resultTables) ?? findInStats(n, stats, mentions, statHint(text, n))
      if (evidence) reproduced.push({ n, evidence })
      else if (!n.threshold) notReproduced.push(n)
    }
    for (const { n, evidence } of reproduced) artifacts.matches.push({ claimId: claim.id, value: n.raw, source: evidence.source })

    if (reproduced.length > 0) {
      findings.push(reproducedFinding(claim, reproduced, notReproduced))
    } else if (notReproduced.length > 0) {
      let related = dataRelatedness(claim, true, mentions)
      // El modelo local pequeño (llama3.2:3b) responde "no" a casi todo en esta tarea: solo se
      // consulta a un modelo por API; con Ollama, los resultados/comparaciones con números cuentan como datos.
      if (related === 'unsure' && config.llm.provider === 'api' && llmCalls < MAX_LLM_CALLS) {
        llmCalls++
        related = (await askDataRelated(claim, names, ctx.signal)) ? 'yes' : 'no'
      } else if (related === 'unsure') {
        related = claim.type === 'result' || claim.type === 'comparison' ? 'yes' : 'no'
      }
      if (related === 'yes') findings.push(notReproducedFinding(claim, notReproduced, artifacts, canJudgeMissing))
    }
    ctx.progress({ done: i + 1, total: ctx.claims.length })
  }

  const ok = runs.filter((r) => r.run.status === 'ok').length
  console.log(
    `[${ctx.paperId}] datos: ${runs.length} script(s) (${ok} ok), ${artifacts.datasets.length} tabla(s), ${artifacts.matches.length} número(s) reproducidos, ${findings.length} hallazgo(s)`,
  )
  return { status: 'completed', findings, artifacts }
}

// --- Ejecución de R ---

async function runScripts(
  ctx: CheckContext,
  scripts: CheckContext['submission']['files'],
  artifacts: DataArtifacts,
  findings: NewFinding[],
): Promise<ScriptRun[]> {
  const enabled = envBool('R_ENABLED', true)
  ctx.progress({ message: 'Checking the R installation' })
  const r: RInfo | null = enabled ? await detectR() : null
  artifacts.rAvailable = r !== null
  artifacts.rVersion = r?.version ?? null

  const texts = new Map<string, string>()
  for (const s of scripts) texts.set(s.path, await readFile(join(ctx.filesDir, s.path), 'utf8').catch(() => ''))
  const sourcedBy = sourcedScripts(scripts.map((s) => s.path), texts)

  const skipAll = (reason: string): ScriptRun[] =>
    scripts.map((s) => {
      const run = emptyRun(s.path, 'skipped', reason)
      artifacts.runs.push(run)
      return { run, scriptLines: splitLines(texts.get(s.path) ?? ''), logPath: null, attributed: [] }
    })
  if (!enabled) return skipAll('R execution is disabled (R_ENABLED=false)')
  if (!r) return skipAll('R is not installed (Rscript not found; set RSCRIPT_PATH)')
  console.log(`[${ctx.paperId}] R ${r.version ?? '?'} en ${r.path}`)

  // Paquetes: los que faltan se instalan en una librería privada.
  const libDir = join(config.dataDir, 'cache', 'r-lib')
  await mkdir(libDir, { recursive: true })
  const libraries = [...new Set(scripts.flatMap((s) => s.r?.libraries ?? []))]
  let installed: string[] = []
  let stillMissing: string[] = []
  try {
    const missing = await findMissingPackages(r.path, libraries, libDir, ctx.signal)
    stillMissing = missing
    if (missing.length > 0 && envBool('R_AUTO_INSTALL', true)) {
      ctx.progress({ message: `Installing ${missing.length} R package${missing.length === 1 ? '' : 's'} (${missing.join(', ')})` })
      console.log(`[${ctx.paperId}] instalando paquetes de R: ${missing.join(', ')}`)
      const result = await installPackages(r.path, missing, libDir, {
        mirror: env('R_CRAN_MIRROR', 'https://cloud.r-project.org'),
        timeoutMs: Math.max(envInt('R_TIMEOUT_MS', 180_000), 600_000),
        signal: ctx.signal,
      })
      await writeLog(ctx, '_install-packages.out.txt', `${result.stdout}\n--- stderr ---\n${result.stderr}`)
      stillMissing = await findMissingPackages(r.path, missing, libDir, ctx.signal)
      installed = missing.filter((p) => !stillMissing.includes(p))
    }
  } catch (error) {
    if (ctx.signal.aborted) throw error
    console.warn(`[${ctx.paperId}] no se pudieron comprobar los paquetes de R: ${(error as Error).message}`)
  }
  if (stillMissing.length > 0) findings.push(missingPackagesFinding(scripts, texts, stillMissing))

  const runs: ScriptRun[] = []
  for (const [i, script] of scripts.entries()) {
    ctx.signal.throwIfAborted()
    const text = texts.get(script.path) ?? ''
    const scriptLines = splitLines(text)
    const libs = script.r?.libraries ?? []
    const packages = { installed: libs.filter((l) => installed.includes(l)), missing: libs.filter((l) => stillMissing.includes(l)) }
    const parent = sourcedBy.get(script.path)
    if (parent) {
      const run = emptyRun(script.path, 'skipped', `Sourced by ${parent}; runs as part of that script`, packages)
      artifacts.runs.push(run)
      runs.push({ run, scriptLines, logPath: null, attributed: [] })
      continue
    }
    ctx.progress({ message: `Running ${script.path} (${i + 1} of ${scripts.length})`, done: i, total: scripts.length })
    const result = await runOne(ctx, r, script.path, text, libDir, packages)
    artifacts.runs.push(result.run)
    runs.push({ ...result, scriptLines })
    const failure = runFailureFinding(result.run, scriptLines, result.logPath, result.attributed)
    if (failure) findings.push(failure)
  }
  ctx.progress({ done: scripts.length, total: scripts.length })
  return runs
}

async function runOne(
  ctx: CheckContext,
  r: RInfo,
  scriptPath: string,
  text: string,
  libDir: string,
  packages: { installed: string[]; missing: string[] },
): Promise<Omit<ScriptRun, 'scriptLines'>> {
  const scriptLines = splitLines(text)
  let target = join(ctx.filesDir, scriptPath)
  const safeName = scriptPath.replace(/[\\/]/g, '__')
  await mkdir(ctx.workDir, { recursive: true })

  // .Rmd: el código de los chunks queda en sus líneas originales (las demás en blanco).
  if (/\.rmd$/i.test(scriptPath)) {
    const { code, chunks } = rmdToR(text)
    if (chunks === 0) {
      return { run: emptyRun(scriptPath, 'skipped', 'No evaluated R chunks in this R Markdown file', packages), logPath: null, attributed: [] }
    }
    target = join(ctx.workDir, `${safeName}.R`)
    await writeFile(target, code, 'utf8')
  }

  const wrapper = join(ctx.workDir, `${safeName}.wrapper.R`)
  await writeFile(wrapper, buildWrapper(target, libDir), 'utf8')

  const before = await snapshotDir(ctx.filesDir, [LOG_DIR])
  const timeoutMs = envInt('R_TIMEOUT_MS', 180_000)
  const result = await runProcess(r.path, [wrapper], {
    cwd: ctx.filesDir,
    env: rEnv(libDir),
    timeoutMs,
    signal: ctx.signal,
  })
  if (result.aborted) ctx.signal.throwIfAborted()
  const after = await snapshotDir(ctx.filesDir, [LOG_DIR])

  const log = result.stderr.trim() ? `${result.stdout.replace(/\n?$/, '\n')}--- stderr ---\n${result.stderr}` : result.stdout
  const logPath = await writeLog(ctx, `${safeName}.out.txt`, log)
  const attributed = attributeOutput(result.stdout, scriptLines)

  const status: RRun['status'] = result.timedOut ? 'timeout' : result.exitCode === 0 ? 'ok' : 'error'
  const run: RRun = {
    script: scriptPath,
    status,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    stdout: tail(result.stdout, MAX_ARTIFACT_OUTPUT),
    stdoutStartLine: lineOffsetOfTail(result.stdout, MAX_ARTIFACT_OUTPUT),
    logPath,
    stderr: tail(result.stderr || result.spawnError || '', MAX_ARTIFACT_OUTPUT),
    outputs: changedFiles(before, after),
    installedPackages: packages.installed,
    missingPackages: packages.missing,
  }
  if (status === 'timeout') run.reason = `Timed out after ${Math.round(timeoutMs / 1000)} s`
  else if (status === 'error') run.reason = findScriptError(attributed)?.message ?? (result.spawnError || `Exit code ${result.exitCode}`)
  console.log(`[${ctx.paperId}] R ${scriptPath}: ${status} (${(result.durationMs / 1000).toFixed(1)}s, ${run.outputs.length} salida(s))`)
  return { run, logPath, attributed }
}

/** Guarda un log en `<carpeta del artículo>/_paper007/` y devuelve su ruta relativa. */
async function writeLog(ctx: CheckContext, name: string, text: string): Promise<string> {
  await mkdir(join(ctx.filesDir, LOG_DIR), { recursive: true })
  await writeFile(join(ctx.filesDir, LOG_DIR, name), text, 'utf8')
  return `${LOG_DIR}/${name}`
}

/** Scripts que otro script carga con source(): se ejecutan dentro de ese, no por separado. */
function sourcedScripts(paths: string[], texts: Map<string, string>): Map<string, string> {
  const result = new Map<string, string>()
  for (const [parent, text] of texts) {
    // source("R/helpers.R"), source(here("R", "helpers.R")), source(file.path("R", "helpers.R"))
    for (const m of text.matchAll(/\bsource\s*\(\s*(?:(?:here|file\.path)\s*\(([^)]*)\)|["']([^"']+)["'])/g)) {
      const literal = m[2] ?? [...(m[1] ?? '').matchAll(/["']([^"']+)["']/g)].at(-1)?.[1]
      if (!literal) continue
      const base = posix.basename(literal.replace(/\\/g, '/')).toLowerCase()
      for (const p of paths) {
        if (p !== parent && !result.has(p) && !result.has(parent) && posix.basename(p).toLowerCase() === base) result.set(p, parent)
      }
    }
  }
  return result
}

function emptyRun(script: string, status: RRun['status'], reason: string, packages = { installed: [] as string[], missing: [] as string[] }): RRun {
  return {
    script,
    status,
    exitCode: null,
    durationMs: 0,
    stdout: '',
    stderr: '',
    outputs: [],
    installedPackages: packages.installed,
    missingPackages: packages.missing,
    reason,
  }
}

// --- Tablas ---

type LoadedTable = { table: Table; rawLines?: string[] }

async function loadTables(ctx: CheckContext, paths: string[]): Promise<LoadedTable[]> {
  const out: LoadedTable[] = []
  for (const path of paths) {
    const abs = join(ctx.filesDir, path)
    try {
      const tables = await readTables(abs, path)
      const rawLines = /\.(?:csv|tsv)$/i.test(path) ? splitLines(await readFile(abs, 'utf8')) : undefined
      for (const table of tables) out.push({ table, rawLines })
    } catch (error) {
      console.warn(`[${ctx.paperId}] no se pudo leer ${path}: ${(error as Error).message}`)
    }
  }
  return out
}

function safeCandidates(table: Table): StatCandidate[] {
  try {
    return statCandidates(table)
  } catch {
    return []
  }
}

// --- Hallazgos ---

function claimSource(claim: Claim): SourceLocation {
  const source: SourceLocation = { type: 'paper', page: claim.page, section: claim.section }
  if (claim.quoteMatch === 'exact') source.quote = claim.quote
  const figure = claim.references.figures[0]
  const table = claim.references.tables[0]
  if (figure) source.figure = figure
  if (table) source.table = table
  return source
}

function describeEvidence(n: ClaimNumber, e: Evidence): string {
  if (e.origin === 'r-output' && e.source.type === 'file') {
    const code = e.script ? ` (\`${e.script.code.trim().slice(0, 120)}\`)` : ''
    return `${n.raw} matches line ${e.source.line} of the R output of ${e.script?.path ?? 'the script'}${e.script ? `, produced by line ${e.script.line}${code}` : ''}: "${e.source.quote}"`
  }
  return `${n.raw} matches the ${e.label}`
}

function reproducedFinding(claim: Claim, reproduced: { n: ClaimNumber; evidence: Evidence }[], missing: ClaimNumber[]): NewFinding {
  const sources: SourceLocation[] = []
  for (const { evidence } of reproduced) {
    sources.push(evidence.source)
    if (evidence.script) {
      sources.push({ type: 'file', path: evidence.script.path, line: evidence.script.line, quote: evidence.script.code.trim() })
    }
  }
  sources.push(claimSource(claim))
  const fromR = reproduced.some((r) => r.evidence.origin !== 'data')
  const total = reproduced.length + missing.length
  const lines = reproduced.map(({ n, evidence }) => describeEvidence(n, evidence))
  const partial = missing.length > 0
  if (partial) lines.push(`Not found in the outputs or data: ${missing.map((n) => n.raw).join(', ')}.`)
  return {
    check: 'data',
    claimIds: [claim.id],
    verdict: partial ? 'partially_supported' : 'supported',
    severity: partial ? 'minor' : 'info',
    title: partial
      ? `${reproduced.length} of ${total} numbers reproduced from the ${fromR ? 'R output' : 'data'}`
      : `Numbers reproduced from the ${fromR ? 'R output' : 'submitted data'}`,
    detail: lines.join('\n'),
    sources: dedupeSources(sources),
  }
}

function notReproducedFinding(claim: Claim, numbers: ClaimNumber[], artifacts: DataArtifacts, canJudge: boolean): NewFinding {
  const checked = [
    ...artifacts.runs.filter((r) => r.status === 'ok').map((r) => `the output of ${r.script}`),
    ...artifacts.datasets.map((d) => `${d.path}${d.sheet ? ` [${d.sheet}]` : ''}`),
  ]
  const sources: SourceLocation[] = [claimSource(claim)]
  for (const d of artifacts.datasets.slice(0, 3)) sources.push({ type: 'file', path: d.path, ...(d.sheet ? { sheet: d.sheet } : {}) })
  const values = numbers.map((n) => n.raw).join(', ')
  if (!canJudge) {
    return {
      check: 'data',
      claimIds: [claim.id],
      verdict: 'unverifiable',
      severity: 'info',
      title: 'Numbers could not be checked: the R scripts did not run',
      detail: `${values} did not match any descriptive statistic of the data, and the analysis scripts could not be run to reproduce model results.`,
      sources: dedupeSources(sources),
    }
  }
  return {
    check: 'data',
    claimIds: [claim.id],
    verdict: 'unsupported',
    severity: 'minor',
    title: 'Numbers not reproduced by the submitted data or code',
    detail: `${values} did not match (within rounding) any value in ${checked.length > 0 ? checked.slice(0, 6).join(', ') : 'the submitted files'}.`,
    sources: dedupeSources(sources),
  }
}

function runFailureFinding(run: RRun, scriptLines: string[], logPath: string | null, attributed: AttributedLine[]): NewFinding | null {
  if (run.status !== 'error' && run.status !== 'timeout') return null
  const sources: SourceLocation[] = []
  const error = findScriptError(attributed)
  const lastLine = error?.scriptLine ?? [...attributed].reverse().find((l) => l.scriptLine !== null)?.scriptLine ?? null
  const code = lastLine ? scriptLines[lastLine - 1] : undefined
  if (lastLine && code !== undefined && code.trim()) sources.push({ type: 'file', path: run.script, line: lastLine, quote: code.trim() })
  else sources.push({ type: 'file', path: run.script })
  if (logPath && error) sources.push({ type: 'file', path: logPath, line: error.logLine, quote: error.message.trim() })
  else if (logPath) sources.push({ type: 'file', path: logPath })

  const where = lastLine ? ` at line ${lastLine}${code?.trim() ? ` (\`${code.trim().slice(0, 120)}\`)` : ''}` : ''
  if (run.status === 'timeout') {
    return {
      check: 'data',
      claimIds: [],
      verdict: 'unverifiable',
      severity: 'major',
      title: `Script ${run.script} did not finish in time`,
      detail: `${run.reason ?? 'Timed out'}; it was last running${where || ' an unknown statement'}. Its results could not be reproduced.`,
      sources,
    }
  }
  const message = error?.message ?? run.reason ?? `exit code ${run.exitCode}`
  return {
    check: 'data',
    claimIds: [],
    verdict: 'unverifiable',
    severity: 'major',
    title: `Script ${run.script} failed`,
    detail: `R stopped${where} with: ${message}${run.missingPackages.length > 0 ? `\nMissing R packages: ${run.missingPackages.join(', ')}.` : ''}`,
    sources,
  }
}

function missingPackagesFinding(scripts: CheckContext['submission']['files'], texts: Map<string, string>, missing: string[]): NewFinding {
  const sources: SourceLocation[] = []
  for (const pkg of missing) {
    for (const s of scripts) {
      const lines = splitLines(texts.get(s.path) ?? '')
      const idx = lines.findIndex((l) => new RegExp(`\\b(?:library|require|requireNamespace)\\s*\\(\\s*["']?${pkg.replace(/\./g, '\\.')}\\b|\\b${pkg.replace(/\./g, '\\.')}::`).test(l))
      if (idx >= 0) {
        sources.push({ type: 'file', path: s.path, line: idx + 1, quote: lines[idx]!.trim() })
        break
      }
    }
  }
  if (sources.length === 0) sources.push({ type: 'file', path: scripts[0]!.path })
  return {
    check: 'data',
    claimIds: [],
    verdict: 'unverifiable',
    severity: 'minor',
    title: `R package${missing.length === 1 ? '' : 's'} not available: ${missing.join(', ')}`,
    detail: `The scripts load ${missing.join(', ')}, which ${missing.length === 1 ? 'is' : 'are'} not installed and could not be installed from CRAN (it may be a Bioconductor/GitHub package, or the network is unavailable).`,
    sources: sources.slice(0, MAX_SOURCES),
  }
}

/** Datos leídos por los scripts que no se enviaron (ni aparecieron tras ejecutar los scripts). */
function missingDataFindings(ctx: CheckContext, scripts: CheckContext['submission']['files'], runs: ScriptRun[]): NewFinding[] {
  const findings: NewFinding[] = []
  // Lo que escribe algún script (write.csv, saveRDS...) es un resultado intermedio, no un dato que falte.
  const written = new Set<string>()
  for (const r of runs) {
    for (const line of r.scriptLines) {
      if (!WRITE_CALL.test(line)) continue
      for (const m of line.matchAll(/["']([^"']+)["']/g)) written.add(posix.basename(m[1]!.replace(/\\/g, '/')).toLowerCase())
    }
  }
  for (const s of scripts) {
    const missing = (s.r?.dataFiles ?? []).filter(
      (d) => !d.found && !existsOnDisk(ctx.filesDir, s.path, d.path) && !written.has(posix.basename(d.path.replace(/\\/g, '/')).toLowerCase()),
    )
    if (missing.length === 0) continue
    const lines = runs.find((r) => r.run.script === s.path)?.scriptLines ?? []
    const sources: SourceLocation[] = missing.slice(0, MAX_SOURCES).map((d) => {
      const code = lines[d.line - 1]?.trim()
      return code ? { type: 'file', path: s.path, line: d.line, quote: code } : { type: 'file', path: s.path, line: d.line }
    })
    const names = [...new Set(missing.map((d) => d.path))]
    findings.push({
      check: 'data',
      claimIds: [],
      verdict: 'unverifiable',
      severity: 'minor',
      title: `${s.path} reads ${names.length === 1 ? 'a data file' : `${names.length} data files`} that ${names.length === 1 ? 'was' : 'were'} not submitted`,
      detail: `Missing: ${names.join(', ')}. Results that depend on ${names.length === 1 ? 'it' : 'them'} cannot be reproduced.`,
      sources,
    })
  }
  return findings
}

function existsOnDisk(filesDir: string, scriptPath: string, dataPath: string): boolean {
  const clean = dataPath.replace(/\\/g, '/').replace(/^\.\//, '')
  if (/^(?:[A-Za-z]:|\/)/.test(clean)) return false
  return existsSync(join(filesDir, clean)) || existsSync(join(filesDir, posix.dirname(scriptPath), clean))
}

function dedupeSources(sources: SourceLocation[]): SourceLocation[] {
  const seen = new Set<string>()
  const out: SourceLocation[] = []
  for (const s of sources) {
    const key = JSON.stringify(s)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(s)
  }
  // La ubicación en el artículo siempre se conserva (va la última).
  if (out.length <= MAX_SOURCES) return out
  return [...out.slice(0, MAX_SOURCES - 1), out.at(-1)!]
}

// --- LLM ---

const dataRelatedSchema = z.object({ dataRelated: z.boolean() })
const { $schema: _ignored, ...dataRelatedJsonSchema } = z.toJSONSchema(dataRelatedSchema)

async function askDataRelated(claim: Claim, names: string[], signal: AbortSignal): Promise<boolean> {
  try {
    const raw = await completeJson({
      messages: [
        { role: 'system', content: DATA_RELATED_SYSTEM_PROMPT },
        { role: 'user', content: buildDataRelatedPrompt({ statement: claim.statement, section: claim.section, variables: names }) },
      ],
      schema: dataRelatedJsonSchema,
      signal,
    })
    const related = dataRelatedSchema.parse(JSON.parse(raw)).dataRelated
    console.log(`[${claim.paperId}] ¿${claim.id} habla de los datos? ${related ? 'sí' : 'no'} (modelo)`)
    return related
  } catch (error) {
    if (signal.aborted) throw error
    // Sin respuesta del modelo: los resultados con números se consideran sobre los datos.
    console.warn(`[${claim.paperId}] clasificación de ${claim.id} no disponible: ${(error as Error).message}`)
    return claim.type === 'result' || claim.type === 'comparison'
  }
}

// --- Utilidades ---

function isInternal(path: string): boolean {
  return path === LOG_DIR || path.startsWith(`${LOG_DIR}/`)
}

function splitLines(text: string): string[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

/** Orden natural: "2_model.R" antes que "10_plots.R". */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
}

/** Línea (1-based) del texto original donde empieza lo que devuelve `tail`. */
function lineOffsetOfTail(text: string, max: number): number {
  const kept = tail(text, max)
  const dropped = text.slice(0, text.length - kept.length)
  return 1 + (dropped.match(/\n/g)?.length ?? 0)
}

/** Últimos `max` caracteres, empezando en un salto de línea. */

function tail(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(text.length - max)
  const nl = cut.indexOf('\n')
  return nl >= 0 ? cut.slice(nl + 1) : cut
}
