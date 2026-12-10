// Duplicados entre afirmaciones principales: el resumen y las conclusiones suelen repetir el mismo
// hallazgo con otras palabras. Se queda una sola (la más específica: la que tiene más números) en la
// posición de la primera.

import { intersectionSize, jaccard, termSet } from '../../lib/text-similarity.js'

export type DedupeItem = { statement: string; quote: string; start: number; end: number }

const SIMILARITY = 0.55
const CONTAINMENT = 0.85
const MIN_TERMS_FOR_CONTAINMENT = 6
const SHARED_NUMBERS_SIMILARITY = 0.2

export function numbersIn(text: string): Set<string> {
  // Sin años sueltos ni etiquetas de tabla/figura, que no distinguen hallazgos.
  const cleaned = text
    .replace(/\b(?:table|figure|fig\.?|tabla|figura)\s*[A-Z]?\d+[a-z]?\b/gi, ' ')
    // Citas numéricas "[1]", "[2, 3]", "[4–6]": no son resultados.
    .replace(/\[\d+(?:\s*[-–,]\s*\d+)*\]/g, ' ')
  return new Set((cleaned.match(/\d+(?:[.,]\d+)*/g) ?? []).map((n) => n.replace(/,/g, '.')).filter((n) => !/^(?:19|20)\d{2}$/.test(n)))
}

/** Palabras vacías en español (las de text-similarity son inglesas). */
const SPANISH_STOPWORDS = new Set(
  'los las del una uno unos unas que con para por como fue fueron era son ser est esta este estos estas entre sobre sin mas pero sus nos les ese esa eso ello cual cuando donde muy tambien'.split(' '),
)

function terms(text: string): Set<string> {
  return new Set([...termSet(text)].filter((t) => !SPANISH_STOPWORDS.has(t)))
}

function containment(a: Set<string>, b: Set<string>): number {
  const min = Math.min(a.size, b.size)
  if (min < MIN_TERMS_FOR_CONTAINMENT) return 0
  return intersectionSize(a, b) / min
}

/** ¿Dicen lo mismo? Mismo fragmento del artículo, o enunciados/citas muy parecidos sin números distintos. */
export function isDuplicate(a: DedupeItem, b: DedupeItem): boolean {
  if (a.start <= b.end && b.start <= a.end) return true
  const na = numbersIn(`${a.statement} ${a.quote}`)
  const nb = numbersIn(`${b.statement} ${b.quote}`)
  // Números totalmente distintos: hallazgos distintos aunque se redacten igual ("C statistic 0.534 → 0.581" frente a "0.595 → 0.615").
  if (na.size > 0 && nb.size > 0 && intersectionSize(na, nb) === 0) return false
  const sa = terms(a.statement)
  const sb = terms(b.statement)
  const qa = terms(a.quote)
  const qb = terms(b.quote)
  const sim = Math.max(jaccard(sa, sb), jaccard(qa, qb))
  if (sim >= SIMILARITY || containment(sa, sb) >= CONTAINMENT || containment(qa, qb) >= CONTAINMENT) return true
  // El mismo resultado contado dos veces (resumen y resultados): comparten al menos dos números
  // (la mitad de los de la más corta) y algo de vocabulario.
  const shared = intersectionSize(na, nb)
  return shared >= 2 && shared / Math.min(na.size, nb.size) >= 0.5 && Math.max(jaccard(sa, sb), jaccard(qa, qb)) >= SHARED_NUMBERS_SIMILARITY
}

/** Quita duplicados conservando el orden; de cada grupo queda la versión más específica en el lugar de la primera. */
export function dedupeClaims<T extends DedupeItem>(items: T[]): { kept: T[]; dropped: { item: T; duplicateOf: T }[] } {
  const kept: T[] = []
  const dropped: { item: T; duplicateOf: T }[] = []
  for (const item of items) {
    const index = kept.findIndex((k) => isDuplicate(k, item))
    if (index === -1) {
      kept.push(item)
      continue
    }
    const existing = kept[index]!
    // Mismo hallazgo: la versión con números (más concreta) sustituye a la general.
    if (numbersIn(item.quote).size > numbersIn(existing.quote).size) {
      kept[index] = item
      dropped.push({ item: existing, duplicateOf: item })
    } else dropped.push({ item, duplicateOf: existing })
  }
  return { kept, dropped }
}
