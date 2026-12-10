// Reanálisis de los datos entregados (modelos de API). El modelo lee el artículo completo y la descripción
// de cada tabla, y escribe un script de Python por afirmación principal que recalcula sus cifras. El
// sistema ejecuta los scripts (solo biblioteca estándar, sin escribir archivos, con tiempo límite) y
// compara cada valor calculado con el publicado de forma determinista:
//   - igual salvo redondeo (o casi: ±1 en la última cifra o ±1 %) → reproducido;
//   - distinto → segunda vuelta: el modelo corrige su script o confirma que es la misma magnitud;
//     solo una discrepancia confirmada (y que persiste) es una contradicción;
//   - un número que no aparece en la afirmación o un script que escribe el valor publicado a mano no cuenta.
// Los scripts y sus salidas quedan en `_paper007/reanalysis/` para que cada hallazgo cite archivo y línea.

import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import * as z from 'zod'
import { config } from '../../config.js'
import { completeJson, type ChatMessage } from '../../lib/llm.js'
import { jsonSchemaOf, parseJsonLoose } from '../../lib/llm-ask.js'
import { extractNumbers } from '../../lib/numbers.js'
import type { PdfDocument } from '../../lib/pdf.js'
import { detectPython, pyEnv } from '../../lib/py-runner.js'
import { detectR, runProcess } from '../../lib/r-runner.js'
import { buildReanalysisPrompt, buildReanalysisReviewPrompt } from '../../prompts/reanalysis.js'
import { paperPrefix } from '../verify/paper-context.js'
import { LOG_DIR } from '../checks/data.js'
import type { CheckResult, ContextDocument, NewFinding, SourceLocation } from '../checks/types.js'
import type { Progress } from '../review-dossier/interfaces.js'
import type { MainClaim } from '../review-dossier/types.js'
import type { Submission } from '../submission.js'
import { describeTables, prepareData, R_DATA, TABULAR, type PreparedTable } from './prepare.js'
import { boundOf, isDescriptorNumber } from './descriptors.js'
import { transcribedFiles } from './provenance.js'

export const REANALYSIS_DIR = `${LOG_DIR}/reanalysis`
const MAX_NOTES_CHARS = 30_000
const SCRIPT_TIMEOUT_MS = 120_000
/** Cifras de apoyo que son estadísticos de una prueba (no recuentos ni porcentajes que se cuentan). */
const STATISTIC = /\bp[\s-]?values?\b|\bp\s*[=<>]|-?log10|\bbonferroni\b|\bfdr\b|\bq[\s-]?value|\bz[\s-]?(?:score|statistic)?\b|\bchi|\bodds ratio\b|\bhazard ratio\b|\bt[\s-]?statistic\b|\benrichment\b/i

/** Diferencia relativa por debajo de la cual un valor distinto no cuenta como contradicción. */
const SMALL_DIFFERENCE = 0.1

export type ReanalysisInput = {
  paperId: string
  claims: MainClaim[]
  pdf: PdfDocument
  contextDocs: ContextDocument[]
  filesDir: string
  submission: Submission
  signal: AbortSignal
  progress: Progress
  /** Se espera antes de llamar al modelo (la lectura del artículo deja su texto en la caché de prompts). */
  waitBeforeModel?: Promise<unknown>
}

export type NumberOutcome = {
  reported: string
  status: 'reproduced' | 'approximate' | 'contradicted' | 'not_reproduced' | 'not_computable' | 'rejected'
  value?: number
  label?: string
  note?: string
  outputLine?: number
  /** Cifra de Resultados/tablas en la que se apoya la afirmación (no está en la afirmación): dónde aparece. */
  where?: string
}

export type ScriptRecord = {
  claimId: string
  script: string
  /** Código del script (vacío si no hubo). */
  code: string
  output: string
  exitCode: number | null
  basis: Basis
  round: 1 | 2
  numbers: NumberOutcome[]
}

export type ReanalysisArtifacts = {
  tables: { id: string; source: string; sheet: string | null; csv: string; rows: number }[]
  prepareErrors: { path: string; error: string }[]
  scripts: ScriptRecord[]
  llmCalls: number
}

export type ReanalysisResult = CheckResult<ReanalysisArtifacts> & {
  /** Afirmaciones para las que el reanálisis dio un resultado (sus "números no encontrados" de la verificación clásica sobran). */
  coveredClaimIds: string[]
}

export type ReanalyzeData = (input: ReanalysisInput) => Promise<ReanalysisResult>

type Basis = 'participant-level' | 'summary-table' | 'transcription'

