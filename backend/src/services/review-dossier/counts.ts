// Recuentos de veredictos (tres estados, CONTRACT v2.1).

import type { Verdict } from '../checks/types.js'

export const VERDICT_ORDER: Verdict[] = ['verified', 'contradicted', 'cannot_assess']

export const VERDICT_TEXT: Record<Verdict, string> = {
  verified: 'Verified',
  contradicted: 'Contradicted',
  cannot_assess: 'Cannot be assessed',
}

export function emptyVerdictCounts(): Record<Verdict, number> {
  return { verified: 0, contradicted: 0, cannot_assess: 0 }
}
