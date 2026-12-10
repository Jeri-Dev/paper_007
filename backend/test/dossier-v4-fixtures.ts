// Datos de prueba del dossier v4: afirmaciones principales, verificaciones y comprobación de datos.

import type { Verdict } from '../src/services/checks/types.js'
import type { Citation, ClaimVerification, DataCodeCheck, MainClaim } from '../src/services/review-dossier/types.js'
import type { Submission } from '../src/services/submission.js'

export function mainClaim(n: number, paperId = 'P1', extra: Partial<MainClaim> = {}): MainClaim {
  return {
    id: `${paperId}-M${String(n).padStart(2, '0')}`,
    number: n,
    paperId,
    page: n,
    section: 'Results',
    location: `p. ${n}, § Results`,
    type: 'result',
    importance: 'main',
    statement: `Main finding number ${n} increased the outcome by ${n}.5%`,
    quote: `finding ${n} increased the outcome by ${n}.5%`,
    quoteMatch: 'exact',
    references: { figures: [], tables: [], equations: [], supplementary: [], citations: [], other: [] },
    citedReferences: [],
    ...extra,
  }
}

export function citation(label: string, quote = 'quoted text'): Citation {
  return { paperId: 'P1', location: { type: 'paper', page: 5, section: 'Results' }, quote, label }
}

export function verification(claim: MainClaim, verdict: Verdict, extra: Partial<ClaimVerification> = {}): ClaimVerification {
  const citations = verdict === 'cannot_assess' ? [] : [citation(`P1 · p. ${claim.page + 3} · Table ${claim.number}`, `value ${claim.number}.5`)]
  return {
    claimId: claim.id,
    number: claim.number,
    verdict,
    rationale: verdict === 'verified' ? `Table ${claim.number} reports ${claim.number}.5%.` : verdict === 'contradicted' ? `Table ${claim.number} reports ${claim.number}.9%, not ${claim.number}.5%.` : 'No result in the paper reports this value.',
    citations,
    evidenceKinds: verdict === 'cannot_assess' ? [] : ['paper'],
    ...extra,
  }
}

export function dataCode(extra: Partial<DataCodeCheck> = {}): DataCodeCheck {
  return { provided: { data: ['data/a.csv'], code: ['analysis/model.R'] }, verified: [], failed: [], notRun: [], ...extra }
}

export function submission(paths: string[] = ['paper.pdf', 'data/a.csv', 'analysis/model.R']): Submission {
  return {
    id: 'rv-1/P1',
    paperFile: paths[0]!,
    ignored: [],
    files: paths.map((path, i) => ({ path, kind: i === 0 ? 'paper' : path.endsWith('.R') ? 'r-script' : 'csv', sizeBytes: 10 })),
  } as Submission
}
