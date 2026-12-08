// Lectura del multipart común a /papers/claims y /reviews.

import type { Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { HTTPException } from 'hono/http-exception'
import { config } from '../config.js'
import { SubmissionError, type UploadedFile } from '../services/submission.js'

export const uploadLimit = bodyLimit({
  maxSize: config.maxUploadMb * 1024 * 1024,
  onError: (c) => c.json({ error: `The upload exceeds the maximum of ${config.maxUploadMb} MB` }, 413),
})

export type ParsedUpload = {
  uploads: UploadedFile[]
  /** true si llegó en el formato antiguo (un único campo `file`). */
  single: boolean
  body: Record<string, unknown>
}

/** Archivos del campo `files` (o `files[]`), con sus rutas de `paths` si se envían; o el campo antiguo `file`. */
export async function readFiles(c: Context): Promise<ParsedUpload> {
  const body = (await c.req.parseBody({ all: true })) as Record<string, unknown>
  const files = [...asList(body['files']), ...asList(body['files[]'])].filter((f): f is File => f instanceof File)
  const legacy = asList(body['file']).filter((f): f is File => f instanceof File)

  if (files.length > 0) {
    const paths = parsePaths(body['paths'], files.length)
    return { uploads: files.map((file, i) => ({ file, path: paths?.[i] ?? file.name })), single: false, body }
  }
  if (legacy.length > 0) return { uploads: legacy.map((file) => ({ file, path: file.name })), single: true, body }
  throw new HTTPException(400, { message: 'No files received: send the folder in the "files" field (or a PDF in "file")' })
}

/** `paths` es un JSON con un array de rutas; también se acepta el campo repetido una vez por archivo. */
export function parsePaths(value: unknown, count: number): string[] | null {
  const list = asList(value).filter((v): v is string => typeof v === 'string')
  if (list.length === 0) return null

  let paths: unknown = list
  if (list.length === 1 && list[0]!.trim().startsWith('[')) {
    try {
      paths = JSON.parse(list[0]!)
    } catch {
      throw new HTTPException(400, { message: 'The "paths" field is not valid JSON (it must be an array of paths)' })
    }
  }
  if (!Array.isArray(paths) || !paths.every((p) => typeof p === 'string')) {
    throw new HTTPException(400, { message: 'The "paths" field must be an array of paths (strings)' })
  }
  if (paths.length !== count) {
    throw new HTTPException(400, { message: `"paths" has ${paths.length} paths but ${count} files were sent` })
  }
  return paths
}

/** Convierte los errores de validación del envío en respuestas HTTP. */
export async function asHttpErrors<T>(task: () => Promise<T>): Promise<T> {
  try {
    return await task()
  } catch (error) {
    if (error instanceof SubmissionError) throw new HTTPException(error.status, { message: error.message })
    throw error
  }
}

export function asList(value: unknown): unknown[] {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}

export function firstString(value: unknown): string | undefined {
  const s = asList(value).find((v): v is string => typeof v === 'string')
  return s?.trim() ? s.trim() : undefined
}
