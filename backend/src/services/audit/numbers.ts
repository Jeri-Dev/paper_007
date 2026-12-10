// Números de las (sub)afirmaciones y de las evidencias, para la auditoría v3.
// Amplía lib/numbers.ts: notación científica ("4.6×10−5"), descarte de números que son identificadores
// ("Model 1", "examinations 1 and 2", "95% CI") y comparación con tolerancia de redondeo en ambos sentidos.

import { extractNumbers, type ExtractedNumber } from '../../lib/numbers.js'
import { foldText } from '../../lib/text-similarity.js'

export type AuditNumber = ExtractedNumber & { scientific: boolean }

/** "4.6×10−5", "1.0 x 10-48", "2·10^-3" */
const SCIENTIFIC = /(?<![\w.])(\d+(?:\.\d+)?)\s*[×x·*]\s*10\s*(?:\^|\*\*)?\s*([-−–]?)\s*(\d{1,3})(?!\d)/g

/** Palabras que convierten el número siguiente en un identificador (y las listas que encabezan). */
const ID_LIST =
  /\b(?:models?|periods?|examinations?|exams?|panels?|waves?|visits?|cycles?|chromosomes?|steps?|phases?|rounds?|arms?|cohorts?|studies|study|tables?|figures?|figs?\.?|supplementary\s+(?:tables?|figures?)|appendix|equations?|eqs?\.?|sections?|chapters?|references?|refs?\.?|items?|questions?|grades?|stages?|types?|class(?:es)?|levels?)\s+S?\d+[a-z]?(?:(?:\s*(?:,|and|or|to|through|–|-|&))+\s*S?\d+[a-z]?)*/gi

/** Nivel de confianza de un intervalo ("95% CI", "95% confidence interval"): no es un dato. */
/** Máximos habituales de una escala de puntuación ("sobre 10", "/100"). */
const SCALE_VALUES = new Set([4, 5, 6, 7, 10, 20, 100])
const CI_LEVEL =/\b\d{2}(?:\.\d+)?\s?%\s*(?=(?:CIs?|C\.I\.|confidence|credible|prediction|uncertainty|HDI|range)\b)/gi

function mask(text: string, re: RegExp): string {
  return text.replace(re, (m) => ' '.repeat(m.length))
}

/** Todos los números del texto (incluida la notación científica como un solo número). */
export function extractAuditNumbers(text: string): AuditNumber[] {
  const result: AuditNumber[] = []
  let masked = text
  for (const m of text.matchAll(SCIENTIFIC)) {
    const [raw, mantissa, sign, exp] = m
    const e = Number(exp) * (sign ? -1 : 1)
    const value = Number(mantissa) * 10 ** e
    if (!Number.isFinite(value)) continue
    const decimals = (mantissa!.split('.')[1]?.length ?? 0) - e
    result.push({ raw: raw.trim(), value, decimals: Math.max(0, decimals), percent: false, likelyYear: false, index: m.index, scientific: true })
    masked = masked.slice(0, m.index) + ' '.repeat(raw.length) + masked.slice(m.index + raw.length)
  }
  for (const n of extractNumbers(masked)) result.push({ ...n, scientific: false })
  return result.sort((a, b) => a.index - b.index)
}

/** Texto con los números que no son datos tapados (identificadores, nivel de los IC, superíndices de cita). */
function maskNonData(text: string): string {
  // "examinations 1 and 2, 3 and 4": lista de identificadores; "Model 3, 20 of 24": solo el identificador.
  let cleaned = text.replace(ID_LIST, (m) => {
    const first = m.match(/^\D*\d+[a-z]?/i)![0]
    return /\s(?:and|or|to|through)\s|[–&-]/i.test(m.slice(first.length)) ? ' '.repeat(m.length) : ' '.repeat(first.length) + m.slice(first.length)
  })
  cleaned = mask(cleaned, CI_LEVEL)
  // Superíndices de cita: "diabetes.6,7", "risk.13" (dígitos pegados a una palabra y un punto/coma).
  return cleaned.replace(/([a-z\)])([.,;])(\d{1,3}(?:[,–-]\d{1,3})*)(?=\s|$)/g, (_m, a: string, p: string, d: string) => `${a}${p}${' '.repeat(d.length)}`)
}

/**
 * Números que son datos de la proposición: sin identificadores ("Model 1", "Table 2", "periods 1, 2 and 3"),
 * sin el nivel de los intervalos ("95% CI") ni superíndices de cita pegados a una palabra ("diabetes.6").
 */
