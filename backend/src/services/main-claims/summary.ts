// Límite de palabras del resumen del dossier (CONTRACT v4: ≤ 150 palabras).

export const SUMMARY_MAX_WORDS = 150

export function countWords(text: string): number {
  const t = text.trim()
  return t ? t.split(/\s+/).length : 0
}

/** Frases de un texto (corte simple tras . ! ? seguido de mayúscula, dígito o comillas). */
function sentencesOf(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(?<=[.!?])\s+(?=["“(¿¡]?[\p{Lu}\d])/u)
    .filter(Boolean)
}

/**
 * Recorta el texto a `maxWords` en un final de frase. Si ya la primera frase es más larga, corta por
 * palabras y termina con "…".
 */
export function limitWords(text: string, maxWords = SUMMARY_MAX_WORDS): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  if (countWords(clean) <= maxWords) return clean
  const kept: string[] = []
  let words = 0
  for (const s of sentencesOf(clean)) {
    const n = countWords(s)
    if (words + n > maxWords) break
    kept.push(s)
    words += n
  }
  if (kept.length > 0) return kept.join(' ')
  return `${clean.split(/\s+/).slice(0, maxWords).join(' ').replace(/[,;:]+$/, '')}…`
}