const PlanSchema = z.object({
  claims: z.array(
    z.object({
      claimId: z.string(),
      basis: z.enum(['participant-level', 'summary-table', 'transcription']),
      numbers: z.array(z.object({ reported: z.string(), computable: z.boolean(), why_not: z.string(), where: z.string().default('') })),
      python: z.string(),
    }),
  ),
})
const ReviewSchema = z.object({
  claims: z.array(
    z.object({
      claimId: z.string(),
      action: z.enum(['fix', 'confirm_discrepancy', 'definition_differs', 'not_computable']),
      explanation: z.string(),
      python: z.string(),
    }),
  ),
})
type PlanItem = z.infer<typeof PlanSchema>['claims'][number]
type ReviewItem = z.infer<typeof ReviewSchema>['claims'][number]

export type Completer = (messages: ChatMessage[], schema: Record<string, unknown>, signal: AbortSignal, structured?: boolean) => Promise<string>
// El esquema va en las instrucciones: así el comienzo común (rol + artículo) se lee de la caché de prompts
// en todas las llamadas que leen el artículo, aunque cada una pida otro esquema.
const defaultCompleter: Completer = (messages, schema, signal, structured) => completeJson({ messages, schema, signal, schemaInPrompt: !structured })

export function dataPaths(submission: Submission): string[] {
  return submission.files
    .filter((f) => !f.path.startsWith(`${LOG_DIR}/`) && f.path !== submission.paperFile)
    .map((f) => f.path)
    .filter((p) => TABULAR.test(p) || R_DATA.test(p))
}

