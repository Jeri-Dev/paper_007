// Alternativa determinista si el modelo falla: frases de resultados y conclusiones del resumen
// (las que tienen números o verbos de hallazgo), y un resumen hecho con el propio abstract.
// Orden: primero las conclusiones, después los resultados en el orden del artículo.

import type { Claim } from '../claims.js'
import { isBoilerplate, type Paragraph, type PaperStructure } from './sections.js'
import { countWords, limitWords, SUMMARY_MAX_WORDS } from './summary.js'

export type FallbackCandidate = { statement: string; quote: string; type: Claim['type']; section: string | null }

type Category = 'background' | 'objective' | 'methods' | 'results' | 'conclusion' | null

const LABEL =
  /^(background|context|importance|antecedentes|introducci[oó]n|objectives?|aims?|purpose|objetivos?|prop[oó]sito|methods?|design|setting|participants|measurements|m[eé]todos?|dise[ñn]o|results?|findings|resultados|conclusions?|interpretation|relevance|conclusi[oó]n(?:es)?)\s*:\s*/i

const SPLIT_LABEL =
  /(?<=[.!?])\s+(?=(?:Background|Objectives?|Aims?|Methods?|Design|Results?|Findings|Conclusions?|Interpretation|Antecedentes|Objetivos?|M[eé]todos?|Resultados|Conclusi[oó]n(?:es)?)\s*:)/

const FINDING =
  /\b(?:we (?:found|show(?:ed)?|observed|demonstrat\w*|conclude\w*|identif\w*|report)|(?:results?|findings|data) (?:show|indicate|suggest|demonstrate|reveal)\w*|in conclusion|significant\w*|associated with|predict\w*|improv\w*|increas\w*|decreas\w*|reduc\w*|higher|lower|outperform\w*|encontramos|mostramos|concluimos|observamos|se asoci\w*|significativ\w*|mayor|menor|aument\w*|disminu\w*|mejor\w*)\b/i

const METHODS =
  /\b(?:we (?:used|conducted|genotyped|created|recruited|enrolled|analy[sz]ed|performed|collected|designed|tested the hypothesis)|were (?:recruited|enrolled|genotyped|randomi[sz]ed|collected)|data were|se (?:analizaron|describieron|plante[oó]|utiliz[oó]|recogieron|reclutaron))\b/i

const COMPARISON = /\b(?:vs\.?|versus|compared|than|higher|lower|more|less|mayor|menor|frente a|en comparación|entre quienes)\b/i

function categoryOf(label: string): Category {
  const l = label.toLowerCase()
  if (/^(?:results?|findings|resultados)/.test(l)) return 'results'
  if (/^(?:conclusi|interpretation|relevance)/.test(l)) return 'conclusion'
  if (/^(?:methods?|design|setting|participants|measurements|m[eé]todo|dise)/.test(l)) return 'methods'
  if (/^(?:objectiv|aims?|purpose|objetivo|prop[oó]sito)/.test(l)) return 'objective'
  return 'background'
}

type Sentence = { text: string; quote: string; category: Category; section: string | null }

/** Frases del resumen con su categoría (subsección "Abstract: Results" o etiqueta en línea "Resultados:"). */
function abstractSentences(paragraphs: Paragraph[]): Sentence[] {
  const out: Sentence[] = []
  for (const p of paragraphs) {
    const sub = p.section?.includes(':') ? p.section.split(':').slice(1).join(':').trim() : null
    let category: Category = sub ? categoryOf(sub) : null
    for (const raw of p.sentences.flatMap((s) => s.split(SPLIT_LABEL))) {
      const text = raw.trim()
      const label = text.match(LABEL)
      if (label) category = categoryOf(label[1]!)
      const quote = label ? text.slice(label[0].length).trim() : text
      if (quote) out.push({ text, quote, category, section: p.section })
    }
  }
  return out
}

/** Estadísticos que delatan un resultado (p, IC, odds ratio, correlación...). */
const STATISTIC =
  /(?:\bp\s*[<=>≤≥]|\b95\s*%|confidence interval|intervalo de confianza|\bci\b|\bic\b|odds ratio|hazard ratio|relative risk|riesgo relativo|correlat\w*|correlaci[oó]n|\bstatistic\b|\br\s*=)/i

function isFinding(s: string): boolean {
  return /\d/.test(s.replace(/\b(?:19|20)\d{2}\b/g, '')) || FINDING.test(s)
}

/** Hallazgo "fuerte": verbo de hallazgo, comparación o estadístico (no solo un recuento). */
function isStrongFinding(s: string): boolean {
  return FINDING.test(s) || COMPARISON.test(s) || STATISTIC.test(s)
}

/** Primero los hallazgos fuertes; cada grupo en el orden del artículo. */
function strongFirst(list: Sentence[]): Sentence[] {
  return [...list.filter((s) => isStrongFinding(s.quote)), ...list.filter((s) => !isStrongFinding(s.quote))]
}

