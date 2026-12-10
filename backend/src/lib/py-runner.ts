// Ejecución de Python: localizar un intérprete (nunca el alias de la Microsoft Store), instalar
// paquetes que falten en una carpeta privada (pip --target) y ejecutar scripts con un envoltorio que
// marca cada línea de salida con la línea del script que la produjo.

import { existsSync } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { env } from '../config.js'
import { compareVersions, runProcess, type AttributedLine, type ProcessResult, type ScriptError } from './r-runner.js'

export type PythonInfo = {
  /** Ejecutable real (sys.executable), no el lanzador `py`. */
  path: string
  version: string | null
}

/** Rutas del alias de la Microsoft Store (`...\WindowsApps\python.exe`): pueden abrir la Store en vez de ejecutar nada. */
export function isWindowsAppsPath(path: string): boolean {
  return /[\\/]WindowsApps(?:[\\/]|$)/i.test(path)
}

// --- Localizar Python ---

export type PythonProbe = { executable: string; version: string }

export type PythonLookup = {
  platform: NodeJS.Platform
  /** PYTHON_PATH ('' = detección automática). */
  pythonPath: string
  /** Ejecuta `command args -c ...`: ejecutable real y versión, o false si no arranca (o no es Python 3). */
  probe: (command: string, args: string[]) => Promise<PythonProbe | false>
  /** Carpetas del PATH, en orden. */
  pathDirs: string[]
  exists: (path: string) => boolean
  listDir: (dir: string) => Promise<string[]>
  /** %LOCALAPPDATA% (Windows) o null. */
  localAppData: string | null
  /** Carpetas como "C:\Program Files" donde buscar instalaciones Python3xx. */
  programFiles: string[]
}

/** Carpetas `Python3xx` (p. ej. "Python312") con python.exe, de la versión más reciente a la más antigua. */
async function versionedInstalls(lookup: PythonLookup, root: string): Promise<string[]> {
  let entries: string[]
  try {
    entries = await lookup.listDir(root)
  } catch {
    return []
  }
  return entries
    .map((name) => ({ name, m: /^Python(\d)(\d+)/i.exec(name) }))
    .filter((x): x is { name: string; m: RegExpExecArray } => x.m !== null && x.m[1] === '3')
    .sort((a, b) => compareVersions(`${b.m[1]}.${b.m[2]}`, `${a.m[1]}.${a.m[2]}`))
    .map((x) => `${root}\\${x.name}\\python.exe`)
    .filter((p) => lookup.exists(p))
}

/**
 * Orden: PYTHON_PATH; en Windows el lanzador `py -3`; `python3`/`python` del PATH (saltando las carpetas
 * WindowsApps); y en Windows `%LOCALAPPDATA%\Python\bin\python.exe` y `...\Programs\Python\Python3*`.
 * Se devuelve el `sys.executable` que informa el intérprete, salvo que esté en WindowsApps.
 */
