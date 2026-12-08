import { posix } from 'node:path'
import * as z from 'zod'
import {
  classifyPath,
  inspectCsv,
  inspectMarkdown,
  inspectRScript,
  inspectXlsx,
  type SubmissionFile,
  type UploadKind,
} from '../lib/inventory.js'
import { countPdfPages, isPdf, readPdf, type PdfDocument } from '../lib/pdf.js'
import { createSubmissionDir, sanitizeRelativePath, writeSubmissionFile } from '../lib/storage.js'

export type Submission = {
  /** Nombre del directorio del envío (en una revisión: `<reviewId>/<paperId>`). */
  id: string
  /** Ruta del PDF principal. */
  paperFile: string
  files: SubmissionFile[]
  ignored: { path: string; reason: string }[]
}

export type UploadedFile = {
  /** Ruta relativa indicada por el cliente (o el nombre del archivo). */
  path: string
  file: File
}

export type PreparedSubmission = {
  paperId: string
  fileName: string
  pdf: PdfDocument
  submission: Submission
  /** Directorio del envío en disco. */
  dir: string
  warnings: string[]
}

/** Error de validación del envío; la ruta lo convierte en una respuesta HTTP con `status`. */
export class SubmissionError extends Error {
  constructor(message: string, readonly status: 400 | 415 | 422) {
    super(message)
  }
}

/** Manifiesto de `POST /reviews`: agrupa los archivos del campo `files` en artículos (ver CONTRACT.md §1). */
export type Manifest = {
  papers: {
    paperId?: string
    paperFile?: string
    files: { index: number; path: string }[]
  }[]
}

/** Archivos de un artículo antes de validarlos. */
export type PaperUpload = {
  paperId?: string
  paperFile?: string
  files: UploadedFile[]
  /** Archivos del envío que el manifiesto no asigna a ningún artículo (se listan como ignorados). */
  unassigned?: string[]
}

const SUPPLEMENT_NAME = /supp|supplement|appendix|\bsi\b/i

type Accepted = { path: string; kind: UploadKind; bytes: Uint8Array }

type Classified = { accepted: Accepted[]; ignored: Submission['ignored'] }

/**
 * Valida y guarda en disco los archivos de un envío (formato de `/papers/claims`), elige el PDF
 * principal y lo lee. `single` indica el formato antiguo (un único campo `file`).
 */
export async function prepareSubmission(input: {
  files: UploadedFile[]
  paperFile?: string
  paperId?: string
  single?: boolean
}): Promise<PreparedSubmission> {
  const warnings: string[] = []
  const { accepted, ignored } = await classifyUploads(input.files)
  const { main, pdf } = await selectMainPdf(accepted, input.paperFile, warnings, input.single ? null : 'The submission')

  const fileName = posix.basename(main.path)
  const paperId = sanitizeId(input.paperId ?? fileName.replace(/\.pdf$/i, ''))

  const { id, dir } = await createSubmissionDir(paperId)
  const files = await storeFiles(dir, accepted, main, warnings)

  console.log(`[${paperId}] envío ${id}: ${files.length} archivo(s), ${ignored.length} ignorado(s), artículo ${main.path}`)
  return { paperId, fileName, pdf, submission: { id, paperFile: main.path, files, ignored }, dir, warnings }
}

// --- Revisiones de colecciones ---

const manifestSchema = z.object({
  papers: z
    .array(
      z.object({
        paperId: z.string().nullish(),
        paperFile: z.string().nullish(),
        files: z.array(z.object({ index: z.number().int().min(0), path: z.string().nullish() })).min(1),
      }),
    )
    .min(1),
})

/** Valida el JSON del campo `manifest`. Los errores (en inglés) se devuelven como 400. */
export function parseManifest(raw: string, fileCount: number): Manifest {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    throw new SubmissionError('The "manifest" field is not valid JSON', 400)
  }
  const parsed = manifestSchema.safeParse(data)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    const where = issue?.path.length ? ` at ${issue.path.join('.')}` : ''
    throw new SubmissionError(`Invalid manifest${where}: ${issue?.message ?? 'unexpected shape'}`, 400)
  }
  return {
    papers: parsed.data.papers.map((paper, p) => {
      for (const f of paper.files) {
        if (f.index >= fileCount) {
          throw new SubmissionError(
            `Invalid manifest: paper ${p + 1} references file index ${f.index}, but only ${fileCount} file(s) were sent`,
            400,
          )
        }
      }
      return {
        ...(paper.paperId?.trim() ? { paperId: paper.paperId.trim() } : {}),
        ...(paper.paperFile?.trim() ? { paperFile: paper.paperFile.trim() } : {}),
        files: paper.files.map((f) => ({ index: f.index, path: f.path?.trim() ?? '' })),
      }
    }),
  }
}

