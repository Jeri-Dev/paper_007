// Estructura mínima del artículo para las afirmaciones principales: las unidades del registro de
// evidencias (frases, pies de tabla/figura con su sección, página y línea) agrupadas en párrafos.
// Se reutiliza `documentUnits` (src/services/evidence/layout.ts) para no duplicar la detección de
// secciones, cabeceras/pies repetidos y bibliografía.

import { isMarkdownPath } from '../../lib/markdown-paper.js'
import type { PdfDocument } from '../../lib/pdf.js'
import { documentUnits, oneLine, type Unit } from '../evidence/layout.js'

export type PaperPart =
  | 'front'
  | 'abstract'
  | 'introduction'
  | 'methods'
  | 'results'
  | 'discussion'
  | 'conclusion'
  | 'limitations'
  | 'references'
  | 'appendix'
  | 'other'

export type Paragraph = {
  part: PaperPart
  /** Sección completa ("Results: Genotype Score and Risk of Diabetes"). */
  section: string | null
  page: number
  lineIndex: number
  kind: 'text' | 'caption'
  /** Frases literales (una sola línea, con la división por guion de fin de línea unida). */
  sentences: string[]
}

export type PaperStructure = {
  markdown: boolean
  units: Unit[]
  paragraphs: Paragraph[]
}

const PARTS: Record<string, PaperPart> = {
  Abstract: 'abstract',
  Introduction: 'introduction',
  Methods: 'methods',
  Results: 'results',
  Discussion: 'discussion',
  Conclusion: 'conclusion',
  Limitations: 'limitations',
  References: 'references',
  Acknowledgments: 'references',
  Appendix: 'appendix',
}

/** Parte del artículo a partir del nombre de sección de `documentUnits` ("Results: …" → results). */
export function partOf(section: string | null): PaperPart {
  if (!section) return 'front'
  const top = section.split(':')[0]!.trim()
  return PARTS[top] ?? 'other'
}

/** Frases que no son contenido científico: financiación, conflictos de interés, correspondencia... */
const BOILERPLATE =
  /^(?:supported by|funded by|funding|this (?:work|study|research) was (?:supported|funded)|dr\.? [\p{L}-]+ reports?|no (?:other )?potential conflicts?|conflicts? of interest|disclosure forms|we thank|we are grateful|acknowledg|address reprint|correspondence|copyright|©|received\b|accepted\b|published\b)/iu

export function isBoilerplate(sentence: string): boolean {
  const s = sentence.trim()
  return BOILERPLATE.test(s) || /\S+@\S+\.\S+/.test(s) || /\bdoi:\s*10\./i.test(s) || /^(?:n engl j med|jama|lancet)\b.*\d{4}/i.test(s)
}

export function isMarkdownDocument(pdf: PdfDocument, paperFile: string): boolean {
  return isMarkdownPath(paperFile) || (pdf.pages.length > 0 && pdf.pages.every((p) => typeof p.startLine === 'number'))
}

export function readStructure(pdf: PdfDocument, paperFile: string): PaperStructure {
  const markdown = isMarkdownDocument(pdf, paperFile)
  let units: Unit[] = []
  try {
    units = documentUnits({ pages: pdf.pages, tables: pdf.tables, markdown, bibliography: true })
  } catch (error) {
    // Sin estructura se sigue con el texto plano (la validación de citas usa siempre el texto completo).
    console.warn(`[main-claims] no se pudo analizar la estructura: ${error instanceof Error ? error.message : String(error)}`)
  }
  return { markdown, units, paragraphs: groupParagraphs(units) }
}

const CAPTION_START = /^(?:(?:supplementary|supplemental|extended data)\s+)?(?:table|tabla|figure|figura|fig\.?)\s*[A-Z]?\d+[a-z]?\b/i

/**
 * Agrupa las frases consecutivas en párrafos: `documentUnits` da a cada frase el párrafo entero como
 * contexto (o una ventana si es muy largo), así que una frase empieza párrafo cuando su contexto empieza por ella.
 */
function groupParagraphs(units: Unit[]): Paragraph[] {
  const paragraphs: Paragraph[] = []
  let current: Paragraph | null = null
  let currentContext = ''
  for (const u of units) {
    if (u.role === 'table-row' || u.role === 'table-cell' || u.role === 'figure-text' || u.role === 'footnote') continue
    const text = oneLine(u.text)
    if (!text) continue
    const kind: Paragraph['kind'] = u.role === 'sentence' ? 'text' : 'caption'
    const context = oneLine(u.context)
    const startsContext = context.startsWith(text.slice(0, Math.min(30, text.length)))
    const sameParagraph =
      current !== null &&
      current.kind === kind &&
      current.section === u.section &&
      (kind === 'caption' ? !CAPTION_START.test(text) : context === currentContext || (!startsContext && context.startsWith('…')))
    if (!sameParagraph) {
      current = { part: partOf(u.section), section: u.section, page: u.page, lineIndex: u.lineIndex, kind, sentences: [] }
      paragraphs.push(current)
    }
    current!.sentences.push(text)
    currentContext = context
  }
  return paragraphs
}