export async function locatePython(lookup: PythonLookup): Promise<PythonInfo | null> {
  const win = lookup.platform === 'win32'
  const tried = new Set<string>()
  const attempt = async (command: string, args: string[] = []): Promise<PythonInfo | null> => {
    const key = `${command.toLowerCase()} ${args.join(' ')}`
    if (tried.has(key)) return null
    tried.add(key)
    if (isWindowsAppsPath(command)) return null
    const r = await lookup.probe(command, args)
    if (r === false) return null
    if (isWindowsAppsPath(r.executable)) return null
    return { path: r.executable || command, version: r.version || null }
  }

  if (lookup.pythonPath) {
    if (isWindowsAppsPath(lookup.pythonPath)) console.warn(`[python] PYTHON_PATH=${lookup.pythonPath} es el alias de la Microsoft Store; se ignora`)
    else {
      const found = await attempt(lookup.pythonPath)
      if (found) return found
      console.warn(`[python] PYTHON_PATH=${lookup.pythonPath} no arranca; se busca otro Python`)
    }
  }
  if (win) {
    const found = await attempt('py', ['-3'])
    if (found) return found
  }
  const names = win ? ['python.exe', 'python3.exe'] : ['python3', 'python']
  for (const dir of lookup.pathDirs) {
    if (!dir || isWindowsAppsPath(dir)) continue
    for (const name of names) {
      const path = win ? `${dir.replace(/[\\/]+$/, '')}\\${name}` : `${dir.replace(/\/+$/, '')}/${name}`
      if (!lookup.exists(path)) continue
      const found = await attempt(path)
      if (found) return found
    }
  }
  if (win) {
    const candidates: string[] = []
    if (lookup.localAppData) {
      candidates.push(`${lookup.localAppData}\\Python\\bin\\python.exe`)
      candidates.push(...(await versionedInstalls(lookup, `${lookup.localAppData}\\Programs\\Python`)))
    }
    for (const root of lookup.programFiles) candidates.push(...(await versionedInstalls(lookup, root)))
    for (const path of candidates) {
      if (!lookup.exists(path)) continue
      const found = await attempt(path)
      if (found) return found
    }
  }
  return null
}

const PROBE_CODE = 'import sys, platform; print(sys.executable); print(platform.python_version())'

/** Prueba un intérprete: Python 3 con su `sys.executable` y versión, o false. */
export async function probePython(command: string, args: string[]): Promise<PythonProbe | false> {
  const r = await runProcess(command, [...args, '-c', PROBE_CODE], { timeoutMs: 20_000, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } })
  if (r.spawnError || r.timedOut || r.exitCode !== 0) return false
  const [executable = '', version = ''] = r.stdout.trim().split(/\r?\n/).map((s) => s.trim())
  if (!/^3\.\d+/.test(version)) return false
  return { executable, version }
}

let cached: { key: string; info: Promise<PythonInfo | null> } | null = null

