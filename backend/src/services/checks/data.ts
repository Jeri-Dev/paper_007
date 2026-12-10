// Verificación 3: datos y código. Ejecuta los scripts de R (con eco) y de Python (con un envoltorio
// que marca cada línea de salida con su línea de código), calcula estadísticas de los CSV/XLSX y
// compara los números de las afirmaciones con las salidas y los datos. Tres veredictos: `verified`
// (número reproducido), `contradicted` (la misma cantidad calculada da otro valor) y `cannot_assess`.

import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join, posix, resolve, sep } from 'node:path'
import * as z from 'zod'
import { config, env, envBool, envInt, isApiLlm } from '../../config.js'
import {
  assessNumber,
  assessTableRow,
  claimNumbers,
  contextVariables,
  dataRelatedness,
  describeQuantityText,
  mentionedNames,
  quantityContext,
  statCandidates,
  type CellAssessment,
  type ClaimNumber,
  type Comparable,
  type Evidence,
  type MatchInputs,
  type NumberAssessment,
  type OutputLine,
  type Quantity,
  type StatCandidate,
} from '../../lib/data-match.js'
import { columnsOf, columnStats, datasetStats, parseNumber, readTables, roundStats, type Table } from '../../lib/data-stats.js'
import { pythonImports } from '../../lib/inventory.js'
import { completeJson } from '../../lib/llm.js'
import {
  buildPyWrapper,
  detectPython,
  findMissingModules,
  moduleName,
  parsePythonOutput,
  pipInstall,
  pipName,
  pyEnv,
  relativizePaths,
  runningLine,
  type PythonInfo,
} from '../../lib/py-runner.js'
import {
  attributeOutput,
  buildWrapper,
  changedFiles,
  detectR,
  type Snapshot,
  findMissingPackages,
  findScriptError,
  installPackages,
  rEnv,
  rmdToR,
  runProcess,
  snapshotDir,
  type AttributedLine,
  type RInfo,
  type ScriptError,
} from '../../lib/r-runner.js'
import { buildDataRelatedPrompt, DATA_RELATED_SYSTEM_PROMPT } from '../../prompts/data.js'
import type { Claim } from '../claims.js'
import { verifyLlmMaxCalls } from '../verify/settings.js'
import type { Check, CheckContext, DataArtifacts, NewFinding, RRun, SourceLocation } from './types.js'

