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

export type LlmConfig =
  | { provider: 'ollama'; baseUrl: string; model: string; numCtx: number; numPredict: number; timeoutMs: number }
  | { provider: 'api'; baseUrl: string; model: string; apiKey: string; timeoutMs: number }

function loadLlmConfig(): LlmConfig {
  const timeoutMs = envInt('LLM_TIMEOUT_MS', 300_000)
  const apiKey = env('LLM_API_KEY')

  // Sin API key se usa el modelo local de Ollama.
  if (!apiKey) {
    return {
      provider: 'ollama',
      baseUrl: env('OLLAMA_BASE_URL', 'http://localhost:11434'),
      model: env('OLLAMA_MODEL', 'llama3.2:3b'),
      numCtx: envInt('OLLAMA_NUM_CTX', 8192),
      numPredict: envInt('OLLAMA_NUM_PREDICT', 3072),
      timeoutMs,
    }
  }

  const model = env('LLM_API_MODEL')
  if (!model) throw new Error('LLM_API_MODEL es obligatorio cuando LLM_API_KEY está definido')

  return {
    provider: 'api',
    baseUrl: env('LLM_API_BASE_URL', 'https://api.openai.com/v1'),
    model,
    apiKey,
    timeoutMs,
  }
}

const dataDir = resolve(env('DATA_DIR', './data'))

export const config = {
  port: envInt('PORT', 3000),
  maxUploadMb: envInt('MAX_UPLOAD_MB', 200),
  /** Raíz de datos: `submissions/` (endpoints antiguos), `reviews/` (revisiones) y `cache/`. */
  dataDir,
  /** Cachés compartidas por las verificaciones (HTTP, librería privada de R...). */
  cacheDir: resolve(dataDir, 'cache'),
  llm: loadLlmConfig(),
}
