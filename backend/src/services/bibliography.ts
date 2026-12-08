import * as z from 'zod'
import {
  countAuthorsBefore,
  expandNumericCitation,
  extractIdentifiers,
  findNarrativeCitations,
  firstAuthorFromRaw,
  normalizeName,
  parseAuthorYearCitation,
  stripLabel,
  surnameOf,
  type BibliographyLayout,
} from '../lib/bibliography.js'
import { completeJson } from '../lib/llm.js'
import { normalizeForMatch, type References } from '../lib/references.js'
import { BIBLIOGRAPHY_SYSTEM_PROMPT, buildBibliographyUserPrompt } from '../prompts/bibliography.js'

export type BibliographyEntry = {
  id: string
  /** Cómo lo cita el artículo: "[12]" (numérico) o "Vaswani et al., 2017" (autor-año). */
  key: string
  number: number | null
  page: number
  raw: string
  authors: string[]
  title: string | null
  year: number | null
  venue: string | null
  doi: string | null
  url: string | null
  arxivId: string | null
  /** IDs de las afirmaciones que lo citan. */
  citedBy: string[]
}

/** Entradas por llamada al modelo: lotes pequeños para que el modelo local no se pierda. */
const BATCH_SIZE = 8
const MAX_AUTHORS = 30
/** Las entradas larguísimas se recortan en el prompt (la validación usa siempre el texto completo). */
const MAX_ENTRY_PROMPT_CHARS = 700
const MAX_ATTEMPTS = 2
/** Tras estos lotes fallidos seguidos se deja de llamar al modelo (probablemente no está disponible). */
const MAX_CONSECUTIVE_FAILURES = 2

const llmEntrySchema = z.object({
  index: z.number().int(),
  authors: z.array(z.string()).max(MAX_AUTHORS),
  title: z.string().nullable(),
  venue: z.string().nullable(),
})

const llmResponseSchema = z.object({ entries: z.array(llmEntrySchema).max(BATCH_SIZE) })

const { $schema: _ignored, ...responseJsonSchema } = z.toJSONSchema(llmResponseSchema)

type LlmEntry = z.infer<typeof llmEntrySchema>

export type ParseBibliographyParams = {
  paperId: string
  layout: BibliographyLayout
  signal?: AbortSignal
}

/**
 * Convierte las entradas separadas de la bibliografía en registros estructurados.
 * Los identificadores salen de expresiones regulares; autores, título y revista del modelo,
 * validados contra el texto de la entrada (lo que no aparece en ella se descarta).
 */
export async function parseBibliography({ paperId, layout, signal }: ParseBibliographyParams) {
  const warnings: string[] = []
  const style = layout.style
  const base = layout.entries.map((e) => ({ ...e, ids: extractIdentifiers(e.raw, style) }))
  const enriched = new Map<number, LlmEntry>()

  const batches = Math.ceil(base.length / BATCH_SIZE)
  let consecutiveFailures = 0
  for (let b = 0; b < batches; b++) {
    signal?.throwIfAborted()
    const from = b * BATCH_SIZE
    const batch = base.slice(from, from + BATCH_SIZE)
    const label = `entries ${from + 1}-${from + batch.length}`

    if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      warnings.push(`Bibliography: ${label} without authors/title/venue (the model failed on the previous batches)`)
      continue
    }

    const started = Date.now()
    console.log(`[${paperId}] bibliografía: lote ${b + 1}/${batches} (entradas ${from + 1}-${from + batch.length})...`)
    try {
      const items = await requestBatch(batch.map((e) => stripLabel(e.raw).slice(0, MAX_ENTRY_PROMPT_CHARS)), signal)
      for (const [k, item] of assignItems(items, batch.map((e) => e.raw))) enriched.set(from + k, item)
      consecutiveFailures = 0
      console.log(`[${paperId}] bibliografía: lote ${b + 1}/${batches} listo (${((Date.now() - started) / 1000).toFixed(1)}s)`)
    } catch (error) {
      if (signal?.aborted) throw error
      consecutiveFailures++
      const reason = error instanceof Error ? error.message : String(error)
      warnings.push(`Bibliography: ${label} without authors/title/venue (${reason})`)
    }
  }

  const entries: BibliographyEntry[] = base.map((e, i) => {
    const llm = enriched.get(i)
    const authors = validateAuthors(llm?.authors ?? [], e.raw)
    const entry: BibliographyEntry = {
      id: `${paperId}-R${String(i + 1).padStart(3, '0')}`,
      key: '',
      number: e.number,
      page: e.page,
      raw: e.raw,
      authors,
      title: validateText(llm?.title, e.raw),
      year: e.ids.year,
      venue: validateText(llm?.venue, e.raw),
      doi: e.ids.doi,
      url: e.ids.url,
      arxivId: e.ids.arxivId,
      citedBy: [],
    }
    entry.key = style === 'numbered' && e.number !== null ? `[${e.number}]` : authorYearKey(entry, e.ids.yearLabel)
    return entry
  })

  return { entries, warnings }
}

