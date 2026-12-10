import { runDataCheck } from './data.js'
import { runInternalCheck } from './internal.js'
import { runReferencesCheck } from './references.js'
import type { Check, CheckKind } from './types.js'
import { runWebCheck } from './web.js'

/**
 * Registro de las verificaciones v2/v3 (legacy). El flujo v4 (reviews/pipeline.ts) ya no lo usa: solo
 * ejecuta la verificación de datos (runDataCheck) a través de reviews/v4-deps.ts; internal y web
 * quedan fuera del flujo y references se sustituye por verify/references.ts (solo URLs de referencias).
 */
export const CHECKS: { kind: CheckKind; run: Check }[] = [
  { kind: 'internal', run: runInternalCheck },
  { kind: 'references', run: runReferencesCheck },
  { kind: 'data', run: runDataCheck },
  { kind: 'web', run: runWebCheck },
]
