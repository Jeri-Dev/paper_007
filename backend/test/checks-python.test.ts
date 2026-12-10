import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { classifyPath, inspectPythonScript, pythonImports } from '../src/lib/inventory.js'
import {
  buildPyWrapper,
  detectPython,
  isWindowsAppsPath,
  locatePython,
  parsePythonOutput,
  pipName,
  pyEnv,
  relativizePaths,
  runningLine,
  type PythonLookup,
} from '../src/lib/py-runner.js'
import { runProcess } from '../src/lib/r-runner.js'
import { importedScripts } from '../src/services/checks/data.js'

describe('Python inventory', () => {
  it('classifies .py files as python-script', () => {
    expect(classifyPath('code/analysis.PY')).toEqual({ kind: 'python-script' })
  })

  it('lists top-level imports, ignoring comments, strings and relative imports', () => {
    const code = [
      '"""Docstring that says: import fake_module"""',
      'import numpy as np, scipy.stats',
      'import os.path',
      'from sklearn.linear_model import (',
      '    LinearRegression,',
      '    Ridge)',
      'from . import helpers',
      'from .utils import load',
      '# import commented_out',
      'x = "import in_a_string"',
      'import json; import re',
      'def f():',
      '    import statsmodels.api as sm',
    ].join('\n')
    const info = inspectPythonScript(code, 'a.py', [])
    expect(info.imports).toEqual(['json', 'numpy', 'os', 're', 'scipy', 'sklearn', 'statsmodels'])
    expect(info.lines).toBe(13)
    const imps = pythonImports(code)
    expect(imps.find((i) => i.module === 'sklearn.linear_model')).toEqual({ module: 'sklearn.linear_model', names: ['LinearRegression', 'Ridge'], line: 4 })
    expect(imps.filter((i) => i.module.startsWith('.')).map((i) => [i.module, i.names])).toEqual([
      ['.', ['helpers']],
      ['.utils', ['load']],
    ])
  })

  it('finds data files in read calls (also multi-line), path builders and assignments, but not outputs', () => {
    const code = [
      'import pandas as pd, numpy as np, os',
      'from pathlib import Path',
      'df = pd.read_csv(',
      '    "data/trial.csv",',
      '    sep=",")',
      'x = np.loadtxt(os.path.join("data", "raw", "matrix.txt"))',
      'y = pd.read_excel(Path("data") / "sheet.xlsx", sheet_name="S1")',
      "with open(r'data\\notes.json') as fh: pass",
      'with open("results/out.csv", "w") as fh: pass',
      'df.to_csv("results/summary.csv")',
      'plt.savefig(',
      '    "fig.png")',
      'z = pd.read_csv(f"data/{name}.csv")',
      'LOOKUP = "data/lookup.tsv"',
      'if name == "other.csv": pass',
      '", ".join(["a.csv", "b.csv"])',
      'arr = np.load("data/missing.npy")',
    ].join('\n')
    const info = inspectPythonScript(code, 'analysis/run.py', ['data/trial.csv', 'data/raw/matrix.txt', 'data/sheet.xlsx', 'notes.json'])
    expect(info.dataFiles).toEqual([
      { path: 'data/trial.csv', line: 3, found: true },
      { path: 'data/raw/matrix.txt', line: 6, found: true },
      { path: 'data/sheet.xlsx', line: 7, found: true },
      { path: 'data\\notes.json', line: 8, found: true },
      { path: 'data/lookup.tsv', line: 14, found: false },
      { path: 'data/missing.npy', line: 17, found: false },
    ])
  })

  it('treats scripts imported by another script as modules', () => {
    const texts = new Map([
      ['analysis/main.py', 'import helpers\nfrom utils.io import load\n'],
      ['analysis/helpers.py', 'def f(): pass\n'],
      ['analysis/utils/io.py', 'def load(): pass\n'],
      ['analysis/utils/__init__.py', ''],
      ['analysis/other.py', 'print(1)\n'],
    ])
    const map = importedScripts([...texts.keys()], texts)
    expect(Object.fromEntries(map)).toEqual({ 'analysis/helpers.py': 'analysis/main.py', 'analysis/utils/io.py': 'analysis/main.py' })
  })
})

