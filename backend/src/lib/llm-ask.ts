// Llamada corta al modelo con salida JSON validada por zod, para las verificaciones.
// Devuelve null si el modelo falla o responde con formato inválido (la verificación sigue sin ese dato).

import * as z from 'zod'
import { completeJson } from './llm.js'
import { normalizeForMatch } from './references.js'

export function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>
  return rest
}

export type LlmAsker = <T>(params: { system: string; user: string; schema: z.ZodType<T>; signal?: AbortSignal }) => Promise<T | null>

/**
 * Crea un "preguntador" con presupuesto de llamadas: tras `maxConsecutiveFailures` fallos seguidos
 * deja de llamar (el modelo probablemente no está disponible) y devuelve null.
 */
export function createLlmAsker(options: { label: string; maxConsecutiveFailures?: number } = { label: 'llm' }) {
  const maxFailures = options.maxConsecutiveFailures ?? 3
  let consecutiveFailures = 0
  let calls = 0

  const ask: LlmAsker = async ({ system, user, schema, signal }) => {
    if (consecutiveFailures >= maxFailures) return null
    signal?.throwIfAborted()
    calls++
    try {
      const raw = await completeJson({
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        schema: jsonSchemaOf(schema),
        signal,
      })
      const parsed = schema.safeParse(JSON.parse(raw))
      if (!parsed.success) throw new Error(`formato inválido: ${raw.slice(0, 200)}`)
      consecutiveFailures = 0
      return parsed.data
    } catch (error) {
      if (signal?.aborted) throw error
      consecutiveFailures++
      console.warn(`[${options.label}] fallo del modelo: ${error instanceof Error ? error.message : error}`)
      if (consecutiveFailures === maxFailures) console.warn(`[${options.label}] demasiados fallos seguidos: no se llama más al modelo`)
      return null
    }
  }

  return { ask, calls: () => calls }
}

/** ¿Está la cita del modelo literalmente en el texto (salvo espacios, comillas y guiones)? Devuelve la cita limpia o null. */
export function verifyQuote(quote: string, source: string, minLength = 8): string | null {
  const q = quote.trim().replace(/^["'“]|["'”]$/g, '').trim()
  if (q.length < minLength) return null
  return normalizeForMatch(source).includes(normalizeForMatch(q)) ? q : null
}
