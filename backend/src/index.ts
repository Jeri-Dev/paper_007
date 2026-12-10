import { serve } from '@hono/node-server'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { logger } from 'hono/logger'
import { config } from './config.js'
import { describeLlm } from './lib/llm.js'
import { papers } from './routes/papers.js'
import { reviews } from './routes/reviews.js'
import { markInterruptedReviews } from './services/reviews/manager.js'

const app = new Hono()

app.use(logger())

app.get('/health', (c) => c.json({ status: 'ok', llm: describeLlm(), maxUploadMb: config.maxUploadMb }))

app.route('/papers', papers)
app.route('/reviews', reviews)

app.notFound((c) => c.json({ error: 'Not found' }, 404))

app.onError((err, c) => {
  if (err instanceof HTTPException) return c.json({ error: err.message }, err.status)
  console.error(err)
  return c.json({ error: 'Internal server error' }, 500)
})

// Las revisiones que quedaron a medias en una ejecución anterior ya no avanzarán.
try {
  await markInterruptedReviews()
} catch (error) {
  console.error('No se pudieron revisar las revisiones interrumpidas:', error)
}

serve({
  fetch: app.fetch,
  port: config.port
}, (info) => {
  const llm = describeLlm()
  console.log(`Server is running on http://localhost:${info.port}`)
  console.log(`LLM: ${llm.provider} · ${llm.model} (${llm.baseUrl})`)
  console.log(`Datos: ${config.dataDir}`)
})
