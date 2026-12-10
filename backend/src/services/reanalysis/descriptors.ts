// Números de una afirmación que no son resultados: rangos de residuos ("amino acids 12-28"), posiciones,
// duraciones o diseños ("6-month follow-up", "10-fold cross-validation"), referencias a figuras o tablas.
// No se listan como "no calculables": no hay nada que recalcular.

const RANGE = /^\s*\d+\s*[-–—]\s*\d+\s*$/
const BEFORE = /\b(?:amino\s+acids?|residues?|positions?|codons?|exons?|introns?|chromosomes?|figures?|fig\.?|tables?|refs?\.?|versions?|phase|stage|grade|type|day|week|month|year|visit|wave|cohort)\s*[-–(]?\s*$/i
const AFTER = /^\s*[-–]?\s*(?:fold|month|week|day|year|hour|minute|point scale|item|amplicon|gene panel)s?\b/i
const UNIT_WORD = /^\s*[-–]?\s*(?:month|week|day|year|hour|fold)\b/i

const AT_LEAST = /\b(?:at least|no fewer than|not less than|more than|over|above|exceeding|greater than|min(?:imum)? of)\s*$/i
const AT_MOST = /\b(?:at most|no more than|not more than|less than|fewer than|under|below|up to|max(?:imum)? of)\s*$/i

/**
 * Cota que la afirmación pone a la cifra ("at least 50 examples" → '>='; "fewer than 5" → '<='), o null si es
 * un valor. Una cota se cumple con cualquier valor que la respete, no solo con el número escrito.
 */
export function boundOf(reported: string, claimText: string): '>=' | '<=' | null {
  const digits = reported.trim().match(/\d+(?:\.\d+)?/)?.[0]
  if (!digits) return null
  for (let at = claimText.indexOf(digits); at !== -1; at = claimText.indexOf(digits, at + 1)) {
    const before = claimText.slice(Math.max(0, at - 24), at)
    if (AT_LEAST.test(before) || /[>≥]\s*$/.test(before)) return '>='
    if (AT_MOST.test(before) || /[<≤]\s*$/.test(before)) return '<='
  }
  return null
}

/** ¿Es `reported` (tal como aparece en la afirmación) un descriptor y no un resultado? */
export function isDescriptorNumber(reported: string, claimText: string): boolean {
  const r = reported.trim()
  if (RANGE.test(r)) return true
  if (UNIT_WORD.test(r.replace(/^\d+(?:\.\d+)?/, ''))) return true
  const digits = r.match(/\d+(?:\.\d+)?/)?.[0]
  if (!digits) return true
  for (let at = claimText.indexOf(digits); at !== -1; at = claimText.indexOf(digits, at + 1)) {
    const before = claimText.slice(Math.max(0, at - 24), at)
    const after = claimText.slice(at + digits.length, at + digits.length + 20)
    if (BEFORE.test(before) || AFTER.test(after)) return true
  }
  return false
}
