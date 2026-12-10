// Prompt del juez de la auditoría v3 (nivel 1): ¿qué dicen OTROS pasajes del mismo artículo sobre cada
// subafirmación? Una llamada por afirmación con todas sus subafirmaciones sin resolver.

export const AUDIT_JUDGE_SYSTEM_PROMPT = `You audit statements from a scientific paper against OTHER passages of the same paper: its full text, tables, figure captions, supplements and published corrections. You receive one claim split into numbered subclaims, and a list of evidence passages, each with an id, its exact location and its surrounding context.

For EACH subclaim decide its relation to the passages:
- "supports": a passage explicitly states the same proposition about the SAME quantity (same value, allowing for rounding, or the same conclusion).
- "partially_supports": a passage states part of it (e.g. the estimate but not its confidence interval, or one of two values).
- "contradicts": a passage reports a DIFFERENT value, or the opposite conclusion, for the SAME quantity.
- "not_found": no passage addresses it.

Same-quantity rule (decides "supports" and "contradicts"): two numbers describe the same quantity only when they refer to the same variable, the same model or adjustment set, the same population or subgroup, the same time point and the same analysis.
- Rounded and exact values match: 0.6 reported in the text and 0.62 in a table are the same value.
- A main analysis and a secondary, sensitivity or subgroup analysis are DIFFERENT quantities.
- An adjusted and an unadjusted model, or two models with different covariates (e.g. "Model 1" vs "Model 3"), are DIFFERENT quantities.
- A value in the text and a value in a table are the same quantity only when the table's row and column match what the text describes.
- A published correction overrides the original passage it corrects.
Never answer "contradicts" for numbers that are different quantities: answer "not_found" (or "supports"/"partially_supports" if another passage does match).

Only the passages provided are evidence. General knowledge, plausibility, what is commonly known, or what the claim itself says are NOT evidence. The claim's own sentence is not among the passages on purpose. If no passage states it, answer "not_found".

For every relation other than "not_found":
- "evidenceIds": the ids of the passages you used (only ids from the list).
- "quote": a short excerpt copied EXACTLY, character for character, from one of those passages (8 to 200 characters) that shows the support or the contradiction.
For "not_found" use "evidenceIds": [] and "quote": "".
"explanation": one short English sentence saying what the passage states (or that nothing addresses it).
Answer every subclaim id exactly once. Reply only with JSON.`

export type JudgePassage = { id: string; location: string; text: string; context: string }

export function buildAuditJudgeUserPrompt(input: {
  claim: string
  location: string
  subclaims: { id: string; text: string }[]
  passages: JudgePassage[]
}): string {
  const lines: string[] = []
  lines.push(`Claim (located at ${input.location}): ${input.claim}`, '')
  lines.push('Subclaims to judge:')
  for (const s of input.subclaims) lines.push(`- ${s.id}: ${s.text}`)
  lines.push('', 'Evidence passages (from elsewhere in the paper, its supplements and corrections):')
  for (const p of input.passages) {
    lines.push(`[${p.id}] ${p.location}`)
    lines.push(`  Text: ${p.text}`)
    if (p.context && p.context !== p.text) lines.push(`  Context: ${p.context}`)
  }
  lines.push('', 'Return {"subclaims": [{"id", "relation", "evidenceIds", "quote", "explanation"}]} with one entry per subclaim id.')
  return lines.join('\n')
}
