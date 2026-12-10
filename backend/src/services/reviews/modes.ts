// Qué método usa cada etapa. Con un modelo de API (contexto largo) el modelo lee el artículo completo y
// reanaliza los datos con scripts; con Ollama (modelos pequeños) se usa la verificación por fragmentos.
//   VERIFY_MODE = auto | whole | fragments   (auto: whole con API, fragments con Ollama)
//   REANALYSIS  = auto | on | off            (auto: on con API)

import { config, env, isApiLlm } from '../../config.js'

export function wholePaperEnabled(): boolean {
  const mode = env('VERIFY_MODE', 'auto').toLowerCase()
  if (mode === 'whole') return true
  if (mode === 'fragments') return false
  return isApiLlm(config.llm)
}

export function reanalysisEnabled(): boolean {
  const mode = env('REANALYSIS', 'auto').toLowerCase()
  if (mode === 'on' || mode === 'true') return true
  if (mode === 'off' || mode === 'false') return false
  return isApiLlm(config.llm)
}
