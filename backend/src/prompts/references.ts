// Prompts de la verificación de referencias (CONTRACT v2.8: cada entrada se busca en la web con Tavily).
// (1) Solo si el emparejamiento determinista es dudoso: ¿cuál de los resultados web es el trabajo citado?
// (2) Atribuciones: ¿dice el texto encontrado del trabajo citado (resumen o extracto web) lo que el artículo le atribuye?
// Cortos y explícitos para el modelo local; la cita se valida literalmente en el código.
// El vocabulario del modelo (supported/unsupported/unverifiable) se traduce en el código a los tres estados de CONTRACT v2.1.

export const REFERENCE_MATCH_SYSTEM_PROMPT = `You get one entry from the bibliography of a scientific paper and a numbered list of web search results.
Decide which result is a page ABOUT exactly this work (the same paper, book or report: its abstract page, publisher page, preprint or PDF).

Answer with:
- explanation: one short sentence.
- result: the number of that result, or 0 if none of them is this work.

Rules:
- A page that only cites or mentions the work is NOT it. A different paper with a similar title is NOT it.
- If unsure, answer 0.
- Respond ONLY with JSON matching the schema.`

export function buildReferenceMatchUserPrompt(input: { entry: string; results: { index: number; title: string; url: string; text: string }[] }): string {
  const lines = [`Bibliography entry: ${input.entry}`, '', 'Web results:']
  for (const r of input.results) lines.push(`[${r.index}] ${r.title} (${r.url})`, r.text, '')
  lines.push('Which result is this work? (0 if none)')
  return lines.join('\n')
}

export const ATTRIBUTION_SYSTEM_PROMPT = `A scientific paper cites a reference in a sentence. You get the sentence and the abstract of the cited work (or a short text about it found on the web).
Decide whether the abstract supports what the sentence says about the cited work.

Answer with:
- explanation: one short sentence: what the sentence says about the cited work, and whether the abstract says it.
- verdict:
  "supported" if the abstract states or clearly implies what the sentence attributes to the cited work;
  "unsupported" only if the abstract says the opposite or something incompatible;
  "unverifiable" if the abstract does not talk about it (this is common: abstracts are short).
- quote: a short sentence or phrase copied EXACTLY from the abstract that shows it. Empty string if verdict is "unverifiable".

Rules:
- Only judge what the sentence says about the cited work, not the rest of the sentence.
- Only use the abstract. If unsure, answer "unverifiable".
- Respond ONLY with JSON matching the schema.`

export function buildAttributionUserPrompt(input: { sentence: string; key: string; title: string | null; abstract: string }): string {
  return [
    `Sentence (the cited work is ${input.key}): ${input.sentence}`,
    '',
    `Cited work: ${input.title ?? input.key}`,
    `Abstract: ${input.abstract}`,
  ].join('\n')
}

// Segunda pregunta, más simple, antes de acusar a una cita de no respaldar la afirmación.
export const CONFIRM_CONTRADICTION_SYSTEM_PROMPT = `You get a sentence from a scientific paper that cites a work, and a passage from the abstract of that cited work.
Decide whether the passage says the OPPOSITE of what the sentence says about the cited work (incompatible facts or conclusions).

Answer with:
- explanation: one short sentence.
- contradicts: true only if the passage clearly says the opposite. false if it agrees, talks about something else, or just gives less detail.

Respond ONLY with JSON matching the schema.`

export function buildConfirmContradictionUserPrompt(input: { sentence: string; key: string; passage: string }): string {
  return [`Sentence (the cited work is ${input.key}): ${input.sentence}`, '', `Passage from the abstract of ${input.key}: ${input.passage}`].join('\n')
}
