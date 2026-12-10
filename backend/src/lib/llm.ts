import { AsyncLocalStorage } from 'node:async_hooks'
import { config, type ApiLlmConfig, type LlmConfig, type OllamaLlmConfig } from '../config.js'

/**
 * `cache`: el mensaje es un prefijo común a varias llamadas (p. ej. el texto del artículo). Con Anthropic se
 * marca con cache_control; los demás proveedores lo ignoran (OpenAI ya cachea prefijos iguales por su cuenta).
 */
export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string; cache?: boolean }

const CACHE_CONTROL = { type: 'ephemeral' } as const

/** Mensajes sin campos propios (los proveedores compatibles con OpenAI rechazarían `cache`). */
function plainMessages(messages: ChatMessage[]): { role: ChatMessage['role']; content: string }[] {
  return messages.map(({ role, content }) => ({ role, content }))
}

export type JsonCompletionRequest = {
  messages: ChatMessage[]
  /** JSON Schema que debe respetar la respuesta. */
  schema: Record<string, unknown>
  temperature?: number
  signal?: AbortSignal
  /**
   * Anthropic: el esquema va en las instrucciones (después del prefijo en caché) en vez de como salida
   * estructurada, porque cambiar `output_config.format` invalida la caché de prompts entre tareas.
   */
  schemaInPrompt?: boolean
}

/**
 * Pide al modelo una respuesta JSON que cumpla `schema` y devuelve el texto crudo.
 * El proveedor (Ollama local, OpenAI, Groq, Gemini, Anthropic o una API compatible con OpenAI)
 * se decide en el .env (LLM_PROVIDER).
 */
export async function completeJson(request: JsonCompletionRequest, llm: LlmConfig = config.llm): Promise<string> {
  if (llm.provider === 'ollama') return completeWithOllama(request, llm)
  if (llm.provider === 'anthropic') return completeWithAnthropic(request, llm)
  return completeWithOpenAiCompatible(request, llm)
}

/** Proveedor, modelo y URL base (nunca la clave). */
export function describeLlm(llm: LlmConfig = config.llm) {
  return { provider: llm.provider, model: llm.model, baseUrl: llm.baseUrl }
}

// --- Ollama ---

async function completeWithOllama(
  { messages, schema, temperature = 0, signal }: JsonCompletionRequest,
  llm: OllamaLlmConfig,
): Promise<string> {
  const res = await postJson(
    `${llm.baseUrl}/api/chat`,
    {
      model: llm.model,
      messages: plainMessages(messages),
      stream: false,
      format: schema,
      // num_predict evita que un modelo pequeño entre en bucle generando JSON sin fin.
      options: { temperature, num_ctx: llm.numCtx, num_predict: llm.numPredict },
    },
    {},
    llm.timeoutMs,
    signal,
  )
  if (!res.ok) throw await httpError(res, llm)
  const data = (await res.json()) as { message?: { content?: string } }
  return data.message?.content ?? ''
}

// --- Ajustes aprendidos por proceso ---

/**
 * Lo que un proveedor+modelo no acepta, aprendido de sus errores 400 (se recuerda mientras dure el proceso):
 * - `jsonObject`: no admite el esquema estructurado → se pide JSON libre con el esquema en las instrucciones.
 * - `noTemperature`: rechaza `temperature` (modelos de razonamiento de OpenAI).
 */
type ProviderQuirks = { jsonObject: boolean; noTemperature: boolean }
const quirksByModel = new Map<string, ProviderQuirks>()

function quirksFor(llm: ApiLlmConfig): ProviderQuirks {
  const key = `${llm.provider}|${llm.baseUrl}|${llm.model}`
  let quirks = quirksByModel.get(key)
  if (!quirks) {
    quirks = { jsonObject: false, noTemperature: false }
    quirksByModel.set(key, quirks)
  }
  return quirks
}

/** Solo para tests: olvida los ajustes aprendidos. */
export function resetLlmQuirks() {
  quirksByModel.clear()
}

