import { Hono, type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { stream } from 'hono/streaming'
import { saveReport } from '../lib/storage.js'
import { extractClaims, LlmUnavailableError, type ClaimsProgress, type ClaimsReport } from '../services/claims.js'
import { prepareSubmission, type PreparedSubmission } from '../services/submission.js'
import { asHttpErrors, firstString, readFiles, uploadLimit } from './upload.js'

export const papers = new Hono()

/**
 * POST /papers/claims (multipart/form-data)
 *   files:     un campo por archivo de la carpeta (PDF del artículo, PDFs suplementarios, datos, scripts de R, Markdown)
 *   paths:     JSON con la ruta relativa de cada archivo, en el mismo orden que `files` (opcional)
 *   paperFile: ruta del PDF principal (opcional; si no, se elige automáticamente)
 *   paperId:   identificador del artículo (opcional, por defecto el nombre del PDF principal)
 *   file:      formato antiguo: un único PDF (sigue funcionando)
 */
papers.post('/claims', uploadLimit, async (c) => {
  const upload = await readUpload(c)
  try {
    const report = await extractClaims({ ...upload, signal: c.req.raw.signal })
    await persistReport(upload, report)
    return c.json(report)
  } catch (error) {
    if (error instanceof LlmUnavailableError) throw new HTTPException(502, { message: error.message })
    throw error
  }
})

export type ClaimsStreamEvent = ClaimsProgress | { type: 'done'; report: ClaimsReport } | { type: 'error'; message: string }

/**
 * POST /papers/claims/stream — mismos campos que /claims, pero responde con NDJSON
 * (un evento JSON por línea) para mostrar el progreso página a página.
 */
papers.post('/claims/stream', uploadLimit, async (c) => {
  // Los errores de validación se devuelven como respuesta HTTP normal, antes de abrir el stream.
  const upload = await readUpload(c)
  const abort = new AbortController()

  c.header('Content-Type', 'application/x-ndjson; charset=utf-8')
  c.header('Cache-Control', 'no-cache')
  c.header('X-Accel-Buffering', 'no')

  return stream(c, async (out) => {
    out.onAbort(() => {
      console.log(`[${upload.paperId}] cliente desconectado, cancelando análisis`)
      abort.abort()
    })
    const send = async (event: ClaimsStreamEvent) => {
      await out.writeln(JSON.stringify(event))
    }

    try {
      const report = await extractClaims({ ...upload, signal: abort.signal, onProgress: send })
      await persistReport(upload, report)
      await send({ type: 'done', report })
    } catch (error) {
      if (abort.signal.aborted) return
      console.error(error)
      await send({ type: 'error', message: error instanceof Error ? error.message : 'Internal server error' })
    }
  })
})

async function readUpload(c: Context): Promise<PreparedSubmission> {
  const { uploads, single, body } = await readFiles(c)
  return asHttpErrors(() =>
    prepareSubmission({
      files: uploads,
      paperFile: firstString(body['paperFile']),
      paperId: firstString(body['paperId']),
      single,
    }),
  )
}

async function persistReport(upload: PreparedSubmission, report: ClaimsReport) {
  try {
    await saveReport(upload.dir, report)
  } catch (error) {
    console.error(`[${upload.paperId}] no se pudo guardar report.json:`, error)
  }
}
