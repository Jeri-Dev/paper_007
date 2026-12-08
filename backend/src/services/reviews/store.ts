// Disco de las revisiones: `<DATA_DIR>/reviews/<reviewId>/...` (ver CONTRACT.md §4).

import { randomBytes } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { config } from '../../config.js'
import type { CheckKind } from '../checks/types.js'
import type { ReviewState } from './types.js'

export function reviewsRoot(): string {
  return resolve(config.dataDir, 'reviews')
}

export function reviewDir(reviewId: string): string {
  return join(reviewsRoot(), reviewId)
}

export function paperDir(reviewId: string, paperId: string): string {
  return join(reviewDir(reviewId), 'papers', paperId)
}

export function paperFilesDir(reviewId: string, paperId: string): string {
  return join(paperDir(reviewId, paperId), 'files')
}

export function checkDir(reviewId: string, paperId: string, kind: CheckKind): string {
  return join(paperDir(reviewId, paperId), 'checks', kind)
}

/** IDs de revisión y de artículo seguros como nombre de carpeta (nada de '..', '/', '\\' ni ':'). */
export function isSafeId(value: string | undefined): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][\w.-]{0,119}$/.test(value) && !value.includes('..')
}

/** "rv-20261208-143012-ab12" */
export function newReviewId(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  return `rv-${date}-${time}-${randomBytes(2).toString('hex')}`
}

/** Escribe JSON de forma atómica (archivo temporal + rename), reintentando si Windows bloquea el destino. */
export async function writeJsonAtomic(path: string, data: unknown): Promise<void> {
  await writeTextAtomic(path, JSON.stringify(data, null, 2))
}

export async function writeTextAtomic(path: string, text: string): Promise<void> {
  await mkdir(resolve(path, '..'), { recursive: true })
  const tmp = `${path}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, text, 'utf8')
  for (let attempt = 1; ; attempt++) {
    try {
      await rename(tmp, path)
      return
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (attempt >= 6 || !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')) {
        await rm(tmp, { force: true }).catch(() => {})
        throw error
      }
      await new Promise((r) => setTimeout(r, 25 * attempt))
    }
  }
}

export async function readJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function loadReview(reviewId: string): Promise<ReviewState | null> {
  if (!isSafeId(reviewId)) return null
  try {
    return await readJson<ReviewState>(join(reviewDir(reviewId), 'review.json'))
  } catch (error) {
    console.error(`[${reviewId}] review.json ilegible:`, error)
    return null
  }
}

export async function saveReview(review: ReviewState): Promise<void> {
  await writeJsonAtomic(join(reviewDir(review.id), 'review.json'), review)
}

/** Todas las revisiones guardadas en disco. */
export async function loadAllReviews(): Promise<ReviewState[]> {
  let names: string[]
  try {
    names = await readdir(reviewsRoot())
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const reviews = await Promise.all(names.filter(isSafeId).map(loadReview))
  return reviews.filter((r): r is ReviewState => r !== null)
}

// --- Servir archivos subidos ---

const TEXT_EXTENSIONS = new Set(['.r', '.rmd', '.md', '.markdown', '.csv', '.tsv', '.txt', '.json'])

export function contentTypeFor(path: string): string {
  const ext = extname(path).toLowerCase()
  if (TEXT_EXTENSIONS.has(ext)) return 'text/plain; charset=utf-8'
  if (ext === '.pdf') return 'application/pdf'
  if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  if (ext === '.xls') return 'application/vnd.ms-excel'
  return 'application/octet-stream'
}

/**
 * Convierte la ruta pedida (codificada en la URL, relativa a la carpeta de archivos del artículo) en
 * una ruta absoluta segura. Devuelve null si es sospechosa: segmentos vacíos, '.', '..', barras
 * invertidas, letras de unidad, ':' o caracteres de control, o si sale de `filesDir`.
 */
export function resolveRequestedFile(filesDir: string, encodedPath: string): string | null {
  if (!encodedPath || encodedPath.startsWith('/')) return null
  const segments: string[] = []
  for (const raw of encodedPath.split('/')) {
    let segment: string
    try {
      segment = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (!segment || segment === '.' || segment === '..') return null
    if (/[\\/:\u0000-\u001f]/.test(segment)) return null
    segments.push(segment)
  }
  const root = resolve(filesDir)
  const target = resolve(root, ...segments)
  if (!target.startsWith(root + sep)) return null
  return target
}

/** ¿Existe y es un archivo (no una carpeta)? */
export async function existingFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}
