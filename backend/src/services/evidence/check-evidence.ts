// Evidencias que aportan las verificaciones ya ejecutadas (CONTRACT v3, `addCheckEvidence`):
// - internal: fuentes del artículo/suplementos → se enlazan con la evidencia ya registrada en ese lugar
//   (o se crea una nueva si no existe);
// - data: líneas de salida de R/Python (archivo de log + línea), coincidencias numéricas y filas/columnas de datos;
// - references: el texto encontrado en la web para cada referencia (`matched.abstract`) → evidencia externa;
// - web: cada resultado de búsqueda → evidencia externa.
// Devuelve, por hallazgo, los ids de las evidencias que sustentan sus fuentes.

import type {
  CheckKind,
  CheckResult,
  DataArtifacts,
  Finding,
  InternalArtifacts,
  ReferenceLookup,
  ReferencesArtifacts,
  SourceLocation,
  WebArtifacts,
} from '../checks/types.js'
import type { EvidenceDraft } from './ingest.js'
import { clip } from './layout.js'
import { hasReportedNumber, parseNumbers } from './numbers.js'
import type { Entry, Registry } from './registry.js'
import { looseText, textsOverlap } from './terms.js'
import type { Evidence } from './types.js'

const MAX_QUOTE = 400
/** Líneas de salida indexadas por ejecución (las que contienen algún dato). */
const MAX_OUTPUT_LINES = 400

export function addCheckEvidence(registry: Registry, kind: CheckKind, result: CheckResult, findings: Finding[]): Map<string, string[]> {
  const byFinding = new Map<string, string[]>()
  const artifacts = (result.artifacts ?? {}) as Partial<InternalArtifacts & ReferencesArtifacts & DataArtifacts & WebArtifacts>

  // Claves de bibliografía ("Smith et al., 2020") que aparecen en las fuentes de los hallazgos.
  const refKeys = new Map<string, string>()
  for (const f of findings) for (const s of f.sources) if (s.type === 'reference') refKeys.set(s.entryId, s.key)

  // 1) Artefactos (en orden determinista), para que las fuentes de los hallazgos los encuentren.
  if (kind === 'references') for (const lookup of artifacts.lookups ?? []) referenceEvidence(registry, lookup, refKeys.get(lookup.entryId))
  if (kind === 'web') {
    for (const q of artifacts.queries ?? []) {
      for (const r of q.results) webEvidence(registry, { type: 'web', url: r.url, title: r.title, quote: r.snippet }, q.query)
    }
  }
  if (kind === 'data') {
    for (const run of artifacts.runs ?? []) outputEvidence(registry, run)
    for (const m of artifacts.matches ?? []) resolveSource(registry, kind, m.source)
  }
  if (kind === 'internal') for (const s of artifacts.support ?? []) for (const src of s.sources) resolveSource(registry, kind, src)

  // 2) Fuentes de cada hallazgo.
  for (const f of findings) {
    const ids: string[] = []
    for (const src of f.sources) {
      for (const id of resolveSource(registry, kind, src, f.id)) if (!ids.includes(id)) ids.push(id)
    }
    byFinding.set(f.id, ids)
  }
  return byFinding
}

