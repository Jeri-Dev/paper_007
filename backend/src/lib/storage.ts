// Guardado de los envíos en disco: `<DATA_DIR>/submissions/<submissionId>/<ruta relativa>`.

import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { config } from '../config.js'

const INVALID_CHARS = /[<>:"|?*\u0000-\u001f]/g

/**
 * Normaliza una ruta relativa enviada por el cliente: separadores '/', sin letra de unidad,
 * sin '/' inicial ni segmentos '.' o '..'. Devuelve '' si no queda nada.
 */
export function sanitizeRelativePath(value: string): string {
  return value
    .replace(/\\/g, '/')
    .replace(/^[A-Za-z]:/, '')
    .split('/')
    .map((s) => s.replace(INVALID_CHARS, '_').trim())
    .filter((s) => !/^\.*$/.test(s)) // '', '.', '..', '...'
    .map((s) => s.replace(/[. ]+$/, '')) // Windows no admite nombres acabados en punto o espacio
    .filter(Boolean)
    .join('/')
}

/** Crea un directorio nuevo y único para el envío: `<paperId>-<yyyyMMddHHmmss>[-n]`. */
export async function createSubmissionDir(paperId: string, now = new Date()): Promise<{ id: string; dir: string }> {
  const root = resolve(config.dataDir, 'submissions')
  await mkdir(root, { recursive: true })
  const base = `${paperId}-${timestamp(now)}`
  for (let n = 1; ; n++) {
    const id = n === 1 ? base : `${base}-${n}`
    const dir = join(root, id)
    try {
      await mkdir(dir)
      return { id, dir }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
}

/** Escribe un archivo dentro del envío; nunca fuera de `dir` aunque la ruta venga manipulada. */
export async function writeSubmissionFile(dir: string, relativePath: string, bytes: Uint8Array): Promise<void> {
  const target = resolve(dir, sanitizeRelativePath(relativePath))
  if (!target.startsWith(resolve(dir) + sep)) throw new Error(`Ruta fuera del envío: ${relativePath}`)
  await mkdir(resolve(target, '..'), { recursive: true })
  await writeFile(target, bytes)
}

/** Guarda el reporte final junto a los archivos del envío (lo usará la fase de verificación). */
export async function saveReport(dir: string, report: unknown): Promise<void> {
  await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2), 'utf8')
}

function timestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}