const SCHEMA_ERROR = /response_format|json_schema|output_config|output_format|schema|strict/i
const TEMPERATURE_ERROR = /temperature/i

/** Instrucción que sustituye al esquema estructurado cuando el proveedor no lo admite. */
export function schemaInstruction(schema: Record<string, unknown>): string {
  return `Respond only with a JSON object (no prose, no code fences) matching this JSON Schema:\n${JSON.stringify(schema)}`
}

/** Añade la instrucción del esquema al mensaje de sistema (o crea uno). */
function withSchemaInstruction(messages: ChatMessage[], schema: Record<string, unknown>): ChatMessage[] {
  const instruction = schemaInstruction(schema)
  const index = messages.findIndex((m) => m.role === 'system')
  if (index < 0) return [{ role: 'system', content: instruction }, ...messages]
  return messages.map((m, i) => (i === index ? { ...m, content: `${m.content}\n\n${instruction}` } : m))
}

// --- OpenAI, Groq, Gemini y APIs compatibles con OpenAI (/chat/completions) ---

/**
 * `strict: true` exige un esquema "cerrado": todos los campos en `required` y `additionalProperties: false`
 * en cada objeto. Si no lo es, se manda `strict: false` (el modelo intenta cumplirlo) en vez de provocar un 400.
 */
export function isStrictCompatible(schema: unknown): boolean {
  if (Array.isArray(schema)) return schema.every(isStrictCompatible)
  if (!schema || typeof schema !== 'object') return true
  const node = schema as Record<string, unknown>
  if (node.type === 'object' || node.properties) {
    const properties = (node.properties ?? {}) as Record<string, unknown>
    const required = new Set(Array.isArray(node.required) ? (node.required as string[]) : [])
    if (node.additionalProperties !== false) return false
    if (Object.keys(properties).some((key) => !required.has(key))) return false
  }
  return Object.values(node).every(isStrictCompatible)
}

export function buildOpenAiRequest(
  { messages, schema, temperature = 0 }: JsonCompletionRequest,
  llm: ApiLlmConfig,
  quirks: ProviderQuirks = { jsonObject: false, noTemperature: false },
) {
  // En Groq, strict solo está disponible en los modelos GPT-OSS; en los demás se usa el modo best-effort.
  const strictSupported = llm.provider !== 'groq' || llm.model.startsWith('openai/gpt-oss')
  const body: Record<string, unknown> = {
    model: llm.model,
    messages: plainMessages(quirks.jsonObject ? withSchemaInstruction(messages, schema) : messages),
    response_format: quirks.jsonObject
      ? { type: 'json_object' }
      : { type: 'json_schema', json_schema: { name: 'response', schema, strict: strictSupported && isStrictCompatible(schema) } },
  }
  if (!quirks.noTemperature) body.temperature = temperature
  const headers: Record<string, string> = llm.apiKey ? { Authorization: `Bearer ${llm.apiKey}` } : {}
  return { url: `${llm.baseUrl}/chat/completions`, body, headers }
}

async function completeWithOpenAiCompatible(request: JsonCompletionRequest, llm: ApiLlmConfig): Promise<string> {
  const quirks = quirksFor(llm)
  // Como mucho: intento normal, sin temperature y con json_object.
  for (let attempt = 0; attempt < 3; attempt++) {
    const { url, body, headers } = buildOpenAiRequest(request, llm, quirks)
    const res = await postJson(url, body, headers, llm.timeoutMs, request.signal)
    if (res.ok) {
      const data = (await res.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null } }[] }
      const message = data.choices?.[0]?.message
      if (message?.refusal) throw new Error(`The model (${llm.provider} · ${llm.model}) refused to answer: ${message.refusal.slice(0, 300)}`)
      return message?.content ?? ''
    }
    const detail = await res.text().catch(() => '')
    if (res.status === 400 && !quirks.noTemperature && TEMPERATURE_ERROR.test(detail)) {
      quirks.noTemperature = true
      console.warn(`[llm] ${llm.provider} · ${llm.model} no acepta temperature: se reintenta sin ella`)
      continue
    }
    if (res.status === 400 && !quirks.jsonObject && SCHEMA_ERROR.test(detail)) {
      quirks.jsonObject = true
      console.warn(`[llm] ${llm.provider} · ${llm.model} no admite json_schema: se reintenta con json_object y el esquema en las instrucciones`)
      continue
    }
    throw httpErrorFrom(res, detail, llm)
  }
  throw new Error(`LLM request to ${llm.provider} · ${llm.model} failed after adapting the request`)
}

