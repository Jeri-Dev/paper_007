// Sección "Data and code check" del dossier v4 (CONTRACT v4.2): a partir del resultado de la verificación de
// datos (ejecutada con las afirmaciones principales) se resume qué datos y código se aportaron, qué se
// verificó (números reproducidos, scripts que corrieron), qué falló (valores que no coinciden, scripts con
// error y su línea, datos que no se regeneran) y qué no se pudo ejecutar o evaluar, con el motivo.

import { LOG_DIR } from '../checks/data.js'
import type { Finding, RRun, SourceLocation } from '../checks/types.js'
import type { SummarizeDataCheck } from '../review-dossier/interfaces.js'
import type { Citation, DataCodeCheck } from '../review-dossier/types.js'
import { dedupeCitations, sourceCitation } from './citations.js'

const MAX_CITATIONS = 3
const DATA_KINDS = new Set(['csv', 'xlsx', 'data-other'])
const CODE_KINDS = new Set(['r-script', 'python-script'])

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

function sentence(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t) return ''
  return /[.!?…]$/.test(t) ? t : `${t}.`
}

/** Citas de archivos (datos, código, logs): nunca la frase del artículo de la afirmación. */
function fileCitations(paperId: string, sources: SourceLocation[]): Citation[] {
  return dedupeCitations(sources.filter((s) => s.type === 'file').map((s) => sourceCitation(paperId, s))).slice(0, MAX_CITATIONS)
}

/** Título + primera línea del detalle, en una o dos frases cortas. */
function describe(f: Finding, maxDetail = 220): string {
  const first = f.detail.split('\n').find((l) => l.trim()) ?? ''
  const title = sentence(f.title)
  return first && !f.title.includes(first.trim()) ? `${title} ${sentence(clip(first, maxDetail))}` : title
}

/** Título con el archivo y la línea de su primera fuente ("… (README.md:7)."). */
function withPlace(f: Finding): string {
  const file = f.sources.find((s): s is Extract<SourceLocation, { type: 'file' }> => s.type === 'file')
  const title = f.title.replace(/[.\s]+$/, '')
  return file ? `${title} (${file.path}${typeof file.line === 'number' ? `:${file.line}` : ''}).` : `${title}.`
}

export type DataFindingKind =
  | 'reproduced'
  | 'contradicted'
  | 'script-error'
  | 'timeout'
  | 'regeneration-mismatch'
  | 'regenerated'
  | 'deleted-input'
  | 'missing-packages'
  | 'missing-data'
  | 'transcribed'
  | 'restricted-access'
  | 'not-computable'
  | 'supporting-mismatch'
  | 'transcription-match'
  | 'supporting-match'
  | 'unresolved'
  | 'not-reproduced'

/** Tipo de hallazgo de la verificación de datos (por veredicto y por los títulos de checks/data.ts). */
export function dataFindingKind(f: Pick<Finding, 'verdict' | 'title'>): DataFindingKind {
  const t = f.title
  if (f.verdict === 'contradicted') return 'contradicted'
  if (/^Supporting value .+ differs from the value recomputed/.test(t)) return 'supporting-mismatch'
  if (/^Consistent with the transcribed table/.test(t)) return 'transcription-match'
  if (/^Supporting numbers recomputed from the submitted data$/.test(t)) return 'supporting-match'
  if (/^Script .+ failed$/.test(t)) return 'script-error'
  if (/^Script .+ did not finish in time$/.test(t)) return 'timeout'
  if (/ does not reproduce the submitted /.test(t)) return 'regeneration-mismatch'
  if (/ regenerates .+ (?:exactly|with the same values)$/.test(t)) return 'regenerated'
  if (/ deletes the submitted /.test(t)) return 'deleted-input'
  if (/package.? not available/i.test(t)) return 'missing-packages'
  if (/ that (?:was|were) not submitted$/.test(t)) return 'missing-data'
  if (/transcri/i.test(t)) return 'transcribed'
  if (/controlled access|available on request/i.test(t)) return 'restricted-access'
  // Reanálisis (scripts del modelo): lo que los datos no permiten calcular y lo que no se pudo reproducir.
  if (/not computable from the submitted data$/.test(t)) return 'not-computable'
  if (/not reproduced from the submitted data$/.test(t)) return 'unresolved'
  if (f.verdict === 'verified') return 'reproduced'
  return 'not-reproduced'
}

function runReason(run: RRun): string {
  return clip(run.reason ?? (run.status === 'timeout' ? 'timed out' : 'not run'), 200)
}

