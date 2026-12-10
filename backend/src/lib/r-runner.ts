// Ejecución de R: localizar Rscript, instalar paquetes en una librería privada y ejecutar scripts
// con eco (source(echo = TRUE)) para atribuir cada línea de salida a la línea del script que la produjo.

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readdir, stat, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { env } from '../config.js'

export type RInfo = { path: string; version: string | null }

export type ProcessResult = {
  exitCode: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  aborted: boolean
  durationMs: number
  /** Error al lanzar el proceso (p. ej. ENOENT). */
  spawnError?: string
}

/** Tope de memoria por flujo: un script muy verboso no debe tumbar el servidor. */
const MAX_CAPTURE_CHARS = 5_000_000

/** Ejecuta un proceso sin shell, con tiempo límite; al vencer mata el árbol completo. */
export function runProcess(
  command: string,
  args: string[],
  opts: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal },
): Promise<ProcessResult> {
  const started = Date.now()
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let aborted = false
    let settled = false
    const finish = (r: Omit<ProcessResult, 'stdout' | 'stderr' | 'timedOut' | 'aborted' | 'durationMs'>) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      resolve({ ...r, stdout, stderr, timedOut, aborted, durationMs: Date.now() - started })
    }

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(command, args, {
        cwd: opts.cwd,
        env: opts.env ?? process.env,
        windowsHide: true,
        detached: process.platform !== 'win32',
      })
    } catch (error) {
      resolve({ exitCode: null, stdout, stderr, timedOut, aborted, durationMs: 0, spawnError: (error as Error).message })
      return
    }

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => {
      if (stdout.length < MAX_CAPTURE_CHARS) stdout += d
    })
    child.stderr?.on('data', (d: string) => {
      if (stderr.length < MAX_CAPTURE_CHARS) stderr += d
    })
    child.on('error', (error) => finish({ exitCode: null, spawnError: error.message }))
    child.on('close', (code) => finish({ exitCode: code }))

    const timer = setTimeout(() => {
      timedOut = true
      killTree(child.pid)
    }, opts.timeoutMs)
    const onAbort = () => {
      aborted = true
      killTree(child.pid)
    }
    if (opts.signal?.aborted) onAbort()
    else opts.signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** Mata el proceso y sus hijos (en Windows Rscript lanza Rterm, que sobreviviría a un kill simple). */
export function killTree(pid: number | undefined) {
  if (!pid) return
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }).on('error', () => {})
    return
  }
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // ya terminó
    }
  }
}

// --- Localizar Rscript ---

export type RscriptLookup = {
  platform: NodeJS.Platform
  rscriptPath: string
  /** Prueba un ejecutable: devuelve su versión o null si no arranca. */
  probe: (path: string) => Promise<string | null | false>
  listDir: (dir: string) => Promise<string[]>
  exists: (path: string) => boolean
  windowsRoots: string[]
}

/** Compara versiones "4.10.1" > "4.9.0" numéricamente. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0)
  const pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

/** Rscript.exe instalados en `C:\Program Files\R\R-x.y.z\bin`, del más reciente al más antiguo. */
export async function windowsRscriptCandidates(lookup: Pick<RscriptLookup, 'listDir' | 'exists' | 'windowsRoots'>): Promise<string[]> {
  const found: { path: string; version: string }[] = []
  for (const root of lookup.windowsRoots) {
    let entries: string[]
    try {
      entries = await lookup.listDir(root)
    } catch {
      continue
    }
    for (const name of entries) {
      const m = /^R-(\d+(?:\.\d+)*)/.exec(name)
      if (!m) continue
      // Una carpeta con solo "library" (restos de una desinstalación) no sirve.
      for (const rel of ['bin\\Rscript.exe', 'bin\\x64\\Rscript.exe']) {
        const path = `${root}\\${name}\\${rel}`
        if (lookup.exists(path)) {
          found.push({ path, version: m[1]! })
          break
        }
      }
    }
  }
  return found.sort((a, b) => compareVersions(b.version, a.version)).map((f) => f.path)
}

/** RSCRIPT_PATH, después `Rscript` en el PATH y, en Windows, el R más reciente de Program Files. */
export async function locateRscript(lookup: RscriptLookup): Promise<RInfo | null> {
  if (lookup.rscriptPath) {
    const version = await lookup.probe(lookup.rscriptPath)
    if (version !== false) return { path: lookup.rscriptPath, version }
    console.warn(`[r] RSCRIPT_PATH=${lookup.rscriptPath} no arranca; se busca otro Rscript`)
  }
  const onPath = await lookup.probe('Rscript')
  if (onPath !== false) return { path: 'Rscript', version: onPath }
  if (lookup.platform === 'win32') {
    for (const path of await windowsRscriptCandidates(lookup)) {
      const version = await lookup.probe(path)
      if (version !== false) return { path, version }
    }
  }
  return null
}