/**
 * Agrupa los archivos subidos en artículos según el manifiesto. Sin manifiesto, todos forman un
 * único artículo (con `paperId`/`paperFile` opcionales, como en `/papers/claims`).
 */
export function groupUploads(
  uploads: UploadedFile[],
  manifest: Manifest | null,
  fallback: { paperId?: string; paperFile?: string } = {},
): PaperUpload[] {
  if (!manifest) return [{ ...fallback, files: uploads }]

  const used = new Set<number>()
  const groups: PaperUpload[] = manifest.papers.map((paper) => ({
    ...(paper.paperId ? { paperId: paper.paperId } : {}),
    ...(paper.paperFile ? { paperFile: paper.paperFile } : {}),
    files: paper.files.map(({ index, path }) => {
      const upload = uploads[index]
      if (!upload) throw new SubmissionError(`Invalid manifest: file index ${index} does not exist`, 400)
      used.add(index)
      return { file: upload.file, path: path || upload.path || upload.file.name }
    }),
  }))

  const unassigned = uploads.filter((_, i) => !used.has(i)).map((u) => sanitizeRelativePath(u.path || u.file.name))
  if (unassigned.length > 0) groups[0]!.unassigned = unassigned
  return groups
}

/** IDs saneados y únicos dentro de la revisión (sin distinguir mayúsculas): "paper", "paper-2", "paper-3"… */
export function uniquePaperIds(candidates: string[]): string[] {
  const used = new Set<string>()
  return candidates.map((candidate) => {
    const base = sanitizeId(candidate)
    let id = base
    for (let n = 2; used.has(id.toLowerCase()); n++) id = `${base}-${n}`
    used.add(id.toLowerCase())
    return id
  })
}

export type PreparedPaper = {
  paperId: string
  fileName: string
  title: string | null
  totalPages: number
  submission: Submission
  /** Avisos del envío (p. ej. paperFile no encontrado, hoja de cálculo ilegible). */
  warnings: string[]
}

/**
 * Valida todos los artículos de una revisión antes de escribir nada (un error → 400/422 sin basura en
 * disco) y después guarda sus archivos en `filesDirOf(paperId)` con su inventario.
 */
export async function prepareReviewPapers(input: {
  reviewId: string
  groups: PaperUpload[]
  filesDirOf: (paperId: string) => string
}): Promise<PreparedPaper[]> {
  const validated = []
  for (const [i, group] of input.groups.entries()) {
    const label = `Paper ${i + 1}${group.paperId ? ` (${group.paperId})` : ''}`
    const warnings: string[] = []
    const { accepted, ignored } = await classifyUploads(group.files)
    for (const path of group.unassigned ?? []) ignored.push({ path, reason: 'not assigned to any paper in the manifest' })
    const { main, pdf } = await selectMainPdf(accepted, group.paperFile, warnings, label)
    validated.push({ group, accepted, ignored, main, pdf, warnings })
  }

  const ids = uniquePaperIds(validated.map((v) => v.group.paperId ?? posix.basename(v.main.path).replace(/\.pdf$/i, '')))

  const prepared: PreparedPaper[] = []
  for (const [i, { accepted, ignored, main, pdf, warnings }] of validated.entries()) {
    const paperId = ids[i]!
    const files = await storeFiles(input.filesDirOf(paperId), accepted, main, warnings)
    prepared.push({
      paperId,
      fileName: posix.basename(main.path),
      title: pdf.title,
      totalPages: pdf.totalPages,
      submission: { id: `${input.reviewId}/${paperId}`, paperFile: main.path, files, ignored },
      warnings,
    })
    console.log(`[${input.reviewId}/${paperId}] ${files.length} archivo(s), ${ignored.length} ignorado(s), artículo ${main.path}`)
  }
  return prepared
}

// --- Piezas comunes ---

