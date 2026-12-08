// Comparación de textos cortos (títulos, afirmaciones) por tokens: determinista y barata,
// para emparejar referencias con registros bibliográficos y afirmaciones entre sí.

const STOPWORDS = new Set(
  `a an the and or but nor of in on at to for from by with without into onto over under about as is are was were be been being
  this that these those it its we our us they their them he she his her you your i my me not no than then there here which
  who whom whose what when where why how all any both each few more most other some such only own same so too very can will
  just should would could may might must also via per using use used based between among while thus hence however therefore
  et al do does did done has have had having if into upon within across after before during through toward towards up down out
  off again further once one two three new show shows shown`.split(/\s+/),
)

/** Minúsculas, sin acentos ni puntuación: "Gülçehre" → "gulcehre". */
export function foldText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[‐‑‒–—−]/g, '-')
}

/** Tokens alfanuméricos (incluye los de palabras compuestas: "encoder-decoder" → encoder, decoder). */
export function tokenize(text: string): string[] {
  return foldText(text).match(/[a-z0-9]+/g) ?? []
}

/** Singular aproximado, para que "models" y "model" cuenten como el mismo término. */
export function stem(token: string): string {
  if (token.length > 4 && token.endsWith('ies')) return `${token.slice(0, -3)}y`
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss') && !token.endsWith('us') && !token.endsWith('is')) {
    return token.slice(0, -1)
  }
  return token
}

/** Términos con contenido (sin palabras vacías ni números sueltos), en forma singular. */
export function contentTerms(text: string): string[] {
  return tokenize(text)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t) && !/^\d+$/.test(t))
    .map(stem)
}

export function termSet(text: string): Set<string> {
  return new Set(contentTerms(text))
}

export function intersectionSize<T>(a: Set<T>, b: Set<T>): number {
  let n = 0
  for (const x of a) if (b.has(x)) n++
  return n
}

export function jaccard<T>(a: Set<T>, b: Set<T>): number {
  if (a.size === 0 && b.size === 0) return 1
  const inter = intersectionSize(a, b)
  return inter / (a.size + b.size - inter)
}

/** Tokens de un título (incluye palabras vacías: en títulos cortos importan). */
function titleTokens(title: string): string[] {
  return tokenize(title)
}

/** Similitud de títulos por Jaccard de tokens (0..1). */
export function titleSimilarity(a: string, b: string): number {
  return jaccard(new Set(titleTokens(a)), new Set(titleTokens(b)))
}

/**
 * ¿Es el mismo título? Jaccard ≥ 0.8, o uno contenido en el otro siendo al menos el 60 % de su longitud
 * (pequeñas omisiones de subtítulo).
 */
export function titlesMatch(a: string, b: string): boolean {
  const ta = new Set(titleTokens(a))
  const tb = new Set(titleTokens(b))
  if (ta.size === 0 || tb.size === 0) return false
  if (jaccard(ta, tb) >= 0.8) return true
  const [small, large] = ta.size <= tb.size ? [ta, tb] : [tb, ta]
  return small.size >= 4 && intersectionSize(small, large) === small.size && small.size / large.size >= 0.6
}

/**
 * ¿Un título está contenido en el otro (título abreviado en la bibliografía: "A decomposable attention model"
 * por "... for Natural Language Inference")? Más laxo que titlesMatch: hay que confirmarlo con año y autor,
 * porque "Long short-term memory" también está contenido en "Long Short-Term Memory-Networks for Machine Reading".
 */
export function titleContained(a: string, b: string): boolean {
  const ta = new Set(titleTokens(a))
  const tb = new Set(titleTokens(b))
  const [small, large] = ta.size <= tb.size ? [ta, tb] : [tb, ta]
  return small.size >= 3 && intersectionSize(small, large) === small.size && small.size / large.size >= 0.4
}

/** ¿Aparece el título (normalizado) dentro de un texto libre, como la entrada cruda de la bibliografía? */
export function titleInText(title: string, text: string): boolean {
  const tokens = titleTokens(title)
  if (tokens.length < 3) return false
  return ` ${tokenize(text).join(' ')} `.includes(` ${tokens.join(' ')} `)
}

/** Apellido normalizado de un nombre en cualquier formato ("Smith, J. A." / "J. A. Smith"). */
export function surnameKey(name: string): string {
  const clean = name.replace(/\bet al\.?/i, '').trim()
  const parts = clean.includes(',') ? [clean.split(',')[0]!] : clean.split(/\s+/)
  const last = clean.includes(',') ? parts[0]! : parts.filter((p) => !/^[A-Z]\.?$/.test(p)).at(-1) ?? ''
  return tokenize(last).join('')
}