export function createReanalyzeData(complete: Completer = defaultCompleter): ReanalyzeData {
  return async (input) => {
    const { paperId, claims, signal, progress } = input
    const empty = (status: 'skipped' | 'failed', reason: string): ReanalysisResult => ({ status, reason, findings: [], coveredClaimIds: [] })
    const paths = dataPaths(input.submission)
    if (paths.length === 0) return empty('skipped', 'No data tables were submitted')
    if (claims.length === 0) return empty('skipped', 'No main claims to recompute')
    const python = await detectPython()
    if (!python) return empty('skipped', 'Python 3 is not installed (needed to recompute the reported numbers)')

    const workDir = join(input.filesDir, REANALYSIS_DIR)
    await mkdir(workDir, { recursive: true })
    const libDir = join(config.dataDir, 'cache', 'py-lib')
    await mkdir(libDir, { recursive: true })

    // 1) Tablas limpias + descripción.
    progress({ message: `Reading ${paths.length} data file${paths.length === 1 ? '' : 's'}` })
    const r = paths.some((p) => R_DATA.test(p)) ? await detectR() : null
    const prepared = await prepareData({ filesDir: input.filesDir, workDir, paths, python: python.path, rscript: r?.path ?? null, libDir, signal })
    const artifacts: ReanalysisArtifacts = {
      tables: prepared.tables.map((t) => ({ id: t.id, source: t.source, sheet: t.sheet, csv: t.csv, rows: t.rows })),
      prepareErrors: prepared.errors,
      scripts: [],
      llmCalls: 0,
    }
    if (prepared.tables.length === 0) {
      return { ...empty('skipped', `The submitted data could not be read as tables${prepared.errors[0] ? ` (${prepared.errors[0].error})` : ''}`), artifacts }
    }
    // Para comprobar que una cifra de apoyo aparece en el artículo (el modelo lo recibe en el comienzo común).
    const paperText = input.pdf.pages.map((p) => p.text).join('\n\n')
    const notes = input.contextDocs.map((d) => `[File ${d.path}]\n${d.text}`).join('\n\n').slice(0, MAX_NOTES_CHARS)

    // 2) Plan: números por afirmación y un script por afirmación. Antes, se espera a que la lectura del
    //    artículo termine: así esta llamada encuentra el artículo en la caché de prompts.
    if (input.waitBeforeModel) {
      progress({ message: 'Waiting for the paper check to share its cached reading' })
      await input.waitBeforeModel.catch(() => {})
    }
    progress({ message: 'Writing scripts that recompute the reported numbers' })
    // Comienzo común con la verificación del artículo (rol + artículo, en caché); después, la tarea.
    const planMessages: ChatMessage[] = [
      ...paperPrefix(input.pdf),
      {
        role: 'user',
        content: buildReanalysisPrompt({
          notes,
          tables: describeTables(prepared.tables),
          claims: claims.map((c) => ({ id: c.id, number: c.number, text: claimForModel(c) })),
        }),
      },
    ]
    let planRaw = await askJson(complete, planMessages, PlanSchema, signal, paperId)
    artifacts.llmCalls++
    if (!planRaw) {
      // Una respuesta cortada o mal formada se pide una vez más, con salida estructurada.
      planRaw = await askJson(complete, planMessages, PlanSchema, signal, paperId, true)
      artifacts.llmCalls++
    }
    if (!planRaw) return { ...empty('failed', 'The model did not return a reanalysis plan'), artifacts }
    const plan = new Map<string, PlanItem>()
    for (const item of planRaw.parsed.claims) if (claims.some((c) => c.id === item.claimId) && !plan.has(item.claimId)) plan.set(item.claimId, item)

    // 3) Ejecución y comparación.
    const records = new Map<string, ScriptRecord>()
    let done = 0
    for (const claim of claims) {
      const item = plan.get(claim.id)
      if (!item) continue
      progress({ message: `Running the recomputation for claim ${claim.number}`, done: done++, total: claims.length })
      records.set(claim.id, await runAndCompare({ claim, item, python: item.python, round: 1, workDir, libDir, pythonPath: python.path, paperText, signal }))
    }

    // 4) Segunda vuelta: scripts que fallaron y valores distintos.
    const pending = [...records.values()].filter((rec) => rec.numbers.some((n) => n.status === 'contradicted' || n.status === 'rejected') || (rec.exitCode !== 0 && rec.script))
    const reviews = new Map<string, ReviewItem>()
    if (pending.length > 0) {
      progress({ message: `Double-checking ${pending.length} recomputation${pending.length === 1 ? '' : 's'} that did not match` })
      const items = pending.map((rec) => describeForReview(rec))
      const reviewRaw = await askJson(
        complete,
        [...planMessages, { role: 'assistant', content: planRaw.raw }, { role: 'user', content: buildReanalysisReviewPrompt(items) }],
        ReviewSchema,
        signal,
        paperId,
      )
      artifacts.llmCalls++
      for (const item of reviewRaw?.parsed.claims ?? []) if (records.has(item.claimId)) reviews.set(item.claimId, item)
      for (const rec of pending) {
        const review = reviews.get(rec.claimId)
        const claim = claims.find((c) => c.id === rec.claimId)!
        if (review?.action === 'fix' && review.python.trim()) {
          const again = await runAndCompare({ claim, item: plan.get(rec.claimId)!, python: review.python, round: 2, workDir, libDir, pythonPath: python.path, paperText, signal })
          // Tras corregir el script, lo que sigue sin coincidir solo es contradicción si las dos versiones
          // dan el mismo valor (el cálculo es estable); si cambió, no se puede dar por contradicho.
          for (const n of again.numbers) {
            if (n.status !== 'contradicted') continue
            const before = rec.numbers.find((b) => b.reported === n.reported && b.value !== undefined)
            const stable = before?.value !== undefined && n.value !== undefined && Math.abs(before.value - n.value) <= 1e-6 * Math.max(1, Math.abs(n.value))
            if (stable) n.note = `Two recomputations give ${fmt(n.value)}. ${review.explanation}`.trim()
            // La primera versión no sirvió (p. ej. escribía el valor publicado a mano), pero la corregida
            // reproduce las demás cifras de la afirmación y esta difiere mucho: el artículo es incoherente
            // con sus propios datos.
            else if (inconsistentWithOwnInputs(n, again)) n.note = `The other figures of this claim reproduce, so the published value is inconsistent with the paper's own inputs. ${review.explanation}`.trim()
            else {
              n.status = 'not_reproduced'
              n.note = review.explanation
            }
          }
          records.set(rec.claimId, again)
        } else {
          for (const n of rec.numbers) {
            if (n.status === 'rejected' && review && review.action !== 'confirm_discrepancy') {
              n.status = review.action === 'not_computable' ? 'not_computable' : 'not_reproduced'
              n.note = `${n.note ? `${n.note[0]!.toUpperCase()}${n.note.slice(1)}. ` : ''}${review.explanation}`.trim()
              continue
            }
            if (n.status !== 'contradicted') continue
            if (review?.action === 'confirm_discrepancy') n.note = review.explanation
            else if (inconsistentWithOwnInputs(n, rec)) {
              // Las demás cifras de la afirmación se reproducen y esta difiere mucho: el artículo no es
              // coherente con sus propios datos, aunque el método exacto no se describa.
              n.note = `The other figures of this claim reproduce, so the published value is inconsistent with the paper's own inputs. ${review?.explanation ?? ''}`.trim()
            } else {
              n.status = review?.action === 'not_computable' ? 'not_computable' : 'not_reproduced'
              n.note = review?.explanation || 'The recomputation could not be confirmed as the same quantity.'
            }
          }
        }
      }
    }

    // Una diferencia pequeña (< 10 %), en una cifra de la afirmación o de apoyo, no es una contradicción ni un
    // problema documentado: suele deberse a muestras, exclusiones o versiones de los datos que el artículo no
    // detalla (p. ej. un tumor que está en una tabla del artículo pero no en el objeto de datos).
    for (const rec of records.values()) {
      for (const n of rec.numbers) {
        if (n.status !== 'contradicted' || n.value === undefined) continue
        const r = parseReported(n.reported)
        if (!r || r.threshold) continue
        let v = n.value
        if (r.percent && Math.abs(v) <= 1 && Math.abs(r.value) > 1) v *= 100
        const rel = Math.abs(Math.abs(v) - Math.abs(r.value)) / Math.max(Math.abs(r.value), 1e-12)
        // Un recuento que el propio artículo da con el valor de los datos en otro sitio ("40" en la Discusión,
        // "41" en Resultados) es una incoherencia del artículo, no una muestra que falte en los datos.
        const paperGivesComputed = r.decimals === 0 && !r.percent && Number.isInteger(v) && inClaim(String(Math.abs(v)), paperText)
        if (rel < SMALL_DIFFERENCE && !paperGivesComputed) {
          n.status = 'not_reproduced'
          n.note = `Small difference (${(rel * 100).toFixed(rel * 100 < 1 ? 2 : 1)} %), which may reflect samples, exclusions or data versions that the paper does not detail; not treated as a contradiction.`
          continue
        }
        // Un estadístico de apoyo (P, −log10 P, Z, FDR…) depende de decisiones que el artículo no suele dar
        // completas (universo de genes, prueba exacta): si no coincide, no se ha reproducido, no es un error.
        if (n.where && STATISTIC.test(`${n.where} ${n.label ?? ''}`)) {
          n.status = 'not_reproduced'
          n.note = 'Test statistics depend on choices the paper does not fully report (test, background set, correction), so a different recomputed value is not treated as an error.'
        }
      }
    }
    // Lo rechazado que queda: un número que no está en la afirmación se descarta; el resto no se reprodujo.
    for (const rec of records.values()) {
      rec.numbers = rec.numbers.filter((n) => !(n.status === 'rejected' && n.note === 'the number does not appear in the claim'))
      for (const n of rec.numbers) if (n.status === 'rejected') n.status = 'not_reproduced'
      // Las notas del modelo van al dossier: sin frases en primera persona ("My earlier script…").
      for (const n of rec.numbers) if (n.note) n.note = impersonal(n.note)
    }
    artifacts.scripts = [...records.values()]
    const tablesByCsv = new Map(prepared.tables.map((t) => [t.csv, t]))
    const transcribed = transcribedFiles(paths, input.contextDocs)
    const findings = claims.flatMap((c) => {
      const rec = records.get(c.id)
      const item = plan.get(c.id)
      return rec || item ? claimFindings(c, rec ?? null, item ?? null, tablesByCsv, transcribed) : []
    })
    progress({ done: claims.length, total: claims.length })
    return { status: 'completed', findings, artifacts, coveredClaimIds: [...new Set(findings.flatMap((f) => f.claimIds))] }
  }
}

