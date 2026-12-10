// Tablas suplementarias entregadas como datos: el modelo no debe decir que faltan. Se reconocen por el
// nombre de la hoja ("Table S7") o del archivo ("supplementary_table_02.xlsx").

/** "Table S7" (hoja) y "supplementary_table_02.xlsx" (archivo) → "supp7", "supp2". */
export function submittedTableIds(files: string[]): Set<string> {
  const ids = new Set<string>()
  for (const f of files) {
    for (const m of f.matchAll(/\btables?\s*S(\d+)/gi)) ids.add(`supp${Number(m[1])}`)
    for (const m of f.matchAll(/supp\w*?[_\s-]*tables?[_\s-]*0*(\d+)/gi)) ids.add(`supp${Number(m[1])}`)
  }
  return ids
}

const MISSING = /\bnot (?:available|provided|submitted|supplied|included|given)\b|\bmissing\b|\babsent\b|\bunavailable\b/i

/** ¿Dice el texto que falta una tabla suplementaria que sí se entregó? */
export function claimsSubmittedTableMissing(text: string, submitted: Set<string>): boolean {
  if (submitted.size === 0 || !MISSING.test(text)) return false
  for (const m of text.matchAll(/\b(?:supplementary\s+tables?|tables?\s+S)\s*(\d+)(?:\s*(?:and|,|&)\s*S?(\d+))?/gi)) {
    if (submitted.has(`supp${Number(m[1])}`) || (m[2] && submitted.has(`supp${Number(m[2])}`))) return true
  }
  return false
}
