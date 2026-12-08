// Localización y separación determinista de la bibliografía de un artículo.
// Nada de esto usa el modelo: así los límites de cada entrada y sus identificadores
// (DOI, URL, arXiv, año) siempre salen del texto del PDF.

import type { PdfPage } from './pdf.js'

export type BibliographyStyle = 'numbered' | 'author-year'

/** Texto de cada página separado en cuerpo (para extraer afirmaciones) y bibliografía. */
export type PageSplit = { page: number; body: string; bibliography: string }

export type RawBibEntry = {
  number: number | null
  /** Página donde empieza la entrada. */
  page: number
  /** Texto de la entrada (espacios normalizados, guiones de fin de línea unidos). */
  raw: string
}

export type BibliographyLayout = {
  pages: PageSplit[]
  style: BibliographyStyle | null
  entries: RawBibEntry[]
  /** Página del encabezado "References" (null si no se encontró). */
  headingPage: number | null
  warnings: string[]
}

type Line = { page: number; text: string; boilerplate: boolean; merged?: Line[] }

const REFERENCES_HEADING = /^(?:\d+\.?\s*|[A-Z]\.\s*)?(references|bibliography|literature cited|works cited|references and notes|referencias|bibliografía)\s*:?$/i
const APPENDIX_HEADING = /^(?:[A-Z]\.?\s+|\d+\.?\s*)?(Appendix|APPENDIX|Appendices|APPENDICES|Supplementary|SUPPLEMENTARY|Supplemental|SUPPLEMENTAL|Apéndice|APÉNDICE|Anexo|ANEXO)\b/
const MAX_HEADING_CHARS = 80

const NUMBERED_PATTERNS: RegExp[] = [
  /^\[(\d{1,4})\]\s*(.*)$/, // [12] Autor...
  /^(\d{1,4})\.\s+(\S.*)$/, // 12. Autor...
  /^(\d{1,4})\s+(\p{Lu}.*)$/u, // 12 Autor...
]
// "2017." al final de una entrada no es una etiqueta: las de punto se limitan a 3 cifras.
const LABEL_ONLY = /^(?:\[\d{1,4}\]|\d{1,3}\.)$/

// Inicio de entrada autor-año: "Smith, J.", "Smith, John", "van der Berg, A.", "Smith JA,", "Jacob Devlin, ..."
const PARTICLES = String.raw`(?:(?:van|von|der|den|de|del|della|di|da|du|dos|das|la|le|ten|ter|st\.?)\s+)*`
const NAME = String.raw`\p{Lu}[\p{L}'’\-]+`
const INITIALS = String.raw`(?:\p{Lu}\.\s?)+|\p{Lu}{1,3}(?=[,.\s]|$)`
// Palabras con las que empiezan líneas de continuación ("In ACL.", "Proceedings of...") y no autores.
const NOT_AUTHOR = String.raw`(?!(?:In|The|A|An|On|Of|And|For|To|With|Proc|Proceedings|Journal|Advances|Technical|Conference|International|Association|Annual|Workshop|Vol|Volume|Springer|IEEE|ACM|Available|Retrieved|Accessed)\b)`
const AUTHOR_END = String.raw`(?:,|\s+(?:and|&)\s|\.\s+\(?(?:19|20)\d{2})`
const AUTHOR_START: RegExp[] = [
  // "Smith, J." / "Smith, John" / "van der Berg, A."
  new RegExp(String.raw`^${NOT_AUTHOR}${PARTICLES}${NAME}(?:[\s-]${NAME})?,\s*(?:${INITIALS}|\p{Lu}\p{Ll}+)`, 'u'),
  // "Smith JA," (Vancouver)
  new RegExp(String.raw`^${NOT_AUTHOR}${PARTICLES}${NAME}\s+\p{Lu}{1,3}[,.]`, 'u'),
  // "Jacob Devlin," / "Hector J Levesque," / "Samuel R. Bowman and" / "Erik F Tjong Kim Sang and"
  new RegExp(String.raw`^${NOT_AUTHOR}\p{Lu}\p{Ll}+(?:[\s-]\p{Lu}\p{Ll}+)?(?:\s+\p{Lu}\.?)*\s+${PARTICLES}${NAME}(?:\s+${NAME}){0,2}${AUTHOR_END}`, 'u'),
  // "Z. Chen," / "J. R. Smith and"
  new RegExp(String.raw`^(?:\p{Lu}\.\s?)+\s*${PARTICLES}${NAME}${AUTHOR_END}`, 'u'),
]