function candidate(s: Sentence, category: Category): FallbackCandidate {
  const type: Claim['type'] = category === 'conclusion' ? 'conclusion' : COMPARISON.test(s.quote) ? 'comparison' : 'result'
  // El enunciado empieza en mayúscula aunque la cita no ("Resultados: la proporción..." → "La proporción...").
  const statement = s.quote.charAt(0).toUpperCase() + s.quote.slice(1)
  return { statement, quote: s.quote, type, section: s.section }
}

/** Candidatas (más que `max`: después se validan, se quitan duplicados y se recorta a `max`). */
export function fallbackCandidates(structure: PaperStructure, max: number): FallbackCandidate[] {
  const abstract = structure.paragraphs.filter((p) => p.part === 'abstract' && p.kind === 'text')
  const sentences = abstractSentences(abstract).filter((s) => s.quote.length >= 40 && !isBoilerplate(s.quote))
  const conclusions = sentences.filter((s) => s.category === 'conclusion')
  const results = strongFirst(sentences.filter((s) => s.category === 'results' && isFinding(s.quote)))
  const plain = strongFirst(sentences.filter((s) => s.category === null && isFinding(s.quote) && !METHODS.test(s.quote)))
  let picked = [...conclusions.map((s) => candidate(s, 'conclusion')), ...results.map((s) => candidate(s, 'results')), ...plain.map((s) => candidate(s, null))]

  if (picked.length === 0) {
    // Sin resumen utilizable: conclusiones, el primer párrafo de la discusión y los resultados.
    const of = (part: Paragraph['part']) => structure.paragraphs.filter((p) => p.part === part && p.kind === 'text')
    const toSentences = (ps: Paragraph[]) => ps.flatMap((p) => p.sentences.map((t) => ({ text: t, quote: t, category: null, section: p.section }) as Sentence))
    const conclusion = toSentences(of('conclusion')).filter((s) => s.quote.length >= 40 && !isBoilerplate(s.quote))
    const discussion = toSentences(of('discussion').slice(0, 1)).filter((s) => FINDING.test(s.quote))
    const resultSentences = strongFirst(toSentences(of('results')).filter((s) => isFinding(s.quote) && !METHODS.test(s.quote)))
    picked = [
      ...conclusion.map((s) => candidate(s, 'conclusion')),
      ...discussion.map((s) => candidate(s, 'conclusion')),
      ...resultSentences.map((s) => candidate(s, 'results')),
    ]
  }
  return picked.slice(0, max * 2)
}

/**
 * Resumen sin modelo (≤ 150 palabras): pregunta, diseño, resultados y conclusión del abstract. Con un
 * abstract estructurado: el objetivo (o la última frase de antecedentes), la primera frase de métodos y
 * las conclusiones, y se rellena con resultados mientras quepan. Sin estructura: la primera frase, la
 * última y las demás mientras quepan. Sin abstract: el título y las conclusiones.
 */
export function fallbackSummary(structure: PaperStructure, title: string | null, claims: { statement: string }[]): string {
  const abstract = structure.paragraphs.filter((p) => p.part === 'abstract' && p.kind === 'text')
  const sentences = abstractSentences(abstract).filter((s) => !isBoilerplate(s.text))
  if (sentences.length === 0) {
    const conclusion = structure.paragraphs.filter((p) => p.part === 'conclusion' && p.kind === 'text').flatMap((p) => p.sentences)
    let text = conclusion.join(' ') || claims.map((c) => c.statement).join(' ')
    if (text && title) text = `${title}. ${text}`
    return limitWords(text, SUMMARY_MAX_WORDS)
  }

  const chosen = new Set<Sentence>()
  let words = 0
  const tryAdd = (s: Sentence | undefined) => {
    if (!s || chosen.has(s)) return
    const n = countWords(s.text)
    if (words + n > SUMMARY_MAX_WORDS) return
    chosen.add(s)
    words += n
  }
  if (sentences.some((s) => s.category !== null)) {
    tryAdd(sentences.find((s) => s.category === 'objective') ?? sentences.filter((s) => s.category === 'background').at(-1))
    tryAdd(sentences.find((s) => s.category === 'methods'))
    for (const s of sentences.filter((x) => x.category === 'conclusion')) tryAdd(s)
    for (const s of strongFirst(sentences.filter((x) => x.category === 'results'))) tryAdd(s)
  } else {
    tryAdd(sentences[0])
    tryAdd(sentences.at(-1))
    for (const s of sentences) tryAdd(s)
  }
  if (chosen.size === 0) return limitWords(sentences.map((s) => s.text).join(' '), SUMMARY_MAX_WORDS)
  // En el orden del artículo.
  return sentences
    .filter((s) => chosen.has(s))
    .map((s) => s.text)
    .join(' ')
}
