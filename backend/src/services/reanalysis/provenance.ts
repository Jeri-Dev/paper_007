// Procedencia de los datos según las notas de los autores (README): un archivo que "transcribe" una tabla o
// que son "CSV extracts" de las cifras publicadas no es evidencia independiente de esas cifras.

import type { ContextDocument } from '../checks/types.js'

const TRANSCRIPTION =
  /\b(?:transcribe[sd]?|transcription|extracts?|extracted|copied|made from the (?:paper|article)['’]?s?\b|taken from the (?:paper|article|table|figure)|from the (?:paper|article)['’]s published)/i

/** Archivos de datos (rutas) que el README describe como transcripciones o extractos del propio artículo. */
export function transcribedFiles(paths: string[], docs: ContextDocument[]): Set<string> {
  const out = new Set<string>()
  for (const doc of docs) {
    for (const line of doc.text.split('\n')) {
      if (!TRANSCRIPTION.test(line)) continue
      const lower = line.toLowerCase()
      for (const p of paths) {
        const base = p.split('/').at(-1)!.toLowerCase()
        const ext = base.split('.').at(-1)!
        // El archivo por su nombre, o "CSV extracts…" / "CSVs made from…" para todos los de ese formato.
        if (lower.includes(base) || new RegExp(`\\b${ext}s?\\b`).test(lower)) out.add(p)
      }
    }
  }
  return out
}
