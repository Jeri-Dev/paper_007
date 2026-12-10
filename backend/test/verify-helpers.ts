// Utilidades de los tests del flujo v4 de verificación (registro y modelo falsos).

import type { LlmAsker } from '../src/lib/llm-ask.js'
import { emptyReferences } from '../src/lib/references.js'
import type { EvidenceDraft } from '../src/services/evidence/ingest.js'
import type { MainClaim } from '../src/services/review-dossier/types.js'

export const PAPER = 'P001'

export function sentence(text: string, page: number, section: string | null): EvidenceDraft {
  return {
    source: { kind: 'paper', path: 'paper.pdf' },
    location: { type: 'paper', page, section, quote: text },
    type: /\d\.\d|\d{3,}/.test(text) ? 'numeric' : 'textual',
    text,
    context: text,
    section,
    role: 'sentence',
  }
}

/** Fila de tabla (y sus celdas) como las produce la ingesta. */
export function tableRow(table: string, page: number, row: string, cells: { column: string; value: string }[], section = 'Results'): EvidenceDraft[] {
  const label = row.split('›').at(-1)!.trim()
  const header = `${table}. Prediction models\nModel | ${cells.map((c) => c.column).join(' | ')}`
  const rowDraft: EvidenceDraft = {
    source: { kind: 'paper', path: 'paper.pdf' },
    location: { type: 'paper', page, section, table, row },
    type: 'tabular',
    text: `${label} ${cells.map((c) => c.value).join(' ')}`,
    context: `${header}\nRow: ${row}`,
    section,
    role: 'table-row',
  }
  const cellDrafts: EvidenceDraft[] = cells.map((c) => ({
    source: { kind: 'paper', path: 'paper.pdf' },
    location: { type: 'paper', page, section, table, row, column: c.column },
    type: 'tabular',
    text: c.value,
    context: `${table}. Prediction models\nRow: ${row}\nColumn: ${c.column}`,
    section,
    role: 'table-cell',
  }))
  return [rowDraft, ...cellDrafts]
}

export function mainClaim(n: number, statement: string, options: Partial<MainClaim> = {}): MainClaim {
  return {
    id: `${PAPER}-M${n}`,
    paperId: PAPER,
    page: 1,
    section: 'Abstract',
    location: 'p. 1, § Abstract',
    type: 'result',
    importance: 'main',
    statement,
    quote: statement,
    quoteMatch: 'exact',
    references: emptyReferences(),
    citedReferences: [],
    number: n,
    ...options,
  }
}

export type Call = { system: string; user: string }

/** Modelo falso: responde en orden con las respuestas dadas (o con una función del prompt) y registra las llamadas. */
export function fakeAsker(answers: (unknown | ((call: Call) => unknown))[]): { ask: LlmAsker; calls: Call[] } {
  const calls: Call[] = []
  const ask: LlmAsker = async ({ system, user, schema }) => {
    const call = { system, user }
    calls.push(call)
    const next = answers[calls.length - 1]
    const value = typeof next === 'function' ? (next as (c: Call) => unknown)(call) : next
    if (value === undefined || value === null) return null
    const parsed = schema.safeParse(value)
    return parsed.success ? parsed.data : null
  }
  return { ask, calls }
}

export const noProgress = () => {}

export function signal(): AbortSignal {
  return new AbortController().signal
}