/** Enlaza afirmaciones con entradas de la bibliografía a partir de sus citas. */
export function createCitationLinker(entries: BibliographyEntry[]) {
  const byNumber = new Map<number, BibliographyEntry>()
  for (const e of entries) if (e.number !== null && !byNumber.has(e.number)) byNumber.set(e.number, e)

  const indexed = entries.map((entry) => {
    const firstAuthor = firstAuthorFromRaw(entry.raw)
    const surname = surnameOf(firstAuthor) ?? (entry.authors[0] ? surnameOf(entry.authors[0]) : null)
    const words = new Set([firstAuthor, entry.authors[0] ?? ''].flatMap((a) => a.split(/[\s,]+/)).map(normalizeName).filter(Boolean))
    const suffix = entry.year ? (entry.raw.match(new RegExp(String.raw`\b${entry.year}([a-z])\b`))?.[1] ?? '') : ''
    return { entry, surname: surname ? normalizeName(surname) : '', words, suffix }
  })

  /** Devuelve los IDs de las entradas citadas y añade `claimId` a su `citedBy`. */
  return function link(claimId: string, quote: string, references: References): string[] {
    const matched = new Set<BibliographyEntry>()

    for (const citation of references.citations) {
      for (const n of expandNumericCitation(citation)) {
        const entry = byNumber.get(n)
        if (entry) matched.add(entry)
      }
    }

    const authorYear = [...references.citations, ...references.other, ...findNarrativeCitations(quote)]
      .filter((c) => !c.trim().startsWith('['))
      .flatMap(parseAuthorYearCitation)
    for (const cite of authorYear) {
      const lead = normalizeName(cite.lead)
      const joined = cite.words.join('')
      for (const { entry, surname, words, suffix } of indexed) {
        if (!surname || entry.year !== cite.year) continue
        if (cite.suffix && suffix && cite.suffix !== suffix) continue
        const surnameCited = cite.words.includes(surname) || (surname.length >= 6 && joined.includes(surname))
        if (surnameCited && words.has(lead)) matched.add(entry)
      }
    }

    const ids: string[] = []
    for (const entry of matched) {
      ids.push(entry.id)
      if (!entry.citedBy.includes(claimId)) entry.citedBy.push(claimId)
    }
    return ids.sort()
  }
}

async function requestBatch(raws: string[], signal?: AbortSignal): Promise<LlmEntry[]> {
  let lastError: unknown
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    signal?.throwIfAborted()
    try {
      const raw = await completeJson({
        messages: [
          { role: 'system', content: BIBLIOGRAPHY_SYSTEM_PROMPT },
          { role: 'user', content: buildBibliographyUserPrompt(raws) },
        ],
        schema: responseJsonSchema,
        temperature: 0,
        signal,
      })
      return parseEntries(raw)
    } catch (error) {
      if (signal?.aborted) throw error
      lastError = error
    }
  }
  throw lastError
}