export const summarizeDataCheck: SummarizeDataCheck = ({ paperId, submission, result, findings }) => {
  const files = submission.files.filter((f) => !f.path.startsWith(`${LOG_DIR}/`) && f.path !== submission.paperFile)
  const provided = {
    data: files.filter((f) => DATA_KINDS.has(f.kind)).map((f) => f.path),
    code: files.filter((f) => CODE_KINDS.has(f.kind)).map((f) => f.path),
  }
  const out: DataCodeCheck = { provided, verified: [], failed: [], notRun: [] }
  const none = provided.data.length === 0 && provided.code.length === 0

  if (!result) {
    out.notRun.push(
      none
        ? { text: 'No data or code files were submitted, so no reported result could be reproduced.', reason: 'No data or code provided' }
        : { text: 'The submitted data and code were not checked in this review.', reason: 'The data and code check was not selected' },
    )
    return out
  }
  if (result.status === 'skipped') {
    out.notRun.push({ text: none ? 'No data or code files were submitted, so no reported result could be reproduced.' : 'The data and code check did not run.', reason: result.reason ?? 'Skipped' })
    return out
  }
  if (result.status === 'failed') {
    out.notRun.push({ text: 'The data and code check stopped with an error before completing.', reason: result.reason ?? 'Check failed' })
  }

  // Scripts: los que corrieron (verificado), los que no se ejecutaron (motivo). Errores y tiempos agotados salen de los hallazgos.
  const runs = result.artifacts?.runs ?? []
  for (const run of runs) {
    const language = run.language === 'python' ? 'Python' : 'R'
    if (run.status === 'ok') {
      const citation = sourceCitation(paperId, run.logPath ? { type: 'file', path: run.logPath } : { type: 'file', path: run.script })
      const outputs = run.outputs.length > 0 ? ` and wrote ${run.outputs.length} output file${run.outputs.length === 1 ? '' : 's'}` : ''
      out.verified.push({ text: `${run.script} ran without errors in ${language} (${(run.durationMs / 1000).toFixed(1)} s)${outputs}.`, citations: [citation] })
    } else if (run.status === 'skipped') {
      out.notRun.push({ text: `${run.script} was not run.`, reason: runReason(run) })
    }
  }

  // Scripts que fallaron por paquetes que no se pudieron instalar en nuestro entorno: no es un fallo del artículo.
  const missingPackagesByScript = new Map(runs.filter((r) => r.missingPackages.length > 0).map((r) => [r.script, r.missingPackages]))

  const notReproduced: Finding[] = []
  for (const f of findings) {
    if (f.check !== 'data') continue
    const kind = dataFindingKind(f)
    const citations = fileCitations(paperId, f.sources)
    if (kind === 'script-error') {
      const script = f.sources.find((s) => s.type === 'file' && missingPackagesByScript.has(s.path))
      if (script && script.type === 'file') {
        out.notRun.push({
          text: `${script.path} could not be run.`,
          reason: `Required packages could not be installed in the review environment (${missingPackagesByScript.get(script.path)!.join(', ')})`,
        })
        continue
      }
    }
    switch (kind) {
      case 'reproduced':
      case 'regenerated':
        out.verified.push({ text: describe(f), citations })
        break
      case 'contradicted':
      case 'script-error':
      case 'regeneration-mismatch':
      case 'deleted-input':
        out.failed.push({ text: describe(f), citations })
        break
      case 'timeout':
        out.notRun.push({ text: sentence(f.title), reason: clip(f.detail.split('\n')[0] ?? 'Timed out', 200) })
        break
      case 'missing-packages':
        out.notRun.push({ text: sentence(f.title), reason: 'Required packages could not be installed' })
        break
      case 'missing-data':
        out.notRun.push({ text: sentence(f.title), reason: clip(f.detail.split('\n')[0] ?? 'Data file not submitted', 200) })
        break
      case 'transcribed':
        out.notRun.push({ text: withPlace(f), reason: 'The data are transcriptions of the published numbers, not data that can reproduce them' })
        break
      case 'restricted-access':
        out.notRun.push({ text: withPlace(f), reason: /request/i.test(f.title) ? 'Data available only on request' : 'Controlled-access data' })
        break
      case 'supporting-mismatch':
        out.failed.push({ text: describe(f), citations })
        break
      case 'supporting-match':
        out.verified.push({ text: describe(f), citations })
        break
      case 'transcription-match':
        out.verified.push({ text: `${describe(f)} (The data transcribe the paper's own tables, so this is a consistency check, not independent evidence.)`, citations })
        break
      case 'not-computable':
      case 'unresolved':
        out.notRun.push({ text: sentence(f.title), reason: clip(f.detail.split('\n')[0] ?? '', 200) || 'Not computable from the submitted data' })
        break
      case 'not-reproduced':
        notReproduced.push(f)
        break
    }
  }

  // Valores no reproducidos: una sola línea (el dossier debe ser corto), con el motivo más probable.
  if (notReproduced.length > 0) {
    const values = [...new Set(notReproduced.flatMap((f) => (f.detail.match(/^(.+?) did not match/)?.[1] ?? '').split(/,\s*/)).filter(Boolean))]
    const shown = values.length > 8 ? `${values.slice(0, 8).join(', ')}, …` : values.join(', ')
    const claimsCount = new Set(notReproduced.flatMap((f) => f.claimIds)).size
    const scriptsFailed = notReproduced.some((f) => /did not run/i.test(f.title))
    const transcribed = findings.some((f) => f.check === 'data' && dataFindingKind(f) === 'transcribed' && f.claimIds.length === 0)
    out.notRun.push({
      text: `The values reported by ${claimsCount === 1 ? '1 main claim' : `${claimsCount} main claims`}${shown ? ` (${shown})` : ''} could not be reproduced from the submitted data or code outputs.`,
      reason: scriptsFailed
        ? 'The analysis scripts did not run'
        : transcribed
          ? 'The submitted data only transcribe published summary numbers; no analysis code or participant-level data were provided'
          : provided.code.length === 0
            ? 'No analysis code was provided, and the values are not descriptive statistics of the submitted data'
            : 'The values are not in, or computable from, the submitted data and code outputs',
    })
  }

  if (result.status === 'completed' && out.verified.length === 0 && out.failed.length === 0 && out.notRun.length === 0) {
    out.notRun.push({ text: 'No main claim reports a value that could be compared with the submitted data or code outputs.', reason: 'Nothing to compare' })
  }
  return out
}