// --- Anthropic (API nativa de Messages) ---

export const ANTHROPIC_VERSION = '2023-06-01'
/** Límite de salida por llamada (incluye el razonamiento de los modelos que piensan); petición sin streaming. */
// El razonamiento interno del modelo también cuenta: con 16k, un plan largo (scripts) llegaba cortado.
export const ANTHROPIC_MAX_TOKENS = 32_000

/** Palabras clave de JSON Schema que la salida estructurada de Anthropic no admite. */
const ANTHROPIC_UNSUPPORTED_KEYWORDS = new Set([
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'maxItems',
  '$schema',
])

/**
 * Adapta el esquema a la salida estructurada de Anthropic: quita las restricciones numéricas y de
 * longitud (las valida zod después) y fija `additionalProperties: false` en todos los objetos.
 */
export function anthropicSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(anthropicSchema)
  if (!schema || typeof schema !== 'object') return schema
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema as Record<string, unknown>)) {
    if (ANTHROPIC_UNSUPPORTED_KEYWORDS.has(key)) continue
    // minItems solo se admite con 0 o 1.
    if (key === 'minItems' && typeof value === 'number' && value > 1) continue
    // properties/$defs son mapas de nombre → esquema: se recorren sus valores sin tratar los nombres como palabras clave.
    if ((key === 'properties' || key === '$defs' || key === 'definitions') && value && typeof value === 'object') {
      out[key] = Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, anthropicSchema(v)]))
      continue
    }
    out[key] = anthropicSchema(value)
  }
  if (out.type === 'object' || out.properties) out.additionalProperties = false
  return out
}

export function buildAnthropicRequest(
  { messages, schema, schemaInPrompt }: JsonCompletionRequest,
  llm: ApiLlmConfig,
  quirks: Pick<ProviderQuirks, 'jsonObject'> = { jsonObject: false },
) {
  // La API de Messages lleva el sistema aparte; los mensajes solo son user/assistant.
  const systemMessages = messages.filter((m) => m.role === 'system')
  const jsonInPrompt = quirks.jsonObject || schemaInPrompt === true
  const cached = messages.some((m) => m.cache)
  const body: Record<string, unknown> = {
    model: llm.model,
    max_tokens: ANTHROPIC_MAX_TOKENS,
    messages: messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role, content: m.cache ? [{ type: 'text', text: m.content, cache_control: CACHE_CONTROL }] : m.content })),
  }
  if (cached) {
    // Caché de prompts: los bloques marcados (el texto del artículo, común a varias llamadas) se leen de
    // la caché en las siguientes llamadas con el mismo comienzo, a una fracción del precio.
    const blocks: Record<string, unknown>[] = systemMessages.map((m) => ({ type: 'text', text: m.content, ...(m.cache ? { cache_control: CACHE_CONTROL } : {}) }))
    if (jsonInPrompt) blocks.push({ type: 'text', text: schemaInstruction(schema) })
    if (blocks.length > 0) body.system = blocks
  } else {
    const system = systemMessages.map((m) => m.content).join('\n\n')
    const systemText = jsonInPrompt ? [system, schemaInstruction(schema)].filter(Boolean).join('\n\n') : system
    if (systemText) body.system = systemText
  }
  // Salida estructurada: output_config.format con el esquema. No se manda temperature: los modelos
  // actuales (Opus 4.7 en adelante) la rechazan con un 400.
  if (!jsonInPrompt) body.output_config = { format: { type: 'json_schema', schema: anthropicSchema(schema) } }
  const headers: Record<string, string> = { 'x-api-key': llm.apiKey, 'anthropic-version': ANTHROPIC_VERSION }
  return { url: `${llm.baseUrl}/messages`, body, headers }
}