export const reanalyzeData: ReanalyzeData = createReanalyzeData()

async function askJson<T>(complete: Completer, messages: ChatMessage[], schema: z.ZodType<T>, signal: AbortSignal, paperId: string, structured = false): Promise<{ raw: string; parsed: T } | null> {
  try {
    const raw = await complete(messages, jsonSchemaOf(schema), signal, structured)
    const parsed = schema.safeParse(parseJsonLoose(raw))
    if (!parsed.success) throw new Error(`invalid format: ${raw.slice(0, 200)}`)
    return { raw, parsed: parsed.data }
  } catch (error) {
    if (signal.aborted) throw error
    console.warn(`[${paperId}] reanálisis: el modelo falló (${error instanceof Error ? error.message : error})`)
    return null
  }
}

// --- Ejecución ---

async function runAndCompare(args: {
  claim: MainClaim
  item: PlanItem
  python: string
  round: 1 | 2
  workDir: string
  libDir: string
  pythonPath: string
  /** Texto del artículo: las cifras de apoyo deben aparecer en él. */
  paperText: string
  signal: AbortSignal
}): Promise<ScriptRecord> {
  const { claim, item, round } = args
  const base = `${claim.id}${round === 2 ? '-v2' : ''}`
  const scriptRel = `${REANALYSIS_DIR}/${base}.py`
  const outputRel = `${REANALYSIS_DIR}/${base}.out.txt`
  const claimText = `${claim.quote} ${claim.statement}`
  const declared = item.numbers.filter((n) => n.computable)
  const notComputable: NumberOutcome[] = item.numbers
    .filter((n) => !n.computable && inClaim(n.reported, claimText) && !isDescriptorNumber(n.reported, claimText))
    .map((n) => ({ reported: n.reported, status: 'not_computable', note: n.why_not }))
  const record: ScriptRecord = { claimId: claim.id, script: scriptRel, code: '', output: outputRel, exitCode: null, basis: item.basis, round, numbers: [...notComputable] }
  if (!args.python.trim() || declared.length === 0) {
    record.script = ''
    return record
  }

  const code = args.python.replace(/\r\n/g, '\n')
  record.code = code
  await writeFile(join(args.workDir, `${base}.py`), code, 'utf8')
  const unsafe = unsafeReason(code)
  if (unsafe) {
    await writeFile(join(args.workDir, `${base}.out.txt`), `Not run: ${unsafe}\n`, 'utf8')
    record.exitCode = -1
    for (const n of declared) record.numbers.push({ reported: n.reported, status: 'rejected', note: `script not run: ${unsafe}` })
    return record
  }
  const run = await runProcess(args.pythonPath, ['-I', `${base}.py`], { cwd: args.workDir, env: pyEnv(args.libDir), timeoutMs: SCRIPT_TIMEOUT_MS, signal: args.signal })
  const stdout = run.stdout.replace(/\r\n/g, '\n')
  const stderr = (run.stderr || run.spawnError || '').replace(/\r\n/g, '\n')
  await writeFile(join(args.workDir, `${base}.out.txt`), `${stdout}${stderr ? `\n--- stderr ---\n${stderr}` : ''}${run.timedOut ? '\n[timed out]' : ''}`, 'utf8')
  record.exitCode = run.timedOut ? -2 : run.exitCode

  const results = parseResults(stdout)
  for (const n of declared) {
    // Cifra de la afirmación, o cifra de apoyo (Resultados, tablas) que aparece en el artículo.
    const where = inClaim(n.reported, claimText) ? undefined : n.where.trim() && inClaim(n.reported, args.paperText) ? n.where.trim() : null
    if (where === null) {
      record.numbers.push({ reported: n.reported, status: 'rejected', note: 'the number does not appear in the claim' })
      continue
    }
    const hit = results.find((r) => sameReported(r.reported, n.reported))
    if (!hit) {
      record.numbers.push({ reported: n.reported, status: 'rejected', ...(where ? { where } : {}), note: run.exitCode === 0 ? 'the script printed no value for it' : `the script failed: ${lastLine(stderr)}` })
      continue
    }
    if (hardcodes(code, n.reported)) {
      record.numbers.push({ reported: n.reported, status: 'rejected', value: hit.value, label: hit.label, outputLine: hit.line, ...(where ? { where } : {}), note: 'the script writes the reported value by hand' })
      continue
    }
    // "at least 50" se cumple con 209: es una cota, no el valor.
    const bound = boundOf(n.reported, claimText)
    const limit = parseReported(n.reported)?.value
    const cmp =
      bound && limit !== undefined
        ? (bound === '>=' ? hit.value >= limit - 1e-9 : hit.value <= limit + 1e-9)
          ? 'reproduced'
          : 'contradicted'
        : compareReported(n.reported, hit.value)
    record.numbers.push({ reported: n.reported, status: cmp, value: hit.value, label: hit.label, outputLine: hit.line, ...(where ? { where } : {}) })
  }
  return record
}

