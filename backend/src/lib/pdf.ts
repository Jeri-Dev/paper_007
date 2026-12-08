import { extractText, extractTextItems, getDocumentProxy, getMeta } from 'unpdf'

export type PdfPage = { page: number; text: string }

export type PdfDocument = {
  title: string | null
  totalPages: number
  pages: PdfPage[]
}

export function isPdf(bytes: Uint8Array): boolean {
  // Firma "%PDF-"
  return bytes.length > 5 && String.fromCharCode(...bytes.subarray(0, 5)) === '%PDF-'
}

/** Número de páginas sin extraer el texto (para elegir el PDF principal de un envío). */
export async function countPdfPages(bytes: Uint8Array): Promise<number> {
  const pdf = await getDocumentProxy(bytes)
  try {
    return pdf.numPages
  } finally {
    await pdf.loadingTask.destroy()
  }
}

export async function readPdf(bytes: Uint8Array): Promise<PdfDocument> {
  const pdf = await getDocumentProxy(bytes)
  try {
    const { info } = await getMeta(pdf)
    const { totalPages, text } = await extractText(pdf, { mergePages: false })
    const rawTitle = (info as { Title?: unknown } | undefined)?.Title
    const metaTitle = typeof rawTitle === 'string' ? rawTitle.trim() : ''
    let title = isPlausibleTitle(metaTitle) ? metaTitle : null
    if (!title && totalPages > 0) {
      const { items } = await extractTextItems(pdf)
      title = inferTitle(items[0] ?? [])
    }
    return {
      title,
      totalPages,
      pages: text.map((pageText, i) => ({ page: i + 1, text: normalizePageText(pageText) })),
    }
  } finally {
    await pdf.loadingTask.destroy()
  }
}

function normalizePageText(text: string): string {
  return text
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

type TextItem = { str: string; x: number; y: number; fontSize: number; dir: string }

/** Los metadatos suelen traer basura: "Microsoft Word - draft.docx", "untitled", el nombre del archivo... */
function isPlausibleTitle(title: string): boolean {
  if (title.length < 8 || !/\s/.test(title)) return false
  return !/^(untitled|microsoft word|document\d*\b|\S+\.(pdf|docx?|tex)\b)/i.test(title)
}

/** El título es el bloque de líneas con la fuente más grande en la parte alta de la primera página. */
export function inferTitle(items: TextItem[]): string | null {
  const text = items.filter((i) => i.str.trim() && i.dir === 'ltr' && !/arxiv:/i.test(i.str))
  if (text.length === 0) return null

  const ys = text.map((i) => i.y)
  const top = Math.max(...ys)
  const bottom = Math.min(...ys)
  const upper = text.filter((i) => i.y >= bottom + 0.4 * (top - bottom))
  const maxSize = Math.max(...upper.map((i) => i.fontSize))
  // Sin una fuente claramente mayor que la del cuerpo no hay título reconocible.
  const sizes = text.map((i) => i.fontSize).sort((a, b) => a - b)
  const bodySize = sizes[Math.floor(sizes.length / 2)]!
  if (maxSize < bodySize * 1.15) return null

  const big = upper.filter((i) => i.fontSize >= maxSize - 0.5).sort((a, b) => b.y - a.y || a.x - b.x)

  // Solo el primer bloque de líneas contiguas (otro texto grande más abajo no es parte del título).
  const block: TextItem[] = []
  for (const item of big) {
    const last = block.at(-1)
    if (last && last.y - item.y > 2.5 * maxSize) break
    block.push(item)
  }

  const title = block
    .map((i) => i.str)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return title.split(' ').length >= 2 && title.length <= 300 ? title : null
}
