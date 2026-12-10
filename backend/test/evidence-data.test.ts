// Datos entregados (CSV/XLSX) como evidencia computacional: resumen por columna y filas de tablas pequeñas.

import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { dataDrafts } from '../src/services/evidence/ingest.js'
import { createRegistry } from '../src/services/evidence/registry.js'
import type { Submission } from '../src/services/submission.js'
import { EVIDENCE_FIXTURES } from './evidence-helpers.js'

const submission = (files: { path: string; kind: 'csv' | 'xlsx' }[]): Submission => ({
  id: 'test',
  paperFile: 'paper.pdf',
  files: files.map((f) => ({ ...f, sizeBytes: 1 })),
  ignored: [],
})

describe('data evidence', () => {
  it('indexes small tables row by row (searchable as written) and summarises columns', async () => {
    const dir = fileURLToPath(EVIDENCE_FIXTURES)
    const registry = createRegistry('P', await dataDrafts(dir, submission([{ path: 'data/incidence.csv', kind: 'csv' }])))
    const row = registry.items.find((e) => e.text === '16,20,1562,169')!
    expect(row).toMatchObject({
      source: { kind: 'data', path: 'data/incidence.csv' },
      type: 'computational',
      location: { type: 'file', path: 'data/incidence.csv', line: 3, row: 'row 2' },
    })
    expect(row.context).toContain('participants_at_risk = 1562, incident_cases = 169')
    const column = registry.items.find((e) => e.location.type === 'file' && e.location.column === 'participants_at_risk')!
    expect(column.text).toContain('participants_at_risk: n = 3, missing = 0, mean = 811.333')
    expect(registry.items[0]!.text).toMatch(/^data\/incidence\.csv: 3 rows, 4 columns/)

    const hits = registry.search({ text: 'medium score: 169 cases among 1,562 at risk', numbers: ['169', '1,562'] })
    expect(hits[0]!.evidence.id).toBe(row.id)
    expect(hits[0]!.matchedNumbers).toEqual([
      { query: '169', found: '169' },
      { query: '1,562', found: '1562' },
    ])
  })

  it('keeps large tables compact: column summaries with exact values and level percentages', async () => {
    const dir = fileURLToPath(new URL('./fixtures/videojuegos/', import.meta.url))
    const registry = createRegistry('V', await dataDrafts(dir, submission([{ path: 'data/videojuegos_encuesta_sintetica.csv', kind: 'csv' }])))
    // 240 filas: sin evidencias por fila.
    expect(registry.items.filter((e) => e.location.type === 'file' && e.location.row)).toHaveLength(0)
    const satisfied = registry.items.find((e) => e.location.type === 'file' && e.location.column === 'satisfied')!
    expect(satisfied.text).toContain('1 = 65.00% (n = 156)')
    // "65.0%" de un artículo encuentra la columna; "11.3 horas" encuentra la media de horas.
    expect(registry.search({ text: 'La proporción de satisfacción fue 65.0%', numbers: ['65.0%'] })[0]!.evidence.id).toBe(satisfied.id)
    const hours = registry.search({ text: 'promedio de horas de juego por semana (hours per week)', numbers: ['11.3'] })[0]!
    expect(hours.evidence.location).toMatchObject({ column: 'hours_per_week' })
  })
})