/** Quita las frases en primera persona de una nota del modelo. */
export function impersonal(text: string): string {
  const sentences = text.split(/(?<=[.!?])\s+/)
  return sentences.filter((s) => !/\b(?:I|I'm|I've|my|me|we|our)\b/.test(s)).join(' ').trim()
}

/** Texto de la afirmación para el modelo: la cita literal y, si añade algo, la paráfrasis. */
function claimForModel(c: MainClaim): string {
  const quote = (c.quote || c.statement).trim()
  const statement = c.statement.trim()
  return statement && statement !== quote ? `${quote} [as summarized: ${statement}]` : quote
}

/** ¿Difiere mucho (×1.5 o más) una cifra cuyas compañeras de la misma afirmación sí se reproducen? */
export function inconsistentWithOwnInputs(n: NumberOutcome, rec: ScriptRecord): boolean {
  if (n.value === undefined || n.where) return false
  const others = rec.numbers.filter((m) => m !== n && !m.where && (m.status === 'reproduced' || m.status === 'approximate'))
  if (others.length === 0) return false
  const r = parseReported(n.reported)
  if (!r || r.threshold) return false
  const a = Math.abs(r.value)
  const b = Math.abs(n.value)
  if (a === 0 || b === 0) return a !== b
  return Math.max(a, b) / Math.min(a, b) >= 1.5
}

