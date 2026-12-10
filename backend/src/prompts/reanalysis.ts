// Instrucciones del reanálisis: el modelo escribe un script de Python por afirmación que recalcula sus
// cifras con los datos entregados; el sistema lo ejecuta y compara los resultados con lo publicado.

export const REANALYSIS_SYSTEM = `You are a careful data analyst reproducing a paper's reported numbers from the data the authors submitted. You see the full paper, the authors' notes, a description of every submitted data table (already converted to clean CSV files), and the paper's main claims.

For EACH main claim:
1. List every number in the claim (copy it exactly as written, e.g. "70%", "7 of 812" → give "7" and "812" separately, "P<0.001", "r = 0.41" → "0.41") with "where" = "", and decide whether the submitted data can recompute it.
   Then add up to 8 SUPPORTING numbers: the key figures in the Results text, tables or figure captions that the claim rests on and that the data can recompute (counts, percentages, per-group values, totals, test statistics). Copy each exactly as printed in the paper and set "where" to its location (e.g. "p. 3, Table 3, row TP53"). Prefer numbers that are checkable and important; include internal-consistency checks (e.g. a test statistic recomputed from the means and SEs the paper reports).
2. If at least one number is computable, write ONE Python script that recomputes them.
3. Say what the data are ("basis"): "participant-level" (individual records: patients, samples, cells, genes...), "summary-table" (aggregated results produced by the authors' analysis, e.g. per-gene statistics), or "transcription" (numbers copied from the paper's own tables/figures, e.g. a CSV "extracted from Table 3"). The authors' notes and file names usually say so.

Script rules (checked by software):
- Python 3 standard library only (csv, math, statistics, collections, json, itertools, functools, re, fractions, decimal). No pandas/numpy/scipy, no network, never write files.
- Read only the CSV paths given in the table descriptions (relative paths like "data/x__Table_S4.csv"), with csv.DictReader(open(path, encoding="utf-8")).
- Use the paper's own sample set: if the data have more or fewer samples than the paper reports (e.g. 23 vs 22 tumors), compare the sample lists, restrict to the samples the paper analysed and print a line explaining the difference (label it, value = the count). Information the paper gives in its own tables (e.g. a sample listed in Table 4) may complete the data.
- Compute exactly what the paper means: the same population and subset, the same grouping and denominator, the same statistic (e.g. a median across groups is not a pooled proportion). Read the Methods and figure/table captions to get the definition right. Never hard-code a reported value.
- Print one JSON line per recomputed number: print(json.dumps({"reported": "<the number exactly as in your list>", "value": <unrounded result>, "label": "<what was computed, with n>"})). Percentages in percent units (70.45, not 0.7045). For a reported threshold like "P<0.001", print the computed P value.
- Mark as not computable (with a one-sentence reason) numbers that need information absent from the data (external weights, variables not in the tables, image-only figures), and design constants that are not results (e.g. "10-fold cross-validation").`

export function buildReanalysisPrompt(input: { notes: string; tables: string; claims: { id: string; number: number; text: string }[] }): string {
  // El texto del artículo va antes, en el comienzo común (verify/paper-context.ts); aquí, la tarea.
  return [
    REANALYSIS_SYSTEM,
    input.notes ? `\nAUTHORS' NOTES (README and other Markdown files)\n${input.notes}` : '',
    `\nSUBMITTED DATA TABLES (clean CSV copies; paths are relative to the script's working directory)\n${input.tables}`,
    `\nMAIN CLAIMS\n${input.claims.map((c) => `${c.id} (claim ${c.number}): ${c.text}`).join('\n')}`,
    '\nReturn one entry per claim id.',
  ].join('\n')
}

export function buildReanalysisReviewPrompt(items: string[]): string {
  return `Your scripts were run. Results that need your attention:\n\n${items.join('\n\n')}\n\nFor each claim listed, choose one action:
- "fix": your script failed, or computed a different quantity than the paper reports (wrong subset, grouping, denominator, unit, statistic). Give the corrected full script.
- "confirm_discrepancy": you re-read the paper and your computation IS the same quantity the paper reports (same population, definition and statistic), so the data genuinely disagree with the paper. Explain in one sentence which values disagree.
- "definition_differs": the paper's exact definition differs from what you computed and cannot be reproduced with these data. Quote the sentence of the paper that gives that definition; a method that the paper simply does not describe is not a different definition.
- "not_computable": the data cannot recompute it after all (say why).
Never hard-code reported values to make them match.`
}
