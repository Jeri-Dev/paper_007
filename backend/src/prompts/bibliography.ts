// Prompt corto y explícito: el modelo local (3B) solo separa autores, título y revista.
// Los identificadores (DOI, URL, arXiv, año) salen de expresiones regulares, nunca del modelo.

export const BIBLIOGRAPHY_SYSTEM_PROMPT = `You split bibliography entries of a scientific paper into fields.

For EACH entry return:
- index: the number after "E" (E3 -> 3).
- authors: the author names in order, copied exactly as written. Do not include "et al.". Empty list if none.
- title: the title of the cited work, copied exactly as written, without quotes. null if there is no title.
- venue: the journal, conference, book, publisher or "arXiv preprint", copied exactly as written. null if none.

Rules:
- Copy text exactly from the entry. Never invent, translate or complete anything.
- Do not output years, pages, DOIs or URLs.
- Return one item per entry, in the same order.
- Respond ONLY with JSON matching the schema.

Example
E1: Jimmy Lei Ba, Jamie Ryan Kiros, and Geoffrey E Hinton. Layer normalization. arXiv preprint arXiv:1607.06450, 2016.
E2: Smith, J. A., & Lee, K. (2020). Deep models of soil carbon. Nature Geoscience, 13(4), 1-9.
Output:
{"entries": [
  {"index": 1, "authors": ["Jimmy Lei Ba", "Jamie Ryan Kiros", "Geoffrey E Hinton"], "title": "Layer normalization", "venue": "arXiv preprint"},
  {"index": 2, "authors": ["Smith, J. A.", "Lee, K."], "title": "Deep models of soil carbon", "venue": "Nature Geoscience"}
]}`

export function buildBibliographyUserPrompt(entries: string[]): string {
  return ['Entries:', ...entries.map((raw, i) => `E${i + 1}: ${raw}`)].join('\n')
}