describe('Python detection', () => {
  const base = (over: Partial<PythonLookup>): PythonLookup => ({
    platform: 'win32',
    pythonPath: '',
    probe: async () => false,
    pathDirs: [],
    exists: () => false,
    listDir: async () => [],
    localAppData: 'C:\\Users\\u\\AppData\\Local',
    programFiles: ['C:\\Program Files'],
    ...over,
  })
  const STORE = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps'

  it('recognizes Microsoft Store alias paths', () => {
    expect(isWindowsAppsPath(`${STORE}\\python.exe`)).toBe(true)
    expect(isWindowsAppsPath('C:\\Python312\\python.exe')).toBe(false)
  })

  it('never probes or returns the WindowsApps alias', async () => {
    const probed: string[] = []
    const real = 'C:\\Users\\u\\AppData\\Local\\Programs\\Python\\Python312\\python.exe'
    const info = await locatePython(
      base({
        pythonPath: `${STORE}\\python.exe`,
        pathDirs: [STORE, 'C:\\Tools'],
        exists: (p) => p === `${STORE}\\python.exe` || p === real || p === 'C:\\Users\\u\\AppData\\Local\\Programs\\Python\\Python39\\python.exe',
        listDir: async (d) => (d.endsWith('Programs\\Python') ? ['Python39', 'Python312', 'Launcher'] : []),
        probe: async (cmd) => {
          probed.push(cmd)
          // El lanzador apunta a una instalación de la Store: se descarta.
          if (cmd === 'py') return { executable: `${STORE}\\PythonSoftwareFoundation.Python.3.12\\python.exe`, version: '3.12.1' }
          return { executable: cmd, version: cmd.includes('312') ? '3.12.4' : '3.9.0' }
        },
      }),
    )
    expect(info).toEqual({ path: real, version: '3.12.4' })
    expect(probed.some((p) => isWindowsAppsPath(p))).toBe(false)
  })

  it('prefers PYTHON_PATH, then the py launcher (using its real executable), then PATH and the per-user install', async () => {
    const real = 'C:\\Users\\u\\AppData\\Local\\Python\\pythoncore-3.14-64\\python.exe'
    expect(await locatePython(base({ pythonPath: 'D:\\py\\python.exe', probe: async (c) => ({ executable: c, version: '3.11.2' }) }))).toEqual({
      path: 'D:\\py\\python.exe',
      version: '3.11.2',
    })
    expect(await locatePython(base({ probe: async (c) => (c === 'py' ? { executable: real, version: '3.14.3' } : false) }))).toEqual({ path: real, version: '3.14.3' })
    const bin = 'C:\\Users\\u\\AppData\\Local\\Python\\bin\\python.exe'
    expect(await locatePython(base({ exists: (p) => p === bin, probe: async (c) => (c === bin ? { executable: real, version: '3.14.3' } : false) }))).toEqual({
      path: real,
      version: '3.14.3',
    })
    expect(await locatePython(base({}))).toBeNull()
  })

  it('maps import names to PyPI names', () => {
    expect(pipName('sklearn')).toBe('scikit-learn')
    expect(pipName('cv2')).toBe('opencv-python')
    expect(pipName('PIL')).toBe('pillow')
    expect(pipName('yaml')).toBe('pyyaml')
    expect(pipName('bs4')).toBe('beautifulsoup4')
    expect(pipName('skimage')).toBe('scikit-image')
    expect(pipName('pandas')).toBe('pandas')
    expect(pipName('google')).toBeNull()
  })

  it('sets a private package dir, UTF-8 and a non-interactive matplotlib backend', () => {
    const e = pyEnv('C:\\cache\\py-lib')
    expect(e.PYTHONPATH?.startsWith('C:\\cache\\py-lib')).toBe(true)
    expect(e).toMatchObject({ PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', MPLBACKEND: 'Agg' })
  })
})

describe('Python output attribution', () => {
  it('strips markers and maps each output line to its script line', () => {
    const raw = [
      '\u001e3\u001fRows: 120',
      '\u001e4\u001fgroup',
      '\u001e4\u001fcontrol    30.1',
      'native line without marker',
      'partial \u001e7\u001fthen python',
      '\u001e#9\u001fTraceback (most recent call last):',
      '\u001e#9\u001f  File "C:\\data\\paper\\analysis\\x.py", line 9, in <module>',
      '\u001e!9\u001fZeroDivisionError: division by zero',
      '',
    ].join('\n')
    const out = parsePythonOutput(raw, 'C:\\data\\paper')
    expect(out.log.split('\n')[1]).toBe('group')
    expect(out.log).not.toMatch(/[\u001e\u001f]/)
    expect(out.attributed.map((l) => [l.line, l.kind, l.scriptLine])).toEqual([
      [1, 'output', 3],
      [2, 'output', 4],
      [3, 'output', 4],
      [4, 'output', null],
      [5, 'output', 7],
      [6, 'traceback', 9],
      [7, 'traceback', 9],
      [8, 'traceback', 9],
    ])
    expect(out.attributed[6]!.text).toBe('  File "analysis\\x.py", line 9, in <module>')
    expect(out.error).toEqual({ logLine: 8, message: 'ZeroDivisionError: division by zero', scriptLine: 9 })
  })
})

const python = await detectPython()

describe.skipIf(!python)('Python wrapper (real interpreter)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper007-py-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  const run = async (name: string, code: string, timeoutMs = 60_000) => {
    writeFileSync(join(dir, name), code, 'utf8')
    const wrapper = join(dir, `${name}.wrapper.py`)
    writeFileSync(wrapper, buildPyWrapper(join(dir, name), { timeoutMs }), 'utf8')
    const r = await runProcess(python!.path, [wrapper], { cwd: dir, env: pyEnv(join(dir, 'lib')), timeoutMs })
    return { r, out: parsePythonOutput(r.stdout, dir) }
  }

  it('dumps the statement still running when the time limit is reached', async () => {
    const { r, out } = await run('slow.py', 'import time\nprint("start")\nwhile True:\n    time.sleep(0.2)\n', 3_000)
    expect(r.timedOut).toBe(true)
    expect(out.attributed[0]).toMatchObject({ text: 'start', scriptLine: 2 })
    const stderr = relativizePaths(r.stderr, dir)
    expect(runningLine(stderr, 'slow.py')).toEqual({ line: 4, text: 'File "slow.py", line 4 in <module>' })
  }, 30_000)

  it('attributes prints, module calls, warnings and multi-line calls to the right lines', async () => {
    writeFileSync(join(dir, 'mod.py'), 'def shout():\n    print("from module")\n', 'utf8')
    const code = [
      'import sys, warnings', //  1
      'import mod', //  2
      'def helper(x):', //  3
      '    print("in helper", x)', //  4
      'print("first")', //  5
      'helper(1)', //  6
      'mod.shout()', //  7
      'print(', //  8
      '    "multi",', //  9
      '    "line")', // 10
      'sys.stdout.write("a"); sys.stdout.write("b\\n")', // 11
      'warnings.warn("careful")', // 12
      'print("ünïcödé ✓")', // 13
    ].join('\n')
    const { r, out } = await run('attr.py', code)
    expect(r.exitCode).toBe(0)
    const at = (text: string) => out.attributed.find((l) => l.text.includes(text))?.scriptLine
    expect(at('first')).toBe(5)
    expect(at('in helper 1')).toBe(4)
    expect(at('from module')).toBe(7)
    expect(at('multi line')).toBe(8)
    expect(at('ab')).toBe(11)
    expect(at('UserWarning: careful')).toBe(12)
    expect(at('ünïcödé ✓')).toBe(13)
    expect(out.error).toBeNull()
  }, 60_000)

  it('reports the failing line from the innermost frame of the script and exits with 1', async () => {
    const code = ['def boom():', '    raise ValueError("bad value")', 'print("before")', 'boom()', 'print("after")'].join('\n')
    const { r, out } = await run('fail.py', code)
    expect(r.exitCode).toBe(1)
    expect(out.attributed.find((l) => l.text === 'before')?.scriptLine).toBe(3)
    expect(out.error).toMatchObject({ message: 'ValueError: bad value', scriptLine: 2 })
    expect(out.log).toContain('File "fail.py", line 4, in <module>')
    expect(out.log).not.toContain('runpy')
    expect(out.log).not.toContain('after')
  }, 60_000)

  it('handles syntax errors and sys.exit codes', async () => {
    const syntax = await run('syntax.py', 'x = 1\ny = (\n')
    expect(syntax.r.exitCode).toBe(1)
    expect(syntax.out.error?.message).toMatch(/^SyntaxError/)
    expect(syntax.out.error?.scriptLine).toBe(2)
    const exit = await run('exit.py', 'import sys\nprint("bye")\nsys.exit(3)\n')
    expect(exit.r.exitCode).toBe(3)
    expect(exit.out.error).toBeNull()
    const ok = await run('exit0.py', 'raise SystemExit(0)\n')
    expect(ok.r.exitCode).toBe(0)
  }, 60_000)
})
