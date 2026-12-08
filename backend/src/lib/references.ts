// Extracción determinista de referencias (figuras, tablas, citas...) para no depender
// solo de lo que diga el modelo y poder comprobar que existen en el texto de la página.

export type References = {
  figures: string[]
  tables: string[]
  equations: string[]
  supplementary: string[]
  citations: string[]
  other: string[]
}

type Bucket = Exclude<keyof References, 'other'>

const PATTERNS: { bucket: Bucket; regex: RegExp; format: (m: RegExpMatchArray) => string }[] = [
  {
    bucket: 'supplementary',
    regex: /\b(Supplementary|Supplemental|Extended Data|Appendix)\s+(?:(Fig(?:ure)?|Table|Note|Section|Data|Video)s?\.?\s*)?([A-Z]?\d+[a-z]?|[A-Z])\b/gi,
    format: (m) => `${capitalize(m[1]!)}${m[2] ? ` ${canonicalKind(m[2])}` : ''} ${m[3]!.toUpperCase()}`,
  },
  {
    bucket: 'figures',
    regex: /(?<!Supplementary\s|Supplemental\s|Extended Data\s)\bFig(?:ure)?s?\.?\s*(S?\d+)([a-z])?\b/gi,
    format: (m) => `Figure ${m[1]!.toUpperCase()}${m[2] ?? ''}`,
  },
  {
    bucket: 'tables',
    regex: /(?<!Supplementary\s|Supplemental\s|Extended Data\s)\bTables?\s+(S?\d+)([a-z])?\b/gi,
    format: (m) => `Table ${m[1]!.toUpperCase()}${m[2] ?? ''}`,
  },
  {
    bucket: 'equations',
    regex: /\bEq(?:uation)?s?\.?\s*\(?(\d+)\)?/gi,
    format: (m) => `Equation ${m[1]}`,
  },
  {
    bucket: 'citations',
    regex: /\[(\d+(?:\s*[-–,]\s*\d+)*)\]/g,
    format: (m) => `[${m[1]!.replace(/\s+/g, '')}]`,
  },
  {
    // Citas autor-año: "(Smith et al., 2020; Lee 2019)"
    bucket: 'citations',
    regex: /\(([^()]*?[A-Z][A-Za-z'’-]+[^()]*?\b(?:19|20)\d{2}[a-z]?)\)/g,
    format: (m) => m[1]!.replace(/\s+/g, ' ').trim(),
  },
]

export function emptyReferences(): References {
  return { figures: [], tables: [], equations: [], supplementary: [], citations: [], other: [] }
}

/** Devuelve las referencias encontradas en `text` en forma canónica (p. ej. "Fig. 2b" → "Figure 2b"). */
export function extractReferences(text: string): References {
  const refs = emptyReferences()
  for (const { bucket, regex, format } of PATTERNS) {
    for (const match of text.matchAll(regex)) pushUnique(refs[bucket], format(match))
  }
  return refs
}

/**
 * Combina las referencias de la cita textual con las que propone el modelo,
 * descartando las del modelo que no aparecen en el texto de la página.
 */
export function collectClaimReferences(quote: string, modelEvidence: string[], pageText: string): References {
  const refs = extractReferences(quote)
  const pageRefs = extractReferences(pageText)
  const normalizedPage = normalizeForMatch(pageText)

  for (const item of modelEvidence) {
    const found = extractReferences(item)
    const buckets = Object.keys(found) as Bucket[]
    const recognized = buckets.some((b) => found[b].length > 0)

    if (recognized) {
      for (const bucket of buckets) {
        for (const ref of found[bucket]) {
          if (pageRefs[bucket].includes(ref)) pushUnique(refs[bucket], ref)
        }
      }
    } else if (item.trim() && normalizedPage.includes(normalizeForMatch(item))) {
      pushUnique(refs.other, item.trim())
    }
  }
  return refs
}

export function normalizeForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/-\n/g, '')
    .replace(/[‐‑‒–—−]/g, '-')
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
}

function canonicalKind(kind: string): string {
  const k = kind.toLowerCase()
  if (k.startsWith('fig')) return 'Figure'
  return capitalize(k)
}

function capitalize(s: string): string {
  return s
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
}

function pushUnique(list: string[], value: string) {
  if (!list.includes(value)) list.push(value)
}
