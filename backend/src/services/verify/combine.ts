// Veredicto final por afirmación principal (CONTRACT v4.1 paso 7): combina la verificación frente al
// artículo, los juicios de las referencias y los hallazgos de datos y código de esa afirmación.
//   - cualquier contradicción de la misma magnitud → contradicted (el juez y la verificación de datos ya
//     exigen la misma magnitud; la de referencias, confirmación con una segunda pregunta);
//   - si no, cualquier apoyo → verified;
//   - si no, cannot_assess.
// Citas: primero las que sostienen el veredicto (artículo → datos/código → referencias), luego el resto; máx. 4.

import type { Finding, SourceLocation, Verdict } from '../checks/types.js'
import type { CombineVerifications, ReferenceJudgement } from '../review-dossier/interfaces.js'
import type { Citation, ClaimVerification, EvidenceKind } from '../review-dossier/types.js'
import { dedupeCitations, sourceCitation } from './citations.js'

const MAX_CITATIONS = 4
const CODE_PATH = /\.(?:r|py|rmd|qmd|ipynb)$|(?:^|\/)_paper007\/|\.out\.txt$/i

function sentence(text: string): string {
  const t = text.replace(/\s+/g, ' ').trim()
  if (!t) return ''
  return /[.!?]$/.test(t) ? t : `${t}.`
}