/** Clasifica por extensión, sanea rutas y comprueba la firma de los PDF. */
async function classifyUploads(files: UploadedFile[]): Promise<Classified> {
  const ignored: Submission['ignored'] = []
  const accepted: Accepted[] = []
  const usedPaths = new Set<string>()

  for (const [i, { path: rawPath, file }] of files.entries()) {
    const path = uniquePath(sanitizeRelativePath(rawPath) || sanitizeRelativePath(file.name) || `file-${i + 1}`, usedPaths)
    const kind = classifyPath(path)
    if ('ignored' in kind) {
      ignored.push({ path, reason: kind.ignored })
      continue
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (kind.kind === 'pdf' && !isPdf(bytes)) {
      ignored.push({ path, reason: 'not a valid PDF (missing the %PDF- signature)' })
      continue
    }
    accepted.push({ path, kind: kind.kind, bytes })
  }
  return { accepted, ignored }
}

/** Elige y lee el PDF principal. `label` = null para el formato antiguo de un único PDF. */
async function selectMainPdf(
  accepted: Accepted[],
  paperFile: string | undefined,
  warnings: string[],
  label: string | null,
): Promise<{ main: Accepted; pdf: PdfDocument }> {
  const pdfs = accepted.filter((f) => f.kind === 'pdf')
  if (pdfs.length === 0) {
    if (label === null) throw new SubmissionError('The file is not a valid PDF', 415)
    throw new SubmissionError(`${label} does not contain any valid PDF: include the paper's PDF`, 400)
  }

  const main = await chooseMainPdf(pdfs, paperFile, warnings)
  try {
    // pdf.js puede quedarse con el buffer: se le pasa una copia.
    return { main, pdf: await readPdf(main.bytes.slice()) }
  } catch (error) {
    throw new SubmissionError(`Could not read the PDF "${main.path}": ${(error as Error).message}`, 422)
  }
}

/** Escribe los archivos aceptados en `dir` y construye su inventario. */
async function storeFiles(dir: string, accepted: Accepted[], main: Accepted, warnings: string[]): Promise<SubmissionFile[]> {
  for (const f of accepted) await writeSubmissionFile(dir, f.path, f.bytes)

  // Solo cuentan los archivos guardados en disco: es lo que tendrá disponible el script al ejecutarse.
  const submittedPaths = accepted.map((f) => f.path)
  const decoder = new TextDecoder('utf-8')
  const files: SubmissionFile[] = []
  for (const f of accepted) {
    const base = { path: f.path, sizeBytes: f.bytes.byteLength }
    switch (f.kind) {
      case 'pdf':
        files.push({ ...base, kind: f === main ? 'paper' : 'supplementary-pdf' })
        break
      case 'csv':
        files.push({ ...base, kind: 'csv', csv: inspectCsv(decoder.decode(f.bytes), f.path) })
        break
      case 'xlsx':
        try {
          files.push({ ...base, kind: 'xlsx', xlsx: await inspectXlsx(f.bytes) })
        } catch (error) {
          warnings.push(`Could not read the spreadsheet "${f.path}": ${(error as Error).message}`)
          files.push({ ...base, kind: 'xlsx' })
        }
        break
      case 'markdown':
        files.push({ ...base, kind: 'markdown', markdown: inspectMarkdown(decoder.decode(f.bytes)) })
        break
      case 'r-script':
        files.push({ ...base, kind: 'r-script', r: inspectRScript(decoder.decode(f.bytes), f.path, submittedPaths) })
        break
      case 'data-other':
        files.push({ ...base, kind: 'data-other' })
        break
    }
  }
  return files
}

/**
 * PDF principal: `paperFile` si es válido; si no, el único PDF; si hay varios, los que no parecen
 * suplementos y, entre ellos, el de más páginas (o el más grande si empatan).
 */
async function chooseMainPdf(pdfs: Accepted[], paperFile: string | undefined, warnings: string[]): Promise<Accepted> {
  if (paperFile?.trim()) {
    const wanted = sanitizeRelativePath(paperFile).toLowerCase()
    const chosen = pdfs.find((p) => p.path.toLowerCase() === wanted)
    if (chosen) return chosen
    warnings.push(`paperFile "${paperFile}" does not match any valid PDF of the submission; the main PDF was chosen automatically`)
  }
  if (pdfs.length === 1) return pdfs[0]!

  const notSupplement = pdfs.filter((p) => !SUPPLEMENT_NAME.test(p.path.replace(/[\/_.\-]+/g, ' ')))
  const candidates = notSupplement.length > 0 ? notSupplement : pdfs
  const ranked = await Promise.all(
    candidates.map(async (p) => ({ p, pages: await countPdfPages(p.bytes.slice()).catch(() => 0) })),
  )
  ranked.sort((a, b) => b.pages - a.pages || b.p.bytes.byteLength - a.p.bytes.byteLength)
  return ranked[0]!.p
}

/** Evita que dos archivos acaben en la misma ruta ("datos.csv" → "datos (2).csv"). */
function uniquePath(path: string, used: Set<string>): string {
  let candidate = path
  const ext = posix.extname(path)
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${path.slice(0, path.length - ext.length)} (${n})${ext}`
  used.add(candidate.toLowerCase())
  return candidate
}

/** Solo letras, números, '_', '.', '-'; nunca empieza por '.' (evita '.' y '..' como nombre de carpeta). */
export function sanitizeId(value: string): string {
  const id = value
    .trim()
    .replace(/[^\w.-]+/g, '_')
    .replace(/^[._-]+/, '')
    .slice(0, 80)
    .replace(/[.]+$/, '')
  return id || 'paper'
}