const YEAR = /(?<![\d.\/:–-])((?:19|20)\d{2})([a-z])?(?![\d–-]|\.\d)/g

/**
 * Busca la bibliografía (desde el encabezado "References" hasta un apéndice, el final del documento
 * o la primera página sin entradas) y la separa en entradas.
 */
export function findBibliography(pages: PdfPage[]): BibliographyLayout {
  const lines = toLines(pages)
  const warnings: string[] = []
  const notFound = (): BibliographyLayout => ({
    pages: pages.map(({ page, text }) => ({ page, body: text, bibliography: '' })),
    style: null,
    entries: [],
    headingPage: null,
    warnings,
  })

  const start = findReferencesHeading(lines)
  if (start === -1) {
    warnings.push('The references section (bibliography) was not found')
    return notFound()
  }

  let end = lines.findIndex((l, i) => i > start && isAppendixHeading(l.text))
  if (end === -1) end = lines.length

  // Etiquetas solas en una línea ("[12]") se unen con la línea siguiente.
  const region = mergeLabelLines(lines, start + 1, end)
  const { style, pattern } = detectStyle(region)
  if (!style) {
    warnings.push('The references heading was found but its entries could not be separated')
    return notFound()
  }

  let starts = style === 'numbered' ? numberedStarts(region, pattern) : authorYearStarts(region)
  if (starts.length === 0) {
    warnings.push('The references heading was found but its entries could not be separated')
    return notFound()
  }

  // La bibliografía termina en la primera página (posterior a la primera entrada) sin ninguna entrada nueva.
  const startPages = new Set(starts.map((i) => region[i]!.page))
  const firstEntryPage = region[starts[0]!]!.page
  const cut = region.findIndex((l) => l.page > firstEntryPage && !startPages.has(l.page))
  let regionEnd = cut === -1 ? region.length : cut
  starts = starts.filter((i) => i < regionEnd)

  const entries: RawBibEntry[] = starts.map((s, k) => {
    const stop = k + 1 < starts.length ? starts[k + 1]! : regionEnd
    const slice = region.slice(s, stop).filter((l) => !l.boilerplate)
    const number = style === 'numbered' ? Number(slice[0]!.text.match(pattern)?.[1]) : null
    return { number, page: region[s]!.page, raw: joinLines(slice.map((l) => l.text)) }
  })

  // Si la última entrada es desproporcionada, probablemente arrastra texto que ya no es bibliografía.
  const trimmed = trimLastEntry(region, starts, regionEnd, entries)
  if (trimmed !== null) regionEnd = trimmed

  const bibLines = new Set(region.slice(0, regionEnd).filter((l) => !l.boilerplate).flatMap((l) => l.merged ?? [l]))
  bibLines.add(lines[start]!)
  return {
    pages: pages.map(({ page, text }) => {
      const bibliography = joinPage(lines.filter((l) => l.page === page && bibLines.has(l)))
      // Las páginas sin bibliografía conservan su texto original.
      const body = bibliography ? joinPage(lines.filter((l) => l.page === page && !bibLines.has(l))) : text
      return { page, body, bibliography }
    }),
    style,
    entries,
    headingPage: lines[start]!.page,
    warnings,
  }
}

export type Identifiers = {
  doi: string | null
  url: string | null
  arxivId: string | null
  year: number | null
  yearLabel: string | null
}

