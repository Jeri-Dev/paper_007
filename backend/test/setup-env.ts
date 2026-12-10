// Los tests nunca usan el modelo ni la búsqueda reales: se fija un Ollama inexistente antes de que
// config.ts cargue el .env del desarrollador (process.loadEnvFile no sobrescribe variables ya definidas).
process.env.LLM_PROVIDER = 'ollama'
process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:9'
process.env.LLM_API_KEY = ''
process.env.TAVILY_API_KEY = ''
