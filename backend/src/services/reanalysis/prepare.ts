// Preparación de los datos para el reanálisis: cada tabla entregada (CSV/TSV, cada hoja de XLSX/XLS, cada
// objeto tabular de un .rda/.RData/.rds) se convierte en un CSV limpio (cabecera detectada, sin filas de
// título ni notas al pie) dentro de la carpeta de trabajo, con un resumen por columna para el modelo.

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findMissingModules, pipInstall, pyEnv } from '../../lib/py-runner.js'
import { runProcess } from '../../lib/r-runner.js'
import { EXPORT_R, PREPARE_PY } from './helpers.js'

export type PreparedColumn = {
  name: string
  type: 'numeric' | 'text'
  non_missing: number
  missing: number
  min?: number
  max?: number
  mean?: number
  median?: number
  distinct?: number | string
  levels?: [string | number, number][]
  examples?: string[]
}

export type PreparedTable = {
  /** "T1", "T2"... (para el modelo). */
  id: string
  /** Archivo entregado (y objeto de R si aplica): "data/x.xlsx", "data/x.rda · object GeneAlterGBM". */
  source: string
  /** Ruta del archivo entregado (sin el objeto de R). */
  path: string
  sheet: string | null
  object?: string
  /** CSV limpio, relativo a la carpeta de trabajo ("data/x__Table_S4.csv"). */
  csv: string
  header_row: number
  title: string
  rows: number
  columns_total: number
  columns: PreparedColumn[]
  notes: string[]
  more_columns?: string[]
}

export type PreparedData = { tables: PreparedTable[]; errors: { path: string; error: string }[] }

export const TABULAR = /\.(?:csv|tsv|xlsx|xlsm|xls)$/i
export const R_DATA = /\.(?:rda|rdata|rds)$/i

export async function prepareData(input: {
  filesDir: string
  /** Carpeta de trabajo del reanálisis (los CSV van a `<workDir>/data`). */
  workDir: string
  /** Rutas (relativas a filesDir) de los archivos de datos. */
  paths: string[]
  python: string
  rscript: string | null
  libDir: string
  signal: AbortSignal
  timeoutMs?: number
}): Promise<PreparedData> {
  const { filesDir, workDir, python, libDir, signal } = input
  const timeoutMs = input.timeoutMs ?? 600_000
  const helpers = join(workDir, '_helpers')
  await mkdir(helpers, { recursive: true })
  await mkdir(join(workDir, 'data'), { recursive: true })
  const errors: PreparedData['errors'] = []

  // Lectores de Excel si faltan (en la carpeta privada de paquetes).
  const wanted = [...(input.paths.some((p) => /\.xlsx?m?$/i.test(p) && !/\.xls$/i.test(p)) ? ['openpyxl'] : []), ...(input.paths.some((p) => /\.xls$/i.test(p)) ? ['xlrd'] : [])]
  if (wanted.length > 0) {
    try {
      const missing = await findMissingModules(python, wanted, libDir, { signal })
      if (missing.length > 0) {
        console.log(`[reanálisis] instalando ${missing.join(', ')}`)
        await pipInstall(python, missing, libDir, { timeoutMs: 300_000, signal })
      }
    } catch (error) {
      if (signal.aborted) throw error
      console.warn(`[reanálisis] no se pudieron comprobar los lectores de Excel: ${(error as Error).message}`)
    }
  }

  // Manifiesto: tablas directas + los CSV exportados de los datos de R.
  const manifest: { path: string; label: string; extra?: Record<string, string> }[] = input.paths.filter((p) => TABULAR.test(p)).map((p) => ({ path: p, label: p }))
  const rFiles = input.paths.filter((p) => R_DATA.test(p))
  if (rFiles.length > 0) {
    if (!input.rscript) {
      for (const p of rFiles) errors.push({ path: p, error: 'R is not available to read this R data file' })
    } else {
      await writeFile(join(helpers, 'export.R'), EXPORT_R, 'utf8')
      for (const p of rFiles) {
        const out = join(workDir, '_rdata')
        const r = await runProcess(input.rscript, ['--vanilla', join(helpers, 'export.R'), join(filesDir, p), out], { timeoutMs, signal })
        if (r.exitCode !== 0) {
          errors.push({ path: p, error: (r.stderr || r.spawnError || 'R export failed').trim().slice(-300) })
          continue
        }
        for (const line of r.stdout.split(/\r?\n/)) {
          const [file, object] = line.split('\t')
          if (file && object) manifest.push({ path: join(out, file.trim()), label: `${p} · object ${object.trim()}`, extra: { object: object.trim(), rdata: p } })
        }
      }
    }
  }
  if (manifest.length === 0) return { tables: [], errors }

  await writeFile(join(helpers, 'prepare.py'), PREPARE_PY, 'utf8')
  await writeFile(join(helpers, 'manifest.json'), JSON.stringify(manifest), 'utf8')
  const r = await runProcess(python, [join(helpers, 'prepare.py'), filesDir, join(workDir, 'data'), join(helpers, 'manifest.json')], {
    cwd: workDir,
    env: pyEnv(libDir),
    timeoutMs,
    signal,
  })
  const lastLine = r.stdout.trim().split(/\r?\n/).at(-1) ?? ''
  let parsed: { tables: Omit<PreparedTable, 'id' | 'path'>[]; errors: PreparedData['errors'] }
  try {
    parsed = JSON.parse(lastLine)
  } catch {
    errors.push({ path: '(all data files)', error: (r.stderr || r.spawnError || 'could not read the data files').trim().slice(-400) })
    return { tables: [], errors }
  }
  const tables = parsed.tables.map((t, i) => {
    const extra = t as typeof t & { rdata?: string }
    return { ...t, id: `T${i + 1}`, path: extra.rdata ?? t.source }
  })
  return { tables, errors: [...errors, ...parsed.errors] }
}

