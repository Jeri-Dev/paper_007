// Estado final (CONTRACT v3.2) y agregación de niveles de subafirmaciones a la afirmación.

import type {
  AuditStatus,
  ClaimLevels,
  ConsistencyLevel,
  ExternalLevel,
  LevelResult,
  PaperLevel,
  ReproductionLevel,
} from './types.js'

/** Precedencia: contradicción en cualquier nivel > reproducida > corroborada > no reproducida > documentada > parcial > no localizada. */
export function decideStatus(levels: Pick<ClaimLevels, 'paper' | 'consistency' | 'external' | 'reproduction'> | ClaimLevelStatuses): AuditStatus {
  const s = statusesOf(levels)
  if (s.paper === 'contradicted' || s.consistency === 'inconsistent' || s.consistency === 'corrected' || s.reproduction === 'contradicted' || s.external === 'contradicted') {
    return 'CONTRADICTED'
  }
  if (s.paper === 'supported') {
    if (s.reproduction === 'reproduced') return 'REPRODUCED'
    if (s.external === 'corroborated') return 'EXTERNALLY_CORROBORATED'
    if (s.reproduction === 'not_reproduced') return 'NOT_INDEPENDENTLY_REPRODUCED'
    return 'SUPPORTED_IN_PAPER'
  }
  if (s.paper === 'partial') return 'PARTIALLY_SUPPORTED'
  return 'NOT_LOCATED'
}

export type ClaimLevelStatuses = { paper: PaperLevel; consistency: ConsistencyLevel; external: ExternalLevel; reproduction: ReproductionLevel }

function statusesOf(levels: ClaimLevels | ClaimLevelStatuses): ClaimLevelStatuses {
  const pick = <S>(x: S | LevelResult<S>): S => (typeof x === 'object' && x !== null && 'status' in x ? (x as LevelResult<S>).status : (x as S))
  return { paper: pick(levels.paper), consistency: pick(levels.consistency), external: pick(levels.external), reproduction: pick(levels.reproduction) }
}

function union<S>(list: LevelResult<S>[], keep: (l: LevelResult<S>) => boolean): { evidenceIds: string[]; note: string } {
  const chosen = list.filter(keep)
  return {
    evidenceIds: [...new Set(chosen.flatMap((l) => l.evidenceIds))],
    note: [...new Set(chosen.map((l) => l.note).filter(Boolean))].join(' '),
  }
}

/** Nivel 1 de la afirmación: todas documentadas → supported; alguna en contra → contradicted; algunas → partial. */
export function aggregatePaper(list: LevelResult<PaperLevel>[]): LevelResult<PaperLevel> {
  if (list.some((l) => l.status === 'contradicted')) return { status: 'contradicted', ...union(list, (l) => l.status === 'contradicted') }
  if (list.length > 0 && list.every((l) => l.status === 'supported')) return { status: 'supported', ...union(list, () => true) }
  if (list.some((l) => l.status === 'supported' || l.status === 'partial')) {
    const n = list.filter((l) => l.status === 'supported').length
    const base = union(list, (l) => l.status !== 'not_located')
    return { status: 'partial', evidenceIds: base.evidenceIds, note: `${n} of ${list.length} parts supported in the paper. ${base.note}`.trim() }
  }
  return { status: 'not_located', ...union(list, () => true) }
}

export function aggregateConsistency(list: LevelResult<ConsistencyLevel>[]): LevelResult<ConsistencyLevel> {
  for (const status of ['inconsistent', 'corrected', 'consistent'] as const) {
    if (list.some((l) => l.status === status)) return { status, ...union(list, (l) => l.status === status) }
  }
  return { status: 'not_applicable', evidenceIds: [], note: union(list, () => true).note }
}

/** Reproducción: reproducida solo si lo son todas las partes con números; parcial → no reproducida si alguna falló. */
export function aggregateReproduction(list: LevelResult<ReproductionLevel>[]): LevelResult<ReproductionLevel> {
  if (list.some((l) => l.status === 'contradicted')) return { status: 'contradicted', ...union(list, (l) => l.status === 'contradicted') }
  if (list.some((l) => l.status === 'not_reproduced')) return { status: 'not_reproduced', ...union(list, (l) => l.status !== 'not_attempted') }
  const reproduced = list.filter((l) => l.status === 'reproduced').length
  if (reproduced > 0 && reproduced === list.length) return { status: 'reproduced', ...union(list, () => true) }
  if (reproduced > 0) {
    const base = union(list, (l) => l.status === 'reproduced')
    return { status: 'not_attempted', evidenceIds: base.evidenceIds, note: `Only ${reproduced} of ${list.length} parts could be compared with the data or code outputs (all reproduced); the rest have no computed value to compare with.` }
  }
  return { status: 'not_attempted', evidenceIds: [], note: union(list, () => true).note }
}

export function aggregateExternal(list: LevelResult<ExternalLevel>[]): LevelResult<ExternalLevel> {
  if (list.some((l) => l.status === 'contradicted')) return { status: 'contradicted', ...union(list, (l) => l.status === 'contradicted') }
  if (list.length > 0 && list.every((l) => l.status === 'corroborated')) return { status: 'corroborated', ...union(list, () => true) }
  if (list.some((l) => l.status === 'corroborated' || l.status === 'not_found')) return { status: 'not_found', ...union(list, (l) => l.status !== 'not_attempted') }
  return { status: 'not_attempted', evidenceIds: [], note: union(list, () => true).note }
}

export function aggregateLevels(list: ClaimLevels[]): ClaimLevels {
  return {
    paper: aggregatePaper(list.map((l) => l.paper)),
    consistency: aggregateConsistency(list.map((l) => l.consistency)),
    external: aggregateExternal(list.map((l) => l.external)),
    reproduction: aggregateReproduction(list.map((l) => l.reproduction)),
  }
}
