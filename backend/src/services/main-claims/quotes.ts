// Validación de las citas literales de las afirmaciones principales contra el texto COMPLETO del
// artículo (la cita puede venir de cualquier página, no solo del digest). Devuelve el fragmento tal
// como aparece en el artículo, su página, línea (Markdown) y sección.
//
// 1) Coincidencia "suelta": solo letras y dígitos (ignora espacios, puntuación, guiones de fin de línea
//    y tipografía) → el fragmento literal del artículo. `exact` si además coincide con normalizeForMatch.
// 2) Si no, la frase (o 2–3 frases consecutivas) del artículo que contiene ≥ 90 % de las palabras de la
//    cita y todos sus números → `approximate`, con la cita sustituida por esa frase literal.
// 3) Si no, la cita se rechaza (probablemente inventada).

import type { PdfDocument } from '../../lib/pdf.js'
import { normalizeForMatch } from '../../lib/references.js'
import { tokenize } from '../../lib/text-similarity.js'
import { oneLine, type Unit } from '../evidence/layout.js'

export type QuoteLocation = {
  /** Fragmento literal del artículo (una línea). */
  quote: string
  quoteMatch: 'exact' | 'approximate'
  page: number
  /** Índice (0-based) de la línea de la página donde empieza. */
  lineIndex: number
  /** Artículos en Markdown: línea (1-based) del .md. */
  line?: number
  section: string | null
  /** Texto de la página (para las referencias de la afirmación). */
  pageText: string
  /** Posición en el índice global (para detectar dos afirmaciones con el mismo fragmento). */
  start: number
  end: number
}

export type QuoteRejection = { quote: string; reason: string }

const MIN_QUOTE_CHARS = 20
const MIN_QUOTE_WORDS = 4
const FUZZY_MIN_COVERAGE = 0.9
const FUZZY_MIN_TOKENS = 6
/** Distancia máxima (en caracteres sueltos) entre los trozos de una cita con puntos suspensivos. */
const MAX_ELLIPSIS_GAP = 600

const KEEP = /[\p{L}\p{N}]/u

/** Forma suelta de un texto: minúsculas, NFKC, solo letras y dígitos. */
export function looseForm(text: string): string {
  let out = ''
  for (const ch of text) {
    for (const c of ch.normalize('NFKC').toLowerCase()) if (KEEP.test(c)) out += c
  }
  return out
}