/** Ids de las evidencias que corresponden a una fuente (existentes o creadas). */
function resolveSource(registry: Registry, kind: CheckKind, src: SourceLocation, findingId?: string): string[] {
  switch (src.type) {
    case 'paper':
    case 'supplement': {
      const sourceKind = src.type === 'paper' ? 'paper' : registry.correctionPaths.has(src.path) ? 'correction' : 'supplement'
      const place = src.type === 'paper' ? `paper|${src.page}` : `supplement|${src.path}|${src.page}`
      const hint = src.type === 'paper' ? { table: src.table, figure: src.figure } : {}
      const found = locate(registry.at(place), src.quote, hint)
      if (found.length > 0) return found.map((e) => e.evidence.id)
      if (!src.quote?.trim()) return []
      const type: Evidence['type'] = hint.table ? 'tabular' : hint.figure ? 'figure' : hasReportedNumber(parseNumbers(src.quote)) ? 'numeric' : 'textual'
      const draft: EvidenceDraft = {
        source: { kind: sourceKind, path: src.type === 'paper' ? paperPath(registry) : src.path },
        location: { ...src, quote: clip(src.quote, MAX_QUOTE) },
        type,
        text: src.quote.trim(),
        context: `Cited by the ${kind} check${hint.table ? ` (${hint.table})` : hint.figure ? ` (${hint.figure})` : ''}: ${src.quote.trim()}`,
        section: src.type === 'paper' ? (src.section ?? null) : null,
        role: 'check-source',
        ...(findingId ? { findingId } : {}),
      }
      return [registry.add(draft).id]
    }
    case 'file': {
      if (src.line !== undefined) {
        const existing = registry.at(`file|${src.path}|${src.line}`)
        if (existing.length > 0) return existing.map((e) => e.evidence.id)
        const key = `out|${src.path}|${src.line}`
        const known = registry.keys.get(key)
        if (known) return [known]
        const text = src.quote?.trim() || `${src.path}:${src.line}`
        const isData = /\.(?:csv|tsv|xlsx)$/i.test(src.path)
        const e = registry.add({
          source: { kind: isData ? 'data' : 'code-output', path: src.path },
          location: { ...src, ...(src.quote ? { quote: clip(src.quote, MAX_QUOTE) } : {}) },
          type: 'computational',
          text,
          context: `${isData ? 'Data file' : 'Code or output'} cited by the ${kind} check: ${src.path}, line ${src.line}${src.column ? `, column ${src.column}` : ''}.`,
          section: null,
          role: 'check-source',
          ...(findingId ? { findingId } : {}),
        })
        registry.keys.set(key, e.id)
        return [e.id]
      }
      if (src.column !== undefined) return registry.at(`column|${src.path}|${src.sheet ?? ''}|${src.column}`).map((e) => e.evidence.id)
      // Un archivo entero (sin línea ni columna) no es una evidencia concreta.
      return []
    }
    case 'reference': {
      const known = registry.keys.get(`ref|${src.entryId}`)
      if (known) return [known]
      if (!src.quote?.trim() && !src.url) return []
      const e = registry.add({
        source: { kind: 'reference', path: src.url ?? src.entryId },
        location: { ...src, ...(src.quote ? { quote: clip(src.quote, MAX_QUOTE) } : {}) },
        type: 'external',
        text: src.quote?.trim() || src.title || src.key,
        context: `Cited reference ${src.key}${src.title ? `: ${src.title}` : ''}${src.url ? ` (${src.url})` : ''}`,
        section: null,
        role: 'reference',
        ...(findingId ? { findingId } : {}),
      })
      registry.keys.set(`ref|${src.entryId}`, e.id)
      return [e.id]
    }
    case 'web':
      return [webEvidence(registry, src, null, findingId)]
  }
}

function paperPath(registry: Registry): string {
  return registry.items.find((e) => e.source.kind === 'paper')?.source.path ?? 'paper'
}

/**
 * Evidencias ya registradas en ese lugar que corresponden a la cita: la más pequeña que la contiene,
 * o las que la cita contiene (una cita de dos frases), o la que más se le parece. Las celdas no se
 * enlazan por cita (comparten el texto de su fila).
 */
function locate(entries: Entry[], quote: string | undefined, hint: { table?: string; figure?: string }): Entry[] {
  const candidates = entries.filter((e) => e.role !== 'table-cell')
  if (!quote?.trim()) {
    const label = hint.table ?? hint.figure
    if (!label) return []
    return candidates.filter((e) => (e.role === 'table-caption' || e.role === 'figure-caption') && (e.evidence.location.table === label || e.evidence.location.figure === label)).slice(0, 1)
  }
  const q = looseText(quote)
  if (q.length < 3) return []
  const containing = candidates.filter((e) => e.loose.includes(q))
  if (containing.length > 0) {
    const preferred = hint.table ? containing.filter((e) => e.evidence.location.table === hint.table) : hint.figure ? containing.filter((e) => e.evidence.location.figure === hint.figure) : []
    const pool = preferred.length > 0 ? preferred : containing
    return [pool.reduce((a, b) => (b.loose.length < a.loose.length ? b : a))]
  }
  const contained = candidates.filter((e) => e.loose.length >= 12 && q.includes(e.loose))
  if (contained.length > 0) return contained
  const similar = candidates.find((e) => textsOverlap(e.loose, q))
  return similar ? [similar] : []
}

