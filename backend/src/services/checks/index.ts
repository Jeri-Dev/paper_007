import { runDataCheck } from './data.js'
import { runInternalCheck } from './internal.js'
import { runReferencesCheck } from './references.js'
import type { Check, CheckKind } from './types.js'
import { runWebCheck } from './web.js'

/** Orden de ejecución: la búsqueda web va al final porque usa los hallazgos anteriores. */
export const CHECKS: { kind: CheckKind; run: Check }[] = [
  { kind: 'internal', run: runInternalCheck },
  { kind: 'references', run: runReferencesCheck },
  { kind: 'data', run: runDataCheck },
  { kind: 'web', run: runWebCheck },
]