/** Quita comillas, puntos suspensivos y etiquetas iniciales que el modelo añade a la cita. */
export function cleanQuote(quote: string): string {
  return quote
    .trim()
    .replace(/^(?:\.\.\.|…)\s*/, '')
    .replace(/\s*(?:\.\.\.|…)$/, '')
    .replace(/^["'“”‘’«»]+|["'“”‘’«»]+$/g, '')
    .trim()
}

function numbersOf(text: string): Set<string> {
  return new Set((text.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, '.')))
}

export function createQuoteLocator(pdf: PdfDocument, units: Unit[], markdown: boolean) {
  // Índice global: cada carácter conservado guarda su página y su posición en el texto de esa página.
  const chars: string[] = []
  const pageOf: number[] = []
  const offsetOf: number[] = []
  // Cabeceras y pies de página repetidos ("/ www.sciencexpress.org / 4 September 2008 / Page 3") se
  // saltan: parten las frases que cruzan de página o de columna.
  const running = runningLines(pdf)
  pdf.pages.forEach((p, pi) => {
    const skip = running.get(pi) ?? []
    let i = 0
    for (const ch of p.text) {
      const inRunning = skip.some(([a, b]) => i >= a && i < b)
      if (!inRunning) {
        for (const c of ch.normalize('NFKC').toLowerCase()) {
          if (!KEEP.test(c)) continue
          chars.push(c)
          pageOf.push(pi)
          offsetOf.push(i)
        }
      }
      i += ch.length
    }
  })
  const loose = chars.join('')
  const normalizedFull = pdf.pages.map((p) => normalizeForMatch(p.text)).join(' ')
  // Guion real a final de línea ("sex-\nadjusted"): normalizeForMatch lo quita; aquí se conserva.
  const normalizedHyphens = pdf.pages.map((p) => normalizeForMatch(p.text.replace(/-\n/g, '-'))).join(' ')
  const isExact = (quote: string) => {
    const q = normalizeForMatch(quote)
    return normalizedFull.includes(q) || normalizedHyphens.includes(q)
  }

  const sortedUnits = units
    .filter((u) => u.role !== 'table-cell')
    .map((u) => ({ u, pi: pdf.pages.findIndex((p) => p.page === u.page) }))
    .filter((x) => x.pi >= 0)
    .sort((a, b) => a.pi - b.pi || a.u.lineIndex - b.u.lineIndex)

  const sectionAt = (pi: number, lineIndex: number): string | null => {
    let found: Unit | null = null
    for (const { u, pi: upi } of sortedUnits) {
      if (upi > pi || (upi === pi && u.lineIndex > lineIndex)) break
      found = u
    }
    if (found) return found.section
    return sortedUnits.find((x) => x.pi === pi)?.u.section ?? null
  }

  /** Fragmento literal entre dos posiciones del índice suelto (puede abarcar páginas). */
  const spanText = (from: number, to: number, original: string): { text: string; pi: number; offset: number } => {
    const startPi = pageOf[from]!
    let startOffset = offsetOf[from]!
    const endPi = pageOf[to]!
    let endOffset = offsetOf[to]! + 1
    const startText = pdf.pages[startPi]!.text
    const endText = pdf.pages[endPi]!.text
    // Se extiende a la puntuación que el modelo también copió ("(P = 0.01).", "65.0%").
    const wantsOpen = /^[("“'[¿¡]/.test(original)
    while (wantsOpen && startOffset > 0 && /[("“'[¿¡]/.test(startText[startOffset - 1]!)) startOffset--
    while (endOffset < endText.length && /[)\]%”"’']/.test(endText[endOffset]!)) endOffset++
    if (/[.!?;:]$/.test(original) && /[.!?;:]/.test(endText[endOffset] ?? '')) endOffset++
    let text: string
    if (startPi === endPi) text = startText.slice(startOffset, endOffset)
    else {
      const pieces = [startText.slice(startOffset)]
      for (let k = startPi + 1; k < endPi; k++) pieces.push(pdf.pages[k]!.text)
      pieces.push(endText.slice(0, endOffset))
      text = pieces.join('\n')
    }
    // Guion a final de línea: se conserva si el modelo escribió la palabra con guion ("sex-adjusted").
    const originalNorm = normalizeForMatch(original)
    text = text.replace(/(\p{L}+)-\n(\p{L}+)/gu, (m, a: string, b: string) => (originalNorm.includes(`${a}-${b}`.toLowerCase()) ? `${a}-${b}` : m))
    return { text: oneLine(text), pi: startPi, offset: startOffset }
  }

  const build = (from: number, to: number, original: string, quoteMatch: QuoteLocation['quoteMatch']): QuoteLocation => {
    const span = spanText(from, to, original)
    const page = pdf.pages[span.pi]!
    const lineIndex = page.text.slice(0, span.offset).split('\n').length - 1
    const exact = quoteMatch === 'exact' && isExact(original)
    return {
      quote: span.text,
      quoteMatch: exact ? 'exact' : 'approximate',
      page: page.page,
      lineIndex,
      ...(markdown && typeof page.startLine === 'number' ? { line: page.startLine + lineIndex } : {}),
      section: sectionAt(span.pi, lineIndex),
      pageText: page.text,
      start: from,
      end: to,
    }
  }

  /** Todas las apariciones de la forma suelta (el resumen y los resultados pueden repetir una frase). */
  const occurrences = (q: string): number[] => {
    const found: number[] = []
    for (let at = loose.indexOf(q); at !== -1 && found.length < 10; at = loose.indexOf(q, at + 1)) found.push(at)
    return found
  }

  // Ventanas de 1–3 frases consecutivas para la coincidencia aproximada.
  const sentenceUnits = sortedUnits.filter((x) => x.u.role === 'sentence' || x.u.role === 'figure-caption' || x.u.role === 'table-caption' || x.u.role === 'footnote')
  const windows: { text: string; tokens: Set<string>; numbers: Set<string> }[] = []
  for (let i = 0; i < sentenceUnits.length; i++) {
    let text = ''
    for (let k = i; k < Math.min(i + 3, sentenceUnits.length); k++) {
      text = text ? `${text} ${oneLine(sentenceUnits[k]!.u.text)}` : oneLine(sentenceUnits[k]!.u.text)
      windows.push({ text, tokens: new Set(tokenize(text)), numbers: numbersOf(text) })
    }
  }

  /** Trozos de una cita con "…": cada uno después del anterior y a menos de MAX_ELLIPSIS_GAP caracteres. */
  const locatePieces = (pieces: string[]): { from: number; to: number } | null => {
    const forms = pieces.map(looseForm)
    for (const first of occurrences(forms[0]!)) {
      let end = first + forms[0]!.length - 1
      let ok = true
      for (const form of forms.slice(1)) {
        const at = loose.indexOf(form, end + 1)
        if (at === -1 || at - end > MAX_ELLIPSIS_GAP) {
          ok = false
          break
        }
        end = at + form.length - 1
      }
      if (ok) return { from: first, to: end }
    }
    return null
  }

  function locate(rawQuote: string, sectionHint?: string | null): QuoteLocation | QuoteRejection {
    const quote = cleanQuote(rawQuote)
    if (quote.length < MIN_QUOTE_CHARS || quote.split(/\s+/).length < MIN_QUOTE_WORDS) return { quote: rawQuote, reason: 'quote too short' }

    // 1) Literal (salvo espacios, puntuación y tipografía).
    const pieces = quote.split(/\s*(?:\.\.\.|…)\s*/).filter((p) => looseForm(p).length >= 8)
    if (pieces.length <= 1) {
      const q = looseForm(quote)
      const hits = occurrences(q)
      if (hits.length > 0) return pickOccurrence(hits.map((at) => build(at, at + q.length - 1, quote, 'exact')), sectionHint)
    } else {
      // Con puntos suspensivos internos: los trozos en orden y cercanos → todo el tramo del artículo.
      const spanned = locatePieces(pieces)
      if (spanned) return build(spanned.from, spanned.to, pieces.at(-1)!, 'approximate')
      const longest = [...pieces].sort((a, b) => b.length - a.length)[0]!
      const q = looseForm(longest)
      const at = longest.length >= MIN_QUOTE_CHARS ? loose.indexOf(q) : -1
      if (at !== -1) return build(at, at + q.length - 1, longest, 'approximate')
    }

    // 2) Aproximada: la ventana de frases que contiene casi todas las palabras y todos los números.
    const qTokens = new Set(tokenize(quote))
    if (qTokens.size < FUZZY_MIN_TOKENS) return { quote: rawQuote, reason: 'quote not found in the paper text' }
    const qNumbers = numbersOf(quote)
    let best: { text: string; coverage: number; size: number } | null = null
    for (const w of windows) {
      if (w.tokens.size > 2.5 * qTokens.size + 8) continue
      if ([...qNumbers].some((n) => !w.numbers.has(n))) continue
      let hits = 0
      for (const t of qTokens) if (w.tokens.has(t)) hits++
      const coverage = hits / qTokens.size
      if (coverage < FUZZY_MIN_COVERAGE) continue
      if (!best || coverage > best.coverage || (coverage === best.coverage && w.tokens.size < best.size)) best = { text: w.text, coverage, size: w.tokens.size }
    }
    if (best) {
      const q = looseForm(best.text)
      const at = loose.indexOf(q)
      if (at !== -1) return build(at, at + q.length - 1, best.text, 'approximate')
    }
    return { quote: rawQuote, reason: 'quote not found in the paper text' }
  }

  return { locate, fullText: normalizedFull }
}

/**
 * Líneas que se repiten (con los números cambiados) en al menos la mitad de las páginas y en 3 o más:
 * cabeceras y pies de página. Devuelve, por página, los tramos [inicio, fin) de esas líneas.
 */
export function runningLines(pdf: PdfDocument): Map<number, [number, number][]> {
  const out = new Map<number, [number, number][]>()
  if (pdf.pages.length < 3) return out
  const keyOf = (line: string) => line.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()
  const pagesWith = new Map<string, Set<number>>()
  pdf.pages.forEach((p, pi) => {
    for (const line of p.text.split('\n')) {
      const key = keyOf(line)
      if (key.length < 5 || key.length > 150) continue
      ;(pagesWith.get(key) ?? pagesWith.set(key, new Set()).get(key)!).add(pi)
    }
  })
  const minPages = Math.max(3, Math.ceil(pdf.pages.length / 2))
  const repeated = new Set([...pagesWith].filter(([, pages]) => pages.size >= minPages).map(([key]) => key))
  if (repeated.size === 0) return out
  pdf.pages.forEach((p, pi) => {
    const ranges: [number, number][] = []
    let start = 0
    for (const line of p.text.split('\n')) {
      if (repeated.has(keyOf(line))) ranges.push([start, start + line.length])
      start += line.length + 1
    }
    if (ranges.length > 0) out.set(pi, ranges)
  })
  return out
}

export function isRejection(value: QuoteLocation | QuoteRejection): value is QuoteRejection {
  return 'reason' in value
}

/** Entre varias apariciones, la de la sección que indicó el modelo; si no, la primera. */
function pickOccurrence(candidates: QuoteLocation[], hint?: string | null): QuoteLocation {
  const top = (s: string) => s.split(':')[0]!.trim().toLowerCase()
  const h = hint ? top(hint) : ''
  if (h && candidates.length > 1) {
    // Solo la sección principal: "Results" no debe elegir "Abstract: Results".
    const match = candidates.find((c) => {
      const s = top(c.section ?? '')
      return s && (s.startsWith(h) || h.startsWith(s))
    })
    if (match) return match
  }
  return candidates[0]!
}