function referenceEvidence(registry: Registry, lookup: ReferenceLookup, key: string | undefined): string | null {
  const m = lookup.matched
  if (!m || !(m.abstract?.trim() || m.title?.trim())) return null
  const known = registry.keys.get(`ref|${lookup.entryId}`)
  if (known) return known
  const url = m.url ?? (m.doi ? `https://doi.org/${m.doi}` : null)
  const details = [
    m.title,
    m.authors.length > 0 ? m.authors.slice(0, 6).join(', ') : null,
    m.venue,
    m.year !== null ? String(m.year) : null,
    m.doi ? `doi:${m.doi}` : null,
    `lookup status: ${lookup.status}`,
    lookup.mismatches.length > 0 ? `differences with the bibliography: ${lookup.mismatches.join('; ')}` : null,
  ]
  const e = registry.add({
    source: { kind: 'reference', path: url ?? lookup.entryId },
    location: { type: 'reference', entryId: lookup.entryId, key: key ?? lookup.entryId, url, title: m.title, quote: clip((m.abstract ?? m.title ?? '').trim(), MAX_QUOTE) },
    type: 'external',
    text: (m.abstract ?? m.title ?? '').trim(),
    context: `Text found on the web for the cited reference ${key ?? lookup.entryId}: ${details.filter(Boolean).join(' · ')}`,
    section: null,
    role: 'reference',
  })
  registry.keys.set(`ref|${lookup.entryId}`, e.id)
  return e.id
}

function webEvidence(registry: Registry, src: Extract<SourceLocation, { type: 'web' }>, query: string | null, findingId?: string): string {
  const key = `web|${src.url}`
  const known = registry.keys.get(key)
  if (known) return known
  const text = src.quote?.trim() || src.title?.trim() || src.url
  const e = registry.add({
    source: { kind: 'web', path: src.url },
    location: { type: 'web', url: src.url, ...(src.title ? { title: src.title } : {}), quote: clip(text, MAX_QUOTE) },
    type: 'external',
    text,
    context: `Independent web result${src.title ? ` "${src.title}"` : ''} (${src.url})${query ? ` for the search "${query}"` : ''}.`,
    section: null,
    role: 'web',
    ...(findingId ? { findingId } : {}),
  })
  registry.keys.set(key, e.id)
  return e.id
}

/** Cada línea de salida con algún dato → evidencia computacional (log completo + línea). */
function outputEvidence(registry: Registry, run: DataArtifacts['runs'][number]) {
  if (!run.stdout?.trim()) return
  const path = run.logPath ?? run.script
  const start = run.logPath ? (run.stdoutStartLine ?? 1) : 1
  const lines = run.stdout.split('\n')
  let added = 0
  for (let i = 0; i < lines.length && added < MAX_OUTPUT_LINES; i++) {
    const text = lines[i]!.trim()
    if (!text || !hasReportedNumber(parseNumbers(text))) continue
    const line = start + i
    const key = `out|${path}|${line}`
    if (registry.keys.has(key)) continue
    const around = lines.slice(Math.max(0, i - 3), i + 2).map((l) => l.trimEnd()).join('\n')
    const e = registry.add({
      source: { kind: 'code-output', path },
      location: { type: 'file', path, line, quote: clip(text, MAX_QUOTE) },
      type: 'computational',
      text,
      context: `Output of ${run.script} (${run.language === 'python' ? 'Python' : 'R'}, status ${run.status}):\n${around}`,
      section: null,
      role: 'code-output',
    })
    registry.keys.set(key, e.id)
    added++
  }
}
