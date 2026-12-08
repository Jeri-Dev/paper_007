// Prompt de la comprobación de atribuciones: ¿dice el resumen del trabajo citado lo que el artículo le atribuye?
// Corto y explícito para el modelo local; la cita del resumen se valida literalmente en el código.

export const ATTRIBUTION_SYSTEM_PROMPT = `A scientific paper cites a reference in a sentence. You get the sentence and the abstract of the cited work.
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
