// Prompt para decidir si una afirmación habla de los datos del propio estudio (verificación de datos).

export const DATA_RELATED_SYSTEM_PROMPT = `You classify one sentence from a scientific paper.
Answer true if the sentence reports a number that the authors obtained from THEIR OWN data or analysis:
a sample size, a mean, a percentage, a difference, a correlation, a p-value, variance explained, a model estimate.
Answer false if the number comes from other studies, is a setting chosen by the authors (dose, duration, threshold, hyperparameter), or is general knowledge.
Examples:
"The model explained 40% of the variance in yield." -> true
"Mean blood pressure fell by 6.1 mmHg." -> true
"Earlier surveys estimated a prevalence of 12%." -> false
"Patients received 20 mg daily." -> false
Return JSON only.`

export function buildDataRelatedPrompt(input: { statement: string; section: string | null; variables: string[] }): string {
  const lines = [`Section: ${input.section ?? 'unknown'}`, `Sentence: ${input.statement}`]
  if (input.variables.length > 0) lines.push(`Variables in the study data: ${input.variables.slice(0, 30).join(', ')}`)
  lines.push("Is this a number obtained from the authors' own data or analysis?")
  return lines.join('\n')
}