/** Versión de `Rscript --version` ("Rscript (R) version 4.2.3 (2023-03-15)"), null si no se reconoce, false si no arranca. */
export async function probeRscript(path: string): Promise<string | null | false> {
  const r = await runProcess(path, ['--version'], { timeoutMs: 20_000 })
  if (r.spawnError || r.timedOut || r.exitCode !== 0) return false
  return /version\s+(\d+\.\d+(?:\.\d+)?)/i.exec(`${r.stdout}\n${r.stderr}`)?.[1] ?? null
}

let cached: { key: string; info: Promise<RInfo | null> } | null = null

export function detectR(): Promise<RInfo | null> {
  const rscriptPath = env('RSCRIPT_PATH')
  const key = `${rscriptPath}|${process.env.PATH ?? ''}`
  if (cached?.key === key) return cached.info
  const programFiles = [process.env.ProgramFiles ?? 'C:\\Program Files', process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)']
  const roots = [...new Set(programFiles)].map((p) => `${p}\\R`)
  if (process.env.LOCALAPPDATA) roots.push(`${process.env.LOCALAPPDATA}\\Programs\\R`)
  const info = locateRscript({
    platform: process.platform,
    rscriptPath,
    probe: probeRscript,
    listDir: (dir) => readdir(dir),
    exists: existsSync,
    windowsRoots: roots,
  })
  cached = { key, info }
  return info
}

// --- Paquetes ---

const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9.]*$/

/** Cadena literal de R (rutas con '/' para evitar escapes de Windows). */
export function rString(value: string): string {
  return `'${value.replace(/\\/g, '/').replace(/'/g, "\\'")}'`
}

export function rEnv(libDir: string): NodeJS.ProcessEnv {
  // LANGUAGE=en: mensajes de error de R en inglés, como el resto del dossier.
  return { ...process.env, R_LIBS_USER: libDir, LANGUAGE: 'en' }
}

/** Paquetes de `wanted` que no están instalados (ni en la librería privada ni en las del sistema). */
export async function findMissingPackages(rscript: string, wanted: string[], libDir: string, signal?: AbortSignal): Promise<string[]> {
  const names = [...new Set(wanted.filter((n) => PACKAGE_NAME.test(n)))]
  if (names.length === 0) return []
  const code = [
    `.libPaths(c(${rString(libDir)}, .libPaths()))`,
    `ip <- rownames(installed.packages())`,
    `cat(setdiff(c(${names.map(rString).join(', ')}), ip), sep = '\\n')`,
  ].join('; ')
  const r = await runProcess(rscript, ['-e', code], { env: rEnv(libDir), timeoutMs: 60_000, signal })
  if (r.exitCode !== 0) throw new Error(`could not list installed R packages: ${(r.stderr || r.spawnError || '').trim().slice(0, 300)}`)
  return r.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => names.includes(s))
}

export async function installPackages(
  rscript: string,
  packages: string[],
  libDir: string,
  opts: { mirror: string; timeoutMs: number; signal?: AbortSignal },
): Promise<ProcessResult> {
  const names = packages.filter((n) => PACKAGE_NAME.test(n))
  const code = [
    `.libPaths(c(${rString(libDir)}, .libPaths()))`,
    `install.packages(c(${names.map(rString).join(', ')}), lib = ${rString(libDir)}, repos = ${rString(opts.mirror)})`,
  ].join('; ')
  return runProcess(rscript, ['-e', code], { env: rEnv(libDir), timeoutMs: opts.timeoutMs, signal: opts.signal })
}

// --- Ejecución con eco ---

/**
 * Script de R que ejecuta `scriptPath` con eco del código: cada expresión se imprime con "> "
 * (y "+ " en las líneas de continuación) seguida de su salida. Mensajes y avisos van a stdout
 * para que queden intercalados en su sitio; un error se imprime como "Error in ...: ..." y sale con 1.
 */
export function buildWrapper(scriptPath: string, libDir: string): string {
  return [
    `options(warn = 1, width = 120)`,
    `.libPaths(c(${rString(libDir)}, .libPaths()))`,
    `sink(stdout(), type = 'message')`,
    `.paper007_status <- tryCatch({`,
    `  source(${rString(scriptPath)}, echo = TRUE, max.deparse.length = Inf, keep.source = TRUE)`,
    `  0L`,
    `}, error = function(e) {`,
    `  call <- conditionCall(e)`,
    `  where <- if (is.null(call)) '' else paste0(' in ', paste(deparse(call), collapse = ' '))`,
    `  cat('Error', where, ': ', conditionMessage(e), '\\n', sep = '')`,
    `  1L`,
    `})`,
    `quit(save = 'no', status = .paper007_status)`,
    '',
  ].join('\n')
}

export type AttributedLine = {
  /** Línea del log (1-based). */
  line: number
  text: string
  /** 'traceback': traceback de Python (no se usa para buscar números). */
  kind: 'echo' | 'output' | 'traceback'
  /** Línea del script que produjo la salida (o la línea de código si es eco). */
  scriptLine: number | null
}

const normalizeCode = (s: string) => s.replace(/\s+$/, '').replace(/^\s+/, '')