/** Resumen compacto de las tablas para el modelo. */
export function describeTables(tables: PreparedTable[], maxChars = 60_000): string {
  const out: string[] = []
  let used = 0
  for (const t of tables) {
    const where = `${t.source}${t.sheet ? ` [sheet "${t.sheet}"]` : ''}`
    const head = [`${t.id}: ${where} → read as "${t.csv}" (${t.rows} rows, ${t.columns_total} columns; header was row ${t.header_row})`]
    if (t.title) head.push(`  title: ${t.title}`)
    for (const c of t.columns) {
      let d = `  - "${c.name}" ${c.type}, ${c.non_missing} values${c.missing ? `, ${c.missing} missing` : ''}`
      if (c.type === 'numeric') d += `; min ${fmt(c.min)}, median ${fmt(c.median)}, max ${fmt(c.max)}`
      if (c.levels) d += `; levels: ${c.levels.map(([v, n]) => `${JSON.stringify(v)}×${n}`).join(', ')}`
      else if (c.examples) d += `; ${c.distinct} distinct, e.g. ${c.examples.map((e) => JSON.stringify(e)).join(', ')}`
      head.push(d)
    }
    if (t.more_columns?.length) head.push(`  … ${t.columns_total - t.columns.length} more columns: ${t.more_columns.slice(0, 120).join(', ')}`)
    if (t.notes.length) head.push(`  notes below the table: ${t.notes.join(' | ')}`)
    const block = head.join('\n')
    if (used + block.length > maxChars) {
      out.push(`(${tables.length - out.length} more tables not described: ${tables.slice(out.length).map((x) => `${x.id} ${x.source}${x.sheet ? ` [${x.sheet}]` : ''} → ${x.csv}`).join('; ')})`)
      break
    }
    out.push(block)
    used += block.length
  }
  return out.join('\n\n')
}

function fmt(n: number | undefined): string {
  if (n === undefined) return '?'
  return Number.isInteger(n) ? String(n) : String(Number(n.toPrecision(6)))
}
