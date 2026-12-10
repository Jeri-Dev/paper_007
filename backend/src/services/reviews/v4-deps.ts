// Dependencias de las etapas del flujo v4 (CONTRACT v4.1). Los tests las sustituyen por versiones
// falsas con `setV4Deps` para no depender del modelo ni de la red.

import { runDataCheck } from '../checks/data.js'
import type { Check, DataArtifacts } from '../checks/types.js'
import { buildEvidenceRegistry } from '../evidence/registry.js'
import type { BuildEvidenceRegistry } from '../evidence/types.js'
import { askQuestions, type AskQuestions } from '../review-dossier/questions.js'
import type {
  CheckReferenceUrls,
  CombineVerifications,
  ExtractMainClaims,
  SummarizeDataCheck,
  VerifyAgainstPaper,
} from '../review-dossier/interfaces.js'
import { extractMainClaims } from '../main-claims/extract.js'
import { verifyAgainstPaper } from '../verify/paper.js'
import { checkReferenceUrls } from '../verify/references.js'
import { combineVerifications } from '../verify/combine.js'
import { summarizeDataCheck } from '../verify/data-summary.js'
import { verifyWholePaper, type VerifyWholePaper } from '../verify/whole-paper.js'
import { reanalyzeData, type ReanalyzeData } from '../reanalysis/agent.js'

export type V4Deps = {
  buildEvidenceRegistry: BuildEvidenceRegistry
  extractMainClaims: ExtractMainClaims
  verifyAgainstPaper: VerifyAgainstPaper
  /** El modelo lee el artículo completo (API); null → verificación por fragmentos. */
  verifyWholePaper: VerifyWholePaper
  /** Scripts del modelo que recalculan las cifras con los datos entregados (API). */
  reanalyzeData: ReanalyzeData
  checkReferenceUrls: CheckReferenceUrls
  runDataCheck: Check<DataArtifacts>
  summarizeDataCheck: SummarizeDataCheck
  combineVerifications: CombineVerifications
  /** Preguntas para los autores (una llamada al modelo; respaldo determinista si falla). */
  askQuestions: AskQuestions
}

let override: Partial<V4Deps> | null = null

export function getV4Deps(): V4Deps {
  return {
    buildEvidenceRegistry,
    extractMainClaims,
    verifyAgainstPaper,
    verifyWholePaper,
    reanalyzeData,
    checkReferenceUrls,
    runDataCheck,
    summarizeDataCheck,
    combineVerifications,
    askQuestions,
    ...override,
  }
}

/** Solo para tests: sustituye (o, con null, restaura) las implementaciones. */
export function setV4Deps(deps: Partial<V4Deps> | null): void {
  override = deps
}
