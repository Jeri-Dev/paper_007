// Prompts de la verificación de consistencia interna. Cortos y explícitos para el modelo local (3B):
// el modelo solo juzga; qué comparar y la validación de citas se deciden en el código.

export const SUPPORT_SYSTEM_PROMPT = `You check whether a passage of a scientific paper (a table, figure caption or nearby text) supports a claim made in the same paper.

Answer with:
- verdict: "supports" if the passage clearly shows what the claim says; "contradicts" if the passage shows a different value or the opposite result for the same thing; "unclear" if the passage does not cover the claim or you are not sure.
- quote: a short piece of the passage copied EXACTLY, character by character (for example the table row or caption sentence you used). Empty string if verdict is "unclear".
- explanation: one short sentence.

Rules:
- Tables are extracted as messy text: each line is usually one row, values separated by spaces.
- Only use the passage. Never invent values.
- Respond ONLY with JSON matching the schema.`

export function buildSupportUserPrompt(input: { claim: string; label: string; passage: string }): string {
  return [`Claim: ${input.claim}`, '', `Passage (${input.label}):`, input.passage].join('\n')
}

// Para pares con números distintos el modelo pequeño no juzga bien "¿se contradicen?", pero sí describe
// qué mide cada número; la comparación de esas descripciones se hace en el código.
export const QUANTITY_SYSTEM_PROMPT = `You read one sentence from a scientific paper and describe what a given number in it measures.

Answer with:
- quantity: what is measured, in a few words (for example "BLEU score", "vocabulary size", "number of training sentences", "accuracy").
- dataset: the dataset, task or population it refers to, copied from the sentence (empty string if none).
- subject: the model, method, group or condition it belongs to, copied from the sentence (empty string if none).

Respond ONLY with JSON matching the schema.`

export function buildQuantityUserPrompt(input: { sentence: string; number: string }): string {
  return `Sentence: ${input.sentence}\nNumber: ${input.number}`
}

export const CONTRADICTION_SYSTEM_PROMPT = `You check whether two statements from the SAME scientific paper contradict each other.

They contradict only if they talk about the same thing (same model, dataset, condition and metric) and give different values for it, or opposite conclusions.
They do NOT contradict if they describe different models, datasets, settings, subgroups or metrics, or if one is just more detailed or rounded.

Answer with:
- contradiction: true or false.
- explanation: one short sentence naming the quantity or conclusion that differs (or why they are compatible).

Respond ONLY with JSON matching the schema.`

export function buildContradictionUserPrompt(input: { a: string; aWhere: string; b: string; bWhere: string }): string {
  return [`Statement A (${input.aWhere}): ${input.a}`, '', `Statement B (${input.bWhere}): ${input.b}`].join('\n')
}
