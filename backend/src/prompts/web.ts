// Prompts de la verificación web: consultas de búsqueda y juicio de una afirmación con las fuentes.
// El vocabulario del juez (supported/contradicted/unverifiable) se traduce en checks/web.ts a los tres estados de CONTRACT v2.1.

export const WEB_QUERY_SYSTEM_PROMPT = `You write web search queries to fact-check claims from a scientific paper.
For each numbered claim write ONE short query (4 to 10 words) with its key terms: names, methods, datasets, quantities.
Do not copy the whole claim. Do not add quotes or operators. Return JSON only.`

export function buildWebQueryPrompt(input: { title: string | null; claims: { index: number; statement: string }[] }): string {
  const lines = [`Paper: ${input.title ?? 'unknown'}`, 'Claims:']
  for (const c of input.claims) lines.push(`${c.index}. ${c.statement}`)
  return lines.join('\n')
}

export const WEB_JUDGE_SYSTEM_PROMPT = `You check one claim from a scientific paper against web sources written by OTHER people.
Decide:
- "supported": a source states the same fact or value.
- "contradicted": a source states a different value or the opposite.
- "unverifiable": the sources do not address the claim.
Copy "quote" EXACTLY, word for word, from the chosen source (one sentence, at least 8 words). Use "" and source 0 when unverifiable.
Keep "explanation" to one short English sentence. Return JSON only.`

export function buildWebJudgePrompt(input: { claim: string; sources: { index: number; title: string; url: string; text: string }[] }): string {
  const lines = [`Claim: ${input.claim}`, '', 'Sources:']
  for (const s of input.sources) lines.push(`[${s.index}] ${s.title} (${s.url})`, s.text, '')
  lines.push('Is the claim supported, contradicted, or unverifiable by these sources?')
  return lines.join('\n')
}