export function detectPython(): Promise<PythonInfo | null> {
  const pythonPath = env('PYTHON_PATH')
  const key = `${pythonPath}|${process.env.PATH ?? ''}`
  if (cached?.key === key) return cached.info
  const programFiles = [...new Set([process.env.ProgramFiles ?? 'C:\\Program Files', process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'])]
  const info = locatePython({
    platform: process.platform,
    pythonPath,
    probe: probePython,
    pathDirs: (process.env.PATH ?? process.env.Path ?? '').split(delimiter),
    exists: existsSync,
    listDir: (dir) => readdir(dir),
    localAppData: process.env.LOCALAPPDATA ?? null,
    programFiles,
  })
  cached = { key, info }
  return info
}

// --- Entorno y paquetes ---

/** Entorno de ejecución: carpeta privada de paquetes en PYTHONPATH, UTF-8, sin búfer y matplotlib sin ventanas. */
export function pyEnv(libDir: string): NodeJS.ProcessEnv {
  const current = process.env.PYTHONPATH
  return {
    ...process.env,
    PYTHONPATH: current ? `${libDir}${delimiter}${current}` : libDir,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    PYTHONUNBUFFERED: '1',
    PYTHONDONTWRITEBYTECODE: '1',
    MPLBACKEND: 'Agg',
    PIP_DISABLE_PIP_VERSION_CHECK: '1',
    PIP_NO_INPUT: '1',
  }
}

/** Nombre de import → nombre en PyPI cuando no coinciden. null = no se instala (ambiguo o no está en PyPI). */
const PIP_NAMES: Record<string, string | null> = {
  sklearn: 'scikit-learn',
  skimage: 'scikit-image',
  cv2: 'opencv-python',
  PIL: 'pillow',
  yaml: 'pyyaml',
  bs4: 'beautifulsoup4',
  dateutil: 'python-dateutil',
  Bio: 'biopython',
  docx: 'python-docx',
  pptx: 'python-pptx',
  dotenv: 'python-dotenv',
  attr: 'attrs',
  OpenSSL: 'pyOpenSSL',
  Crypto: 'pycryptodome',
  serial: 'pyserial',
  jwt: 'PyJWT',
  git: 'GitPython',
  MySQLdb: 'mysqlclient',
  psycopg2: 'psycopg2-binary',
  fitz: 'PyMuPDF',
  Levenshtein: 'python-Levenshtein',
  umap: 'umap-learn',
  community: 'python-louvain',
  mpl_toolkits: 'matplotlib',
  pkg_resources: 'setuptools',
  win32api: 'pywin32',
  win32con: 'pywin32',
  win32com: 'pywin32',
  pythoncom: 'pywin32',
  pywintypes: 'pywin32',
  magic: 'python-magic',
  zmq: 'pyzmq',
  absl: 'absl-py',
  osgeo: 'GDAL',
  sentence_transformers: 'sentence-transformers',
  google: null,
  gi: null,
}

export function pipName(module: string): string | null {
  if (module in PIP_NAMES) return PIP_NAMES[module]!
  return module.replace(/_/g, '-')
}

const MODULE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

const FIND_MISSING_CODE = [
  'import sys, importlib.util',
  'skip = set(sys.stdlib_module_names) | set(sys.builtin_module_names)',
  'for n in sys.argv[1:]:',
  '    if n in skip: continue',
  '    try:',
  '        missing = importlib.util.find_spec(n) is None',
  '    except Exception:',
  '        missing = True',
  '    if missing: print(n)',
].join('\n')

/** Módulos de `wanted` que no se encuentran (ni en la carpeta privada ni en el Python del sistema); la biblioteca estándar no cuenta. */
export async function findMissingModules(python: string, wanted: string[], libDir: string, opts: { cwd?: string; signal?: AbortSignal } = {}): Promise<string[]> {
  const names = [...new Set(wanted.filter((n) => MODULE_NAME.test(n)))]
  if (names.length === 0) return []
  const r = await runProcess(python, ['-c', FIND_MISSING_CODE, ...names], { cwd: opts.cwd, env: pyEnv(libDir), timeoutMs: 60_000, signal: opts.signal })
  if (r.exitCode !== 0) throw new Error(`could not check Python modules: ${(r.stderr || r.spawnError || '').trim().slice(0, 300)}`)
  return r.stdout
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => names.includes(s))
}

/** `python -m pip install --target <libDir> ...` (nombres de PyPI). */
export function pipInstall(python: string, packages: string[], libDir: string, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<ProcessResult> {
  const names = packages.filter((p) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(p))
  const args = ['-m', 'pip', 'install', '--target', libDir, '--disable-pip-version-check', '--no-input', '--no-warn-script-location', ...names]
  return runProcess(python, args, { env: pyEnv(libDir), timeoutMs: opts.timeoutMs, signal: opts.signal })
}

// --- Ejecución con atribución de líneas ---

/** Separadores de las marcas que el envoltorio pone al principio de cada línea de salida. */
const MARK_START = '\u001e'
const MARK_END = '\u001f'

/**
 * Programa de Python que ejecuta `scriptPath` con `runpy.run_path(..., run_name='__main__')` tras
 * sustituir `sys.stdout`/`sys.stderr` por un escritor que, al empezar cada línea, recorre la pila
 * (`sys._getframe`) hasta el marco más interno del script y antepone `\x1e<línea>\x1f`. stderr se
 * mezcla con stdout (como `sink(type = 'message')` en R) para que avisos y errores queden en su sitio.
 * Una excepción se imprime con su traceback (marcas `#`, la línea del mensaje con `!`) y la línea del
 * script del último marco en el archivo; el proceso sale con 1.
 */
export function buildPyWrapper(scriptPath: string, opts: { timeoutMs?: number } = {}): string {
  // Poco antes del tiempo límite se vuelca la pila a stderr (faulthandler): así se sabe qué línea
  // seguía ejecutándose cuando se mató el proceso.
  const dump = opts.timeoutMs ? Math.max(0.5, (opts.timeoutMs - Math.min(5_000, Math.max(500, opts.timeoutMs * 0.1))) / 1000) : null
  return [
    'import os, sys, runpy, threading, traceback',
    ...(dump !== null ? ['import faulthandler', `faulthandler.dump_traceback_later(${dump.toFixed(1)}, exit=False, file=sys.__stderr__)`] : []),
    `_TARGET_PATH = os.path.abspath(${JSON.stringify(scriptPath)})`,
    '_TARGET = os.path.normcase(_TARGET_PATH)',
    `_START, _END = ${JSON.stringify(MARK_START)}, ${JSON.stringify(MARK_END)}`,
    '_real = sys.__stdout__',
    '_lock = threading.RLock()',
    "_state = {'start': True, 'line': None, 'kind': ''}",
    '_names = {}',
    '',
    'def _is_target(filename):',
    '    hit = _names.get(filename)',
    '    if hit is None:',
    '        try:',
    '            hit = os.path.normcase(os.path.abspath(filename)) == _TARGET',
    '        except Exception:',
    '            hit = False',
    '        _names[filename] = hit',
    '    return hit',
    '',
    'def _script_line():',
    "    if _state['line'] is not None:",
    "        return _state['line']",
    '    f = sys._getframe(1)',
    '    while f is not None:',
    '        if _is_target(f.f_code.co_filename):',
    '            return f.f_lineno',
    '        f = f.f_back',
    '    return None',
    '',
    'class _Writer:',
    "    encoding = 'utf-8'",
    "    errors = 'replace'",
    '    def __init__(self, name):',
    '        self.name = name',
    '    def write(self, s):',
    '        if not isinstance(s, str):',
    '            s = str(s)',
    '        if not s:',
    '            return 0',
    '        with _lock:',
    '            line = _script_line()',
    "            tag = _START + _state['kind'] + ('' if line is None else str(line)) + _END",
    "            parts = s.split('\\n')",
    '            out = []',
    '            for i, part in enumerate(parts):',
    "                text = part + ('\\n' if i < len(parts) - 1 else '')",
    '                if not text:',
    '                    continue',
    "                if _state['start']:",
    '                    out.append(tag)',
    '                out.append(text)',
    "                _state['start'] = text.endswith('\\n')",
    "            _real.write(''.join(out))",
    '            _real.flush()',
    '        return len(s)',
    '    def writelines(self, lines):',
    '        for l in lines:',
    '            self.write(l)',
    '    def flush(self):',
    '        _real.flush()',
    '    def isatty(self):',
    '        return False',
    '    def writable(self):',
    '        return True',
    '    def readable(self):',
    '        return False',
    '    def fileno(self):',
    '        return _real.fileno()',
    '    @property',
    '    def buffer(self):',
    '        return _real.buffer',
    '    def __getattr__(self, name):',
    '        return getattr(_real, name)',
    '',
    "sys.stdout = _Writer('<stdout>')",
    "sys.stderr = _Writer('<stderr>')",
    'sys.argv = [_TARGET_PATH]',
    'sys.path[0] = os.path.dirname(_TARGET_PATH)',
    '_code = 0',
    'try:',
    "    runpy.run_path(_TARGET_PATH, run_name='__main__')",
    'except SystemExit as e:',
    '    if e.code is None:',
    '        _code = 0',
    '    elif isinstance(e.code, int):',
    '        _code = e.code',
    '    else:',
    '        print(e.code, file=sys.stderr)',
    '        _code = 1',
    'except BaseException as e:',
    '    _code = 1',
    '    tb = e.__traceback__',
    '    while tb is not None and not _is_target(tb.tb_frame.f_code.co_filename):',
    '        tb = tb.tb_next',
    '    line = None',
    '    for fs in traceback.extract_tb(tb):',
    '        if _is_target(fs.filename):',
    '            line = fs.lineno',
    "    if isinstance(e, SyntaxError) and e.filename and _is_target(e.filename):",
    '        line = e.lineno',
    '    with _lock:',
    "        if not _state['start']:",
    "            _real.write('\\n')",
    "            _state['start'] = True",
    "        _state['line'] = line",
    '        try:',
    '            only = traceback.format_exception_only(type(e), e)',
    '            full = traceback.format_exception(type(e), e, tb)',
    '        except Exception:',
    "            only = [type(e).__name__ + '\\n']",
    '            full = only',
    '        head = full[:len(full) - len(only)] if full[len(full) - len(only):] == only else []',
    "        _state['kind'] = '#'",
    "        sys.stdout.write(''.join(head))",
    '        message = next((i for i, s in enumerate(only) if s and not s[0].isspace()), len(only) - 1)',
    '        for i, s in enumerate(only):',
    "            _state['kind'] = '!' if i == message else '#'",
    '            sys.stdout.write(s)',
    "        _state['kind'] = ''",
    "        _state['line'] = None",
    'try:',
    '    sys.stdout.flush()',
    'except Exception:',
    '    pass',
    'sys.exit(_code)',
    '',
  ].join('\n')
}

export type PythonOutput = {
  /** Salida sin marcas (lo que se guarda en el log). */
  log: string
  attributed: AttributedLine[]
  error: ScriptError | null
}

const MARK = /\u001e([#!]?)(\d*)\u001f/g

/**
 * Quita las marcas del envoltorio y atribuye cada línea a su línea del script. Las líneas del traceback
 * son `kind: 'traceback'` (no se usan para buscar números); la del mensaje de la excepción es el error.
 */
export function parsePythonOutput(raw: string, root?: string): PythonOutput {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  const attributed: AttributedLine[] = []
  const clean: string[] = []
  let error: ScriptError | null = null
  lines.forEach((rawLine, i) => {
    const marks = [...rawLine.matchAll(MARK)]
    let text = rawLine.replace(MARK, '')
    // Rutas absolutas de la carpeta del artículo en los tracebacks → relativas ("analysis\x.py").
    if (root && marks[0]?.[1]) text = relativizePaths(text, root)
    const first = marks[0]
    const scriptLine = first?.[2] ? Number(first[2]) : null
    const kind = first?.[1] ?? ''
    clean.push(text)
    attributed.push({ line: i + 1, text, kind: kind ? 'traceback' : 'output', scriptLine })
    if (kind === '!' && !error) error = { logLine: i + 1, message: text.trim(), scriptLine }
  })
  return { log: clean.length > 0 ? `${clean.join('\n')}\n` : '', attributed, error }
}

/** Quita la carpeta del artículo de las rutas absolutas de un texto (tracebacks, volcados de faulthandler). */
export function relativizePaths(text: string, root: string): string {
  const pattern = root.replace(/[\\/]+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\\|\//g, '[\\\\/]')
  return text.replace(new RegExp(`${pattern}[\\\\/]`, 'gi'), '')
}

/**
 * Línea del script que se estaba ejecutando según el volcado de faulthandler en `stderr`
 * ("  File "analysis/x.py", line 4 in <module>", el marco más reciente primero).
 */
export function runningLine(stderr: string, scriptPath: string): { line: number; text: string } | null {
  const name = scriptPath.replace(/[\\/]/g, '/').toLowerCase()
  for (const raw of stderr.replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^\s*File "([^"]+)", line (\d+)/.exec(raw)
    if (m && m[1]!.replace(/[\\/]/g, '/').toLowerCase().endsWith(name)) return { line: Number(m[2]), text: raw.trim() }
  }
  return null
}

/** Nombre del módulo de un script ("analysis/helpers.py" → "helpers"). */
export function moduleName(path: string): string {
  return (path.split('/').at(-1) ?? path).replace(/\.py$/i, '')
}
