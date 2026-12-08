// Extracción y comparación de números en texto (afirmaciones, salidas de R, estadísticas).
// Compartido por las verificaciones de consistencia interna y de datos.

export type ExtractedNumber = {
  /** Texto tal como aparece ("1,234.5", "23.4%", "−0.12"). */
  raw: string
  value: number
  /** Decimales escritos: define la tolerancia de redondeo. */
  decimals: number
  percent: boolean
  /** Entero entre 1900 y 2100 sin decimales: probablemente un año. */
  likelyYear: boolean
  /** Posición en el texto. */
  index: number
}

const NUMBER = /(?<![\w.,])([-−–]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:[eE]([-+]?\d+))?(\s?%|\s?percent\b)?/g

export function extractNumbers(text: string): ExtractedNumber[] {
  const result: ExtractedNumber[] = []
  for (const m of text.matchAll(NUMBER)) {
    const [raw, sign, int, frac, exp, pct] = m
    // "Table 2", "Fig. 3", "[12]": referencias, no datos.
    const before = text.slice(Math.max(0, m.index - 12), m.index)
    if (/(?:fig(?:ure)?s?\.?|tables?|eq(?:uation)?s?\.?|section|§|\[)\s*$/i.test(before)) continue

    const digits = int!.replace(/,/g, '')
    let value = Number(`${digits}${frac ? `.${frac}` : ''}`)
    if (exp) value *= 10 ** Number(exp)
    if (sign) value = -value
    if (!Number.isFinite(value)) continue

    const decimals = frac?.length ?? 0
    result.push({
      raw: raw.trim(),
      value,
      decimals: exp ? Math.max(0, decimals - Number(exp)) : decimals,
      percent: Boolean(pct),
      likelyYear: !frac && !exp && !pct && !sign && value >= 1900 && value <= 2100,
      index: m.index,
    })
  }
  return result
}

/**
 * ¿`candidate` coincide con el número reportado, teniendo en cuenta su redondeo?
 * "23.4%" acepta 23.35–23.45 y también la proporción 0.2335–0.2345.
 */
export function numbersMatch(reported: ExtractedNumber, candidate: number): boolean {
  const tolerance = 0.5 * 10 ** -reported.decimals + 1e-9
  if (Math.abs(candidate - reported.value) <= tolerance) return true
  if (reported.percent && Math.abs(candidate * 100 - reported.value) <= tolerance) return true
  return false
}

/** Redondea como lo haría el autor al escribir `decimals` decimales. */
export function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals
  return Math.round(value * f) / f
}
