// Utilidades de los tests del registro de evidencias.

import { readFileSync } from 'node:fs'
import type { PdfDocument } from '../src/lib/pdf.js'
import { normalizeForMatch } from '../src/lib/references.js'
import type { Evidence } from '../src/services/evidence/types.js'

export const EVIDENCE_FIXTURES = new URL('./fixtures/evidence/', import.meta.url)

/** "PDF" a partir de un texto con páginas separadas por "=====PAGE=====" (como lo devuelve unpdf). */
export function pdfFromText(text: string, title: string | null = null): PdfDocument {
  const pages = text
    .replace(/\r\n/g, '\n')
    .split(/\n?=====PAGE=====\n/)
    .map((t, i) => ({ page: i + 1, text: t.trim() }))
  return { title, totalPages: pages.length, pages, tables: [] }
}

export function fixturePdf(name: string): PdfDocument {
  return pdfFromText(readFileSync(new URL(name, EVIDENCE_FIXTURES), 'utf8'))
}

/** Busca la evidencia cuyo texto (normalizado) contiene `fragment`. */
export function findEvidence(items: Evidence[], fragment: string): Evidence | undefined {
  const f = normalizeForMatch(fragment)
  return items.find((e) => normalizeForMatch(e.text).includes(f))
}
