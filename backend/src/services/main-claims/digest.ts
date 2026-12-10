// "Resumen del artículo" (digest) que se envía al modelo para identificar las afirmaciones principales.
// Con un modelo local pequeño (llama3.2:3b, ~8k tokens de contexto) se manda un extracto compacto:
// título, resumen, último párrafo de la introducción (objetivos), primeras frases de cada párrafo de
// resultados, pies de tablas y figuras, apertura de la discusión y conclusiones (~12.000 caracteres).
// Con un proveedor por API se manda el texto completo si cabe (~60.000 caracteres) o un extracto más rico.

import { isApiLlm, type LlmConfig } from '../../config.js'
import { clip } from '../evidence/layout.js'
import { isBoilerplate, type Paragraph, type PaperPart, type PaperStructure } from './sections.js'

export const OLLAMA_DIGEST_CHARS = 12_000
export const API_DIGEST_CHARS = 300_000

export type DigestMode = 'full' | 'rich' | 'lead'

export type PaperDigest = {
  text: string
  chars: number
  mode: DigestMode
  maxChars: number
  /** Partes incluidas (para los registros y los tests). */
  parts: string[]
  /** Alguna parte no cupo entera. */
  truncated: boolean
}

type Block = { key: string; heading: string; priority: number; maxChars: number; items: { text: string; subheading: string | null }[] }

/** Presupuesto por parte (en modo "lead", para ~12.000 caracteres); en "rich" se multiplica. */
const BUDGET: Record<string, number> = {
  abstract: 3_500,
  aims: 900,
  results: 3_600,
  captions: 1_300,
  discussion: 1_900,
  conclusion: 1_500,
  other: 1_500,
}

/** Orden de prioridad al repartir el espacio (menor = antes). */
const PRIORITY: Record<string, number> = { abstract: 0, conclusion: 1, discussion: 2, results: 3, aims: 4, captions: 5, other: 6 }

const MAX_ITEM_CHARS = { lead: 700, rich: 2_500 }

export function digestLimitFor(llm: LlmConfig, override?: number): number {
  if (override && override > 0) return override
  return isApiLlm(llm) ? API_DIGEST_CHARS : OLLAMA_DIGEST_CHARS
}

/**
 * Elige el digest según el proveedor: API → texto completo si cabe en `maxChars`, si no extracto rico;
 * Ollama → extracto compacto.
 */
export function buildDigestFor(structure: PaperStructure, title: string | null, llm: LlmConfig, maxChars = digestLimitFor(llm)): PaperDigest {
  if (isApiLlm(llm)) {
    const full = buildFullText(structure, title, maxChars)
    if (full) return full
    return buildPaperDigest(structure, title, { maxChars, mode: 'rich' })
  }
  return buildPaperDigest(structure, title, { maxChars, mode: 'lead' })
}

/** Todo el cuerpo del artículo (sin bibliografía ni financiación) con sus encabezados; null si no cabe. */
export function buildFullText(structure: PaperStructure, title: string | null, maxChars: number): PaperDigest | null {
  const lines: string[] = []
  if (title) lines.push(`Title: ${title}`, '')
  let section: string | null | undefined
  for (const p of structure.paragraphs) {
    if (p.part === 'references') continue
    const sentences = p.sentences.filter((s) => !isBoilerplate(s))
    if (sentences.length === 0) continue
    if (p.section !== section) {
      section = p.section
      lines.push(`## ${p.section ?? 'Front matter'}`)
    }
    lines.push(sentences.join(' '), '')
  }
  const text = lines.join('\n').trim()
  if (text.length > maxChars || structure.paragraphs.length === 0) return null
  return { text, chars: text.length, mode: 'full', maxChars, parts: ['full text'], truncated: false }
}

