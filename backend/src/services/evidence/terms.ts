// Términos para buscar evidencias: sin acentos, sin palabras vacías (inglés y español) y reducidos a
// una raíz aproximada (singular + prefijo de 7 letras: "genotyped"/"genotypes" → "genotyp",
// "reclassified"/"reclassification" → "reclass"). Las palabras partidas por guion de fin de línea
// ("dia-\nbetes", "dia- betes") también cuentan como la palabra unida.

import { foldText, stem } from '../../lib/text-similarity.js'

const STOPWORDS = new Set(
  `a an the and or but nor of in on at to for from by with without into onto over under about as is are was were be been being
  this that these those it its we our us they their them he she his her you your i my me not no than then there here which
  who whom whose what when where why how all any both each few more most other some such only own same so too very can will
  just should would could may might must also via per using use used based between among while thus hence however therefore
  et al do does did done has have had having if upon within across after before during through toward towards up down out
  off again further once one two three new show shows shown whether because although though either neither nor
  el la los las un una unos unas y o u e ni de del al a en con sin por para sobre entre hasta desde hacia segun durante
  que quien quienes cual cuales cuyo cuya como cuando donde cuanto es son era eran fue fueron ser sido siendo esta estan estaba
  este esta estos estas ese esa esos esas aquel aquella lo le les se su sus nos nuestro nuestra mas menos muy tambien pero sino
  si no ya aun asi tras cada todo todos toda todas otro otra otros otras mismo misma ha han habia hay mediante tanto tan`.split(/\s+/),
)

/** Texto plegado con las palabras partidas por guion de fin de línea unidas. */
function prepare(text: string): string {
  return foldText(text).replace(/([a-z])-\n\s*([a-z])/g, '$1$2')
}

/** Raíz de un término (ya plegado). */
export function termRoot(token: string): string {
  const s = stem(token)
  return s.length > 7 ? s.slice(0, 7) : s
}

/**
 * Términos de contenido de `text`, con su forma original (para mostrar `sharedTerms`).
 * Los compuestos con guion aportan sus partes y la palabra unida ("self-reported" → self, reported,
 * selfreported; "dia-betes" → diabetes).
 */
export function termsWithSurface(text: string): Map<string, string> {
  const out = new Map<string, string>()
  const add = (token: string) => {
    if (token.length < 3 || STOPWORDS.has(token) || !/[a-z]/.test(token)) return
    const root = termRoot(token)
    if (!out.has(root)) out.set(root, token)
  }
  for (const m of prepare(text).matchAll(/[a-z0-9]+(?:-\s?[a-z0-9]+)*/g)) {
    const parts = m[0].split(/-\s?/)
    for (const p of parts) add(p)
    if (parts.length > 1) {
      const joined = parts.join('')
      if (joined.length <= 24) add(joined)
    }
  }
  return out
}

export function terms(text: string): Set<string> {
  return new Set(termsWithSurface(text).keys())
}

/**
 * Forma laxa para comparar fragmentos (exclusión de la propia frase, enlazar fuentes de hallazgos):
 * sin acentos, guiones entre letras eliminados, puntuación como espacio.
 */
export function looseText(text: string): string {
  return prepare(text)
    .replace(/([a-z])-\s?([a-z])/g, '$1$2')
    .replace(/[^a-z0-9.%]+/g, ' ')
    .replace(/(?<![0-9])\.|\.(?![0-9])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** ¿Se solapan dos fragmentos? Uno contiene al otro (≥ 12 caracteres) o comparten casi todas las palabras. */
export function textsOverlap(a: string, b: string): boolean {
  if (!a || !b) return false
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  if (short.length >= 12 && long.includes(short)) return true
  const ta = new Set(a.split(' '))
  const tb = new Set(b.split(' '))
  if (ta.size < 5 || tb.size < 5) return false
  let inter = 0
  for (const t of ta) if (tb.has(t)) inter++
  return inter / Math.min(ta.size, tb.size) >= 0.8
}
