import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Hono, type Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { stream } from 'hono/streaming'
import { cancelReview, createReview, getActiveReview, getReview, listReviews } from '../services/reviews/manager.js'
import {
  contentTypeFor,
  existingFile,
  isSafeId,
  paperDir,
  paperFilesDir,
  readJson,
  reviewDir,
  resolveRequestedFile,
} from '../services/reviews/store.js'
import { isFinal, type PaperDossier, type ReviewEvent, type ReviewState } from '../services/reviews/types.js'
import { groupUploads, parseManifest, type Manifest } from '../services/submission.js'
import { asHttpErrors, firstString, readFiles, uploadLimit } from './upload.js'

export const reviews = new Hono()

/** Intervalo mínimo entre eventos `state` del stream. */
const EVENTS_THROTTLE_MS = 300

/**
 * POST /reviews (multipart/form-data)
 *   files:    un campo por archivo
 *   manifest: JSON { papers: [{ paperId?, paperFile?, files: [{ index, path }] }] } (ver CONTRACT.md §1)
 *   Sin manifest: todos los archivos forman un artículo (`paths`, `paperFile` y `paperId` como en /papers/claims).
 */
reviews.post('/', uploadLimit, async (c) => {
  const { uploads, body } = await readFiles(c)
  const manifestRaw = firstString(body['manifest'])
  const review = await asHttpErrors(async () => {
    const manifest: Manifest | null = manifestRaw ? parseManifest(manifestRaw, uploads.length) : null
    const groups = groupUploads(uploads, manifest, {
      paperId: firstString(body['paperId']),
      paperFile: firstString(body['paperFile']),
    })
    return createReview(groups)
  })
  return c.json({ reviewId: review.id, review }, 202)
})

reviews.get('/', async (c) => c.json({ reviews: await listReviews() }))

reviews.get('/:id', async (c) => c.json(await requireReview(c)))

reviews.delete('/:id', async (c) => {
  const id = c.req.param('id')
  if (!isSafeId(id) || !(await cancelReview(id))) throw new HTTPException(404, { message: 'Review not found' })
  return c.body(null, 204)
})

/** NDJSON: `state` al conectar y en cada cambio (como mucho cada 300 ms), `end` al terminar. */
reviews.get('/:id/events', async (c) => {
  const stored = await requireReview(c)
  const active = getActiveReview(stored.id)

  c.header('Content-Type', 'application/x-ndjson; charset=utf-8')
  c.header('Cache-Control', 'no-cache')
  c.header('X-Accel-Buffering', 'no')

  return stream(c, async (out) => {
    const line = (event: ReviewEvent) => JSON.stringify(event)
    if (!active || isFinal(active.state.status)) {
      await out.writeln(line({ type: 'end', review: active?.state ?? stored }))
      return
    }

    await new Promise<void>((resolve) => {
      let timer: NodeJS.Timeout | null = null
      let lastSent = 0
      let closed = false
      let writes: Promise<unknown> = Promise.resolve()
      const write = (text: string) => {
        writes = writes.then(() => out.writeln(text)).catch(() => {})
        return writes
      }
      const sendState = () => {
        timer = null
        if (closed) return
        lastSent = Date.now()
        void write(line({ type: 'state', review: active.state }))
      }
      const close = () => {
        closed = true
        if (timer) clearTimeout(timer)
        unsubscribe()
      }
      const unsubscribe = active.subscribe((review, final) => {
        if (closed) return
        if (final) {
          close()
          void write(line({ type: 'end', review })).then(() => resolve())
          return
        }
        if (!timer) timer = setTimeout(sendState, Math.max(0, EVENTS_THROTTLE_MS - (Date.now() - lastSent)))
      })
      out.onAbort(() => {
        close()
        resolve()
      })
      sendState()
    })
  })
})

reviews.get('/:id/papers/:paperId', async (c) => {
  const { id, paperId } = await requirePaper(c)
  const dossier = await readJson<PaperDossier>(join(paperDir(id, paperId), 'dossier.json'))
  if (!dossier) throw new HTTPException(404, { message: 'The dossier for this paper is not available yet' })
  return c.json(dossier)
})

reviews.get('/:id/papers/:paperId/dossier.md', async (c) => {
  const { id, paperId } = await requirePaper(c)
  const markdown = await readText(join(paperDir(id, paperId), 'dossier.md'))
  if (markdown === null) throw new HTTPException(404, { message: 'The dossier for this paper is not available yet' })
  return markdownResponse(c, markdown, `${paperId}-dossier.md`)
})

reviews.get('/:id/papers/:paperId/files/*', async (c) => {
  const { id, paperId } = await requirePaper(c)
  // Se usa la ruta tal como llegó (codificada) y se decodifica una sola vez por segmento.
  const pathname = new URL(c.req.url).pathname
  const marker = `/papers/${paperId}/files/`
  const at = pathname.indexOf(marker)
  const target = at === -1 ? null : resolveRequestedFile(paperFilesDir(id, paperId), pathname.slice(at + marker.length))
  if (!target || !(await existingFile(target))) throw new HTTPException(404, { message: 'File not found' })

  const bytes = await readFile(target)
  c.header('Content-Type', contentTypeFor(target))
  c.header('Content-Disposition', 'inline')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Cache-Control', 'no-cache')
  return c.body(bytes)
})

reviews.get('/:id/summary.md', async (c) => {
  const review = await requireReview(c)
  const markdown = await readText(join(reviewDir(review.id), 'summary.md'))
  if (markdown === null) throw new HTTPException(404, { message: 'The collection summary is not available yet' })
  return markdownResponse(c, markdown, `${review.id}-summary.md`)
})

async function requireReview(c: Context): Promise<ReviewState> {
  const id = c.req.param('id')
  const review = isSafeId(id) ? await getReview(id) : null
  if (!review) throw new HTTPException(404, { message: 'Review not found' })
  return review
}

async function requirePaper(c: Context): Promise<{ id: string; paperId: string; review: ReviewState }> {
  const review = await requireReview(c)
  const paperId = c.req.param('paperId')
  if (!isSafeId(paperId) || !review.papers.some((p) => p.paperId === paperId)) {
    throw new HTTPException(404, { message: 'Paper not found in this review' })
  }
  return { id: review.id, paperId, review }
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function markdownResponse(c: Context, markdown: string, fileName: string) {
  c.header('Content-Type', 'text/markdown; charset=utf-8')
  c.header('Content-Disposition', `attachment; filename="${fileName}"`)
  return c.body(markdown)
}
