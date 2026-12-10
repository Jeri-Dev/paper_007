// Sección "Questions for the authors" del dossier v4: 3–6 preguntas concretas a partir de las
// contradicciones, las afirmaciones sin evaluar y las lagunas. Una sola llamada al modelo con un
// prompt pequeño; si falla (o no devuelve preguntas válidas), plantillas deterministas.

import * as z from 'zod'
import { smallLlmConfig } from '../../config.js'
import { completeJson } from '../../lib/llm.js'
import type { ClaimVerification, DataCodeCheck, MainClaim, ReportingGaps } from './types.js'

export const MIN_QUESTIONS = 3
export const MAX_QUESTIONS = 6

export type QuestionsInput = {
  paperId: string
  title: string | null
  claims: MainClaim[]
  verification: ClaimVerification[]
  gaps: ReportingGaps
  dataCode: DataCodeCheck
  signal?: AbortSignal
}

export type AskQuestions = (input: QuestionsInput) => Promise<string[]>

const responseSchema = z.object({ questions: z.array(z.string().min(10)).min(MIN_QUESTIONS).max(MAX_QUESTIONS) })
const { $schema: _ignored, ...responseJsonSchema } = z.toJSONSchema(responseSchema)

const SYSTEM_PROMPT = `You are a scientific peer reviewer. Write ${MIN_QUESTIONS}-${MAX_QUESTIONS} concrete questions for the authors of a paper, based ONLY on the review results given (contradicted claims, claims that could not be assessed, documented problems and missing information).
Each question must be one sentence, refer to a specific claim number, table, figure, file or missing item, and ask for something the authors can answer or provide. Do not invent facts. Answer in English with JSON: {"questions": ["..."]}.`

const MAX_TEXT = 220

/** Prompt de usuario compacto: afirmaciones con su veredicto y lagunas. */
export function buildQuestionsPrompt(input: QuestionsInput): string {
  const lines: string[] = [`Paper ${input.paperId}${input.title ? `: ${clip(input.title, 160)}` : ''}`, '', 'Main claims and verdicts:']
  for (const v of [...input.verification].sort((a, b) => a.number - b.number)) {
    const claim = input.claims.find((c) => c.id === v.claimId)
    lines.push(`${v.number}. [${v.verdict}] ${clip(claim?.statement ?? '', MAX_TEXT)} — ${clip(v.rationale, MAX_TEXT)}${v.citations[0] ? ` (${v.citations[0].label})` : ''}`)
  }
  if (input.gaps.documentedProblems.length > 0) {
    lines.push('', 'Documented problems:')
    for (const p of input.gaps.documentedProblems.slice(0, 6)) lines.push(`- ${clip(p.text, MAX_TEXT)}`)
  }
  if (input.gaps.missingInformation.length > 0) {
    lines.push('', 'Missing information:')
    for (const m of input.gaps.missingInformation.slice(0, 6)) lines.push(`- ${clip(m.text, MAX_TEXT)}`)
  }
  return lines.join('\n')
}

export const askQuestions: AskQuestions = async (input) => {
  input.signal?.throwIfAborted()
  try {
    const raw = await completeJson({
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: buildQuestionsPrompt(input) },
      ],
      schema: responseJsonSchema,
      temperature: 0,
      ...(input.signal ? { signal: input.signal } : {}),
    }, smallLlmConfig())
    const questions = cleanQuestions(parseQuestions(raw))
    if (questions.length >= MIN_QUESTIONS) return questions.slice(0, MAX_QUESTIONS)
    console.log(`[${input.paperId}] preguntas del modelo insuficientes (${questions.length}); se usan plantillas`)
  } catch (error) {
    if (input.signal?.aborted) throw error
    console.log(`[${input.paperId}] preguntas para los autores con plantillas (el modelo falló: ${error instanceof Error ? error.message : String(error)})`)
  }
  return fallbackQuestions(input)
}

function parseQuestions(raw: string): string[] {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return []
  }
  const list = (data as { questions?: unknown })?.questions
  return Array.isArray(list) ? list.filter((q): q is string => typeof q === 'string') : []
}

/** Preguntas limpias: una línea, con signo de interrogación, sin duplicados. */
export function cleanQuestions(questions: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const q of questions) {
    let t = q.replace(/\s+/g, ' ').replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim()
    if (t.length < 10) continue
    if (!/[?]$/.test(t)) t = `${t.replace(/[.\s]+$/, '')}?`
    const key = t.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(t)
  }
  return out
}

/** Plantillas deterministas: contradicciones, afirmaciones sin evaluar, problemas, lagunas y genéricas. */
export function fallbackQuestions(input: QuestionsInput): string[] {
  const questions: string[] = []
  const byId = new Map(input.claims.map((c) => [c.id, c]))
  const sorted = [...input.verification].sort((a, b) => a.number - b.number)
  const short = (claimId: string) => clip(byId.get(claimId)?.statement ?? '', 110)

  for (const v of sorted.filter((v) => v.verdict === 'contradicted')) {
    const where = v.citations[0]?.label
    questions.push(`Claim ${v.number} ("${short(v.claimId)}") conflicts with ${where ? where : 'other evidence in the submission'}: can you reconcile the reported result with that evidence or correct it?`)
  }
  for (const p of input.gaps.documentedProblems.filter((p) => !/^Claim \d+ is contradicted/.test(p.text)).slice(0, 2)) {
    const first = p.text.split(/(?<=[.!?])\s+(?=[A-Z])/)[0] ?? p.text
    questions.push(`Can you explain or correct this problem: ${clip(first.replace(/[.\s]+$/, ''), 140)}?`)
  }
  const unassessed = sorted.filter((v) => v.verdict === 'cannot_assess')
  for (const v of unassessed.slice(0, 2)) {
    questions.push(`Which table, figure, analysis output or data file supports claim ${v.number} ("${short(v.claimId)}")?`)
  }
  if (unassessed.length > 2) {
    questions.push(`Can you point to the evidence (tables, figures, data or code) for claims ${unassessed.slice(2).map((v) => v.number).join(', ')}, which could not be assessed?`)
  }
  const { data, code } = input.dataCode.provided
  if (data.length === 0 || code.length === 0) {
    questions.push(`Can you share the ${data.length === 0 && code.length === 0 ? 'data and analysis code' : data.length === 0 ? 'data' : 'analysis code'} needed to reproduce the main results?`)
  }
  if (input.gaps.missingInformation.some((m) => /no URL, DOI or arXiv/.test(m.text))) {
    questions.push('Can you provide DOIs or URLs for the references that support the main claims?')
  }
  // Genéricas para llegar al mínimo.
  const generic = [
    'Which robustness or sensitivity analyses support the main conclusions?',
    'What are the main limitations that could affect how far the main findings generalise?',
    'Can you report effect sizes with confidence intervals for each main result?',
  ]
  for (const g of generic) {
    if (questions.length >= MIN_QUESTIONS) break
    questions.push(g)
  }
  return cleanQuestions(questions).slice(0, MAX_QUESTIONS)
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}