type AnthropicResponse = {
  content?: { type: string; text?: string }[]
  stop_reason?: string | null
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_input_tokens?: number; cache_creation_input_tokens?: number }
  stop_details?: { category?: string | null; explanation?: string | null } | null
}

/** Texto de la respuesta: une los bloques `text` (los de razonamiento se ignoran). */
export function parseAnthropicResponse(data: AnthropicResponse, llm: Pick<ApiLlmConfig, 'model'>): string {
  if (data.stop_reason === 'refusal') {
    const why = data.stop_details?.explanation || data.stop_details?.category || 'no details'
    throw new Error(`The model (anthropic · ${llm.model}) refused to answer: ${why}`)
  }
  if (data.stop_reason === 'max_tokens') throw new Error(`The answer of anthropic · ${llm.model} was cut at the output limit (${ANTHROPIC_MAX_TOKENS} tokens)`)
  return (data.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('')
}

async function completeWithAnthropic(request: JsonCompletionRequest, llm: ApiLlmConfig): Promise<string> {
  const quirks = quirksFor(llm)
  for (let attempt = 0; attempt < 2; attempt++) {
    const { url, body, headers } = buildAnthropicRequest(request, llm, quirks)
    const res = await postJson(url, body, headers, llm.timeoutMs, request.signal)
    if (res.ok) {
      const data = (await res.json()) as AnthropicResponse
      recordUsage(llm.model, data.usage)
      return parseAnthropicResponse(data, llm)
    }
    const detail = await res.text().catch(() => '')
    if (res.status === 400 && !quirks.jsonObject && SCHEMA_ERROR.test(detail)) {
      quirks.jsonObject = true
      console.warn(`[llm] anthropic · ${llm.model} no admite output_config.format: se reintenta con el esquema en las instrucciones`)
      continue
    }
    throw httpErrorFrom(res, detail, llm)
  }
  throw new Error(`LLM request to anthropic · ${llm.model} failed after adapting the request`)
}

// --- Uso de tokens ---

/** Tokens por modelo en este proceso (para medir coste y comprobar la caché de prompts). */
export type TokenUsage = { calls: number; input: number; cacheRead: number; cacheWrite: number; output: number }
const usage = new Map<string, TokenUsage>()

/** Uso por tarea (p. ej. por artículo) aunque varias corran a la vez: cada una lleva su propio contador. */
const usageScope = new AsyncLocalStorage<Map<string, TokenUsage>>()

/** Ejecuta `fn` contando aparte los tokens de las llamadas al modelo que hace (y las que lanza). */
export async function runWithUsage<T>(fn: () => Promise<T>): Promise<{ value: T; usage: Record<string, TokenUsage> }> {
  const scoped = new Map<string, TokenUsage>()
  const value = await usageScope.run(scoped, fn)
  return { value, usage: Object.fromEntries(scoped) }
}

function addUsage(map: Map<string, TokenUsage>, model: string, u: NonNullable<AnthropicResponse['usage']>): void {
  const t = map.get(model) ?? { calls: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }
  t.calls++
  t.input += u.input_tokens ?? 0
  t.cacheRead += u.cache_read_input_tokens ?? 0
  t.cacheWrite += u.cache_creation_input_tokens ?? 0
  t.output += u.output_tokens ?? 0
  map.set(model, t)
}

function recordUsage(model: string, u: AnthropicResponse['usage']): void {
  if (!u) return
  addUsage(usage, model, u)
  const scoped = usageScope.getStore()
  if (scoped) addUsage(scoped, model, u)
  console.log(`[llm] ${model}: entrada ${u.input_tokens ?? 0}, caché leída ${u.cache_read_input_tokens ?? 0}, caché escrita ${u.cache_creation_input_tokens ?? 0}, salida ${u.output_tokens ?? 0} tokens`)
}

/** Copia del uso acumulado por modelo. */
export function tokenUsage(): Record<string, TokenUsage> {
  return Object.fromEntries([...usage].map(([m, t]) => [m, { ...t }]))
}

// --- HTTP ---

/** Reintentos ante 429 (límite de uso), 500/502/503/529 (fallo o sobrecarga del proveedor) y cortes de red. */
const MAX_TRIES = 3
const RETRYABLE = new Set([429, 500, 502, 503, 529])
const MAX_WAIT_MS = 60_000

/** Espera indicada por `Retry-After` (segundos o fecha HTTP); si no hay, espera exponencial. */
export function retryDelayMs(retryAfter: string | null, attempt: number): number {
  if (retryAfter) {
    const seconds = Number(retryAfter)
    if (Number.isFinite(seconds)) return Math.min(Math.max(seconds, 0) * 1000, MAX_WAIT_MS)
    const date = Date.parse(retryAfter)
    if (Number.isFinite(date)) return Math.min(Math.max(date - Date.now(), 0), MAX_WAIT_MS)
  }
  return Math.min(1000 * 2 ** attempt, MAX_WAIT_MS)
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/** POST JSON con timeout por intento y la señal de cancelación; devuelve la respuesta (ok o no). */
async function postJson(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(timeoutMs)
    let res: Response
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      })
    } catch (error) {
      // Corte de red ("fetch failed", conexión reiniciada): se reintenta. Un tiempo agotado o una
      // cancelación no (el intento ya duró el máximo, o el usuario canceló).
      const network = error instanceof TypeError && !signal?.aborted && !timeout.aborted
      if (!network || attempt >= MAX_TRIES - 1) throw error
      const wait = retryDelayMs(null, attempt + 1)
      console.warn(`[llm] error de red con ${new URL(url).host} (${(error as Error).message}): reintento ${attempt + 2}/${MAX_TRIES} en ${Math.round(wait / 1000)} s`)
      await sleep(wait, signal)
      continue
    }
    if (!RETRYABLE.has(res.status) || attempt >= MAX_TRIES - 1) return res
    const wait = retryDelayMs(res.headers.get('retry-after'), attempt)
    await res.body?.cancel().catch(() => {})
    console.warn(`[llm] ${res.status} de ${new URL(url).host}: reintento ${attempt + 2}/${MAX_TRIES} en ${Math.round(wait / 1000)} s`)
    await sleep(wait, signal)
  }
}

async function httpError(res: Response, llm: LlmConfig): Promise<Error> {
  return httpErrorFrom(res, await res.text().catch(() => ''), llm)
}

/** Error claro según el código (los textos que llegan a la API van en inglés). */
function httpErrorFrom(res: Response, detail: string, llm: LlmConfig): Error {
  const who = `${llm.provider} · ${llm.model}`
  const snippet = detail.slice(0, 500)
  if (res.status === 401 || res.status === 403) {
    return new Error(`LLM API rejected the credentials (${res.status}) for ${who}: check LLM_API_KEY in backend/.env. ${snippet}`)
  }
  if (res.status === 404) {
    const hint = llm.provider === 'ollama' ? `run "ollama pull ${llm.model}"` : 'check LLM_MODEL (and LLM_BASE_URL) in backend/.env'
    return new Error(`LLM model or endpoint not found (404) for ${who}: ${hint}. ${snippet}`)
  }
  if (res.status === 429) return new Error(`LLM API rate limit exceeded (429) for ${who} after ${MAX_TRIES} tries. ${snippet}`)
  return new Error(`LLM responded ${res.status} ${res.statusText}: ${snippet}`)
}