export function dataNumbers(text: string): AuditNumber[] {
  const seen = new Set<string>()
  return extractAuditNumbers(maskNonData(text)).filter((n) => {
    // Denominador de una escala ("5.3/10", "5.3 sobre 10", "out of 10"): no es un dato.
    const before = text.slice(Math.max(0, n.index - 24), n.index)
    if (SCALE_VALUES.has(n.value) && !n.percent && (/\d\s*\/\s*$/.test(before) || /\d(?:\s+[\p{L}]+)?\s+(?:sobre|out of|de|of)\s+$/iu.test(before))) return false
    const key = `${n.value}|${n.percent}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** Números de una evidencia (con las mismas exclusiones, sin quitar repetidos). */
export function evidenceNumbers(text: string): AuditNumber[] {
  return extractAuditNumbers(maskNonData(text))
}

/**
 * ¿Son el mismo valor teniendo en cuenta el redondeo? El menos preciso debe ser el otro redondeado
 * ("0.6" ↔ "0.62", "4%" ↔ "4.1%"); un porcentaje acepta la proporción con 3 cifras ("23.4%" ↔ 0.234).
 */
export function sameValue(a: AuditNumber, b: AuditNumber): boolean {
  const candidates: [number, number][] = []
  const plain = a.percent === b.percent ? null : a.percent ? b : a
  // Porcentaje frente a número sin "%": directo solo si el número no es un entero pequeño ("53.2" en una columna "%").
  if (!plain || !(plain.decimals === 0 && Math.abs(plain.value) < 10)) candidates.push([a.value, b.value])
  // Proporción ↔ porcentaje solo con 3 cifras significativas (0.11 suele ser un valor p, no un 11 %).
  if (plain && !plain.scientific && Math.abs(plain.value) < 1 && significantDigits(plain) >= 3) {
    candidates.push(a.percent ? [a.value, b.value * 100] : [a.value * 100, b.value])
  }
  // Tolerancia del menos preciso: el más preciso, redondeado a sus decimales, debe dar el mismo valor.
  const decimals = Math.min(a.decimals, b.decimals)
  // Redondeos extremos ("1" frente a "0.58") no cuentan: el menos preciso necesita 2 cifras
  // significativas o, si tiene una, solo un decimal menos ("4%" ↔ "4.1%", "0.6" ↔ "0.62").
  const coarse = a.decimals <= b.decimals ? a : b
  if (!a.scientific && !b.scientific && significantDigits(coarse) < 2 && Math.abs(a.decimals - b.decimals) > 1) return false
  // Un entero de una cifra no es el redondeo de un decimal ("2" no es "2.2"; "4%" sí puede ser "4.1%").
  if (!a.scientific && !b.scientific && a.decimals !== b.decimals && coarse.decimals === 0 && !coarse.percent && significantDigits(coarse) < 2) return false
  const half = 0.5 * 10 ** -decimals
  const exact = a.decimals === b.decimals
  // Mismos decimales: iguales; distinto redondeo: dentro de medio último dígito del menos preciso (2.5 no es 2).
  return candidates.some(([x, y]) => (exact ? Math.abs(x - y) <= half * 1e-6 + 1e-15 : Math.abs(x - y) < half - 1e-12))
}

function significantDigits(n: AuditNumber): number {
  const mantissa = n.scientific ? (n.raw.split(/[×xX*·]/)[0] ?? n.raw) : n.raw
  return mantissa.replace(/[^\d]/g, '').replace(/^0+/, '').length
}

/** Número "débil": entero pequeño o año, coincide por casualidad con facilidad. */
export function isWeakNumber(n: AuditNumber): boolean {
  if (n.likelyYear) return true
  return !n.scientific && !n.percent && n.decimals === 0 && Math.abs(n.value) < 100
}

/** Fuerza de un número para identificar una magnitud: preciso (≥ 3 cifras o notación científica), medio o débil. */
export function numberStrength(n: AuditNumber): 'strong' | 'medium' | 'weak' {
  if (isWeakNumber(n)) return 'weak'
  // Valores p habituales ("0.01", "0.001"): aparecen en todas partes.
  if (!n.percent && !n.scientific && n.value > 0 && n.value <= 0.05) return 'weak'
  if (n.scientific || significantDigits(n) >= 3) return 'strong'
  return 'medium'
}

/** Clave laxa para comparar fragmentos de texto: sin acentos, guiones de corte, espacios ni puntuación. */
export function looseKey(text: string): string {
  return foldText(text)
    .replace(/-\s+/g, '')
    .replace(/[^a-z0-9]+/g, '')
}
