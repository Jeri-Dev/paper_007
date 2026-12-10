// `npm run app`: starts the Paper 007 web app (backend API + web interface) with one command and prints the
// address to open. Ctrl+C stops both. Ports: PORT (backend, default from backend/.env or 3000) and WEB_PORT
// (web interface, default 5173).
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const backendDir = join(root, 'backend')
const frontendDir = join(root, 'frontend')
const tsx = join(backendDir, 'node_modules', 'tsx', 'dist', 'cli.mjs')
const vite = join(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js')

if (!existsSync(tsx) || !existsSync(vite)) {
  console.error('Dependencies are missing. Run "npm run setup" first.')
  process.exit(1)
}
if (!existsSync(join(backendDir, '.env'))) {
  console.error('backend/.env is missing. Copy backend/.env.example to backend/.env and set your LLM provider and key (see README).')
  process.exit(1)
}

/** PORT from the environment, else from backend/.env, else 3000. */
function backendPort() {
  if (process.env.PORT) return Number(process.env.PORT)
  const line = readFileSync(join(backendDir, '.env'), 'utf8').split(/\r?\n/).find((l) => /^\s*PORT\s*=/.test(l))
  const value = Number(line?.split('=')[1]?.trim())
  return Number.isInteger(value) && value > 0 ? value : 3000
}

const apiPort = backendPort()
const webPort = Number(process.env.WEB_PORT || 5173)
const children = []

function start(name, args, cwd, env) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  const prefix = (stream, out) =>
    stream.on('data', (chunk) => {
      for (const line of chunk.toString().split(/\r?\n/)) if (line.trim()) out.write(`[${name}] ${line}\n`)
    })
  prefix(child.stdout, process.stdout)
  prefix(child.stderr, process.stderr)
  child.on('exit', (code) => {
    if (stopping) return
    console.error(`[${name}] stopped (exit code ${code}). Stopping the app.`)
    stop(code ?? 1)
  })
  children.push(child)
  return child
}

let stopping = false
function stop(code = 0) {
  stopping = true
  for (const child of children) if (child.exitCode === null) child.kill()
  setTimeout(() => process.exit(code), 500)
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))

console.log(`Starting Paper 007 (API on port ${apiPort}, web interface on port ${webPort})…`)
start('api', [tsx, 'src/index.ts'], backendDir, { PORT: String(apiPort) })
// --strictPort: never a second server on the same port; --bypass-lock: allow another Paper 007 web server on a different port.
start('web', [vite, '--port', String(webPort), '--strictPort', '--bypass-lock'], frontendDir, { BACKEND_URL: `http://localhost:${apiPort}` })

// Wait until the API answers, then tell the user where to go.
const deadline = Date.now() + 90_000
for (;;) {
  try {
    const res = await fetch(`http://localhost:${apiPort}/health`)
    if (res.ok) {
      const health = await res.json()
      console.log('')
      console.log(`  Paper 007 is running → open http://localhost:${webPort}`)
      console.log(`  Model: ${health.llm?.provider ?? '?'} / ${health.llm?.model ?? '?'} · press Ctrl+C to stop`)
      console.log('')
      break
    }
  } catch {
    // Not up yet.
  }
  if (Date.now() > deadline) {
    console.error(`The API did not answer on port ${apiPort} within 90 s; see the [api] messages above.`)
    stop(1)
    break
  }
  await new Promise((r) => setTimeout(r, 1000))
}
