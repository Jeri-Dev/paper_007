import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveLlmConfig, type ApiLlmConfig, type LlmConfig } from '../src/config.js'
import {
  anthropicSchema,
  buildAnthropicRequest,
  buildOpenAiRequest,
  completeJson,
  describeLlm,
  isStrictCompatible,
  parseAnthropicResponse,
  resetLlmQuirks,
  retryDelayMs,
} from '../src/lib/llm.js'

// Ninguna prueba hace llamadas reales: fetch se sustituye por un mock.

const schema = {
  type: 'object',
  properties: {
    answer: { type: 'string', minLength: 1, maxLength: 50 },
    items: { type: 'array', maxItems: 3, minItems: 2, items: { type: 'integer', minimum: 0, maximum: 10 } },
  },
  required: ['answer', 'items'],
  additionalProperties: false,
}
const messages = [
  { role: 'system' as const, content: 'You extract things.' },
  { role: 'user' as const, content: 'Hello' },
]

describe('resolveLlmConfig', () => {
  it('defaults to local Ollama', () => {
    const llm = resolveLlmConfig({})
    expect(llm).toEqual({ provider: 'ollama', baseUrl: 'http://localhost:11434', model: 'llama3.2:3b', numCtx: 8192, numPredict: 3072, timeoutMs: 300_000 })
  })

  it('keeps the Ollama settings', () => {
    const llm = resolveLlmConfig({ LLM_PROVIDER: 'ollama', OLLAMA_BASE_URL: 'http://gpu:11434/', OLLAMA_MODEL: 'qwen3:8b', OLLAMA_NUM_CTX: '4096', LLM_TIMEOUT_MS: '1000' })
    expect(llm).toMatchObject({ provider: 'ollama', baseUrl: 'http://gpu:11434', model: 'qwen3:8b', numCtx: 4096, timeoutMs: 1000 })
  })

  it.each([
    ['openai', 'https://api.openai.com/v1'],
    ['groq', 'https://api.groq.com/openai/v1'],
    ['gemini', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    ['anthropic', 'https://api.anthropic.com/v1'],
  ])('uses the default base URL for %s', (provider, baseUrl) => {
    const llm = resolveLlmConfig({ LLM_PROVIDER: provider, LLM_API_KEY: 'k', LLM_MODEL: 'm' })
    expect(llm).toEqual({ provider, baseUrl, model: 'm', apiKey: 'k', timeoutMs: 300_000 })
  })

  it('accepts a base URL override and is case-insensitive', () => {
    const llm = resolveLlmConfig({ LLM_PROVIDER: 'GROQ', LLM_API_KEY: 'k', LLM_MODEL: 'm', LLM_BASE_URL: 'https://proxy.example/v1/' })
    expect(llm).toMatchObject({ provider: 'groq', baseUrl: 'https://proxy.example/v1' })
  })

  it('requires LLM_MODEL for API providers', () => {
    expect(() => resolveLlmConfig({ LLM_PROVIDER: 'openai', LLM_API_KEY: 'k' })).toThrow(/LLM_MODEL es obligatorio/)
  })

  it('requires LLM_API_KEY for hosted providers', () => {
    expect(() => resolveLlmConfig({ LLM_PROVIDER: 'anthropic', LLM_MODEL: 'claude-haiku-4-5' })).toThrow(/LLM_API_KEY es obligatorio/)
  })

  it('requires LLM_BASE_URL for openai-compatible, but no key', () => {
    expect(() => resolveLlmConfig({ LLM_PROVIDER: 'openai-compatible', LLM_MODEL: 'm' })).toThrow(/LLM_BASE_URL es obligatorio/)
    const llm = resolveLlmConfig({ LLM_PROVIDER: 'openai-compatible', LLM_MODEL: 'm', LLM_BASE_URL: 'http://localhost:1234/v1' })
    expect(llm).toMatchObject({ provider: 'openai-compatible', baseUrl: 'http://localhost:1234/v1', apiKey: '' })
  })

  it('rejects an unknown provider', () => {
    expect(() => resolveLlmConfig({ LLM_PROVIDER: 'mistral' })).toThrow(/LLM_PROVIDER="mistral" no es válido/)
  })

  it('is backward compatible with LLM_API_KEY + LLM_API_BASE_URL/LLM_API_MODEL', () => {
    expect(resolveLlmConfig({ LLM_API_KEY: 'k', LLM_API_MODEL: 'gpt-x' })).toEqual({
      provider: 'openai-compatible',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-x',
      apiKey: 'k',
      timeoutMs: 300_000,
    })
    expect(resolveLlmConfig({ LLM_API_KEY: 'k', LLM_API_MODEL: 'x', LLM_API_BASE_URL: 'https://api.together.xyz/v1' })).toMatchObject({
      baseUrl: 'https://api.together.xyz/v1',
    })
    expect(() => resolveLlmConfig({ LLM_API_KEY: 'k' })).toThrow(/LLM_MODEL/)
  })

  it('does not apply the old LLM_API_BASE_URL to named providers', () => {
    const llm = resolveLlmConfig({ LLM_PROVIDER: 'groq', LLM_API_KEY: 'k', LLM_MODEL: 'm', LLM_API_BASE_URL: 'https://api.openai.com/v1' })
    expect(llm.baseUrl).toBe('https://api.groq.com/openai/v1')
  })

  it('describeLlm never exposes the key', () => {
    const llm = resolveLlmConfig({ LLM_PROVIDER: 'openai', LLM_API_KEY: 'secret', LLM_MODEL: 'm' })
    expect(describeLlm(llm)).toEqual({ provider: 'openai', model: 'm', baseUrl: 'https://api.openai.com/v1' })
    expect(JSON.stringify(describeLlm(llm))).not.toContain('secret')
  })
})

const api = (provider: ApiLlmConfig['provider'], model = 'test-model'): ApiLlmConfig => ({
  provider,
  baseUrl: resolveLlmConfig({ LLM_PROVIDER: provider, LLM_API_KEY: 'k', LLM_MODEL: model, LLM_BASE_URL: provider === 'openai-compatible' ? 'http://local/v1' : '' }).baseUrl,
  model,
  apiKey: 'sk-test',
  timeoutMs: 5000,
})

describe('request building', () => {
  it.each(['openai', 'groq', 'gemini', 'openai-compatible'] as const)('%s: /chat/completions with json_schema', (provider) => {
    const { url, body, headers } = buildOpenAiRequest({ messages, schema }, api(provider, provider === 'groq' ? 'openai/gpt-oss-120b' : 'm'))
    expect(url).toMatch(/\/chat\/completions$/)
    expect(headers).toEqual({ Authorization: 'Bearer sk-test' })
    expect(body).toMatchObject({
      temperature: 0,
      messages,
      response_format: { type: 'json_schema', json_schema: { name: 'response', schema, strict: true } },
    })
  })

  it('uses Groq best-effort mode for models without strict support', () => {
    const { body } = buildOpenAiRequest({ messages, schema }, api('groq', 'llama-3.3-70b-versatile'))
    expect((body.response_format as { json_schema: { strict: boolean } }).json_schema.strict).toBe(false)
  })

  it('sends strict: false when the schema has optional fields', () => {
    const open = { type: 'object', properties: { a: { type: 'string' }, b: { type: 'string' } }, required: ['a'], additionalProperties: false }
    expect(isStrictCompatible(schema)).toBe(true)
    expect(isStrictCompatible(open)).toBe(false)
    const { body } = buildOpenAiRequest({ messages, schema: open }, api('openai'))
    expect((body.response_format as { json_schema: { strict: boolean } }).json_schema.strict).toBe(false)
  })

  it('omits Authorization for keyless openai-compatible servers', () => {
    const { headers } = buildOpenAiRequest({ messages, schema }, { ...api('openai-compatible'), apiKey: '' })
    expect(headers).toEqual({})
  })

  it('json_object mode puts the schema in the system message', () => {
    const { body } = buildOpenAiRequest({ messages, schema }, api('openai'), { jsonObject: true, noTemperature: true })
    expect(body.response_format).toEqual({ type: 'json_object' })
    expect(body.temperature).toBeUndefined()
    const sent = body.messages as { role: string; content: string }[]
    expect(sent[0]!.content).toContain('You extract things.')
    expect(sent[0]!.content).toContain('Respond only with a JSON object')
    expect(sent[0]!.content).toContain('"answer"')
    expect(sent).toHaveLength(2)
  })

  it('anthropic: native Messages API with output_config.format', () => {
    const { url, body, headers } = buildAnthropicRequest({ messages, schema }, api('anthropic', 'claude-haiku-4-5'))
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    expect(headers).toEqual({ 'x-api-key': 'sk-test', 'anthropic-version': '2023-06-01' })
    expect(body).toMatchObject({ model: 'claude-haiku-4-5', max_tokens: 32_000, system: 'You extract things.', messages: [{ role: 'user', content: 'Hello' }] })
    expect(body.temperature).toBeUndefined()
    const format = (body.output_config as { format: { type: string; schema: Record<string, unknown> } }).format
    expect(format.type).toBe('json_schema')
    // Sin restricciones de longitud/numéricas y con additionalProperties: false.
    expect(format.schema).toEqual({
      type: 'object',
      properties: { answer: { type: 'string' }, items: { type: 'array', items: { type: 'integer' } } },
      required: ['answer', 'items'],
      additionalProperties: false,
    })
  })

  it('anthropicSchema keeps property names that look like keywords', () => {
    const s = anthropicSchema({ type: 'object', properties: { minimum: { type: 'number', minimum: 1 } }, required: ['minimum'] })
    expect(s).toEqual({ type: 'object', properties: { minimum: { type: 'number' } }, required: ['minimum'], additionalProperties: false })
  })

  it('anthropic fallback puts the schema in the system prompt', () => {
    const { body } = buildAnthropicRequest({ messages, schema }, api('anthropic'), { jsonObject: true })
    expect(body.output_config).toBeUndefined()
    expect(body.system).toContain('You extract things.')
    expect(body.system).toContain('Respond only with a JSON object')
  })
})

describe('parseAnthropicResponse', () => {
  it('joins text blocks and ignores thinking blocks', () => {
    const text = parseAnthropicResponse(
      { content: [{ type: 'thinking', text: '' }, { type: 'text', text: '{"answer":' }, { type: 'text', text: '"x"}' }], stop_reason: 'end_turn' },
      { model: 'm' },
    )
    expect(text).toBe('{"answer":"x"}')
  })

  it('throws on a refusal', () => {
    expect(() => parseAnthropicResponse({ content: [], stop_reason: 'refusal', stop_details: { category: 'cyber' } }, { model: 'm' })).toThrow(/refused.*cyber/)
  })
})

// --- Llamadas con fetch simulado ---

type Call = { url: string; init: RequestInit; body: Record<string, unknown> }
let calls: Call[] = []

function mockFetch(...responses: (() => Response)[]) {
  calls = []
  const queue = [...responses]
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init, body: JSON.parse(String(init.body)) })
      const next = queue.shift()
      if (!next) throw new Error('unexpected fetch')
      return next()
    }),
  )
}

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) => () =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } })
const openAiOk = (content: string) => json({ choices: [{ message: { role: 'assistant', content } }] })