/** ¿La línea de eco corresponde a la del script? Tolera recortes del último carácter. */
function sameCode(echo: string, script: string): boolean {
  const a = normalizeCode(echo)
  const b = normalizeCode(script)
  if (a === b) return true
  return a.length > 0 && b.startsWith(a) && b.length - a.length <= 1
}

/**
 * Atribuye cada línea de la salida de `source(echo = TRUE)` a una línea del script.
 * Las líneas de eco se buscan en orden a partir de la última encontrada (así una línea repetida
 * se resuelve bien); la salida se atribuye a la primera línea de la última expresión mostrada.
 */
export function attributeOutput(log: string, scriptLines: string[]): AttributedLine[] {
  const lines = log.replace(/\r\n?/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  const out: AttributedLine[] = []
  let cursor = 0
  let exprStart: number | null = null

  const find = (text: string): number | null => {
    if (normalizeCode(text) === '') return null
    for (let j = cursor; j < scriptLines.length; j++) if (sameCode(text, scriptLines[j]!)) return j
    return null
  }

  lines.forEach((text, i) => {
    const prompt = /^([>+])(?: (.*))?$/.exec(text)
    if (prompt) {
      const code = prompt[2] ?? ''
      const j = find(code)
      if (j !== null) {
        cursor = j + 1
        // En un bloque de eco, la última línea con "> " es la primera de la expresión (antes van sus comentarios).
        if (prompt[1] === '>') exprStart = j + 1
      }
      out.push({ line: i + 1, text, kind: 'echo', scriptLine: j === null ? null : j + 1 })
      return
    }
    out.push({ line: i + 1, text, kind: 'output', scriptLine: exprStart })
  })
  return out
}

export type ScriptError = {
  /** Línea del log con el error. */
  logLine: number
  message: string
  /** Línea del script de la sentencia que falló (si se pudo determinar). */
  scriptLine: number | null
}

/** Primer error del log; los errores de sintaxis ("file.R:12:3: unexpected ...") traen su propia línea. */
export function findScriptError(attributed: AttributedLine[]): ScriptError | null {
  const hit = attributed.find((l) => l.kind === 'output' && /^Error\b/.test(l.text))
  if (!hit) return null
  let scriptLine = hit.scriptLine
  const next = attributed.find((l) => l.line === hit.line + 1)?.text ?? ''
  const parse = /:(\d+):\d+:\s/.exec(`${hit.text} ${next}`)
  if (parse && /unexpected|parse/i.test(`${hit.text} ${next}`)) scriptLine = Number(parse[1])
  return { logLine: hit.line, message: hit.text, scriptLine }
}

// --- Instantánea de archivos (para saber qué crea o modifica un script) ---

export type Snapshot = Map<string, string>

const MAX_SNAPSHOT_FILES = 20_000

/** Rutas relativas ('/') → "mtime:tamaño", excluyendo carpetas ignoradas (p. ej. "_paper007"). */
export async function snapshotDir(root: string, exclude: string[] = []): Promise<Snapshot> {
  const snap: Snapshot = new Map()
  const walk = async (dir: string) => {
    if (snap.size >= MAX_SNAPSHOT_FILES) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const abs = join(dir, e.name)
      const rel = relative(root, abs).split(sep).join('/')
      if (exclude.some((x) => rel === x || rel.startsWith(`${x}/`))) continue
      if (e.isDirectory()) await walk(abs)
      else if (e.isFile()) {
        try {
          const s = await stat(abs)
          snap.set(rel, `${s.mtimeMs}:${s.size}`)
        } catch {
          // desapareció mientras se recorría
        }
      }
    }
  }
  await walk(root)
  return snap
}

export function changedFiles(before: Snapshot, after: Snapshot): string[] {
  return [...after]
    .filter(([path, sig]) => before.get(path) !== sig)
    .map(([path]) => path)
    .sort((a, b) => a.localeCompare(b))
}

/**
 * Convierte un .Rmd en un .R con las mismas líneas: el código de los chunks de R queda en su
 * línea original y el resto se deja en blanco, así la salida se atribuye a líneas del .Rmd.
 * Los chunks con eval = FALSE se omiten.
 */
export function rmdToR(rmd: string): { code: string; chunks: number } {
  const lines = rmd.replace(/\r\n?/g, '\n').split('\n')
  const out: string[] = []
  let inChunk = false
  let evaluate = true
  let chunks = 0
  for (const line of lines) {
    if (!inChunk) {
      const open = /^\s*```+\s*\{\s*r\b([^}]*)\}\s*$/i.exec(line)
      if (open) {
        inChunk = true
        evaluate = !/\beval\s*=\s*(?:FALSE|F)\b/.test(open[1]!)
        if (evaluate) chunks++
      }
      out.push('')
      continue
    }
    if (/^\s*```+\s*$/.test(line)) {
      inChunk = false
      out.push('')
      continue
    }
    out.push(evaluate ? line : '')
  }
  return { code: out.join('\n'), chunks }
}

export async function writeText(path: string, text: string) {
  await writeFile(path, text, 'utf8')
}
