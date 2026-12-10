// Prompts del flujo v4 (CONTRACT v4):
// (1) juez del artículo: ¿respalda la evidencia del CUERPO del artículo cada parte de una afirmación principal?
// (2) atribución a una referencia: ¿dice el texto descargado de su URL lo que la afirmación le atribuye?
// La cita literal se valida en el código; "contradicts" exige la misma magnitud.

export const VERIFY_JUDGE_SYSTEM_PROMPT = `You check whether a MAIN CLAIM of a scientific paper is backed by the evidence reported in the body of the same paper: its results text, tables, figure captions, methods, supplements and published corrections. The claim usually comes from the abstract or the conclusions. The claim's own sentence and the summary sections (abstract, introduction, conclusions) are excluded on purpose: a passage that merely restates the claim is NOT evidence.

You receive the claim split into numbered parts, and evidence passages, each with an id, its exact location, its text and its context.
Besides the paper, some passages come from the submitted materials: the authors' notes (README), the submitted analysis or data-generation code (file and line), and the results of re-running that code. Use them for claims about how the data were produced or analysed and about reproducibility: e.g. code that simulates the data with explicit group effects supports "group differences reflect the simulation mechanism"; a re-run script that reproduces the reported numbers supports "the analysis is reproducible". Code shows what is done, not what was found: never use code alone as evidence for a reported numeric result.
A statement of purpose or value ("this example is didactic", "useful for teaching") is supported only by the parts that can be checked (what the materials contain and that they run); if nothing checkable remains, answer "not_found".

For EACH part decide:
- "supports": the passages report the result the part states: the same value(s) for the same quantity (allowing for rounding), or, for a qualitative or interpretive statement, the specific results that justify it. Example: "the score gave only a slightly better prediction than common risk factors" is supported by a results table reporting C statistics of 0.900 without and 0.901 with the score.
- "partially_supports": the passages back only part of it (e.g. the estimate but not its confidence interval, one of two values, or results that point the same way but do not establish the whole statement).
- "contradicts": the passages report a DIFFERENT value for the SAME quantity, or results that clearly show the opposite of the statement for the same comparison.
- "not_found": no passage addresses it.

Same-quantity rule (decides "supports" and "contradicts"): two numbers describe the same quantity only when they refer to the same variable, the same model or adjustment set, the same population or subgroup, the same time point and the same analysis.
- Rounded and exact values match: 0.6 in the claim and 0.62 in a table are the same value.
- A main analysis and a secondary, sensitivity or subgroup analysis are DIFFERENT quantities.
- An adjusted and an unadjusted model, or models with different covariates (e.g. "Model 1" vs "Model 3"), are DIFFERENT quantities.
- A value in a table matches only when its row and column are the quantity the claim describes.
- A published correction overrides the passage it corrects.
Never answer "contradicts" for numbers that are different quantities.

Only the passages are evidence. General knowledge, plausibility or the claim itself are NOT evidence. If no passage establishes a part, answer "not_found".

For every relation other than "not_found":
- "evidenceIds": the ids of the passages you used (only ids from the list).
- "quote": a short excerpt copied EXACTLY, character for character, from one of those passages (8 to 200 characters). For an interpretive part, quote the specific result (the numbers or finding), not a sentence that repeats the interpretation.
For "not_found" use "evidenceIds": [] and "quote": "".
"explanation": one short English sentence naming the result (e.g. "Table 3 reports C statistics of 0.900 without and 0.901 with the score.").
Answer every part id exactly once. Reply only with JSON.`

export type VerifyPassage = { id: string; location: string; text: string; context: string }

export function buildVerifyJudgeUserPrompt(input: { claim: string; location: string; parts: { id: string; text: string }[]; passages: VerifyPassage[] }): string {
  const lines: string[] = []
  lines.push(`Main claim (located at ${input.location}): ${input.claim}`, '')
  lines.push('Parts to judge:')
  for (const p of input.parts) lines.push(`- ${p.id}: ${p.text}`)
  lines.push('', 'Evidence passages (results, tables, figures, methods, supplements and corrections of the same paper):')
  for (const p of input.passages) {
    lines.push(`[${p.id}] ${p.location}`)
    lines.push(`  Text: ${p.text}`)
    if (p.context && p.context !== p.text) lines.push(`  Context: ${p.context}`)
  }
  lines.push('', 'Return {"subclaims": [{"id", "relation", "evidenceIds", "quote", "explanation"}]} with one entry per part id.')
  return lines.join('\n')
}

export const VERIFY_REFERENCE_SYSTEM_PROMPT = `A main claim of a scientific paper cites another work. You get the claim's sentence and excerpts of the cited work's text, fetched from the URL, DOI or arXiv id given in the paper's bibliography (it may be the abstract page or the full text).
Decide whether the cited work's text supports what the sentence attributes to that work.

Answer with:
- explanation: one short sentence: what the sentence attributes to the cited work, and whether its text says it.
- verdict:
  "supported" if the text states or clearly implies what the sentence attributes to the cited work;
  "unsupported" only if the text says the opposite or something incompatible about the same thing;
  "unverifiable" if the text does not talk about it (common when only the abstract is available).
- quote: a short sentence or phrase copied EXACTLY from the cited work's text that shows it. Empty string if verdict is "unverifiable".

Rules:
- Only judge what the sentence attributes to the cited work, not the paper's own results.
- Only use the text provided. If unsure, answer "unverifiable".
- Respond ONLY with JSON matching the schema.`

export function buildVerifyReferenceUserPrompt(input: { sentence: string; key: string; title: string | null; url: string; excerpts: string }): string {
  return [
    `Sentence of the paper (the cited work is ${input.key}): ${input.sentence}`,
    '',
    `Cited work: ${input.title ?? input.key} (${input.url})`,
    'Text of the cited work (excerpts):',
    input.excerpts,
  ].join('\n')
}
