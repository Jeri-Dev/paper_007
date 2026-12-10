// Variables de entorno del flujo v4 de verificación.
//   VERIFY_LLM_MAX_CALLS  tope de llamadas al modelo por artículo y etapa (juez del artículo; atribuciones de
//                         referencias), por defecto 20; 0 = solo determinista.
//   HTTP_TIMEOUT_MS       tiempo máximo de cada descarga de una referencia (por defecto 20000).
//   TAVILY_API_KEY        si está, Tavily Extract sustituye a la descarga directa cuando esta falla.

const DEFAULT_MAX_CALLS = 20
const DEFAULT_HTTP_TIMEOUT_MS = 20_000

function readInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback
}

export function verifyLlmMaxCalls(env: NodeJS.ProcessEnv = process.env): number {
  return readInt(env.VERIFY_LLM_MAX_CALLS, DEFAULT_MAX_CALLS)
}

export function httpTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const n = readInt(env.HTTP_TIMEOUT_MS, DEFAULT_HTTP_TIMEOUT_MS)
  return n > 0 ? n : DEFAULT_HTTP_TIMEOUT_MS
}

export function tavilyApiKey(env: NodeJS.ProcessEnv = process.env): string {
  return env.TAVILY_API_KEY?.trim() || env.WEB_SEARCH_API_KEY?.trim() || ''
}
