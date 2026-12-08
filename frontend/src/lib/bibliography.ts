import type { BibliographyEntry } from '@/lib/api'

/** "A, B, C et al." for long author lists. */
export function formatAuthors(authors: string[], max = 3): string {
  if (authors.length <= max) return authors.join(', ')
  return `${authors.slice(0, max).join(', ')} et al.`
}

export type EntryLink = { label: string; href: string }

/** External links for an entry. Only http(s) URLs are ever rendered. */
export function entryLinks(entry: BibliographyEntry): EntryLink[] {
  const links: EntryLink[] = []
  if (entry.doi) {
    const doi = entry.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i, '')
    links.push({ label: `DOI ${doi}`, href: `https://doi.org/${doi}` })
  }
  if (entry.arxivId) {
    const id = entry.arxivId.trim().replace(/^arxiv:\s*/i, '')
    links.push({ label: `arXiv ${id}`, href: `https://arxiv.org/abs/${id}` })
  }
  if (entry.url && /^https?:\/\//i.test(entry.url.trim())) {
    const href = entry.url.trim()
    if (!links.some((l) => l.href === href)) links.push({ label: hostOf(href), href })
  }
  return links
}

function hostOf(url: string): string {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return 'Link'
  }
}

/** No identifier and no title: the web-verification step will have to search for it. */
export const needsLookup = (entry: BibliographyEntry) => !entry.doi && !entry.arxivId && !entry.url && !entry.title

export function matchesQuery(entry: BibliographyEntry, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [entry.key, entry.title, entry.raw, entry.venue, entry.doi, entry.arxivId, entry.year?.toString(), ...entry.authors]
    .filter(Boolean)
    .some((field) => field!.toLowerCase().includes(q))
}

/** Loose comparison between a citation string in a claim and an entry key ("[12]" vs "12"). */
export const normalizeKey = (key: string) => key.toLowerCase().replace(/[\s[\]()]/g, '')

/** [10, 11, 12, 15] -> "p. 10–12, 15" */
export function formatPageRanges(pages: number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b)
  const ranges: string[] = []
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]
    while (sorted[i + 1] === sorted[i] + 1) i++
    ranges.push(start === sorted[i] ? `${start}` : `${start}–${sorted[i]}`)
  }
  return `p. ${ranges.join(', ')}`
}
