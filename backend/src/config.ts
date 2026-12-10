import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

if (existsSync('.env')) process.loadEnvFile('.env')

export function env(name: string, fallback = ''): string {
  return process.env[name]?.trim() || fallback
}

export function envInt(name: string, fallback: number): number {
  const value = Number.parseInt(env(name), 10)
  return Number.isFinite(value) ? value : fallback
}

export function envBool(name: string, fallback: boolean): boolean {
  const value = env(name).toLowerCase()
  if (['1', 'true', 'yes', 'on'].includes(value)) return true
  if (['0', 'false', 'no', 'off'].includes(value)) return false
  return fallback
}

// --- Modelo de lenguaje: local (Ollama) o por API (CONTRACT V2.8) ---

export const API_LLM_PROVIDERS = ['openai', 'groq', 'gemini', 'anthropic', 'openai-compatible'] as const
export type ApiLlmProvider = (typeof API_LLM_PROVIDERS)[number]
export type LlmProvider = 'ollama' | ApiLlmProvider

export type OllamaLlmConfig = { provider: 'ollama'; baseUrl: string; model: string; numCtx: number; numPredict: number; timeoutMs: number }
export type ApiLlmConfig = { provider: ApiLlmProvider; baseUrl: string; model: string; apiKey: string; timeoutMs: number }
export type LlmConfig = OllamaLlmConfig | ApiLlmConfig

/**
 * URL base por defecto de cada proveedor por API. OpenAI, Groq y Gemini usan el endpoint compatible
 * con OpenAI (`<base>/chat/completions`); Anthropic, su API nativa (`<base>/messages`).
 * `openai-compatible` no tiene valor por defecto: hay que indicar LLM_BASE_URL.
 */
export const API_PROVIDER_BASE_URLS: Record<ApiLlmProvider, string | null> = {
  openai: 'https://api.openai.com/v1',
  groq: 'https://api.groq.com/openai/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  anthropic: 'https://api.anthropic.com/v1',
  'openai-compatible': null,
}

export function isApiLlm(llm: LlmConfig): llm is ApiLlmConfig {
  return llm.provider !== 'ollama'
}

type EnvVars = Record<string, string | undefined>

/**
 * Resuelve la configuración del modelo a partir de las variables de entorno (sin efectos: los tests
 * le pasan su propio objeto). Lanza un error en español que nombra la variable que falta.
 */
export function resolveLlmConfig(vars: EnvVars = process.env): LlmConfig {
  const read = (name: string, fallback = '') => vars[name]?.trim() || fallback
  const readInt = (name: string, fallback: number) => {
    const value = Number.parseInt(read(name), 10)
    return Number.isFinite(value) ? value : fallback
  }
  const timeoutMs = readInt('LLM_TIMEOUT_MS', 300_000)
  const apiKey = read('LLM_API_KEY')

  const rawProvider = read('LLM_PROVIDER').toLowerCase()
  // Compatibilidad: sin LLM_PROVIDER pero con LLM_API_KEY, se usa la API compatible con OpenAI de antes
  // (LLM_API_BASE_URL / LLM_API_MODEL).
  const provider = rawProvider || (apiKey ? 'openai-compatible' : 'ollama')

  if (provider === 'ollama') {
    return {
      provider: 'ollama',
      baseUrl: trimSlash(read('OLLAMA_BASE_URL', 'http://localhost:11434')),
      model: read('OLLAMA_MODEL', 'llama3.2:3b'),
      numCtx: readInt('OLLAMA_NUM_CTX', 8192),
      numPredict: readInt('OLLAMA_NUM_PREDICT', 3072),
      timeoutMs,
    }
  }

  if (!(API_LLM_PROVIDERS as readonly string[]).includes(provider)) {
    throw new Error(
      `LLM_PROVIDER="${rawProvider}" no es válido. Valores posibles: ollama, ${API_LLM_PROVIDERS.join(', ')}`,
    )
  }
  const apiProvider = provider as ApiLlmProvider

  const model = read('LLM_MODEL') || read('LLM_API_MODEL')
  if (!model) throw new Error(`LLM_MODEL es obligatorio con LLM_PROVIDER=${apiProvider} (por ejemplo, el id del modelo de la API)`)

  // LLM_API_BASE_URL (nombre antiguo) solo vale para openai-compatible: el .env antiguo traía la URL de OpenAI
  // y no debe aplicarse a Groq/Gemini/Anthropic.
  const baseUrl =
    read('LLM_BASE_URL') ||
    (apiProvider === 'openai-compatible' ? read('LLM_API_BASE_URL', rawProvider ? '' : 'https://api.openai.com/v1') : '') ||
    API_PROVIDER_BASE_URLS[apiProvider]
  if (!baseUrl) throw new Error('LLM_BASE_URL es obligatorio con LLM_PROVIDER=openai-compatible (URL base que termina en /v1)')

  // Un servidor local compatible con OpenAI (LM Studio, vLLM...) puede no pedir clave.
  if (!apiKey && apiProvider !== 'openai-compatible') {
    throw new Error(`LLM_API_KEY es obligatorio con LLM_PROVIDER=${apiProvider}`)
  }

  return { provider: apiProvider, baseUrl: trimSlash(baseUrl), model, apiKey, timeoutMs }
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

const dataDir = resolve(env('DATA_DIR', './data'))

export const config = {
  port: envInt('PORT', 3000),
  maxUploadMb: envInt('MAX_UPLOAD_MB', 200),
  /** Raíz de datos: `submissions/` (endpoints antiguos), `reviews/` (revisiones) y `cache/`. */
  dataDir,
  /** Cachés compartidas por las verificaciones (HTTP, librería privada de R...). */
  cacheDir: resolve(dataDir, 'cache'),
  llm: resolveLlmConfig(),
}

/**
 * Modelo para tareas sencillas (preguntas para los autores): LLM_SMALL_MODEL con el mismo proveedor y la
 * misma clave (p. ej. claude-haiku-4-5). Sin él, el modelo principal.
 */
export function smallLlmConfig(): LlmConfig {
  const model = env('LLM_SMALL_MODEL')
  return model && isApiLlm(config.llm) ? { ...config.llm, model } : config.llm
}