function sentences(text: string): number {
  // Fin de frase: seguido de mayúscula o del final ("p. 5" no cuenta).
  return (text.trim().match(/[.!?](?=\s+["“A-Z]|$)/g) ?? []).length
}

function dataCitations(paperId: string, f: Finding): Citation[] {
  // Solo archivos: la frase de la afirmación que acompaña a los hallazgos no es evidencia.
  return f.sources.filter((s): s is Extract<SourceLocation, { type: 'file' }> => s.type === 'file').map((s) => sourceCitation(paperId, s))
}

function dataKind(f: Finding): EvidenceKind[] {
  const kinds = new Set<EvidenceKind>()
  for (const s of f.sources) if (s.type === 'file') kinds.add(CODE_PATH.test(s.path) ? 'code' : 'data')
  return [...kinds]
}

/** Palabras distintivas (≥ 5 letras) de los nombres de archivo de un hallazgo: "02_followup.R" → followup. */
function fileWords(f: Finding): string[] {
  const words = new Set<string>()
  const text = `${f.title} ${f.sources.map((s) => (s.type === 'file' ? s.path : '')).join(' ')}`
  for (const m of text.matchAll(/[\w./-]+\.(?:r|py|rmd|csv|tsv|xlsx|rds|json|txt)\b/gi)) {
    for (const w of m[0].toLowerCase().split(/[^a-z]+/)) if (w.length >= 5 && !/^(?:analysis|script|scripts|results|output|data)$/.test(w)) words.add(w)
  }
  return [...words]
}

/** ¿El hallazgo trata de lo mismo que la afirmación? (comparación sin espacios ni guiones: "follow-up" = "followup"). */
function relatedToClaim(f: Finding, claimText: string): boolean {
  const squashed = claimText.toLowerCase().replace(/[^a-z]+/g, '')
  return fileWords(f).some((w) => squashed.includes(w))
}

function dataWhere(f: Finding): string {
  const file = f.sources.find((s): s is Extract<SourceLocation, { type: 'file' }> => s.type === 'file')
  return file ? ` (${file.path}${typeof file.line === 'number' ? `:${file.line}` : ''}${file.sheet ? ` [${file.sheet}]` : ''})` : ''
}

export const combineVerifications: CombineVerifications = ({ paperId, claims, paper, references, dataFindings }) =>
  claims.map((claim): ClaimVerification => {
    const p = paper.find((v) => v.claimId === claim.id) ?? null
    const refs = references.filter((j) => j.claimId === claim.id)
    const data = dataFindings.filter((f) => f.check === 'data' && f.claimIds.includes(claim.id))

    const paperIs = (v: Verdict) => p?.verdict === v
    const dataWith = (v: Verdict) => data.filter((f) => f.verdict === v)
    const refsWith = (v: Verdict) => refs.filter((j) => j.verdict === v)

    const contradicted = paperIs('contradicted') || dataWith('contradicted').length > 0 || refsWith('contradicted').length > 0
    const supported = paperIs('verified') || dataWith('verified').length > 0 || refsWith('verified').length > 0
    const verdict: Verdict = contradicted ? 'contradicted' : supported ? 'verified' : 'cannot_assess'

    const paperCites = p?.citations ?? []
    const groups = (v: Verdict): { paper: Citation[]; data: Citation[]; refs: Citation[] } => ({
      paper: paperIs(v) ? paperCites : [],
      data: dataWith(v).flatMap((f) => dataCitations(paperId, f)),
      refs: refsWith(v).flatMap((j: ReferenceJudgement) => j.citations),
    })
    let citations: Citation[]
    let rationale: string
    const kinds = new Set<EvidenceKind>()
    if (verdict === 'contradicted') {
      const g = groups('contradicted')
      // Cuando los datos contradicen la afirmación, también se citan los pasajes del artículo que la comprobación
      // del artículo encontró (el valor publicado frente al recalculado).
      // Orden: el valor recalculado (línea de salida), el pasaje con el valor publicado y después los archivos.
      const extraPaper = paperIs('contradicted') ? [] : paperCites
      const data = [...g.data].sort((a, b) => Number(!('line' in a.location && typeof a.location.line === 'number')) - Number(!('line' in b.location && typeof b.location.line === 'number')))
      citations = [...g.paper, ...data.slice(0, 1), ...extraPaper.slice(0, 1), ...data.slice(1), ...extraPaper.slice(1), ...g.refs]
      if (!paperIs('contradicted')) for (const k of p?.evidenceKinds ?? []) kinds.add(k)
      const reasons: string[] = []
      if (paperIs('contradicted')) {
        reasons.push(p!.rationale)
        for (const k of p!.evidenceKinds) kinds.add(k)
      }
      for (const f of dataWith('contradicted')) {
        reasons.push(`Data and code check: ${sentence(f.title).replace(/\.$/, '')}${dataWhere(f)}.`)
        for (const k of dataKind(f)) kinds.add(k)
      }
      for (const j of refsWith('contradicted')) {
        reasons.push(j.rationale)
        kinds.add('reference')
      }
      rationale = reasons[0]!
      // La misma discrepancia vista por dos vías (salida de R y reanálisis) se dice una vez.
      const sameValue = (a: string, b: string) => a.match(/^Data and code check: Reported \S+/)?.[0] === b.match(/^Data and code check: Reported \S+/)?.[0]
      const second = reasons.slice(1).find((r) => !sameValue(rationale, r) || !rationale.startsWith('Data and code check:'))
      if (sentences(rationale) < 2 && second) rationale = `${rationale} ${second}`
    } else if (verdict === 'verified') {
      const g = groups('verified')
      citations = [...g.paper, ...g.data, ...g.refs]
      const extras: string[] = []
      for (const f of dataWith('verified')) {
        extras.push(`The submitted data or code reproduce it${dataWhere(f)}.`)
        for (const k of dataKind(f)) kinds.add(k)
      }
      for (const j of refsWith('verified')) {
        extras.push(j.rationale)
        kinds.add('reference')
      }
      if (paperIs('verified')) {
        for (const k of p!.evidenceKinds) kinds.add(k)
        rationale = p!.rationale
        if (sentences(rationale) < 2 && extras[0]) rationale = `${rationale} ${extras[0]}`
      } else {
        // Solo la justificación de los datos: la del artículo explicaba un "no se puede evaluar" que ya no aplica.
        rationale = extras[0] ?? 'Supported.'
      }
    } else {
      // Sin apoyo: la justificación del artículo explica dónde se buscó; las citas parciales se mantienen.
      citations = [...paperCites]
      for (const k of p?.evidenceKinds ?? []) kinds.add(k)
      rationale = p?.rationale ?? 'The claim was not checked against the paper.'
      const refNote = refs.find((j) => j.verdict === 'cannot_assess')
      if (sentences(rationale) < 2 && refNote) rationale = `${rationale} ${refNote.rationale}`
      // Un script que no pudo correr o un archivo que falta y que trata de lo mismo que la afirmación
      // ("6-month follow-up" ↔ 02_followup.R / followup_6m.csv) explica por qué no se puede evaluar.
      const blocker = dataFindings.find((f) => f.check === 'data' && f.claimIds.length === 0 && f.verdict !== 'verified' && relatedToClaim(f, `${claim.statement} ${claim.quote}`))
      if (blocker) {
        citations = [...dataCitations(paperId, blocker), ...citations]
        rationale = `${rationale} The related analysis could not be run: ${sentence(blocker.title).replace(/\.$/, '')}${dataWhere(blocker)}.`
        for (const k of dataKind(blocker)) kinds.add(k)
      }
    }
    return {
      claimId: claim.id,
      number: claim.number,
      verdict,
      rationale: rationale.replace(/\s+/g, ' ').trim(),
      citations: dedupeCitations(citations).slice(0, MAX_CITATIONS),
      evidenceKinds: [...kinds],
    }
  })
