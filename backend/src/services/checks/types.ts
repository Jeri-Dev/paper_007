// Contrato común de las 4 verificaciones. Ver CONTRACT.md en la raíz del repositorio.
// Cada verificación recibe el contexto de un artículo ya extraído y devuelve hallazgos
// con su fuente exacta; el agregador (dossier) les asigna id y decide el veredicto por afirmación.

import type { PdfDocument } from '../../lib/pdf.js'
import type { BibliographyEntry } from '../bibliography.js'
import type { Claim } from '../claims.js'
import type { Submission } from '../submission.js'

export type CheckKind = 'internal' | 'references' | 'data' | 'web'

/** Tres estados (CONTRACT v2.1): solo hay veredicto con evidencia positiva; si no, `cannot_assess`. */
export type Verdict = 'verified' | 'contradicted' | 'cannot_assess'

export type Severity = 'info' | 'minor' | 'major' | 'critical'

/** Dónde está la evidencia. Toda Finding lleva al menos una. `quote` es texto literal de esa fuente. */
export type SourceLocation =
  | { type: 'paper'; page: number; line?: number; section?: string | null; figure?: string; table?: string; quote?: string }
  | { type: 'supplement'; path: string; page: number; quote?: string }
  | { type: 'reference'; entryId: string; key: string; url?: string | null; title?: string | null; quote?: string }
  | { type: 'file'; path: string; line?: number; sheet?: string; column?: string; quote?: string }
  | { type: 'web'; url: string; title?: string; quote?: string }

export type Finding = {
  /** `${paperId}-F001`, asignado por el agregador. */
  id: string
  check: CheckKind
  /** Afirmaciones afectadas ([] si es un hallazgo sobre el artículo en general). */
  claimIds: string[]
  /** Qué dice este hallazgo sobre esas afirmaciones. */
  verdict: Verdict
  severity: Severity
  /** Resumen corto (una línea, en inglés). */
  title: string
  /** Explicación (en inglés). */
  detail: string
  sources: SourceLocation[]
}

export type NewFinding = Omit<Finding, 'id'>

export type SupplementDocument = { path: string; pdf: PdfDocument }

export type ContextDocument = { path: string; text: string }

export type CheckContext = {
  paperId: string
  /** Carpeta del artículo con los archivos subidos (rutas de `submission.files[].path` relativas a ella). */
  filesDir: string
  /** Carpeta de trabajo de esta verificación (para logs, salidas, caché local). */
  workDir: string
  pdf: PdfDocument
  supplements: SupplementDocument[]
  claims: Claim[]
  bibliography: BibliographyEntry[]
  submission: Submission
  /** Markdown subidos como contexto (README, notas de los autores...). */
  contextDocs: ContextDocument[]
  /** Hallazgos de las verificaciones anteriores (la búsqueda web los usa para elegir qué afirmaciones mirar). */
  priorFindings: NewFinding[]
  signal: AbortSignal
  /** Progreso visible en la interfaz: mensaje corto en inglés y, si aplica, contador. */
  progress: (update: { message?: string; done?: number; total?: number }) => void
}

export type CheckResult<A = unknown> = {
  status: 'completed' | 'skipped' | 'failed'
  /** Motivo (en inglés) si se omitió o falló. */
  reason?: string
  findings: NewFinding[]
  /** Datos específicos de la verificación para la interfaz (ver CONTRACT.md). */
  artifacts?: A
}

export type Check<A = unknown> = (ctx: CheckContext) => Promise<CheckResult<A>>

// --- Artefactos por verificación (ver CONTRACT.md) ---

export type InternalArtifacts = {
  /** Apoyo encontrado dentro del artículo para cada afirmación. */
  support: { claimId: string; status: 'supported' | 'weak' | 'none'; sources: SourceLocation[] }[]
  /** Pares de afirmaciones comparados en busca de contradicciones. */
  comparedPairs: number
}

export type ReferenceLookup = {
  entryId: string
  status: 'found' | 'mismatch' | 'not_found' | 'skipped' | 'error'
  source: 'web' | null
  matched: {
    title: string | null
    year: number | null
    authors: string[]
    venue: string | null
    doi: string | null
    url: string | null
    /** Resumen del trabajo citado (recortado), si la fuente lo ofrece. */
    abstract: string | null
  } | null
  /** Diferencias entre la bibliografía del artículo y la fuente (p. ej. "year 2016 vs 2017"). */
  mismatches: string[]
  /** Comprobación de lo que el artículo atribuye a esta referencia. */
  attributions: { claimId: string; verdict: Verdict; explanation: string }[]
}

export type ReferencesArtifacts = { lookups: ReferenceLookup[] }

export type RRun = {
  script: string
  language: 'r' | 'python'
  status: 'ok' | 'error' | 'timeout' | 'skipped'
  exitCode: number | null
  durationMs: number
  /** Salida recortada (últimos ~20k caracteres), con números de línea implícitos por '\n'. */
  stdout: string
  stderr: string
  /** Archivos nuevos creados por el script (rutas relativas a la carpeta del artículo); los scripts se ejecutan en una copia aislada y los archivos entregados nunca se modifican. */
  outputs: string[]
  installedPackages: string[]
  missingPackages: string[]
  reason?: string
  /** Log completo (stdout + stderr) relativo a la carpeta del artículo: `_paper007/<script>.out.txt`. */
  logPath?: string
  /** Línea del log completo donde empieza `stdout` (1 si no se recortó): las fuentes file+line apuntan al log. */
  stdoutStartLine?: number
}

export type ColumnStats = {
  name: string
  type: 'numeric' | 'text'
  count: number
  missing: number
  mean?: number
  sd?: number
  min?: number
  max?: number
  median?: number
  /** Frecuencias de las columnas de texto con pocos valores distintos (p. ej. "female": 52%). */
  levels?: { value: string; count: number; percent: number }[]
}

export type DatasetStats = { path: string; sheet?: string; rowCount: number; columns: ColumnStats[] }

export type NumberMatch = {
  claimId: string
  /** Número tal como aparece en la afirmación. */
  value: string
  source: SourceLocation
}

export type DataArtifacts = {
  rAvailable: boolean
  rVersion: string | null
  pythonAvailable: boolean
  pythonVersion: string | null
  runs: RRun[]
  datasets: DatasetStats[]
  /** Números de las afirmaciones encontrados en salidas de R o estadísticas de los datos. */
  matches: NumberMatch[]
}

export type WebArtifacts = {
  provider: string
  queries: { claimId: string; query: string; results: { title: string; url: string; snippet: string }[] }[]
}