export function buildPaperDigest(structure: PaperStructure, title: string | null, options: { maxChars: number; mode: 'lead' | 'rich' }): PaperDigest {
  const { maxChars, mode } = options
  const scale = mode === 'rich' ? Math.max(1, maxChars / OLLAMA_DIGEST_CHARS) : maxChars / OLLAMA_DIGEST_CHARS
  const itemMax = MAX_ITEM_CHARS[mode]
  const paragraphs = structure.paragraphs.filter((p) => p.part !== 'references')
  const of = (...parts: PaperPart[]) => paragraphs.filter((p) => p.kind === 'text' && parts.includes(p.part))
  const clean = (p: Paragraph) => p.sentences.filter((s) => !isBoilerplate(s))
  const whole = (p: Paragraph, max = itemMax) => clip(clean(p).join(' '), max)
  // El resumen y las conclusiones no se recortan por párrafo (un abstract en un solo párrafo cabe entero).
  const blockMax = (key: string) => Math.max(itemMax, Math.round(BUDGET[key]! * scale))
  const lead = (p: Paragraph) => {
    const s = clean(p)
    // Si la primera frase es muy corta ("Our study has other limitations."), se añade la segunda.
    const take = s[0] && s[0].length < 60 && s[1] ? s.slice(0, 2) : s.slice(0, 1)
    return clip(take.join(' '), itemMax)
  }
  const item = (p: Paragraph, text: string) => ({ text, subheading: p.section?.includes(':') ? p.section.split(':').slice(1).join(':').trim() : null })

  const blocks: Block[] = []
  const add = (key: string, heading: string, items: Block['items']) => {
    const nonEmpty = items.filter((i) => i.text.trim())
    if (nonEmpty.length > 0) blocks.push({ key, heading, priority: PRIORITY[key]!, maxChars: Math.round(BUDGET[key]! * scale), items: nonEmpty })
  }

  // Resumen: la sección Abstract; si no se detectó, la prosa de la portada (sin autores ni afiliaciones).
  const abstract = of('abstract')
  if (abstract.length > 0) add('abstract', 'Abstract', abstract.map((p) => item(p, whole(p, blockMax('abstract')))))
  else {
    const front = of('front').filter((p) => clean(p).join(' ').split(/\s+/).length >= 25)
    add('abstract', 'Opening text (no abstract heading found)', front.slice(0, 3).map((p) => item(p, whole(p))))
  }

  const intro = of('introduction')
  const aims = intro.at(-1)
  if (aims) add('aims', 'Introduction (closing paragraph: aims)', [item(aims, whole(aims))])

  const results = of('results')
  add('results', mode === 'lead' ? 'Results (first sentences of each paragraph)' : 'Results', results.map((p) => item(p, mode === 'lead' ? lead(p) : whole(p))))

  const captions = paragraphs.filter((p) => p.kind === 'caption' && !/\(continued/i.test(p.sentences[0] ?? ''))
  const seenCaption = new Set<string>()
  add(
    'captions',
    'Table and figure captions',
    captions
      .map((p) => item(p, clip(mode === 'lead' ? p.sentences[0]! : p.sentences.join(' '), Math.min(itemMax, 300))))
      .filter((i) => {
        const key = i.text.slice(0, 12).toLowerCase()
        if (seenCaption.has(key)) return false
        seenCaption.add(key)
        return true
      }),
  )

  // Discusión: el primer párrafo (suele resumir los hallazgos) y los que empiezan "In summary/In conclusion...".
  const discussion = of('discussion')
  const summaryParagraphs = discussion.filter((p, i) => i > 0 && /^(?:in (?:summary|conclusion|sum)|overall|taken together|en (?:resumen|conclusión|conclusion|síntesis)|en definitiva)\b/i.test(p.sentences[0] ?? ''))
  const discussionItems = [discussion[0], ...summaryParagraphs].filter((p): p is Paragraph => Boolean(p))
  if (mode === 'rich') for (const p of discussion) if (!discussionItems.includes(p)) discussionItems.push(p)
  add('discussion', 'Discussion (opening and summary paragraphs)', discussionItems.sort((a, b) => a.page - b.page || a.lineIndex - b.lineIndex).map((p) => item(p, whole(p))))

  add('conclusion', 'Conclusion', of('conclusion').map((p) => item(p, whole(p, blockMax('conclusion')))))

  // Secciones sin nombre canónico ("4 Experiments", "Evaluation"): primeras frases, al final de la prioridad.
  add('other', 'Other sections (first sentences)', of('other').map((p) => item(p, mode === 'lead' ? lead(p) : whole(p))))

  // Reparto del espacio por prioridad: cada parte hasta su presupuesto y todas hasta `maxChars`.
  const header = title ? `Title: ${title}\n\n` : ''
  let remaining = maxChars - header.length
  let truncated = false
  const accepted = new Map<Block, Block['items']>()
  for (const block of [...blocks].sort((a, b) => a.priority - b.priority)) {
    let budget = Math.min(block.maxChars, remaining - block.heading.length - 5)
    const kept: Block['items'] = []
    for (const it of block.items) {
      const cost = it.text.length + 1 + (it.subheading ? it.subheading.length + 6 : 0)
      if (cost <= budget) {
        kept.push(it)
        budget -= cost
        continue
      }
      truncated = true
      // La primera frase de una parte siempre entra, aunque sea recortada.
      if (kept.length === 0 && budget > 120) {
        kept.push({ ...it, text: clip(it.text, budget - 1) })
        budget = 0
      }
    }
    if (kept.length === 0) continue
    accepted.set(block, kept)
    remaining -= kept.reduce((n, it) => n + it.text.length + 1 + (it.subheading ? it.subheading.length + 6 : 0), 0) + block.heading.length + 5
  }

  // Se presenta en el orden del artículo.
  const out: string[] = []
  const parts: string[] = []
  for (const block of blocks) {
    const kept = accepted.get(block)
    if (!kept) continue
    parts.push(block.key)
    out.push(`## ${block.heading}`)
    let sub: string | null = null
    for (const it of kept) {
      if (it.subheading && it.subheading !== sub && block.key !== 'captions') {
        sub = it.subheading
        out.push(`### ${sub}`)
      }
      out.push(it.text)
    }
    out.push('')
  }
  const text = (header + out.join('\n')).trim()
  return { text, chars: text.length, mode, maxChars, parts, truncated }
}
