// Capas 1 y 2 de la auditoría (CONTRACT v3): ingesta de todas las fuentes y registro centralizado
// de evidencias. Se construye ANTES de evaluar las afirmaciones; las afirmaciones organizan la
// búsqueda pero no la limitan: cualquier evidencia del registro puede respaldar cualquier afirmación.

import type { PdfDocument } from '../../lib/pdf.js'
import type { CheckKind, CheckResult, ContextDocument, Finding, SourceLocation, SupplementDocument } from '../checks/types.js'
import type { Submission } from '../submission.js'

export type EvidenceSourceKind =
  | 'paper' // texto del artículo principal
  | 'supplement' // material suplementario
  | 'correction' // corrección / fe de erratas publicada (prevalece sobre el original)
  | 'context' // README y notas de los autores
  | 'data' // estadísticas calculadas de los CSV/XLSX entregados
  | 'code-output' // salidas de los scripts de R/Python y resultados de su ejecución
  | 'code' // código fuente entregado (scripts de R/Python), por bloques con archivo y línea
  | 'reference' // texto encontrado para una referencia citada (Tavily)
  | 'web' // resultado de búsqueda web independiente

export type EvidenceType = 'textual' | 'numeric' | 'tabular' | 'figure' | 'computational' | 'external'

export type Evidence = {
  /** `${paperId}-E0001` */
  id: string
  source: { kind: EvidenceSourceKind; path: string }
  /**
   * Ubicación exacta (página/sección/línea, tabla+fila+columna, archivo+línea, URL...).
   * `table`/`figure` también se rellenan en suplementos y correcciones (la variante `supplement`
   * de SourceLocation no los tiene).
   */
  location: SourceLocation & { row?: string; column?: string; table?: string; figure?: string }
  type: EvidenceType
  /** Fragmento literal o dato (para tablas: el valor de la celda con su fila y columna). */
  text: string
  /** Contexto necesario para interpretarlo (párrafo completo, título de tabla + cabeceras, pie de figura...). */
  context: string
  /** Afirmaciones con las que se ha relacionado (se rellena durante la auditoría). */
  claimIds: string[]
  /** Sección del artículo ("Abstract", "Results"...) cuando aplica; ayuda a distinguir resumen de resultado primario. */
  section?: string | null
  /** Hallazgo de una verificación del que procede (data/references/web/internal), si aplica. */
  findingId?: string
  /**
   * Solo evidencias de una corrección/fe de erratas: a qué corrige y el valor nuevo, para que la
   * auditoría pueda marcar `consistency: corrected` sin volver a interpretar el texto.
   */
  correction?: {
    /** "Table 2, rs864745, Published P Value" / "Figure 1, Panel A" / "the article". */
    target: string
    table?: string
    figure?: string
    row?: string
    column?: string
    /** Valor corregido ("4.6×10−5"), si la frase lo indica ("should read …", "debe decir …"). */
    newValue?: string
    /** Valor erróneo original, si la frase lo indica ("instead of …", "donde dice …"). */
    oldValue?: string
  }
}

export type EvidenceQuery = {
  /** Texto de la afirmación o subafirmación. */
  text: string
  /** Números (tal como aparecen) que deben aparecer en la evidencia; tolerancia de redondeo según sus decimales. */
  numbers?: string[]
  kinds?: EvidenceSourceKind[]
  types?: EvidenceType[]
  /** Excluye evidencias en esta ubicación (la propia frase de la afirmación). */
  exclude?: { page: number; quote: string }
  limit?: number
}

export type ScoredEvidence = {
  evidence: Evidence
  score: number
  /** Números de la consulta encontrados en la evidencia (con su forma en la evidencia). */
  matchedNumbers: { query: string; found: string }[]
  /** Términos relevantes compartidos. */
  sharedTerms: string[]
}

export type EvidenceRegistry = {
  readonly items: Evidence[]
  get(id: string): Evidence | undefined
  search(query: EvidenceQuery): ScoredEvidence[]
  /** Añade evidencias de una verificación ya ejecutada; devuelve los ids creados por hallazgo. */
  addCheckEvidence(kind: CheckKind, result: CheckResult, findings: Finding[]): Map<string, string[]>
  /** Añade una evidencia ya formada (p. ej. el resultado de ejecutar un script). */
  addEvidence(item: Omit<Evidence, 'id' | 'claimIds'>): Evidence
  link(evidenceId: string, claimId: string): void
}

export type BuildRegistryInput = {
  paperId: string
  pdf: PdfDocument
  paperFile: string
  /** Suplementos (PDF); los que son correcciones/erratas se detectan por nombre o contenido. */
  supplements: SupplementDocument[]
  contextDocs: ContextDocument[]
  filesDir: string
  submission: Submission
}

export type BuildEvidenceRegistry = (input: BuildRegistryInput) => Promise<EvidenceRegistry>