/** DOI, URL, arXiv y año extraídos con expresiones regulares (el modelo nunca los inventa). */
export function extractIdentifiers(raw: string, style: BibliographyStyle | null): Identifiers {
  const doiMatch = raw.match(/\b(10\.\d{4,9}\/[^\s"<>]+)/)
  const doi = doiMatch ? stripTrailing(doiMatch[1]!) : null

  const urls = [...raw.matchAll(/\b((?:https?:\/\/|www\.)[^\s"<>]+)/gi)].map((m) => stripTrailing(m[1]!))
  const url = urls.find((u) => !/doi\.org\//i.test(u)) ?? urls[0] ?? null

  const arxivId = matchArxiv(raw)

  // El año se busca sin los identificadores para no confundir "2001.08361" o "10.1038/..." con un año.
  let rest = raw
  for (const piece of [doiMatch?.[1], ...urls]) if (piece) rest = rest.replace(piece, ' ')
  rest = rest.replace(/arXiv:\s*\S+|abs\/\S+/gi, ' ')

  const maxYear = new Date().getFullYear() + 1
  const parenthesized = [...rest.matchAll(/\(((?:19|20)\d{2})([a-z])?\)/g)].filter((m) => Number(m[1]) <= maxYear)
  const loose = [...rest.matchAll(YEAR)].filter((m) => Number(m[1]) <= maxYear)
  const pick = parenthesized[0] ?? (style === 'numbered' ? loose.at(-1) : loose[0])
  return {
    doi,
    url,
    arxivId,
    year: pick ? Number(pick[1]) : null,
    yearLabel: pick ? `${pick[1]}${pick[2] ?? ''}` : null,
  }
}

/** Texto de la entrada sin la etiqueta numérica inicial ("[12] ", "12. "). */
export function stripLabel(raw: string): string {
  return raw.replace(/^(?:\[\d{1,4}\]|\d{1,4}\.?)\s*/, '')
}

/** Nombre del primer autor tal como aparece al inicio de la entrada ("Jimmy Lei Ba", "Smith"). */
export function firstAuthorFromRaw(raw: string): string {
  // Se corta en el primer separador de autores, en el año o en el punto que precede al título.
  const separators = /,|\s&\s|\s+and\s|\.\s+\(?(?:19|20)\d{2}|\s\((?:19|20)\d{2}|(?<=\p{L}{2})\.\s+(?=\p{Lu}\p{Ll}{2,})/u
  return (stripLabel(raw).split(separators)[0] ?? '').trim()
}

/** Apellido del primer autor sacado del inicio de la entrada ("Smith, J." → "Smith", "Jimmy Lei Ba," → "Ba"). */
export function firstAuthorSurnameFromRaw(raw: string): string | null {
  return surnameOf(firstAuthorFromRaw(raw))
}

/** Número aproximado de autores antes del año (para la clave "X et al., 2017" cuando falla el modelo). */
export function countAuthorsBefore(raw: string, yearLabel: string | null): number {
  if (/\bet al\b/i.test(raw)) return 3
  const end = yearLabel ? raw.indexOf(yearLabel) : -1
  const head = stripLabel(end > 0 ? raw.slice(0, end) : firstAuthorFromRaw(raw))
  return Math.max(1, head.split(/\s*(?:,|;|&|\band\b)\s*/).filter((s) => /\p{L}{2}/u.test(s)).length)
}

/** Apellido de un nombre de autor en cualquier orden ("Vaswani, A." / "Ashish Vaswani" / "Smith JA"). */
export function surnameOf(author: string): string | null {
  const name = author.replace(/\bet al\.?/i, '').trim()
  if (!name) return null
  if (name.includes(',')) return cleanSurname(name.split(',')[0]!)
  const tokens = name.split(/\s+/).filter((t) => !/^(?:jr\.?|sr\.?|ii|iii|iv)$/i.test(t))
  if (tokens.length === 0) return null
  // "Smith JA": iniciales al final → el apellido va primero.
  if (tokens.length > 1 && /^\p{Lu}{1,3}\.?$/u.test(tokens.at(-1)!) && !/^\p{Lu}\.$/u.test(tokens[0]!)) {
    return cleanSurname(tokens.slice(0, -1).join(' '))
  }
  return cleanSurname(tokens.at(-1)!)
}

/** Clave para comparar apellidos sin mayúsculas ni diacríticos. */
export function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[łŁ]/g, 'l')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
}

/** "[3,5-7]" → [3, 5, 6, 7]. Devuelve [] si no es una cita numérica. */
export function expandNumericCitation(citation: string): number[] {
  const m = citation.trim().match(/^\[([\d\s,;–—-]+)\]$/)
  if (!m) return []
  const numbers: number[] = []
  for (const part of m[1]!.split(/[,;]/)) {
    const range = part.trim().match(/^(\d+)\s*[–—-]\s*(\d+)$/)
    if (range) {
      const [from, to] = [Number(range[1]), Number(range[2])]
      if (to >= from && to - from <= 100) for (let n = from; n <= to; n++) numbers.push(n)
    } else if (/^\d+$/.test(part.trim())) {
      numbers.push(Number(part.trim()))
    }
  }
  return numbers
}

const NOT_SURNAMES = new Set(['see', 'also', 'for', 'eg', 'cf', 'in', 'and', 'table', 'figure', 'fig', 'section', 'appendix', 'the', 'ie', 'review', 'reviewed', 'by'])

export type AuthorYearCitation = {
  /** Primera palabra con mayúscula del autor citado ("Smith", "Tjong"). */
  lead: string
  /** Palabras normalizadas antes del año ("tjong", "kim", "sang", "de", "meulder"). */
  words: string[]
  year: number
  suffix: string
}

/** "Smith et al., 2020; Lee and Kim 2019a" → una cita por autor y año. */
export function parseAuthorYearCitation(citation: string): AuthorYearCitation[] {
  const result: AuthorYearCitation[] = []
  for (const part of citation.split(';')) {
    const years = [...part.matchAll(/\b((?:19|20)\d{2})([a-z])?\b/g)]
    if (years.length === 0) continue
    const before = part.slice(0, years[0]!.index)
    const capitalized = [...before.matchAll(/\p{Lu}[\p{L}'’-]+/gu)].map((m) => m[0]).filter((w) => !NOT_SURNAMES.has(normalizeName(w)))
    const lead = capitalized[0]
    if (!lead) continue
    const words = before.split(/[\s,]+/).map(normalizeName).filter(Boolean)
    for (const y of years) result.push({ lead, words, year: Number(y[1]), suffix: y[2] ?? '' })
  }
  return result
}

/** Citas narrativas en una frase: "Smith et al. (2020)", "Lee and Kim (2019)". */
export function findNarrativeCitations(text: string): string[] {
  const regex = /(\p{Lu}[\p{L}'’-]+)(?:\s+et\s+al\.?|\s+(?:and|&)\s+\p{Lu}[\p{L}'’-]+)?,?\s*\(((?:19|20)\d{2}[a-z]?)\)/gu
  return [...text.matchAll(regex)].map((m) => `${m[1]}, ${m[2]}`)
}

function toLines(pages: PdfPage[]): Line[] {
  const boilerplate = detectBoilerplate(pages)
  const lines: Line[] = []
  for (const { page, text } of pages) {
    const pageLines = text.split('\n').map((t) => t.trim()).filter(Boolean)
    pageLines.forEach((t, i) => {
      const edge = i < 2 || i >= pageLines.length - 2
      lines.push({ page, text: t, boilerplate: edge && boilerplate.has(boilerplateKey(t)) })
    })
  }
  return lines
}

/** Números de página y cabeceras/pies repetidos en muchas páginas (solo en los bordes de la página). */
function detectBoilerplate(pages: PdfPage[]): Set<string> {
  const counts = new Map<string, number>()
  const result = new Set<string>()
  for (const { text } of pages) {
    const lines = text.split('\n').map((t) => t.trim()).filter(Boolean)
    const edges = new Set([...lines.slice(0, 2), ...lines.slice(-2)])
    for (const line of edges) {
      const key = boilerplateKey(line)
      if (/^\d{1,4}$/.test(line)) result.add(key)
      else if (/\p{L}/u.test(line) && line.length < 120) counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  const min = Math.max(3, Math.ceil(pages.length * 0.3))
  for (const [key, n] of counts) if (n >= min) result.add(key)
  return result
}

function boilerplateKey(line: string): string {
  return /^\d{1,4}$/.test(line) ? '#page' : line.toLowerCase().replace(/\d+/g, '#').trim()
}

/** Primer encabezado "References" seguido de líneas con forma de entrada (evita el índice). */
function findReferencesHeading(lines: Line[]): number {
  const candidates = lines.map((l, i) => (isReferencesHeading(l.text) ? i : -1)).filter((i) => i !== -1)
  const looksLikeEntries = (i: number) =>
    lines.slice(i + 1, i + 12).some((l) => matchNumbered(l.text) || LABEL_ONLY.test(l.text) || AUTHOR_START.some((r) => r.test(l.text)))
  return candidates.find(looksLikeEntries) ?? candidates[0] ?? -1
}

function isReferencesHeading(text: string): boolean {
  return text.length <= MAX_HEADING_CHARS && REFERENCES_HEADING.test(text)
}

function isAppendixHeading(text: string): boolean {
  return text.length <= MAX_HEADING_CHARS && APPENDIX_HEADING.test(text)
}

function mergeLabelLines(lines: Line[], from: number, to: number): Line[] {
  const region: Line[] = []
  for (let i = from; i < to; i++) {
    const line = lines[i]!
    const next = lines[i + 1]
    if (LABEL_ONLY.test(line.text) && next && i + 1 < to) {
      // La etiqueta y la línea siguiente forman una sola línea (se mantiene la página de la etiqueta).
      region.push({ ...line, text: `${line.text} ${next.text}`, merged: [line, next] })
      i++
      continue
    }
    region.push(line)
  }
  return region
}

function matchNumbered(text: string): RegExpMatchArray | null {
  for (const regex of NUMBERED_PATTERNS) {
    const m = text.match(regex)
    if (m) return m
  }
  return null
}

/** Índices de las líneas numeradas aceptadas: el número debe crecer de forma casi consecutiva. */
function numberedStarts(region: Line[], regex: RegExp): number[] {
  const starts: number[] = []
  let last = 0
  region.forEach((line, i) => {
    if (line.boilerplate) return
    const m = line.text.match(regex)
    const n = m ? Number(m[1]) : NaN
    if (n > last && n <= last + 3) {
      starts.push(i)
      last = n
    }
  })
  return starts
}

function authorYearStarts(region: Line[]): number[] {
  const starts: number[] = []
  let current = ''
  let previous = ''
  region.forEach((line, i) => {
    if (line.boilerplate) return
    const looksLikeStart = AUTHOR_START.some((r) => r.test(line.text))
    // Solo empieza una entrada nueva si la anterior parece completa (tiene año y termina en punto).
    const previousComplete = /(?:19|20)\d{2}/.test(current) && /(?:[.)\]]|\d|\/\S+)$/.test(previous)
    if (starts.length === 0 ? looksLikeStart : looksLikeStart && previousComplete) {
      starts.push(i)
      current = ''
    }
    current += ` ${line.text}`
    previous = line.text
  })
  return starts
}

/** Estilo de la bibliografía y, si es numerada, el patrón de etiqueta que mejor la describe. */
function detectStyle(region: Line[]): { style: BibliographyStyle | null; pattern: RegExp } {
  let numbered = 0
  let pattern = NUMBERED_PATTERNS[0]!
  for (const regex of NUMBERED_PATTERNS) {
    const count = numberedStarts(region, regex).length
    if (count > numbered) {
      numbered = count
      pattern = regex
    }
  }
  const authorYear = region.filter((l) => !l.boilerplate && AUTHOR_START.some((r) => r.test(l.text))).length
  if (numbered > 0 && numbered >= authorYear / 2) return { style: 'numbered', pattern }
  return { style: authorYear > 0 ? 'author-year' : null, pattern }
}

/**
 * Recorta la última entrada si es mucho más larga que las demás: la corta tras la primera línea
 * que cierra una referencia (año + punto final). Devuelve el nuevo final de la región o null.
 */
function trimLastEntry(region: Line[], starts: number[], regionEnd: number, entries: RawBibEntry[]): number | null {
  const last = entries.at(-1)
  if (!last || entries.length < 3) return null
  const lengths = entries.slice(0, -1).map((e) => e.raw.length).sort((a, b) => a - b)
  const median = lengths[Math.floor(lengths.length / 2)]!
  if (last.raw.length <= Math.max(800, median * 4)) return null

  const from = starts.at(-1)!
  let text = ''
  for (let i = from; i < regionEnd; i++) {
    if (region[i]!.boilerplate) continue
    text += ` ${region[i]!.text}`
    if (text.length >= median / 2 && /(?:19|20)\d{2}/.test(text) && /[.)]$/.test(region[i]!.text)) {
      last.raw = joinLines(region.slice(from, i + 1).filter((l) => !l.boilerplate).map((l) => l.text))
      return i + 1
    }
  }
  return null
}

/** Une las líneas de una entrada: quita guiones de fin de línea y no rompe URLs/DOIs partidos. */
export function joinLines(lines: string[]): string {
  let out = ''
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    if (!out) {
      out = line
      continue
    }
    const lastToken = out.slice(out.lastIndexOf(' ') + 1)
    if (/^(?:https?:\/\/|www\.|doi:|10\.\d{4,9}\/)/i.test(lastToken) && /[\/\-._=?&#]$/.test(lastToken)) {
      out += line
    } else if (/\p{L}-$/u.test(out) && /^\p{Ll}/u.test(line)) {
      out = out.slice(0, -1) + line
    } else {
      out += ` ${line}`
    }
  }
  return out.replace(/\s+/g, ' ').trim()
}

function joinPage(lines: Line[]): string {
  return lines.map((l) => l.text).join('\n')
}

function matchArxiv(raw: string): string | null {
  const patterns = [
    /arXiv:\s*(\d{4}\.\d{4,5})(?:v\d+)?/i,
    /arXiv:\s*([a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?/i,
    /arxiv\.org\/(?:abs|pdf)\/(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d+)?/i,
    /\babs\/(\d{4}\.\d{4,5})(?:v\d+)?/i,
  ]
  for (const regex of patterns) {
    const m = raw.match(regex)
    if (m) return m[1]!
  }
  return null
}

/** Quita puntuación final pegada a un identificador, respetando paréntesis equilibrados. */
function stripTrailing(value: string): string {
  let v = value
  for (;;) {
    if (/[.,;:'"”’>]$/.test(v)) v = v.slice(0, -1)
    else if (v.endsWith(')') && count(v, '(') < count(v, ')')) v = v.slice(0, -1)
    else if (v.endsWith(']') && count(v, '[') < count(v, ']')) v = v.slice(0, -1)
    else return v
  }
}

function count(s: string, ch: string): number {
  return s.split(ch).length - 1
}

function cleanSurname(value: string): string | null {
  const s = value.replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '').trim()
  return s && /^\p{Lu}/u.test(s.replace(/^(?:van|von|der|den|de|del|della|di|da|du|dos|das|la|le)\s+/i, '')) ? s : null
}