/** Valida cada entrada por separado para no perder el lote entero por una mal formada. */
function parseEntries(raw: string): LlmEntry[] {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new Error(`The model did not return valid JSON: ${raw.slice(0, 200)}`)
  }
  const items = (data as { entries?: unknown })?.entries
  if (!Array.isArray(items)) throw new Error('The model response has no "entries" field')
  return items.flatMap((item) => {
    const parsed = llmEntrySchema.safeParse(item)
    return parsed.success ? [parsed.data] : []
  })
}

/**
 * Asigna cada respuesta del modelo a una entrada del lote. El modelo pequeño a veces desordena
 * `index`, así que se asigna por contenido (título y autores presentes en la entrada) y el índice
 * solo se usa como desempate o si no hay coincidencias.
 */
function assignItems(items: LlmEntry[], raws: string[]): Map<number, LlmEntry> {
  const assigned = new Map<number, LlmEntry>()
  const score = (item: LlmEntry, raw: string) =>
    (validateText(item.title, raw) ? 3 : 0) + validateAuthors(item.authors, raw).length + (validateText(item.venue, raw) ? 1 : 0)

  for (const item of items) {
    let best = -1
    let bestScore = 0
    raws.forEach((raw, k) => {
      if (assigned.has(k)) return
      const s = score(item, raw) + (k === item.index - 1 ? 0.5 : 0)
      if (s > bestScore) {
        best = k
        bestScore = s
      }
    })
    if (best !== -1 && bestScore >= 1) assigned.set(best, item)
  }
  return assigned
}

/** Acepta el texto del modelo solo si aparece tal cual (normalizado) en la entrada. */
function validateText(value: string | null | undefined, raw: string): string | null {
  const text = value?.trim().replace(/^["“'‘]+|["”'’]+$/g, '').replace(/[.,;:]+$/, '').trim()
  // Al menos una palabra de 3 letras: descarta "2001", "pp. 1-9" y similares.
  if (!text || !/\p{L}{3}/u.test(text)) return null
  return normalizeForMatch(raw).includes(normalizeForMatch(text)) ? text : null
}

/** Descarta autores que no aparecen en la entrada (ni completos ni palabra a palabra). */
function validateAuthors(authors: string[], raw: string): string[] {
  const normalizedRaw = normalizeForMatch(raw)
  const rawWords = new Set(normalizedRaw.split(/[^\p{L}\p{N}'’-]+/u).filter(Boolean))
  const result: string[] = []
  for (const author of authors) {
    const name = author.replace(/\bet al\.?/i, '').trim().replace(/,$/, '')
    if (!name || result.includes(name)) continue
    const normalized = normalizeForMatch(name)
    const words = normalized.split(/[^\p{L}\p{N}'’-]+/u).filter((w) => w.length > 1)
    if (normalizedRaw.includes(normalized) || (words.length > 0 && words.every((w) => rawWords.has(w)))) result.push(name)
  }
  return result.slice(0, MAX_AUTHORS)
}

/** "Vaswani et al., 2017" / "Lee and Kim, 2019" / "Smith, 2020a". */
function authorYearKey(entry: BibliographyEntry, yearLabel: string | null): string {
  const firstAuthor = firstAuthorFromRaw(entry.raw)
  const surname = surnameOf(firstAuthor) ?? (entry.authors[0] ? surnameOf(entry.authors[0]) : null) ?? firstAuthor
  const year = yearLabel ?? 'n.d.'
  const count = entry.authors.length > 0 ? entry.authors.length : countAuthorsBefore(entry.raw, yearLabel)
  if (count >= 3) return `${surname} et al., ${year}`
  if (count === 2) {
    const second = entry.authors[1] ? surnameOf(entry.authors[1]) : null
    if (second) return `${surname} and ${second}, ${year}`
  }
  return `${surname}, ${year}`
}