/** Carpeta (dentro de la del artículo) con los logs de R/Python; la interfaz los sirve como archivos. */
export const LOG_DIR = '_paper007'
const MAX_ARTIFACT_OUTPUT = 20_000
const MAX_LLM_CALLS = 15
const MAX_SOURCES = 8
/** Filas máximas de una tabla generada por un script para tratarla como tabla de resultados. */
const MAX_RESULT_ROWS = 50
const TABLE_EXT = /\.(?:csv|tsv|xlsx)$/i
const R_WRITE_CALL = /\b(?:write\.csv2?|write_csv2?|write\.table|write_delim|write_tsv|fwrite|saveRDS|write_rds|save|ggsave|write_xlsx|writexl::write_xlsx|sink|png|pdf|jpeg|svg)\s*\(/
const PY_WRITE_CALL =
  /\.(?:to_csv|to_excel|to_parquet|to_json|to_pickle|to_feather|savefig|write_text|write_bytes)\s*\(|\b(?:np|numpy)\.(?:savetxt|save|savez)\s*\(|\b(?:json|pickle|joblib)\.dump\s*\(|\bsavefig\s*\(|\bopen\s*\([^)]*,\s*(?:mode\s*=\s*)?["'][rbt+]*[wax]/
/** Carpetas que crean los intérpretes y no son resultados. */
const NOT_OUTPUT = /(?:^|\/)(?:__pycache__|\.ipynb_checkpoints|\.Rproj\.user)\//

type ScriptFile = CheckContext['submission']['files'][number]
type Language = 'r' | 'python'

type ScriptRun = {
  run: RRun
  /** Líneas del script original (para citar código). */
  scriptLines: string[]
  logPath: string | null
  attributed: AttributedLine[]
  error: ScriptError | null
}

const languageOf = (f: ScriptFile): Language => (f.kind === 'python-script' ? 'python' : 'r')
const LANGUAGE_NAME: Record<Language, string> = { r: 'R', python: 'Python' }

export const runDataCheck: Check<DataArtifacts> = async (ctx) => {
  const files = ctx.submission.files.filter((f) => !isInternal(f.path))
  const scripts = files.filter((f) => f.kind === 'r-script' || f.kind === 'python-script').sort((a, b) => naturalCompare(a.path, b.path))
  const dataFiles = files.filter((f) => f.kind === 'csv' || f.kind === 'xlsx' || (f.kind === 'data-other' && TABLE_EXT.test(f.path)))
  if (scripts.length === 0 && dataFiles.length === 0) {
    return { status: 'skipped', reason: 'No R or Python scripts or data files (CSV/XLSX) were submitted', findings: [] }
  }

  const artifacts: DataArtifacts = { rAvailable: false, rVersion: null, pythonAvailable: false, pythonVersion: null, runs: [], datasets: [], matches: [] }
  const findings: NewFinding[] = []

  // 1) Ejecutar los scripts (R y Python, en orden natural de ruta) en una copia de la carpeta del
  //    artículo: los archivos enviados no se modifican nunca.
  const runs = scripts.length > 0 ? await runScripts(ctx, scripts, artifacts, findings) : []
  ctx.signal.throwIfAborted()
  findings.push(...generationClaimFindings(ctx, findings))

  // 2) Estadísticas de los datos de entrada y de las tablas que generaron los scripts.
  const outputTables = [...new Set(runs.flatMap((r) => r.run.outputs))].filter((p) => TABLE_EXT.test(p) && !isInternal(p))
  const inputPaths = dataFiles.map((f) => f.path).filter((p) => !outputTables.includes(p))
  ctx.progress({ message: `Computing statistics for ${inputPaths.length + outputTables.length} data file(s)` })
  const inputTables = await loadTables(ctx, inputPaths)
  const generated = await loadTables(ctx, outputTables)
  for (const t of [...inputTables, ...generated]) artifacts.datasets.push(roundStats(datasetStats(t.table)))

  // 3) Archivos de datos que piden los scripts y no están (ni los generó otro script).
  findings.push(...missingDataFindings(ctx, scripts, runs))

  // 3b) Lo que dicen los autores de los datos (README/notas): transcripciones de cifras publicadas, acceso controlado.
  const notes = authorDataNotes(ctx.contextDocs)
  findings.push(...notes.findings)

  // 4) Números de las afirmaciones frente a salidas y datos.
  const outputLines: OutputLine[] = runs.flatMap((r) =>
    r.logPath
      ? r.attributed
          .filter((l) => l.kind === 'output' && l.text.trim() !== '' && !(r.run.language === 'r' && /^Error\b/.test(l.text)))
          .map((l) => ({
            logPath: r.logPath!,
            line: l.line,
            text: l.text,
            script: r.run.script,
            scriptLine: l.scriptLine,
            scriptCode: l.scriptLine ? (r.scriptLines[l.scriptLine - 1] ?? null) : null,
            language: r.run.language,
          }))
      : [],
  )
  // Tablas pequeñas generadas por los scripts son resultados (se buscan celda a celda); las grandes son
  // datos derivados (p. ej. un CSV limpio) y se usan, como los de entrada, a través de sus estadísticas.
  const resultTables = generated.filter((t) => t.table.rows.length <= MAX_RESULT_ROWS)
  const derivedTables = generated.filter((t) => t.table.rows.length > MAX_RESULT_ROWS)
  const stats: StatCandidate[] = [...inputTables, ...derivedTables].flatMap((t) => safeCandidates(t.table))
  const variables = contextVariables(ctx.contextDocs)
  const quantities = quantityContext(stats, variables)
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
  // VERIFY_LLM_MAX_CALLS=0 (solo determinista) también apaga esta pregunta al modelo.
  const maxLlmCalls = Math.min(MAX_LLM_CALLS, verifyLlmMaxCalls())
  for (const [i, claim] of ctx.claims.entries()) {
    ctx.signal.throwIfAborted()
    const mentions = mentionedNames(`${claim.statement} ${claim.quote}`, names, variables)
    const inputs: MatchInputs = { outputLines, resultTables, stats, mentions, quantities, allowContradiction: mayContradict(claim) }

    // Fila de una tabla del artículo: cada celda es una cantidad (nivel de la fila × cabecera de la columna).
    if (claim.tableRow) {
      const cells = assessTableRow(claim.tableRow, inputs)
      for (const c of cells) if (c.result.status === 'reproduced') artifacts.matches.push({ claimId: claim.id, value: c.value, source: c.result.evidence.source })
      const finding = tableRowFinding(claim, cells)
      if (finding) findings.push(finding)
      ctx.progress({ done: i + 1, total: ctx.claims.length })
      continue
    }

    let text = claim.quote
    let numbers = claimNumbers(text)
    if (numbers.length === 0) numbers = claimNumbers((text = claim.statement))
    if (numbers.length === 0) continue
    // El enunciado (reformulado por el modelo) suele nombrar la variable que la cita omite
    // ("La puntuación media fue 5.3" → "La puntuación media de valoración general fue 5.3").
    const statementNumbers = text === claim.statement ? [] : claimNumbers(claim.statement)

    const reproduced: { n: ClaimNumber; evidence: Evidence }[] = []
    const contradicted: { n: ClaimNumber; quantity: Quantity | null; computed: Comparable[]; description?: string }[] = []
    const notFound: ClaimNumber[] = []
    for (const n of numbers) {
      let a: NumberAssessment = assessNumber(n, text, numbers, inputs)
      const same = statementNumbers.find((x) => x.raw === n.raw && x.threshold === n.threshold)
      if (a.status === 'not_found' && same) {
        const b = assessNumber(same, claim.statement, statementNumbers, inputs)
        if (b.status !== 'not_found') a = b
      }
      if (a.status === 'reproduced') reproduced.push({ n, evidence: a.evidence })
      else if (a.status === 'contradicted') contradicted.push({ n, quantity: a.quantity, computed: a.computed, ...(a.description ? { description: a.description } : {}) })
      else if (!n.threshold) notFound.push(n)
    }
    for (const { n, evidence } of reproduced) artifacts.matches.push({ claimId: claim.id, value: n.raw, source: evidence.source })

    if (contradicted.length > 0) {
      findings.push(contradictedFinding(claim, contradicted, reproduced, notFound))
    } else if (reproduced.length > 0) {
      const finding = reproducedFinding(claim, reproduced, notFound)
      // Datos que transcriben las cifras publicadas: coincidir con ellos no es una reproducción independiente.
      findings.push(notes.transcribed && reproduced.every((r) => r.evidence.origin === 'data') ? asTranscription(finding) : finding)
    } else if (notFound.length > 0) {
      let related = dataRelatedness(claim, true, mentions)
      // El modelo local pequeño (llama3.2:3b) responde "no" a casi todo en esta tarea: solo se
      // consulta a un modelo por API; con Ollama, los resultados/comparaciones con números cuentan como datos.
      if (related === 'unsure' && isApiLlm(config.llm) && llmCalls < maxLlmCalls) {
        llmCalls++
        related = (await askDataRelated(claim, names, ctx.signal)) ? 'yes' : 'no'
      } else if (related === 'unsure') {
        related = claim.type === 'result' || claim.type === 'comparison' ? 'yes' : 'no'
      }
      if (related === 'yes') findings.push(notReproducedFinding(claim, notFound, artifacts, canJudgeMissing))
    }
    ctx.progress({ done: i + 1, total: ctx.claims.length })
  }

  const ok = runs.filter((r) => r.run.status === 'ok').length
  const contradictions = findings.filter((f) => f.verdict === 'contradicted').length
  console.log(
    `[${ctx.paperId}] datos: ${runs.length} script(s) (${ok} ok), ${artifacts.datasets.length} tabla(s), ${artifacts.matches.length} número(s) reproducidos, ${contradictions} contradicción(es), ${findings.length} hallazgo(s)`,
  )
  return { status: 'completed', findings, artifacts }
}

// --- Notas de los autores sobre los datos ---

/** "CSVs made from the paper's published summary numbers", "transcribed from the article"... */
const TRANSCRIBED =
  /\b(?:made|built|created|derived|taken|transcribed|extracted|compiled|copied|reconstructed)\s+from\s+the\s+(?:paper|article|publi\w+)|\bpublished\s+summary\s+(?:numbers|statistics|values|data)\b|\btranscri(?:bed|ption)s?\s+(?:of|from)\s+the\s+(?:paper|article|publi\w+)/i
const CONTROLLED = /\bcontrolled[- ]access\b|\bdbgap\b|\bdata use agreement\b|\brestricted[- ]access\b/i
const ON_REQUEST = /\bavailable\s+(?:up)?on\s+(?:reasonable\s+)?request\b/i

type FileSource = Extract<SourceLocation, { type: 'file' }>

function noteSource(docs: CheckContext['contextDocs'], re: RegExp): FileSource | null {
  for (const doc of docs) {
    const lines = splitLines(doc.text)
    const idx = lines.findIndex((l) => re.test(l))
    if (idx >= 0) return { type: 'file', path: doc.path, line: idx + 1, quote: lines[idx]!.trim().slice(0, 400) }
  }
  return null
}

/**
 * Notas de los autores (Markdown de contexto) que limitan lo que se puede reproducir: los datos entregados
 * son transcripciones de las cifras publicadas, o los datos individuales están en acceso controlado / a petición.
 */
export function authorDataNotes(docs: CheckContext['contextDocs']): { transcribed: boolean; findings: NewFinding[] } {
  const findings: NewFinding[] = []
  const transcribed = noteSource(docs, TRANSCRIBED)
  if (transcribed) {
    findings.push({
      check: 'data',
      claimIds: [],
      verdict: 'cannot_assess',
      severity: 'info',
      title: "The submitted data are transcriptions of the paper's published numbers",
      detail: `The authors' notes say the data files were made from the published results (${transcribed.path}, line ${transcribed.line}), so matching them is not an independent reproduction of the analysis.`,
      sources: [transcribed],
    })
  }
  const controlled = noteSource(docs, CONTROLLED)
  const onRequest = controlled ? null : noteSource(docs, ON_REQUEST)
  const access = controlled ?? onRequest
  if (access) {
    findings.push({
      check: 'data',
      claimIds: [],
      verdict: 'cannot_assess',
      severity: 'info',
      title: controlled ? 'Participant-level data are under controlled access and were not submitted' : 'Participant-level data are only available on request and were not submitted',
      detail: `According to the authors' notes (${access.path}, line ${access.line ?? '?'}), the underlying data cannot be included, so the analysis cannot be re-run from raw data.`,
      sources: [access],
    })
  }
  return { transcribed: Boolean(transcribed), findings }
}

function asTranscription(finding: NewFinding): NewFinding {
  return {
    ...finding,
    verdict: 'cannot_assess',
    severity: 'info',
    title: 'Values match the submitted data, which transcribe the published numbers (not an independent reproduction)',
    detail: `${finding.detail}\nThe authors' notes say these data were made from the published results, so the match only shows that the transcription agrees with the paper.`,
  }
}

/** Afirmaciones de fondo, citadas o de la introducción no se contrastan con los datos del propio estudio. */
function mayContradict(claim: Claim): boolean {
  if (claim.type === 'background' || (claim.citedReferences?.length ?? 0) > 0) return false
  return !(claim.section && /intro|background|related work|literature/i.test(claim.section))
}

// --- Ejecución ---

/**
 * Los autores rara vez suben las carpetas de salida vacías (`results/`, `figures/`), y los scripts
 * fallan al escribir en ellas. Se crean las carpetas de las rutas relativas que aparecen en los scripts
 * (solo dentro de la carpeta del artículo; crear una carpeta vacía de más es inofensivo).
 */
async function createOutputDirs(filesDir: string, scriptTexts: string[]) {
  const root = resolve(filesDir)
  const literal = /["']([\w.\-/]+\/[\w.\-]+\.[A-Za-z0-9]{1,8})["']/g
  for (const text of scriptTexts) {
    for (const match of text.matchAll(literal)) {
      const relPath = match[1]!
      if (relPath.startsWith('/') || relPath.split('/').includes('..')) continue
      const dir = resolve(root, posix.dirname(relPath))
      if (dir !== root && dir.startsWith(root + sep) && !existsSync(dir)) await mkdir(dir, { recursive: true })
    }
  }
}

type RSetup = { kind: 'r'; info: RInfo; libDir: string; installed: string[]; missing: string[] }
type PySetup = { kind: 'python'; info: PythonInfo; libDir: string; installed: string[]; missing: string[]; local: Set<string> }

async function runScripts(ctx: CheckContext, scripts: ScriptFile[], artifacts: DataArtifacts, findings: NewFinding[]): Promise<ScriptRun[]> {
  const texts = new Map<string, string>()
  for (const s of scripts) texts.set(s.path, await readFile(join(ctx.filesDir, s.path), 'utf8').catch(() => ''))
  const sandbox = await createSandbox(ctx)
  try {
    await createOutputDirs(sandbox.dir, [...texts.values()])
    return await runAllScripts(ctx, scripts, texts, sandbox, artifacts, findings)
  } finally {
    await rm(sandbox.dir, { recursive: true, force: true }).catch(() => {})
  }
}

async function runAllScripts(
  ctx: CheckContext,
  scripts: ScriptFile[],
  texts: Map<string, string>,
  sandbox: Sandbox,
  artifacts: DataArtifacts,
  findings: NewFinding[],
): Promise<ScriptRun[]> {
  const rScripts = scripts.filter((s) => languageOf(s) === 'r')
  const pyScripts = scripts.filter((s) => languageOf(s) === 'python')

  const r = rScripts.length > 0 ? await prepareR(ctx, rScripts, texts, artifacts, findings) : null
  const py = pyScripts.length > 0 ? await preparePython(ctx, pyScripts, texts, artifacts, findings) : null
  const sourcedBy = sourcedScripts(
    rScripts.map((s) => s.path),
    new Map(rScripts.map((s) => [s.path, texts.get(s.path) ?? ''])),
  )
  const importedBy = importedScripts(pyScripts.map((s) => s.path), texts)

  const runs: ScriptRun[] = []
  const record = (run: RRun, scriptLines: string[], rest: Partial<ScriptRun> = {}) => {
    artifacts.runs.push(run)
    runs.push({ run, scriptLines, logPath: null, attributed: [], error: null, ...rest })
  }
  for (const [i, script] of scripts.entries()) {
    ctx.signal.throwIfAborted()
    const language = languageOf(script)
    const text = texts.get(script.path) ?? ''
    const scriptLines = splitLines(text)
    const setup = language === 'r' ? r : py
    if (typeof setup === 'string') {
      record(emptyRun(script.path, language, 'skipped', setup), scriptLines)
      continue
    }
    const used = language === 'r' ? (script.r?.libraries ?? []) : scriptModules(script, text)
    const packages = setup ? { installed: used.filter((l) => setup.installed.includes(l)), missing: used.filter((l) => setup.missing.includes(l)) } : undefined
    const parent = language === 'r' ? sourcedBy.get(script.path) : importedBy.get(script.path)
    if (parent) {
      const why = language === 'r' ? `Sourced by ${parent}; runs as part of that script` : `Imported by ${parent}; runs as part of that script`
      record(emptyRun(script.path, language, 'skipped', why, packages), scriptLines)
      continue
    }
    if (language === 'python' && /(?:^|\/)__init__\.py$/i.test(script.path)) {
      record(emptyRun(script.path, language, 'skipped', 'Package initializer (__init__.py); not run on its own', packages), scriptLines)
      continue
    }
    ctx.progress({ message: `Running ${script.path} (${i + 1} of ${scripts.length})`, done: i, total: scripts.length })
    const result =
      setup!.kind === 'r'
        ? await runOneR(ctx, sandbox, setup as RSetup, script.path, text, packages!)
        : await runOnePython(ctx, sandbox, setup as PySetup, script.path, packages!)
    // Archivos enviados que el script reescribió o borró: se comparan con el original (y se restauran antes del siguiente).
    for (const path of result.changes.submitted) findings.push(await regenerationFinding(ctx, sandbox, script.path, scriptLines, language, path))
    // Archivos nuevos: se copian a la carpeta del artículo para poder enlazarlos como fuentes.
    result.run.outputs = await publishOutputs(ctx, sandbox, result.run.outputs)
    artifacts.runs.push(result.run)
    runs.push({ run: result.run, logPath: result.logPath, attributed: result.attributed, error: result.error, scriptLines })
    const failure = runFailureFinding(result.run, scriptLines, result.logPath, result.attributed, result.error)
    if (failure) findings.push(failure)
  }
  ctx.progress({ done: scripts.length, total: scripts.length })
  return runs
}

/** Localiza R e instala los paquetes que falten. Devuelve el motivo (string) si no se pueden ejecutar. */
async function prepareR(ctx: CheckContext, scripts: ScriptFile[], texts: Map<string, string>, artifacts: DataArtifacts, findings: NewFinding[]): Promise<RSetup | string> {
  const enabled = envBool('R_ENABLED', true)
  ctx.progress({ message: 'Checking the R installation' })
  const r = enabled ? await detectR() : null
  artifacts.rAvailable = r !== null
  artifacts.rVersion = r?.version ?? null
  if (!enabled) return 'R execution is disabled (R_ENABLED=false)'
  if (!r) return 'R is not installed (Rscript not found; set RSCRIPT_PATH)'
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
  if (stillMissing.length > 0) findings.push(missingPackagesFinding('r', scripts, texts, stillMissing))
  return { kind: 'r', info: r, libDir, installed, missing: stillMissing }
}

/** Módulos que usa un script de Python (imports + dependencias implícitas de pandas para Excel/Parquet). */
function scriptModules(script: ScriptFile, text: string): string[] {
  const imports = script.python?.imports ?? [...new Set(pythonImports(text).filter((i) => !i.module.startsWith('.')).map((i) => i.module.split('.')[0]!))]
  const extra: string[] = []
  if (imports.includes('pandas')) {
    if (/\b(?:read_excel|to_excel|ExcelWriter)\s*\(/.test(text)) extra.push('openpyxl')
    if (/\b(?:read_parquet|to_parquet)\s*\(/.test(text)) extra.push('pyarrow')
  }
  return [...new Set([...imports, ...extra])]
}

/** Nombres de módulos locales: archivos .py del envío y carpetas que los contienen (paquetes). */
function localModules(scripts: ScriptFile[]): Set<string> {
  const names = new Set<string>()
  for (const s of scripts) {
    const parts = s.path.split('/')
    names.add(moduleName(s.path))
    for (const dir of parts.slice(0, -1)) names.add(dir)
  }
  return names
}

/** Localiza Python e instala (pip --target) los paquetes que falten. Devuelve el motivo si no se puede ejecutar. */
async function preparePython(
  ctx: CheckContext,
  scripts: ScriptFile[],
  texts: Map<string, string>,
  artifacts: DataArtifacts,
  findings: NewFinding[],
): Promise<PySetup | string> {
  const enabled = envBool('PYTHON_ENABLED', true)
  ctx.progress({ message: 'Checking the Python installation' })
  const py = enabled ? await detectPython() : null
  artifacts.pythonAvailable = py !== null
  artifacts.pythonVersion = py?.version ?? null
  if (!enabled) return 'Python execution is disabled (PYTHON_ENABLED=false)'
  if (!py) return 'Python 3 is not installed (python not found; set PYTHON_PATH)'
  console.log(`[${ctx.paperId}] Python ${py.version ?? '?'} en ${py.path}`)

  const libDir = join(config.dataDir, 'cache', 'py-lib')
  await mkdir(libDir, { recursive: true })
  await mkdir(ctx.workDir, { recursive: true })
  const local = localModules(scripts)
  const wanted = [...new Set(scripts.flatMap((s) => scriptModules(s, texts.get(s.path) ?? '')))].filter((m) => !local.has(m))
  let installed: string[] = []
  let stillMissing: string[] = []
  try {
    const check = (names: string[]) => findMissingModules(py.path, names, libDir, { cwd: ctx.workDir, signal: ctx.signal })
    const missing = await check(wanted)
    stillMissing = missing
    const installable = missing.filter((m) => pipName(m) !== null)
    if (installable.length > 0 && envBool('PY_AUTO_INSTALL', true)) {
      const pip = [...new Set(installable.map((m) => pipName(m)!))]
      ctx.progress({ message: `Installing ${pip.length} Python package${pip.length === 1 ? '' : 's'} (${pip.join(', ')})` })
      console.log(`[${ctx.paperId}] instalando paquetes de Python: ${pip.join(', ')}`)
      const timeoutMs = Math.max(envInt('PY_TIMEOUT_MS', 180_000), 600_000)
      const logs: string[] = []
      let result = await pipInstall(py.path, pip, libDir, { timeoutMs, signal: ctx.signal })
      logs.push(`$ pip install ${pip.join(' ')}\n${result.stdout}\n--- stderr ---\n${result.stderr || result.spawnError || ''}`)
      stillMissing = await check(missing)
      // Un paquete que no existe hace fallar toda la instalación: se reintentan uno a uno.
      if (result.exitCode !== 0 && pip.length > 1) {
        for (const m of installable.filter((x) => stillMissing.includes(x))) {
          ctx.signal.throwIfAborted()
          result = await pipInstall(py.path, [pipName(m)!], libDir, { timeoutMs, signal: ctx.signal })
          logs.push(`$ pip install ${pipName(m)}\n${result.stdout}\n--- stderr ---\n${result.stderr || result.spawnError || ''}`)
        }
        stillMissing = await check(missing)
      }
      await writeLog(ctx, '_install-python-packages.out.txt', logs.join('\n\n'))
      installed = missing.filter((p) => !stillMissing.includes(p))
    }
  } catch (error) {
    if (ctx.signal.aborted) throw error
    console.warn(`[${ctx.paperId}] no se pudieron comprobar los paquetes de Python: ${(error as Error).message}`)
  }
  if (stillMissing.length > 0) findings.push(missingPackagesFinding('python', scripts, texts, stillMissing))
  return { kind: 'python', info: py, libDir, installed, missing: stillMissing, local }
}

type OneRun = Omit<ScriptRun, 'scriptLines'> & { changes: SandboxChanges }

async function runOneR(
  ctx: CheckContext,
  sandbox: Sandbox,
  setup: RSetup,
  scriptPath: string,
  text: string,
  packages: { installed: string[]; missing: string[] },
): Promise<OneRun> {
  const scriptLines = splitLines(text)
  let target = join(sandbox.dir, scriptPath)
  const safeName = scriptPath.replace(/[\\/]/g, '__')
  await mkdir(ctx.workDir, { recursive: true })

  // .Rmd: el código de los chunks queda en sus líneas originales (las demás en blanco).
  if (/\.rmd$/i.test(scriptPath)) {
    const { code, chunks } = rmdToR(text)
    if (chunks === 0) {
      return {
        run: emptyRun(scriptPath, 'r', 'skipped', 'No evaluated R chunks in this R Markdown file', packages),
        logPath: null,
        attributed: [],
        error: null,
        changes: { submitted: [], outputs: [] },
      }
    }
    target = join(ctx.workDir, `${safeName}.R`)
    await writeFile(target, code, 'utf8')
  }

  const wrapper = join(ctx.workDir, `${safeName}.wrapper.R`)
  await writeFile(wrapper, buildWrapper(target, setup.libDir), 'utf8')

  const timeoutMs = envInt('R_TIMEOUT_MS', 180_000)
  const { result, changes } = await inSandbox(sandbox, () =>
    runProcess(setup.info.path, [wrapper], { cwd: sandbox.dir, env: rEnv(setup.libDir), timeoutMs, signal: ctx.signal }),
  )
  if (result.aborted) ctx.signal.throwIfAborted()

  const log = result.stderr.trim() ? `${result.stdout.replace(/\n?$/, '\n')}--- stderr ---\n${result.stderr}` : result.stdout
  const logPath = await writeLog(ctx, `${safeName}.out.txt`, log)
  const attributed = attributeOutput(result.stdout, scriptLines)
  const error = findScriptError(attributed)
  const run = finishRun(scriptPath, 'r', result, result.stdout, logPath, changes.outputs, packages, timeoutMs, error)
  console.log(`[${ctx.paperId}] R ${scriptPath}: ${run.status} (${(result.durationMs / 1000).toFixed(1)}s, ${run.outputs.length} salida(s))`)
  return { run, logPath, attributed, error, changes }
}

async function runOnePython(
  ctx: CheckContext,
  sandbox: Sandbox,
  setup: PySetup,
  scriptPath: string,
  packages: { installed: string[]; missing: string[] },
): Promise<OneRun> {
  const safeName = scriptPath.replace(/[\\/]/g, '__')
  await mkdir(ctx.workDir, { recursive: true })
  const wrapper = join(ctx.workDir, `${safeName}.wrapper.py`)
  const timeoutMs = envInt('PY_TIMEOUT_MS', 180_000)
  await writeFile(wrapper, buildPyWrapper(join(sandbox.dir, scriptPath), { timeoutMs }), 'utf8')

  const { result, changes } = await inSandbox(sandbox, () =>
    runProcess(setup.info.path, [wrapper], { cwd: sandbox.dir, env: pyEnv(setup.libDir), timeoutMs, signal: ctx.signal }),
  )
  if (result.aborted) ctx.signal.throwIfAborted()

  const parsed = parsePythonOutput(result.stdout, sandbox.dir)
  const stderr = relativizePaths(result.stderr, sandbox.dir)
  const head = parsed.log.replace(/\n?$/, '\n')
  const log = stderr.trim() ? `${head}--- stderr ---\n${stderr}` : parsed.log
  const logPath = await writeLog(ctx, `${safeName}.out.txt`, log)
  let error = parsed.error
  if (result.timedOut && !error) {
    // Volcado de faulthandler: la línea que seguía ejecutándose (cita literal del log).
    const running = runningLine(stderr, scriptPath)
    if (running) {
      const offset = splitLines(head).length + 1
      const at = splitLines(stderr).findIndex((l) => l.trim() === running.text)
      error = { logLine: offset + at + 1, message: running.text, scriptLine: running.line }
    }
  }
  const run = finishRun(scriptPath, 'python', { ...result, stderr }, parsed.log, logPath, changes.outputs, packages, timeoutMs, error)
  console.log(`[${ctx.paperId}] Python ${scriptPath}: ${run.status} (${(result.durationMs / 1000).toFixed(1)}s, ${run.outputs.length} salida(s))`)
  return { run, logPath, attributed: parsed.attributed, error, changes }
}

// --- Sandbox: los archivos enviados son entradas inmutables ---
//
// Los scripts se ejecutan en `<workDir>/sandbox`, una copia de la carpeta del artículo (sin `_paper007/`).
// Antes de cada script se restauran los archivos enviados a sus bytes originales (un script de análisis
// nunca lee datos regenerados por otro script); después se detecta qué archivos enviados cambió (y se
// compara con el original) y qué archivos nuevos creó (se copian a la carpeta del artículo).

type Sandbox = {
  dir: string
  /** Archivos presentes en la carpeta del artículo al empezar (ruta relativa con '/'). */
  originals: Set<string>
  /** Archivos enviados (`submission.files`): nunca se sobrescriben en la carpeta del artículo. */
  submitted: Set<string>
  filesDir: string
  /** Firma de los archivos de la sandbox tras la última restauración. */
  restored: Snapshot
}

type SandboxChanges = {
  /** Archivos enviados que el script modificó o borró. */
  submitted: string[]
  /** Archivos nuevos (o no enviados) que creó o modificó. */
  outputs: string[]
}

/** Tope para copiar una salida a la carpeta del artículo. */
const MAX_PUBLISHED_BYTES = 200 * 1024 * 1024

async function createSandbox(ctx: CheckContext): Promise<Sandbox> {
  const dir = join(ctx.workDir, 'sandbox')
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  const snap = await snapshotDir(ctx.filesDir, [LOG_DIR])
  for (const rel of snap.keys()) {
    await mkdir(dirname(join(dir, rel)), { recursive: true })
    await copyFile(join(ctx.filesDir, rel), join(dir, rel))
  }
  const submitted = new Set(ctx.submission.files.map((f) => f.path).filter((p) => snap.has(p)))
  return { dir, originals: new Set(snap.keys()), submitted, filesDir: ctx.filesDir, restored: await snapshotDir(dir) }
}

/** Devuelve a la sandbox los bytes originales de todo archivo que un script anterior cambió o borró. */
async function restoreSandbox(sandbox: Sandbox) {
  const now = await snapshotDir(sandbox.dir)
  let restored = 0
  for (const rel of sandbox.originals) {
    const sig = now.get(rel)
    if (sig !== undefined && sig === sandbox.restored.get(rel)) continue
    const target = join(sandbox.dir, rel)
    await mkdir(dirname(target), { recursive: true })
    await rm(target, { force: true, recursive: true }).catch(() => {})
    await copyFile(join(sandbox.filesDir, rel), target)
    restored++
  }
  if (restored > 0 || sandbox.restored.size === 0) sandbox.restored = await snapshotDir(sandbox.dir)
}

async function inSandbox<T>(sandbox: Sandbox, exec: () => Promise<T>): Promise<{ result: T; changes: SandboxChanges }> {
  await restoreSandbox(sandbox)
  const before = await snapshotDir(sandbox.dir)
  const result = await exec()
  const after = await snapshotDir(sandbox.dir)
  const changed = changedFiles(before, after)
  const deleted = [...before.keys()].filter((k) => !after.has(k))
  const submitted = [...new Set([...changed, ...deleted])].filter((p) => sandbox.submitted.has(p)).sort((a, b) => a.localeCompare(b))
  const outputs = changed.filter((p) => !sandbox.submitted.has(p) && !NOT_OUTPUT.test(p))
  return { result, changes: { submitted, outputs } }
}

/** Copia las salidas nuevas a la carpeta del artículo (misma ruta relativa); nunca sobre un archivo enviado. */
async function publishOutputs(ctx: CheckContext, sandbox: Sandbox, outputs: string[]): Promise<string[]> {
  const root = resolve(ctx.filesDir)
  const published: string[] = []
  for (const rel of outputs) {
    if (sandbox.submitted.has(rel) || isInternal(rel)) continue
    const target = resolve(root, rel)
    if (!target.startsWith(root + sep)) continue
    try {
      const info = await stat(join(sandbox.dir, rel))
      if (info.size > MAX_PUBLISHED_BYTES) {
        console.warn(`[${ctx.paperId}] salida ${rel} demasiado grande para copiarla (${Math.round(info.size / 1024 / 1024)} MB)`)
        continue
      }
      await mkdir(dirname(target), { recursive: true })
      await copyFile(join(sandbox.dir, rel), target)
      published.push(rel)
    } catch (error) {
      console.warn(`[${ctx.paperId}] no se pudo copiar la salida ${rel}: ${(error as Error).message}`)
    }
  }
  return published
}

/** Afirmaciones sobre cómo se generaron los datos (semilla, simulación, datos sintéticos generados...). */
const GENERATION =
  /\b(?:seed|semilla|set\.seed|random(?:ly)? generated|computer[- ]generated|generated|generad[oa]s?|simulated|simulad[oa]s?|synthesi[sz]ed|sintetizad[oa]s?|regenerat\w*|regenerad[oa]s?)\b/i

/**
 * Hallazgo de un archivo enviado que un script reescribió (o borró): idéntico → `verified` (el script
 * reproduce los datos); distinto → `cannot_assess` grave con las diferencias concretas.
 */
async function regenerationFinding(
  ctx: CheckContext,
  sandbox: Sandbox,
  script: string,
  scriptLines: string[],
  language: Language,
  path: string,
): Promise<NewFinding> {
  const original = await readFile(join(ctx.filesDir, path))
  const regenerated = await readFile(join(sandbox.dir, path)).catch(() => null)
  const sources: SourceLocation[] = [writeCallSource(script, scriptLines, language, path), { type: 'file', path }]
  if (!regenerated) {
    return {
      check: 'data',
      claimIds: [],
      verdict: 'cannot_assess',
      severity: 'minor',
      title: `${script} deletes the submitted ${path}`,
      detail: `Running ${script} deleted ${path}. The submitted file was restored before running the other scripts.`,
      sources,
    }
  }
  let identical = original.equals(regenerated)
  let sameValues = false
  let differences: string[] = []
  if (!identical && TABLE_EXT.test(path)) {
    try {
      const a = await readTables(join(ctx.filesDir, path), path)
      const b = await readTables(join(sandbox.dir, path), path)
      differences = tableDifferences(a, b)
      sameValues = differences.length === 0
    } catch (error) {
      differences = [`the regenerated file could not be read as a table (${(error as Error).message})`]
    }
  } else if (!identical) {
    differences = [`${regenerated.length} bytes vs ${original.length} bytes submitted`]
  }
  if (identical || sameValues) {
    console.log(`[${ctx.paperId}] ${script} regenera ${path} ${identical ? 'byte a byte' : 'con los mismos valores'}`)
    return {
      check: 'data',
      claimIds: [],
      verdict: 'verified',
      severity: 'info',
      title: identical ? `${script} regenerates ${path} exactly` : `${script} regenerates ${path} with the same values`,
      detail: identical
        ? `Running ${script} rewrote ${path} with exactly the same bytes as the submitted file.`
        : `Running ${script} rewrote ${path} with the same rows, columns and cell values as the submitted file (only the formatting differs, e.g. quoting or number formatting).`,
      sources,
    }
  }
  console.log(`[${ctx.paperId}] ${script} NO reproduce ${path}: ${differences.join('; ')}`)
  const finding: NewFinding = {
    check: 'data',
    claimIds: [],
    verdict: 'cannot_assess',
    severity: 'major',
    title: `${script} does not reproduce the submitted ${path}`,
    detail:
      `Running ${script} overwrote ${path} with different content (regenerated vs submitted): ${differences.join('; ')}.\n` +
      `The submitted file was restored before running the other scripts, so the analysis used the data as submitted; the step that generates the data could not be reproduced.`,
    sources,
  }
  return finding
}

/** Línea del script que escribe el archivo (write.csv(..., "data/x.csv"), df.to_csv("data/x.csv")...). */
function writeCallSource(script: string, lines: string[], language: Language, path: string): SourceLocation {
  const base = posix.basename(path).toLowerCase()
  const pattern = language === 'python' ? PY_WRITE_CALL : R_WRITE_CALL
  const has = (i: number) => lines[i]!.toLowerCase().includes(base)
  let idx = lines.findIndex((l, i) => has(i) && (pattern.test(l) || lines.slice(Math.max(0, i - 2), i).some((x) => pattern.test(x))))
  if (idx < 0) idx = lines.findIndex((l, i) => pattern.test(l) && lines.slice(i, i + 3).some((x) => x.toLowerCase().includes(base)))
  if (idx < 0) return { type: 'file', path: script }
  return { type: 'file', path: script, line: idx + 1, quote: lines[idx]!.trim() }
}

const fmt3 = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(3))

/** Diferencias entre la tabla enviada (`a`) y la regenerada (`b`): filas, columnas y estadísticas por columna. [] = mismos valores. */
function tableDifferences(a: Table[], b: Table[]): string[] {
  const out: string[] = []
  for (const ta of a) {
    const tb = b.find((t) => t.sheet === ta.sheet)
    const sheet = ta.sheet ? ` [${ta.sheet}]` : ''
    if (!tb) {
      out.push(`sheet${sheet} missing`)
      continue
    }
    if (tb.rows.length !== ta.rows.length) out.push(`${tb.rows.length} rows vs ${ta.rows.length}${sheet}`)
    const added = tb.header.filter((h) => !ta.header.includes(h))
    const removed = ta.header.filter((h) => !tb.header.includes(h))
    if (added.length > 0) out.push(`new columns ${added.join(', ')}${sheet}`)
    if (removed.length > 0) out.push(`missing columns ${removed.join(', ')}${sheet}`)
    const ca = columnsOf(ta)
    const cb = columnsOf(tb)
    let statDiffs = 0
    for (const x of ca) {
      const y = cb.find((c) => c.name === x.name)
      if (!y || statDiffs >= 10) continue
      const sa = columnStats(x)
      const sb = columnStats(y)
      if (sa.type === 'numeric' && sb.type === 'numeric' && sa.mean !== undefined && sb.mean !== undefined) {
        if (Math.abs(sa.mean - sb.mean) > 1e-9 * Math.max(1, Math.abs(sa.mean))) {
          out.push(`${x.name} mean ${fmt3(sb.mean)} vs ${fmt3(sa.mean)}`)
          statDiffs++
          continue
        }
      }
      if (sa.type === 'text' && sa.levels && sb.levels) {
        // El nivel con la mayor diferencia de recuento ("favorite_genre=Aventura n 53 vs 64").
        const names = new Set([...sa.levels, ...sb.levels].map((l) => l.value))
        let worst: { level: string; na: number; nb: number } | null = null
        for (const level of names) {
          const na = sa.levels.find((l) => l.value === level)?.count ?? 0
          const nb = sb.levels.find((l) => l.value === level)?.count ?? 0
          if (na !== nb && (!worst || Math.abs(na - nb) > Math.abs(worst.na - worst.nb))) worst = { level, na, nb }
        }
        if (worst) {
          out.push(`${x.name}=${worst.level} n ${worst.nb} vs ${worst.na}`)
          statDiffs++
        }
      }
    }
    if (out.length === 0 && !sameCells(ta, tb)) out.push('same rows, columns and column statistics, but some cell values differ')
  }
  return out
}

/** ¿Mismas celdas (los números se comparan como números: "16.0" = "16")? */
function sameCells(a: Table, b: Table): boolean {
  if (a.rows.length !== b.rows.length || a.header.join('\u0000') !== b.header.join('\u0000')) return false
  const dc = (t: Table) => t.delimiter === ';'
  for (let r = 0; r < a.rows.length; r++) {
    for (let c = 0; c < a.header.length; c++) {
      const x = a.rows[r]![c] ?? null
      const y = b.rows[r]![c] ?? null
      const nx = parseNumber(x, dc(a))
      const ny = parseNumber(y, dc(b))
      if (typeof nx === 'number' && typeof ny === 'number') {
        if (Math.abs(nx - ny) > 1e-9 * Math.max(1, Math.abs(nx))) return false
      } else if (String(x ?? '').trim() !== String(y ?? '').trim()) return false
    }
  }
  return true
}

/** Copia del hallazgo de regeneración para las afirmaciones que dicen cómo se generaron los datos. */
function generationClaimFindings(ctx: CheckContext, findings: NewFinding[]): NewFinding[] {
  const related = ctx.claims.filter((c) => !c.tableRow && GENERATION.test(`${c.statement} ${c.quote}`)).map((c) => c.id)
  if (related.length === 0) return []
  return findings
    .filter((f) => f.claimIds.length === 0 && f.verdict === 'cannot_assess' && f.severity === 'major' && / does not reproduce the submitted /.test(f.title))
    .map((f) => ({
      ...f,
      claimIds: related,
      detail: `This claim describes how the data were generated, but re-running the generation step did not reproduce the submitted data.\n${f.detail}`,
    }))
}

function finishRun(
  script: string,
  language: Language,
  result: Awaited<ReturnType<typeof runProcess>>,
  stdout: string,
  logPath: string,
  outputs: string[],
  packages: { installed: string[]; missing: string[] },
  timeoutMs: number,
  error: ScriptError | null,
): RRun {
  const status: RRun['status'] = result.timedOut ? 'timeout' : result.exitCode === 0 ? 'ok' : 'error'
  const run: RRun = {
    script,
    language,
    status,
    exitCode: result.exitCode,
    durationMs: result.durationMs,
    stdout: tail(stdout, MAX_ARTIFACT_OUTPUT),
    stdoutStartLine: lineOffsetOfTail(stdout, MAX_ARTIFACT_OUTPUT),
    logPath,
    stderr: tail(result.stderr || result.spawnError || '', MAX_ARTIFACT_OUTPUT),
    outputs: outputs.filter((p) => !NOT_OUTPUT.test(p)),
    installedPackages: packages.installed,
    missingPackages: packages.missing,
  }
  if (status === 'timeout') run.reason = `Timed out after ${Math.round(timeoutMs / 1000)} s`
  else if (status === 'error') run.reason = error?.message ?? (result.spawnError || lastLine(result.stderr) || `Exit code ${result.exitCode}`)
  return run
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

/**
 * Scripts de Python que otro script importa (`import helpers`, `from utils import helpers`,
 * `from .helpers import f`): son módulos y se ejecutan dentro de ese script, no por separado.
 */
export function importedScripts(paths: string[], texts: Map<string, string>): Map<string, string> {
  const result = new Map<string, string>()
  for (const parent of paths) {
    if (result.has(parent)) continue
    const wanted = new Set<string>()
    for (const imp of pythonImports(texts.get(parent) ?? '')) {
      const parts = imp.module.replace(/^\.+/, '').split('.').filter(Boolean)
      for (const p of parts) wanted.add(p)
      for (const n of imp.names) wanted.add(n)
    }
    for (const p of paths) {
      if (p === parent || result.has(p) || /(?:^|\/)__init__\.py$/i.test(p)) continue
      if (wanted.has(moduleName(p))) result.set(p, parent)
    }
  }
  return result
}

function emptyRun(script: string, language: Language, status: RRun['status'], reason: string, packages = { installed: [] as string[], missing: [] as string[] }): RRun {
  return {
    script,
    language,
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
  if (claim.line !== undefined) source.line = claim.line
  if (claim.quoteMatch === 'exact') source.quote = claim.quote
  const figure = claim.references.figures[0]
  const table = claim.references.tables[0]
  if (figure) source.figure = figure
  if (table) source.table = table
  return source
}

function evidenceSources(e: Evidence): SourceLocation[] {
  const sources: SourceLocation[] = [e.source]
  if (e.script) sources.push({ type: 'file', path: e.script.path, line: e.script.line, quote: e.script.code.trim() })
  return sources
}

function describeEvidence(n: ClaimNumber, e: Evidence): string {
  if (e.origin === 'script-output' && e.source.type === 'file') {
    const code = e.script ? ` (\`${e.script.code.trim().slice(0, 120)}\`)` : ''
    const label = e.label.replace(/ \(line \d+\)$/, '')
    return `${n.raw} matches line ${e.source.line} of the ${label}${e.script ? `, produced by line ${e.script.line}${code}` : ''}: "${e.source.quote}"`
  }
  return `${n.raw} matches the ${e.label}`
}

/** "line 9 of the Python output of analysis/summary.py (printed by line 12, `print(...)`) gives 24.98: "..."" */
function describeComputed(q: Quantity | null, c: Comparable): string {
  const e = c.evidence
  const value = `${c.raw ?? String(c.value)}${q?.stat === 'percent' && e.origin === 'data' ? '%' : ''}`
  if (e.origin === 'script-output' && e.source.type === 'file') {
    const label = e.label.replace(/ \(line \d+\)$/, '')
    const by = e.script ? `, printed by line ${e.script.line} (\`${e.script.code.trim().slice(0, 120)}\`)` : ''
    return `line ${e.source.line} of the ${label}${by} gives ${value}: "${e.source.quote}"`
  }
  if (e.origin === 'script-table') return `${e.label} gives ${value}`
  // La etiqueta de una estadística termina con su valor entre paréntesis: no se repite.
  return `the data give ${value} (${e.label.replace(/ \([^()]*\)$/, '')})`
}

function originName(evidence: Evidence[]): string {
  const outputs = evidence.filter((e) => e.origin !== 'data')
  if (outputs.length === 0) return 'submitted data'
  const languages = new Set(outputs.map((e) => (/^Python output/.test(e.label) ? 'Python' : /^R output/.test(e.label) ? 'R' : 'script')))
  return languages.size === 1 && !languages.has('script') ? `${[...languages][0]} output` : 'script outputs'
}

function reproducedFinding(claim: Claim, reproduced: { n: ClaimNumber; evidence: Evidence }[], missing: ClaimNumber[]): NewFinding {
  const sources: SourceLocation[] = reproduced.flatMap(({ evidence }) => evidenceSources(evidence))
  sources.push(claimSource(claim))
  const from = originName(reproduced.map((r) => r.evidence))
  const total = reproduced.length + missing.length
  const lines = reproduced.map(({ n, evidence }) => describeEvidence(n, evidence))
  const partial = missing.length > 0
  if (partial) lines.push(`Not found in the outputs or data: ${missing.map((n) => n.raw).join(', ')}, so the claim cannot be fully assessed.`)
  return {
    check: 'data',
    claimIds: [claim.id],
    verdict: partial ? 'cannot_assess' : 'verified',
    severity: partial ? 'minor' : 'info',
    title: partial ? `Only ${reproduced.length} of ${total} numbers reproduced from the ${from}` : `Numbers reproduced from the ${from}`,
    detail: lines.join('\n'),
    sources: dedupeSources(sources),
  }
}

function contradictedFinding(
  claim: Claim,
  contradicted: { n: ClaimNumber; quantity: Quantity | null; computed: Comparable[]; description?: string }[],
  reproduced: { n: ClaimNumber; evidence: Evidence }[],
  missing: ClaimNumber[],
): NewFinding {
  const sources: SourceLocation[] = []
  const lines: string[] = []
  for (const { n, quantity, computed, description } of contradicted) {
    const shown = computed.slice(0, 2)
    for (const c of shown) sources.push(...evidenceSources(c.evidence))
    const what = quantity ? describeQuantityText(quantity) : `quantity the script reports as ${description ?? 'the same result'}`
    lines.push(`The paper reports ${n.raw} for the ${what}, but ${shown.map((c) => describeComputed(quantity, c)).join('; and ')}.`)
  }
  for (const { n, evidence } of reproduced) {
    lines.push(describeEvidence(n, evidence))
    sources.push(...evidenceSources(evidence))
  }
  if (missing.length > 0) lines.push(`Not found in the outputs or data: ${missing.map((n) => n.raw).join(', ')}.`)
  sources.push(claimSource(claim))
  const first = contradicted[0]!
  const from = originName(contradicted.flatMap((c) => c.computed.map((x) => x.evidence)))
  const firstValue = `${first.computed[0]!.raw ?? first.computed[0]!.value}${first.quantity?.stat === 'percent' && first.computed[0]!.evidence.origin === 'data' ? '%' : ''}`
  return {
    check: 'data',
    claimIds: [claim.id],
    verdict: 'contradicted',
    severity: 'major',
    title:
      contradicted.length === 1
        ? `Reported ${first.n.raw} differs from the value computed from the ${from} (${firstValue})`
        : `${contradicted.length} reported numbers differ from the values computed from the ${from}`,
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
      verdict: 'cannot_assess',
      severity: 'info',
      title: 'Numbers could not be checked: the analysis scripts did not run',
      detail: `${values} did not match any descriptive statistic of the data, and the analysis scripts could not be run to reproduce model results.`,
      sources: dedupeSources(sources),
    }
  }
  return {
    check: 'data',
    claimIds: [claim.id],
    verdict: 'cannot_assess',
    severity: 'minor',
    title: 'Numbers not found in the submitted data or code outputs',
    detail: `${values} did not match (within rounding) any value in ${checked.length > 0 ? checked.slice(0, 6).join(', ') : 'the submitted files'}, and no computed value for the same quantity was found to compare with.`,
    sources: dedupeSources(sources),
  }
}

/** Hallazgo de una fila de tabla del artículo: cada celda frente a la misma cantidad calculada. */
function tableRowFinding(claim: Claim, cells: CellAssessment[]): NewFinding | null {
  const row = claim.tableRow!
  const assessed = cells.filter((c) => c.number !== null)
  // Ninguna celda corresponde a una cantidad de los datos (la fila no es un nivel de ninguna variable): no es sobre los datos.
  if (assessed.length === 0 || assessed.every((c) => c.quantity === null && c.result.status === 'not_found')) return null
  const label = `"${row.label}"`
  const named = (c: CellAssessment) => `${c.header} = ${c.value}`
  const sources: SourceLocation[] = []
  const lines: string[] = []
  const reproduced: Evidence[] = []
  const computed: Evidence[] = []
  let contradictions = 0
  let firstComputed: string | null = null
  for (const c of assessed) {
    const r = c.result
    if (r.status === 'contradicted') {
      contradictions++
      const shown = r.computed.slice(0, 2)
      for (const x of shown) {
        sources.push(...evidenceSources(x.evidence))
        computed.push(x.evidence)
      }
      firstComputed ??= `${shown[0]!.raw ?? shown[0]!.value}${r.quantity?.stat === 'percent' && shown[0]!.evidence.origin === 'data' ? '%' : ''}`
      lines.push(`Row ${label}, ${c.header}: the paper reports ${c.value} for the ${(r.quantity ? describeQuantityText(r.quantity) : (r.description ?? "same quantity"))}, but ${shown.map((x) => describeComputed(r.quantity, x)).join('; and ')}.`)
    } else if (r.status === 'reproduced') {
      reproduced.push(r.evidence)
      sources.push(...evidenceSources(r.evidence))
      lines.push(`Row ${label}: ${describeEvidence({ ...c.number!, raw: named(c) }, r.evidence)}`)
    }
  }
  const missing = assessed.filter((c) => c.result.status === 'not_found')
  if (missing.length > 0) lines.push(`Not compared (no computed value for the same quantity): ${missing.map(named).join(', ')}.`)
  sources.push(claimSource(claim))
  const base = { check: 'data' as const, claimIds: [claim.id], detail: lines.join('\n'), sources: dedupeSources(sources) }
  if (contradictions > 0) {
    const from = originName(computed)
    return {
      ...base,
      verdict: 'contradicted',
      severity: 'major',
      title:
        contradictions === 1
          ? `Table row ${label}: reported value differs from the value computed from the ${from} (${firstComputed})`
          : `Table row ${label}: ${contradictions} reported values differ from the values computed from the ${from}`,
    }
  }
  if (reproduced.length === 0) {
    return { ...base, verdict: 'cannot_assess', severity: 'minor', title: `Table row ${label}: values not found in the submitted data or code outputs` }
  }
  const from = originName(reproduced)
  if (missing.length > 0) {
    return { ...base, verdict: 'cannot_assess', severity: 'minor', title: `Table row ${label}: only ${reproduced.length} of ${assessed.length} values reproduced from the ${from}` }
  }
  return { ...base, verdict: 'verified', severity: 'info', title: `Table row ${label}: all ${reproduced.length} values reproduced from the ${from}` }
}

function runFailureFinding(run: RRun, scriptLines: string[], logPath: string | null, attributed: AttributedLine[], error: ScriptError | null): NewFinding | null {
  if (run.status !== 'error' && run.status !== 'timeout') return null
  const sources: SourceLocation[] = []
  const lastLine = error?.scriptLine ?? [...attributed].reverse().find((l) => l.scriptLine !== null)?.scriptLine ?? null
  const code = lastLine ? scriptLines[lastLine - 1] : undefined
  if (lastLine && code !== undefined && code.trim()) sources.push({ type: 'file', path: run.script, line: lastLine, quote: code.trim() })
  else sources.push({ type: 'file', path: run.script })
  if (logPath && error) sources.push({ type: 'file', path: logPath, line: error.logLine, quote: error.message.trim() })
  else if (logPath) sources.push({ type: 'file', path: logPath })

  const language = LANGUAGE_NAME[run.language]
  const where = lastLine ? ` at line ${lastLine}${code?.trim() ? ` (\`${code.trim().slice(0, 120)}\`)` : ''}` : ''
  if (run.status === 'timeout') {
    return {
      check: 'data',
      claimIds: [],
      verdict: 'cannot_assess',
      severity: 'major',
      title: `Script ${run.script} did not finish in time`,
      detail: `${run.reason ?? 'Timed out'}; it was last running${where || ' an unknown statement'}. Its results could not be reproduced.`,
      sources,
    }
  }
  const message = error?.message ?? run.reason ?? `exit code ${run.exitCode}`
  const missing = run.missingPackages.length > 0 ? `\nMissing ${language} packages: ${run.missingPackages.join(', ')}.` : ''
  return {
    check: 'data',
    claimIds: [],
    verdict: 'cannot_assess',
    severity: 'major',
    title: `Script ${run.script} failed`,
    detail: `${language} stopped${where} with: ${message}${missing}\nResults computed after that point could not be reproduced.`,
    sources,
  }
}

function missingPackagesFinding(language: Language, scripts: ScriptFile[], texts: Map<string, string>, missing: string[]): NewFinding {
  const sources: SourceLocation[] = []
  for (const pkg of missing) {
    const name = pkg.replace(/\./g, '\\.')
    const pattern =
      language === 'r'
        ? new RegExp(`\\b(?:library|require|requireNamespace)\\s*\\(\\s*["']?${name}\\b|\\b${name}::`)
        : new RegExp(`^\\s*(?:import\\s+(?:[\\w.]+\\s*,\\s*)*${name}\\b|from\\s+${name}\\b)`)
    for (const s of scripts) {
      const lines = splitLines(texts.get(s.path) ?? '')
      const idx = lines.findIndex((l) => pattern.test(l))
      if (idx >= 0) {
        sources.push({ type: 'file', path: s.path, line: idx + 1, quote: lines[idx]!.trim() })
        break
      }
    }
  }
  if (sources.length === 0) sources.push({ type: 'file', path: scripts[0]!.path })
  const plural = missing.length === 1 ? '' : 's'
  const detail =
    language === 'r'
      ? `The scripts load ${missing.join(', ')}, which ${missing.length === 1 ? 'is' : 'are'} not installed and could not be installed from CRAN (it may be a Bioconductor/GitHub package, or the network is unavailable).`
      : `The scripts import ${missing.join(', ')}, which ${missing.length === 1 ? 'is' : 'are'} not installed and could not be installed with pip (it may be a private module, have a different name on PyPI, or the network is unavailable).`
  return {
    check: 'data',
    claimIds: [],
    verdict: 'cannot_assess',
    severity: 'minor',
    title: `${LANGUAGE_NAME[language]} package${plural} not available: ${missing.join(', ')}`,
    detail,
    sources: sources.slice(0, MAX_SOURCES),
  }
}

/** Datos leídos por los scripts que no se enviaron (ni aparecieron tras ejecutar los scripts). */
function missingDataFindings(ctx: CheckContext, scripts: ScriptFile[], runs: ScriptRun[]): NewFinding[] {
  const findings: NewFinding[] = []
  // Lo que escribe algún script (write.csv, to_csv, saveRDS...) es un resultado intermedio, no un dato que falte.
  const written = new Set<string>()
  for (const r of runs) {
    const pattern = r.run.language === 'python' ? PY_WRITE_CALL : R_WRITE_CALL
    for (const line of r.scriptLines) {
      if (!pattern.test(line)) continue
      for (const m of line.matchAll(/["']([^"']+)["']/g)) written.add(posix.basename(m[1]!.replace(/\\/g, '/')).toLowerCase())
    }
  }
  for (const s of scripts) {
    const dataFiles = s.r?.dataFiles ?? s.python?.dataFiles ?? []
    const missing = dataFiles.filter(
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
      verdict: 'cannot_assess',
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

function lastLine(text: string): string {
  return splitLines(text).filter((l) => l.trim()).at(-1)?.trim() ?? ''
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
