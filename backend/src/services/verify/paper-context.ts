// Comienzo común de las llamadas que leen el artículo completo (verificación con el artículo y
// reanálisis): el mismo rol y el mismo texto, byte a byte, para que el proveedor lo lea de su caché de
// prompts a partir de la segunda llamada. Las instrucciones de cada tarea van después, en el mensaje del usuario.

import type { ChatMessage } from '../../lib/llm.js'
import type { PdfDocument } from '../../lib/pdf.js'

export const REVIEWER_ROLE =
  'You are a meticulous scientific reviewer working on one paper. Its full text follows, page by page with [Page N] markers. The task and its rules come in the next message; follow them exactly and answer only with JSON.'

/** Texto máximo del artículo que se envía completo (por encima, la verificación usa fragmentos). */
export const MAX_PAPER_CHARS = 400_000

/** Texto del artículo página a página ("[Page N]"), recortado a MAX_PAPER_CHARS. */
export function paperText(pdf: PdfDocument): string {
  const body = pdf.pages.map((p) => `[Page ${p.page}]\n${p.text}`).join('\n\n')
  const text = `PAPER${pdf.title ? `: ${pdf.title}` : ''}\n\n${body}`
  return text.length > MAX_PAPER_CHARS ? `${text.slice(0, MAX_PAPER_CHARS)}\n[…truncated]` : text
}

/** ¿Cabe el artículo completo? */
export function paperFits(pdf: PdfDocument): boolean {
  return pdf.pages.reduce((n, p) => n + p.text.length + 16, 0) <= MAX_PAPER_CHARS
}

/** Rol + texto del artículo (marcado para la caché de prompts). */
export function paperPrefix(pdf: PdfDocument): ChatMessage[] {
  return [
    { role: 'system', content: REVIEWER_ROLE },
    { role: 'system', content: paperText(pdf), cache: true },
  ]
}