describe('completeJson with mocked fetch', () => {
  beforeEach(() => {
    resetLlmQuirks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('openai: returns the message content', async () => {
    mockFetch(openAiOk('{"answer":"ok","items":[1,2]}'))
    const out = await completeJson({ messages, schema }, api('openai'))
    expect(out).toBe('{"answer":"ok","items":[1,2]}')
    expect(calls[0]!.url).toBe('https://api.openai.com/v1/chat/completions')
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
  })

  it('falls back to json_object on a 400 about response_format and remembers it', async () => {
    const llm = api('gemini', 'gemini-x')
    mockFetch(
      json({ error: { message: "Invalid schema for response_format 'response': 'maxItems' is not permitted." } }, 400),
      openAiOk('{"answer":"a","items":[]}'),
      openAiOk('{"answer":"b","items":[]}'),
    )
    expect(await completeJson({ messages, schema }, llm)).toBe('{"answer":"a","items":[]}')
    expect(calls[0]!.body.response_format).toMatchObject({ type: 'json_schema' })
    expect(calls[1]!.body.response_format).toEqual({ type: 'json_object' })
    expect(JSON.stringify(calls[1]!.body.messages)).toContain('Respond only with a JSON object')
    // Segunda llamada: ya va directamente en modo json_object.
    expect(await completeJson({ messages, schema }, llm)).toBe('{"answer":"b","items":[]}')
    expect(calls).toHaveLength(3)
    expect(calls[2]!.body.response_format).toEqual({ type: 'json_object' })
  })

  it('drops temperature when the model rejects it', async () => {
    mockFetch(json({ error: { message: "Unsupported value: 'temperature' does not support 0 with this model." } }, 400), openAiOk('{}'))
    await completeJson({ messages, schema }, api('openai', 'reasoning-model'))
    expect(calls[0]!.body.temperature).toBe(0)
    expect(calls[1]!.body.temperature).toBeUndefined()
    expect(calls[1]!.body.response_format).toMatchObject({ type: 'json_schema' })
  })

  it('retries a 429 honouring Retry-After (up to 3 tries)', async () => {
    mockFetch(json({ error: 'slow down' }, 429, { 'Retry-After': '0' }), json({ error: 'slow down' }, 429, { 'Retry-After': '0' }), openAiOk('{"ok":1}'))
    expect(await completeJson({ messages, schema }, api('groq', 'openai/gpt-oss-20b'))).toBe('{"ok":1}')
    expect(calls).toHaveLength(3)
  })

  it('gives up after 3 rate-limited tries with a clear error', async () => {
    const limited = json({ error: 'rate limited' }, 429, { 'Retry-After': '0' })
    mockFetch(limited, limited, limited)
    await expect(completeJson({ messages, schema }, api('groq'))).rejects.toThrow(/rate limit exceeded \(429\).*3 tries/)
    expect(calls).toHaveLength(3)
  })

  it('explains 401 and 404 errors', async () => {
    mockFetch(json({ error: { message: 'Invalid API key' } }, 401))
    await expect(completeJson({ messages, schema }, api('openai'))).rejects.toThrow(/rejected the credentials \(401\).*LLM_API_KEY/)
    mockFetch(json({ error: { message: 'The model `nope` does not exist' } }, 404))
    await expect(completeJson({ messages, schema }, api('openai', 'nope'))).rejects.toThrow(/not found \(404\).*LLM_MODEL/)
  })

  it('anthropic: posts to /v1/messages and parses the text block', async () => {
    mockFetch(json({ content: [{ type: 'text', text: '{"answer":"x","items":[]}' }], stop_reason: 'end_turn' }))
    const out = await completeJson({ messages, schema }, api('anthropic', 'claude-haiku-4-5'))
    expect(out).toBe('{"answer":"x","items":[]}')
    expect(calls[0]!.url).toBe('https://api.anthropic.com/v1/messages')
    expect((calls[0]!.init.headers as Record<string, string>)['anthropic-version']).toBe('2023-06-01')
    expect(calls[0]!.body.output_config).toBeDefined()
  })

  it('anthropic: falls back to schema-in-prompt when output_config is rejected', async () => {
    mockFetch(
      json({ type: 'error', error: { type: 'invalid_request_error', message: 'output_config.format: not supported for this model' } }, 400),
      json({ content: [{ type: 'text', text: '{}' }], stop_reason: 'end_turn' }),
    )
    expect(await completeJson({ messages, schema }, api('anthropic', 'claude-old'))).toBe('{}')
    expect(calls[1]!.body.output_config).toBeUndefined()
    expect(String(calls[1]!.body.system)).toContain('Respond only with a JSON object')
  })

  it('does not retry unrelated 400 errors', async () => {
    mockFetch(json({ error: { message: 'context length exceeded' } }, 400))
    await expect(completeJson({ messages, schema }, api('openai'))).rejects.toThrow(/LLM responded 400/)
    expect(calls).toHaveLength(1)
  })

  it('ollama: unchanged /api/chat request with format', async () => {
    mockFetch(json({ message: { content: '{"a":1}' } }))
    const llm: LlmConfig = resolveLlmConfig({})
    expect(await completeJson({ messages, schema }, llm)).toBe('{"a":1}')
    expect(calls[0]!.url).toBe('http://localhost:11434/api/chat')
    expect(calls[0]!.body).toMatchObject({ model: 'llama3.2:3b', stream: false, format: schema, options: { temperature: 0, num_ctx: 8192, num_predict: 3072 } })
  })
})

describe('retryDelayMs', () => {
  it('reads seconds, HTTP dates and falls back to exponential backoff', () => {
    expect(retryDelayMs('2', 0)).toBe(2000)
    expect(retryDelayMs('999', 0)).toBe(60_000)
    expect(retryDelayMs(new Date(Date.now() - 1000).toUTCString(), 0)).toBe(0)
    expect(retryDelayMs(null, 0)).toBe(1000)
    expect(retryDelayMs(null, 2)).toBe(4000)
  })
})

describe('prompt caching and network retries', () => {
  beforeEach(() => {
    resetLlmQuirks()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  const cachedMessages = [
    { role: 'system' as const, content: 'You are a reviewer.' },
    { role: 'system' as const, content: 'PAPER: full text…', cache: true },
    { role: 'user' as const, content: 'Task' },
  ]

  it('anthropic: marks the shared paper block with cache_control', () => {
    const { body } = buildAnthropicRequest({ messages: cachedMessages, schema }, api('anthropic', 'claude-x'))
    expect(body.system).toEqual([
      { type: 'text', text: 'You are a reviewer.' },
      { type: 'text', text: 'PAPER: full text…', cache_control: { type: 'ephemeral' } },
    ])
    expect(body.messages).toEqual([{ role: 'user', content: 'Task' }])
  })

  it('anthropic: with the schema in the prompt there is no output_config, and the schema goes after the cached block', () => {
    const { body } = buildAnthropicRequest({ messages: cachedMessages, schema, schemaInPrompt: true }, api('anthropic', 'claude-x'))
    expect(body.output_config).toBeUndefined()
    const system = body.system as { text: string; cache_control?: unknown }[]
    expect(system[1]).toMatchObject({ text: 'PAPER: full text…', cache_control: { type: 'ephemeral' } })
    expect(system[2]!.text).toMatch(/^Respond only with a JSON object/)
  })

  it('openai-compatible providers never receive the cache flag', () => {
    const { body } = buildOpenAiRequest({ messages: cachedMessages, schema }, api('openai'))
    expect(JSON.stringify(body.messages)).not.toContain('"cache"')
  })

  it('retries a network error ("fetch failed") and then succeeds', async () => {
    let n = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n++
        if (n === 1) throw new TypeError('fetch failed')
        return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '{"answer":"ok","items":[]}' } }] }), { status: 200 })
      }),
    )
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const out = await completeJson({ messages, schema }, api('openai'))
    vi.useRealTimers()
    expect(out).toBe('{"answer":"ok","items":[]}')
    expect(n).toBe(2)
  })
})
