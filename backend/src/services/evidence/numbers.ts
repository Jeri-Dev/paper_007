// Números de las evidencias y de las consultas. Amplía `extractNumbers` (lib/numbers.ts, que no se
// modifica) con lo que aparece en artículos biomédicos y no reconoce:
// - notación científica con ×10 y menos unicode ("4.6×10−5", "6.7 x 10^-6", "1.0×10−48"),
// - notación E con menos unicode ("4.6E−5"),
// - el "95%" de "95% CI" se marca como nivel de confianza (no es un dato del estudio).
// La comparación es tolerante al redondeo (`numbersMatch`) y compara magnitudes (sin signo).

import { extractNumbers, numbersMatch, type ExtractedNumber } from '../../lib/numbers.js'

export type EvidenceNumber = ExtractedNumber & {
  /** Escrito en notación científica (×10^n). */
  scientific: boolean
  /** Nivel de confianza de un intervalo ("95% CI", "IC 95%"): casi nunca es el dato buscado. */
  ciLevel: boolean
}

/** Mantisa × 10 ^ exponente. El exponente necesita signo menos o "^" (un "×10 5" es ambiguo). */
const SCIENTIFIC = /(?<![\w.,])(\d+)(?:\.(\d+))?\s*[×xX*·]\s*10\s*(\^|\*\*)?\s*\(?\s*([-−–‒+])?\s*(\d{1,3})\)?(?![\d])/g
const MINUS = /[-−–‒]/

export function parseNumbers(text: string): EvidenceNumber[] {
  const found: EvidenceNumber[] = []
  let masked = text
  for (const m of text.matchAll(SCIENTIFIC)) {
    const [raw, int, frac, caret, sign, exp] = m
    const negative = Boolean(sign && MINUS.test(sign))
    if (!caret && !negative) continue
    const e = Number(exp) * (negative ? -1 : 1)
    const mantissaDecimals = frac?.length ?? 0
    const value = Number(`${int}${frac ? `.${frac}` : ''}`) * 10 ** e
    if (!Number.isFinite(value)) continue
    found.push({
      raw: raw.trim(),
      value,
      decimals: Math.max(0, mantissaDecimals - e),
      percent: false,
      likelyYear: false,
      index: m.index,
      scientific: true,
      ciLevel: false,
    })
    masked = masked.slice(0, m.index) + ' '.repeat(raw.length) + masked.slice(m.index + raw.length)
  }
  // "4.6E−5": el menos unicode no lo reconoce extractNumbers (misma longitud: los índices se conservan).
  masked = masked.replace(/(\d[eE])[−–‒]/g, '$1-')
  for (const n of extractNumbers(masked)) {
    const raw = text.slice(n.index, n.index + n.raw.length).trim() || n.raw
    const after = text.slice(n.index + n.raw.length, n.index + n.raw.length + 16)
    const before = text.slice(Math.max(0, n.index - 4), n.index)
    const ciLevel = n.percent && [90, 95, 99].includes(Math.abs(n.value)) && (/^\s*(?:CI|C\.I\.|CrI|confidence|IC\b|intervalo|credible)/i.test(after) || /\bIC\s*$/.test(before))
    found.push({ ...n, raw, scientific: false, ciLevel })
  }
  return found.sort((a, b) => a.index - b.index)
}

/** Cifras significativas: "28.4" → 3, "0.01" → 1. */
export function significantDigits(n: Pick<ExtractedNumber, 'raw'>): number {
  const mantissa = n.raw.split(/[×xX*·eE]/)[0] ?? n.raw
  return mantissa.replace(/[^\d]/g, '').replace(/^0+/, '').length
}

/**
 * Peso de un número de la consulta: los valores precisos (decimales, notación científica, conteos
 * grandes) identifican una evidencia; los enteros pequeños, los años y el "95%" de un IC casi no.
 */
export function numberWeight(n: EvidenceNumber): number {
  if (n.ciLevel) return 0.2
  if (n.scientific) return 3
  if (n.likelyYear) return 0.3
  if (n.decimals > 0) {
    const digits = significantDigits(n)
    return digits >= 3 ? 2.5 : digits === 2 ? 2 : 1.5
  }
  if (n.percent) return 2
  const v = Math.abs(n.value)
  if (v >= 100) return 2
  if (v >= 10) return 1.2
  return 0.4
}

/** ¿Hay en el texto algún número que sea un dato (no un año, un entero pequeño ni el nivel de un IC)? */
export function hasReportedNumber(numbers: EvidenceNumber[]): boolean {
  return numbers.some((n) => !n.ciLevel && !n.likelyYear && (n.scientific || n.decimals > 0 || n.percent || Math.abs(n.value) >= 10))
}

/**
 * ¿El número de la evidencia (`candidate`) coincide con el de la consulta (`query`) teniendo en cuenta
 * el redondeo con que se escribió el de la consulta? Se comparan magnitudes ("1.12–1.61" no es negativo).
 * Un entero de la consulta no coincide con un decimal de la evidencia ("1" no es "1.12"), salvo porcentajes.
 */
export function numberMatches(query: EvidenceNumber, candidate: EvidenceNumber): boolean {
  if (!query.scientific && query.decimals === 0 && !query.percent && candidate.decimals > 0 && !candidate.scientific) return false
  const q = { ...query, value: Math.abs(query.value) }
  const c = Math.abs(candidate.value)
  if (numbersMatch(q, c)) return true
  // "0.649" en la consulta y "64.9%" en la evidencia.
  if (candidate.percent && !query.percent && numbersMatch(q, c / 100)) return true
  return false
}

/** Tolerancia absoluta del número de la consulta (para buscar candidatos en el índice ordenado). */
export function tolerance(n: Pick<ExtractedNumber, 'decimals'>): number {
  return 0.5 * 10 ** -n.decimals + 1e-9
}

/**
 * Calidad de la coincidencia (0 = no coincide). Un porcentaje entero de la consulta ("4%") frente a un
 * valor con decimales ("4.1") coincide por redondeo pero identifica peor la evidencia: cuenta menos.
 */
export function matchQuality(query: EvidenceNumber, candidate: EvidenceNumber): number {
  if (!numberMatches(query, candidate)) return 0
  // "65.0%" frente a un 64.99 o un 4 sin "%" (otra magnitud, quizá) cuenta menos que frente a "65.00%" o a la proporción 0.650.
  if (query.percent && !candidate.percent) {
    const asProportion = numbersMatch({ ...query, value: Math.abs(query.value) }, Math.abs(candidate.value) * 100) && Math.abs(candidate.value) <= 1
    if (!asProportion) return 0.4
  }
  // "4%" frente a "4.1%": coincide por redondeo, pero es menos específico que una coincidencia exacta.
  if (!query.scientific && query.decimals === 0 && candidate.decimals > 0) return 0.7
  return 1
}
