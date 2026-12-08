import { config, type LlmConfig } from '../config.js'

export type ChatMessage = { role: 'system' | 'user' | 'assistant'; content: string }

export type JsonCompletionRequest = {
  messages: ChatMessage[]
  /** JSON Schema que debe respetar la respuesta. */
  schema: Record<string, unknown>
  temperature?: number
  signal?: AbortSignal
}

/**
 * Pide al modelo una respuesta JSON que cumpla `schema` y devuelve el texto crudo.
 * El proveedor (Ollama local o API compatible con OpenAI) se decide en el .env.
 */
export async function completeJson(request: JsonCompletionRequest, llm: LlmConfig = config.llm): Promise<string> {
  return llm.provider === 'ollama' ? completeWithOllama(request, llm) : completeWithApi(request, llm)
}

export function describeLlm(llm: LlmConfig = config.llm) {
  return { provider: llm.provider, model: llm.model, baseUrl: llm.baseUrl }
}

async function completeWithOllama(
  { messages, schema, temperature = 0, signal }: JsonCompletionRequest,
  llm: Extract<LlmConfig, { provider: 'ollama' }>,
): Promise<string> {
  const data = await postJson<{ message?: { content?: string } }>(
    `${llm.baseUrl}/api/chat`,
    {
      model: llm.model,
      messages,
      stream: false,
      format: schema,
      // num_predict evita que un modelo pequeño entre en bucle generando JSON sin fin.
      options: { temperature, num_ctx: llm.numCtx, num_predict: llm.numPredict },
    },
    {},
    llm.timeoutMs,
    signal,
  )
  return data.message?.content ?? ''
}

async function completeWithApi(
  { messages, schema, temperature = 0, signal }: JsonCompletionRequest,
  llm: Extract<LlmConfig, { provider: 'api' }>,
): Promise<string> {
  const data = await postJson<{ choices?: { message?: { content?: string } }[] }>(
    `${llm.baseUrl}/chat/completions`,
    {
      model: llm.model,
      messages,
      temperature,
      response_format: { type: 'json_schema', json_schema: { name: 'response', schema, strict: true } },
    },
    { Authorization: `Bearer ${llm.apiKey}` },
    llm.timeoutMs,
    signal,
  )
  return data.choices?.[0]?.message?.content ?? ''
}

async function postJson<T>(
  url: string,
  body: unknown,
  headers: Record<string, string>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs)
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    throw new Error(`LLM responded ${res.status} ${res.statusText}: ${detail.slice(0, 500)}`)
  }
  return (await res.json()) as T
}