/** Motivo para no ejecutar un script del modelo (importaciones fuera de la biblioteca permitida, escritura...). */
export function unsafeReason(code: string): string | null {
  const allowed = new Set(['csv', 'math', 'statistics', 'collections', 'json', 'itertools', 'functools', 're', 'fractions', 'decimal', 'operator', 'typing'])
  for (const m of code.matchAll(/^\s*(?:from\s+([\w.]+)\s+import|import\s+([\w., ]+))/gm)) {
    const modules = (m[1] ?? m[2] ?? '').split(',').map((s) => s.trim().split(/\s+as\s+/)[0]!.split('.')[0]!)
    const bad = modules.find((x) => x && !allowed.has(x))
    if (bad) return `imports "${bad}", outside the allowed standard library`
  }
  if (/__import__|\bexec\s*\(|\beval\s*\(|\bcompile\s*\(|\bglobals\s*\(|\bgetattr\s*\(\s*__builtins__/.test(code)) return 'uses dynamic code execution'
  for (const m of code.matchAll(/\bopen\s*\(([^)]*)\)/g)) {
    if (/['"][^'"]*[wax+][^'"]*['"]/.test(m[1]!.split(',').slice(1).join(',')) || /mode\s*=\s*['"][^'"]*[wax+]/.test(m[1]!)) return 'opens a file for writing'
  }
  return null
}

type ParsedResult = { reported: string; value: number; label: string; line: number }

export function parseResults(stdout: string): ParsedResult[] {
  const out: ParsedResult[] = []
  stdout.split('\n').forEach((line, i) => {
    const t = line.trim()
    if (!t.startsWith('{')) return
    try {
      const o = JSON.parse(t) as { reported?: unknown; value?: unknown; label?: unknown }
      const value = typeof o.value === 'number' ? o.value : typeof o.value === 'string' ? Number(o.value) : NaN
      // La etiqueta es para leer: sin diccionarios ni listas largas que el script haya incluido.
      const label = typeof o.label === 'string' ? o.label.replace(/[{[].*$/s, '').replace(/[\s:;,(]+$/, '').slice(0, 140) : ''
      if (typeof o.reported === 'string' && Number.isFinite(value)) out.push({ reported: o.reported, value, label, line: i + 1 })
    } catch {
      /* línea no JSON */
    }
  })
  return out
}

function lastLine(text: string): string {
  return (text.trim().split('\n').at(-1) ?? '').slice(0, 200)
}

// --- Comparación determinista ---

export type ParsedReported = { value: number; decimals: number; percent: boolean; threshold: '<' | '≤' | '>' | null; signed: boolean }

/** "70%", "−2.6", "P<0.001", "P < 10−96", "2.9 × 10−19", "7" → valor, decimales y umbral. */
export function parseReported(raw: string): ParsedReported | null {
  const s = raw.replace(/[−–—]/g, '-').replace(/\s+/g, '').replace(/^[A-Za-z()=:]*?(?=[<>≤≥\d-])/, '')
  const threshold = /^(?:<|≤|<=)/.test(s) ? (/^(?:≤|<=)/.test(s) ? '≤' : '<') : /^>/.test(s) ? '>' : null
  const body = s.replace(/^(?:<=|>=|<|>|≤|≥)/, '')
  const sci = body.match(/^(-?\d+(?:\.\d+)?)[x×*]10\^?(-?\d+)/) ?? null
  if (sci) return { value: Number(sci[1]) * 10 ** Number(sci[2]), decimals: 20, percent: false, threshold, signed: sci[1]!.startsWith('-') }
  const pow = body.match(/^10\^?(-\d+)/)
  if (pow) return { value: 10 ** Number(pow[1]), decimals: 20, percent: false, threshold, signed: false }
  const n = extractNumbers(body)[0]
  if (!n) return null
  return { value: n.value, decimals: n.decimals, percent: n.percent || /%/.test(raw), threshold, signed: /^-/.test(body) }
}

export function compareReported(raw: string, computed: number): 'reproduced' | 'approximate' | 'contradicted' {
  const r = parseReported(raw)
  if (!r) return 'contradicted'
  let v = computed
  if (r.percent && Math.abs(v) <= 1 && Math.abs(r.value) > 1) v *= 100
  if (r.threshold === '<' || r.threshold === '≤') return v < r.value || (r.threshold === '≤' && v === r.value) ? 'reproduced' : 'contradicted'
  if (r.threshold === '>') return v > r.value ? 'reproduced' : 'contradicted'
  if (!r.signed) v = Math.abs(v)
  const target = r.signed ? r.value : Math.abs(r.value)
  const step = 10 ** -Math.min(r.decimals, 12)
  if (Math.abs(v - target) <= step / 2 + 1e-9 * Math.max(1, Math.abs(target))) return 'reproduced'
  // Un recuento entero se reproduce o no: 23 frente a 22 muestras no es "casi".
  if (r.decimals === 0 && !r.percent) return 'contradicted'
  if (Math.abs(v - target) <= Math.max(step, 0.01 * Math.abs(target))) return 'approximate'
  return 'contradicted'
}

/** ¿Está el número en la afirmación? (por sus cifras, sin espacios ni signos tipográficos). */
export function inClaim(reported: string, claimText: string): boolean {
  const digits = (s: string) => s.replace(/[−–—]/g, '-').replace(/[^\d.]/g, '')
  const d = digits(reported).replace(/^\.+|\.+$/g, '')
  if (!d) return false
  return claimText.replace(/[−–—]/g, '-').replace(/(\d),(\d{3})/g, '$1$2').split(/[^\d.]+/).some((tok) => tok === d) || (d.length >= 3 && digits(claimText.replace(/\s+/g, '')).includes(d))
}

function sameReported(a: string, b: string): boolean {
  const norm = (s: string) => s.replace(/[−–—]/g, '-').replace(/\s+/g, '').toLowerCase()
  if (norm(a) === norm(b)) return true
  const pa = parseReported(a)
  const pb = parseReported(b)
  return Boolean(pa && pb && pa.value === pb.value && pa.threshold === pb.threshold)
}

/** ¿Escribe el script el valor publicado como literal (fuera de cadenas y comentarios)? */
export function hardcodes(code: string, reported: string): boolean {
  const r = parseReported(reported)
  if (!r || r.threshold || [0, 1, 2, 10, 100].includes(Math.abs(r.value))) return false
  const bare = code
    .replace(/("""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/g, '""')
    .replace(/#.*$/gm, '')
  for (const m of bare.matchAll(/(?<![\w.])\d+(?:\.\d+)?(?:[eE][-+]?\d+)?/g)) {
    const v = Number(m[0])
    if (v === Math.abs(r.value) || (r.percent && Math.abs(v * 100 - Math.abs(r.value)) < 1e-9)) return true
  }
  return false
}

function describeForReview(rec: ScriptRecord): string {
  const lines = [`Claim ${rec.claimId} (script ${rec.script}, exit code ${rec.exitCode}):`]
  for (const n of rec.numbers) {
    if (n.status === 'contradicted') lines.push(`- reported ${n.reported}${n.where ? ` (${n.where})` : ''} but your script computed ${fmt(n.value)} (${n.label})`)
    if (n.status === 'rejected') lines.push(`- ${n.reported}: ${n.note}`)
  }
  return lines.join('\n')
}

// --- Hallazgos ---

function fmt(v: number | undefined): string {
  if (v === undefined) return '?'
  if (v !== 0 && (Math.abs(v) < 1e-3 || Math.abs(v) >= 1e7)) return v.toExponential(2)
  return String(Number(v.toPrecision(4)))
}

/** Valor calculado con la precisión del publicado ("9.5" → 6.4; "70%" → 70.5; "0.41" → 0.23). */
function fmtLike(value: number | undefined, reported: string): string {
  if (value === undefined) return '?'
  const r = parseReported(reported)
  if (!r || r.decimals >= 20 || r.threshold) return fmt(value)
  const decimals = Math.min(r.decimals, 4)
  const v = r.percent && Math.abs(value) <= 1 && Math.abs(r.value) > 1 ? value * 100 : value
  // Un valor que a esa precisión sería 0.000 (un P de 1.2e-6) se muestra en notación científica.
  if (v !== 0 && Math.abs(v) < 10 ** -decimals) return fmt(v)
  return Number.isInteger(v) || decimals > 0 ? v.toFixed(decimals) : v.toFixed(1)
}

/** Tablas que lee el script y las columnas que nombra. */
function inputsOf(script: string, tablesByCsv: Map<string, PreparedTable>): SourceLocation[] {
  const out: SourceLocation[] = []
  for (const [csv, t] of tablesByCsv) {
    if (!script.includes(csv)) continue
    const columns = t.columns.map((c) => c.name).filter((name) => name.length > 1 && (script.includes(`"${name}"`) || script.includes(`'${name}'`)))
    out.push({ type: 'file', path: t.path, ...(t.sheet ? { sheet: t.sheet } : {}), ...(columns.length ? { column: columns.slice(0, 4).join(', ') } : {}) })
  }
  return out
}

function claimFindings(claim: MainClaim, rec: ScriptRecord | null, item: PlanItem | null, tablesByCsv: Map<string, PreparedTable>, transcribed: Set<string> = new Set()): NewFinding[] {
  const findings: NewFinding[] = []
  const claimText = `${claim.quote} ${claim.statement}`
  const numbers: NumberOutcome[] = rec?.numbers ?? (item?.numbers ?? []).filter((n) => !n.computable && !isDescriptorNumber(n.reported, claimText)).map((n) => ({ reported: n.reported, status: 'not_computable' as const, note: n.why_not }))
  const code = rec?.code ?? ''
  const inputs = code ? inputsOf(code, tablesByCsv) : []
  const scriptSource: SourceLocation[] = rec?.script ? [{ type: 'file', path: rec.script }] : []
  const outputSource = (n: NumberOutcome): SourceLocation[] =>
    rec && n.outputLine ? [{ type: 'file', path: rec.output, line: n.outputLine, ...(n.label ? { quote: `${n.label}: ${fmtLike(n.value, n.reported)}` } : {}) }] : []
  const where = inputs.length > 0 ? ` from ${inputs.map((s) => (s.type === 'file' ? `${s.path}${s.sheet ? ` [${s.sheet}]` : ''}` : '')).join(', ')}` : ''
  // Transcripción: lo dice el modelo o el README describe como extractos todos los archivos que lee el script.
  const transcription = rec?.basis === 'transcription' || (inputs.length > 0 && inputs.every((x) => x.type === 'file' && transcribed.has(x.path)))

  const contradicted = numbers.filter((n) => n.status === 'contradicted' && !n.where)
  const supportingContradicted = numbers.filter((n) => n.status === 'contradicted' && n.where)
  const at = (n: NumberOutcome) => (n.where ? ` (${n.where})` : '')
  const matched = numbers.filter((n) => n.status === 'reproduced' || n.status === 'approximate')
  const notComputable = numbers.filter((n) => n.status === 'not_computable')
  const unresolved = numbers.filter((n) => n.status === 'not_reproduced')

  if (contradicted.length > 0) {
    const first = contradicted[0]!
    findings.push({
      check: 'data',
      claimIds: [claim.id],
      verdict: 'contradicted',
      severity: 'major',
      title: `Reported ${first.reported} differs from the value recomputed from the submitted data (${fmtLike(first.value, first.reported)})`,
      detail: contradicted.map((n) => `The paper reports ${n.reported}; recomputing ${n.label || 'the same quantity'}${where} gives ${fmtLike(n.value, n.reported)}.${n.note ? ` ${n.note}` : ''}`).join('\n'),
      sources: [...inputs, ...contradicted.flatMap(outputSource), ...scriptSource],
    })
  }
  // Cifra de apoyo distinta: es un problema documentado del artículo, no una contradicción de la afirmación.
  for (const n of supportingContradicted) {
    findings.push({
      check: 'data',
      claimIds: [claim.id],
      verdict: 'cannot_assess',
      severity: 'minor',
      title: `Supporting value ${n.reported}${at(n)} differs from the value recomputed from the submitted data (${fmtLike(n.value, n.reported)})`,
      detail: `The paper reports ${n.reported}${at(n)}; recomputing ${n.label || 'the same quantity'}${where} gives ${fmtLike(n.value, n.reported)}.${n.note ? ` ${n.note}` : ''}`,
      sources: [...inputs, ...outputSource(n), ...scriptSource],
    })
  }
  const claimMatched = matched.filter((n) => !n.where)
  if (matched.length > 0) {
    const text = matched.map((n) => `${n.reported}${at(n)} ${n.status === 'approximate' ? 'approximately ' : ''}reproduced: ${n.label || 'recomputed value'} = ${fmtLike(n.value, n.reported)}`).join('; ')
    findings.push({
      check: 'data',
      claimIds: [claim.id],
      // Reproducir solo cifras de apoyo no establece la afirmación (p. ej. el tamaño de un módulo frente a "un papel clave").
      verdict: transcription || claimMatched.length === 0 ? 'cannot_assess' : 'verified',
      severity: 'info',
      title: transcription
        ? 'Consistent with the transcribed table, which is not independent evidence'
        : claimMatched.length === 0
          ? 'Supporting numbers recomputed from the submitted data'
          : 'Numbers recomputed from the submitted data',
      detail: `${text}${where}.`,
      sources: [...inputs, ...matched.flatMap(outputSource), ...scriptSource],
    })
  }
  for (const n of notComputable) {
    findings.push({
      check: 'data',
      claimIds: [claim.id],
      verdict: 'cannot_assess',
      severity: 'info',
      title: `Value ${n.reported} not computable from the submitted data`,
      detail: n.note || 'The submitted data do not contain what is needed to recompute it.',
      sources: inputs.length > 0 ? inputs : [{ type: 'file', path: REANALYSIS_DIR }],
    })
  }
  if (unresolved.length > 0) {
    findings.push({
      check: 'data',
      claimIds: [claim.id],
      verdict: 'cannot_assess',
      severity: 'minor',
      title: `Value${unresolved.length === 1 ? '' : 's'} ${unresolved.map((n) => n.reported).join(', ')} not reproduced from the submitted data`,
      detail: unresolved
        .map((n) =>
          (n.value === undefined
            ? `${n.reported}${at(n)}: could not be recomputed. ${n.note ?? ''}`
            : `${n.reported}${at(n)}: recomputation gives ${fmtLike(n.value, n.reported)}${n.label ? ` (${n.label})` : ''}. ${n.note ?? ''}`
          ).trim(),
        )
        .join('\n'),
      sources: [...inputs, ...unresolved.flatMap(outputSource), ...scriptSource],
    })
  }
  return findings
}
