// Caso real: estudio de videojuegos (datos sintéticos, artículo en español). Todos los números del
// artículo son correctos; la verificación debe darlos por verificados con la fuente correcta y no
// aceptar candidatos de otra cantidad (subgrupos, diferencias de grupos, denominadores de escala).

import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  assessNumber,
  assessTableRow,
  claimNumbers,
  contextVariables,
  quantityContext,
  statCandidates,
  type MatchInputs,
  type NumberAssessment,
  type OutputLine,
} from '../src/lib/data-match.js'
import { readTables } from '../src/lib/data-stats.js'
import { runDataCheck } from '../src/services/checks/data.js'
import type { NewFinding } from '../src/services/checks/types.js'

const FIXTURE = join(import.meta.dirname, 'fixtures', 'videojuegos')
const DATA = 'data/videojuegos_encuesta_sintetica.csv'
const README = readFileSync(join(FIXTURE, 'README.md'), 'utf8')
const ANALYSIS = readFileSync(join(FIXTURE, 'scripts', '01_analisis.R'), 'utf8').split(/\r?\n/)

// Afirmaciones reales extraídas del artículo (claims.json de la revisión del usuario).
const CLAIMS = {
  C001: {
    statement: 'La proporción global de satisfacción fue 65.0% en los 240 registros sintéticos.',
    quote: 'la proporción global de satisfacción fue 65.0%; el promedio de juego fue 11.3 horas semanales y la valoración media fue 5.3/10.',
  },
  C002: {
    statement: 'El promedio de juego fue 11.3 horas semanales y la valoración media fue 5.3 sobre 10.',
    quote: 'el promedio de juego fue 11.3 horas semanales y la valoración media fue 5.3/10.',
  },
  C003: {
    statement: 'La satisfacción observada fue 67.5% entre quienes indicaron jugar en multijugador y 62.3% entre quienes no.',
    quote: 'La satisfacción observada fue 67.5% entre quienes indicaron jugar en multijugador y 62.3% entre quienes no.',
  },
  C005: {
    statement: 'La muestra contiene 240 registros generados por computadora con una semilla fija, sin datos de personas reales.',
    quote: 'No se recopilaron datos de personas reales. Los registros fueron generados por computadora con una semilla fija.',
  },
  C006: {
    statement: 'La proporción de satisfacción fue 65.0% y las horas de juego tuvieron una media de 11.3 por semana en la muestra de 240 registros.',
    quote: 'La proporción de satisfacción fue 65.0%; las horas de juego tuvieron una media de 11.3 por semana.',
  },
  C007: { statement: 'La puntuación media de valoración general fue 5.3 sobre 10.', quote: 'La puntuación media fue 5.3 sobre 10.' },
  C008: {
    statement: 'La correlación de Pearson entre horas semanales de juego y valoración fue 0.16.',
    quote: 'La correlación de Pearson entre horas semanales y valoración fue 0.16.',
  },
} as const

const GENRES = [
  ['Acción', '57', '64.9%', '5.44'],
  ['Aventura', '64', '57.8%', '5.25'],
  ['Deportes', '55', '63.6%', '5.20'],
  ['Estrategia', '30', '73.3%', '4.90'],
  ['Simulación', '34', '73.5%', '5.50'],
] as const

const tableRow = (label: string, n: string, p: string, v: string) => ({
  table: 'Satisfacción por género favorito',
  labelHeader: 'Género',
  label,
  cells: [
    { header: 'n', value: n },
    { header: 'Proporción satisfecha', value: p },
    { header: 'Valoración media', value: v },
  ],
})

// Salida de scripts/01_analisis.R con los datos enviados (líneas 75-77 del script).
const rLine = (line: number, text: string, scriptLine: number): OutputLine => ({
  logPath: '_paper007/scripts__01_analisis.R.out.txt',
  line,
  text,
  script: 'scripts/01_analisis.R',
  scriptLine,
  scriptCode: ANALYSIS[scriptLine - 1]!,
  language: 'r',
})
const OUTPUT = [rLine(101, 'N = 240 ', 75), rLine(104, 'Satisfacción media = 0.65 ', 76), rLine(107, 'Horas semanales medias = 11.33 ', 77)]

let inputs: (over?: Partial<MatchInputs>) => MatchInputs

beforeAll(async () => {
  const [table] = await readTables(join(FIXTURE, DATA), DATA)
  const stats = statCandidates(table!)
  const quantities = quantityContext(stats, contextVariables([{ text: README }]))
  inputs = (over = {}) => ({ outputLines: OUTPUT, resultTables: [], stats, mentions: [], quantities, allowContradiction: true, ...over })
})

/** Veredicto de cada número de la cita (y, si no hay evidencia, del mismo número en el enunciado), como hace la verificación. */
function assessClaim(claim: { statement: string; quote: string }, over: Partial<MatchInputs> = {}): { raw: string; a: NumberAssessment }[] {
  let text = claim.quote
  let numbers = claimNumbers(text)
  if (numbers.length === 0) numbers = claimNumbers((text = claim.statement))
  const alt = text === claim.statement ? [] : claimNumbers(claim.statement)
  return numbers.map((n) => {
    let a = assessNumber(n, text, numbers, inputs(over))
    const same = alt.find((x) => x.raw === n.raw)
    if (a.status === 'not_found' && same) {
      const b = assessNumber(same, claim.statement, alt, inputs(over))
      if (b.status !== 'not_found') a = b
    }
    return { raw: n.raw, a }
  })
}

const label = (a: NumberAssessment) => (a.status === 'reproduced' ? a.evidence.label : a.status)
const source = (a: NumberAssessment) => (a.status === 'reproduced' ? a.evidence.source : null)

describe('videojuegos study: every number of the paper is verified with the right source', () => {
  it('C001: 65.0% from the R output, 11.3 from the R output, 5.3 from the whole-sample mean rating ("/10" ignored)', () => {
    const r = assessClaim(CLAIMS.C001)
    expect(r.map((x) => x.raw)).toEqual(['65.0%', '11.3', '5.3'])
    expect(r.every((x) => x.a.status === 'reproduced')).toBe(true)
    expect(source(r[0]!.a)).toMatchObject({ path: '_paper007/scripts__01_analisis.R.out.txt', line: 104, quote: 'Satisfacción media = 0.65' })
    expect(source(r[1]!.a)).toMatchObject({ line: 107, quote: 'Horas semanales medias = 11.33' })
    expect(label(r[2]!.a)).toBe(`mean of "game_rating_1_10" in ${DATA} (5.275)`)
  })

  it('C002 and C006: whole-sample means, never a subgroup', () => {
    const c2 = assessClaim(CLAIMS.C002)
    expect(c2.map((x) => x.raw)).toEqual(['11.3', '5.3'])
    expect(source(c2[0]!.a)).toMatchObject({ line: 107 })
    expect(label(c2[1]!.a)).toBe(`mean of "game_rating_1_10" in ${DATA} (5.275)`)
    const c6 = assessClaim(CLAIMS.C006)
    expect(c6.map((x) => x.raw)).toEqual(['65.0%', '11.3'])
    expect(source(c6[0]!.a)).toMatchObject({ line: 104 })
    expect(source(c6[1]!.a)).toMatchObject({ line: 107 })
    // Sin salidas de R: las estadísticas de toda la muestra.
    const data = assessClaim(CLAIMS.C006, { outputLines: [] })
    expect(label(data[0]!.a)).toBe(`percent of "satisfied" = "1" in ${DATA} (65%)`)
    expect(label(data[1]!.a)).toBe(`mean of "hours_per_week" in ${DATA} (11.3321)`)
  })

  it('C003: subgroups named through the data dictionary ("multijugador" = multiplayer 1, "quienes no" = 0)', () => {
    const r = assessClaim(CLAIMS.C003)
    expect(label(r[0]!.a)).toBe(`percent of "satisfied" = "1" among "multiplayer" = "1" in ${DATA} (67.4603%)`)
    expect(label(r[1]!.a)).toBe(`percent of "satisfied" = "1" among "multiplayer" = "0" in ${DATA} (62.2807%)`)
  })

  it('C005: the sample size from "N = 240" (or the row count)', () => {
    const r = assessClaim(CLAIMS.C005)
    expect(r.map((x) => x.raw)).toEqual(['240'])
    expect(source(r[0]!.a)).toMatchObject({ line: 101, quote: 'N = 240' })
    expect(label(assessClaim(CLAIMS.C005, { outputLines: [] })[0]!.a)).toBe(`number of rows of ${DATA} (240)`)
  })

  it('C007: the quote does not name the variable; the statement does ("valoración")', () => {
    const r = assessClaim(CLAIMS.C007)
    expect(r.map((x) => x.raw)).toEqual(['5.3'])
    expect(label(r[0]!.a)).toBe(`mean of "game_rating_1_10" in ${DATA} (5.275)`)
  })

  it('C008: the Pearson correlation of the named pair', () => {
    const r = assessClaim(CLAIMS.C008)
    expect(label(r[0]!.a)).toBe(`Pearson correlation between "hours_per_week" and "game_rating_1_10" in ${DATA} (0.156158)`)
  })

  it('verifies every cell of the genre table rows (n, proportion satisfied, mean rating)', () => {
    for (const [genre, n, p, v] of GENRES) {
      const cells = assessTableRow(tableRow(genre, n, p, v), inputs())
      expect(cells.map((c) => c.result.status)).toEqual(['reproduced', 'reproduced', 'reproduced'])
      expect(cells.map((c) => c.quantity)).toEqual([
        { stat: 'count', column: 'favorite_genre', level: genre, group: null },
        { stat: 'percent', column: 'satisfied', level: '1', group: { by: 'favorite_genre', level: genre } },
        { stat: 'mean', column: 'game_rating_1_10', level: null, group: { by: 'favorite_genre', level: genre } },
      ])
    }
  })
})

describe('videojuegos study: candidates of another quantity never verify a claim', () => {
  it('a subgroup statistic does not verify a whole-sample claim', () => {
    // 11.46 es la media de horas de multiplayer = 1 (11.4603); la de toda la muestra es 11.332.
    const whole = assessClaim({ statement: 'x', quote: 'Las horas de juego tuvieron una media de 11.46 por semana.' }, { outputLines: [] })
    expect(whole[0]!.a.status).toBe('contradicted')
    if (whole[0]!.a.status === 'contradicted') expect(whole[0]!.a.computed[0]!.evidence.label).toBe(`mean of "hours_per_week" in ${DATA} (11.3321)`)
    const background = assessClaim({ statement: 'x', quote: 'Las horas de juego tuvieron una media de 11.46 por semana.' }, { outputLines: [], allowContradiction: false })
    expect(background[0]!.a.status).toBe('not_found')
    // 5.25 es la valoración media de Aventura, no la de toda la muestra.
    expect(assessClaim({ statement: 'x', quote: 'La valoración media fue 5.25.' }, { allowContradiction: false })[0]!.a.status).toBe('not_found')
    // Con el subgrupo nombrado, sí.
    const sub = assessClaim({ statement: 'x', quote: 'Entre quienes juegan en multijugador, las horas de juego tuvieron una media de 11.46 por semana.' })
    expect(label(sub[0]!.a)).toBe(`mean of "hours_per_week" for "multiplayer" = "1" in ${DATA} (11.4603)`)
  })

  it('ignores scale denominators ("/10", "sobre 10", "out of 10", "de 10")', () => {
    expect(claimNumbers('la valoración media fue 5.3/10.').map((n) => n.raw)).toEqual(['5.3'])
    expect(claimNumbers('La puntuación media fue 5.3 sobre 10.').map((n) => n.raw)).toEqual(['5.3'])
    expect(claimNumbers('The mean rating was 5.3 out of 10.').map((n) => n.raw)).toEqual(['5.3'])
    expect(claimNumbers('Obtuvo 7.5 puntos de 10 y 82/100 en la otra escala.').map((n) => n.raw)).toEqual(['7.5', '82'])
    // Un total de participantes no es un denominador de escala.
    expect(claimNumbers('57 de 240 participantes').map((n) => n.raw)).toContain('240')
  })

  it('an unrelated group difference does not verify a correlation', () => {
    // −0.162 es la diferencia de edad media entre Deportes y Estrategia: no es una correlación.
    const bare = assessClaim({ statement: 'x', quote: 'La correlación fue 0.16.' })
    expect(bare[0]!.a.status).toBe('not_found')
    const other = assessClaim({ statement: 'x', quote: 'La correlación de Pearson entre la edad y el gasto mensual fue 0.16.' })
    expect(other[0]!.a.status).not.toBe('reproduced')
    if (other[0]!.a.status === 'contradicted') expect(other[0]!.a.computed[0]!.evidence.label).toMatch(/^Pearson correlation between "age" and "monthly_spend_usd"/)
  })

  it('contradicts a wrong table cell with the computed value', () => {
    const cells = assessTableRow(tableRow('Aventura', '64', '75.0%', '5.25'), inputs())
    expect(cells.map((c) => c.result.status)).toEqual(['reproduced', 'contradicted', 'reproduced'])
    const wrong = cells[1]!.result
    if (wrong.status === 'contradicted') expect(wrong.computed[0]!.evidence.label).toBe(`percent of "satisfied" = "1" among "favorite_genre" = "Aventura" in ${DATA} (57.8125%)`)
  })
})

describe('videojuegos study: data check end to end (data only)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paper007-videojuegos-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('ends with every numeric claim and table row verified, and a wrong row contradicted', async () => {
    const files = join(dir, 'files')
    mkdirSync(join(files, 'data'), { recursive: true })
    copyFileSync(join(FIXTURE, DATA), join(files, DATA))
    copyFileSync(join(FIXTURE, 'README.md'), join(files, 'README.md'))
    const refs = { figures: [], tables: [], equations: [], supplementary: [], citations: [], other: [] }
    const claim = (id: string, c: { statement: string; quote: string }, extra: Record<string, unknown> = {}) => ({
      id,
      paperId: 'v',
      page: 1,
      section: 'Resultados',
      location: 'p. 1',
      type: 'result',
      importance: 'secondary',
      statement: c.statement,
      quote: c.quote,
      quoteMatch: 'exact',
      references: refs,
      citedReferences: [],
      ...extra,
    })
    const claims = [
      ...Object.entries(CLAIMS).map(([id, c]) => claim(id, c)),
      ...GENRES.map(([g, n, p, v], i) => claim(`T${i + 1}`, { statement: `${g}: ${n}, ${p}, ${v}`, quote: `| ${g} | ${n} | ${p} | ${v} |` }, { tableRow: tableRow(g, n, p, v) })),
      claim('TX', { statement: 'Aventura wrong', quote: '| Aventura | 64 | 75.0% | 5.25 |' }, { tableRow: tableRow('Aventura', '64', '75.0%', '5.25') }),
    ]
    const ctx = {
      paperId: 'v',
      filesDir: files,
      workDir: join(dir, 'work'),
      pdf: { title: null, totalPages: 2, pages: [] },
      supplements: [],
      claims,
      bibliography: [],
      submission: {
        id: 'x',
        paperFile: 'paper.md',
        files: [
          { path: DATA, kind: 'csv', sizeBytes: 9505 },
          { path: 'README.md', kind: 'markdown', sizeBytes: README.length },
        ],
        ignored: [],
      },
      contextDocs: [{ path: 'README.md', text: README }],
      priorFindings: [],
      signal: new AbortController().signal,
      progress: () => {},
    }
    const result = await runDataCheck(ctx as never)
    const verdict = (id: string) => {
      const fs = result.findings.filter((f: NewFinding) => f.claimIds.includes(id))
      return fs.some((f) => f.verdict === 'contradicted') ? 'contradicted' : fs.some((f) => f.verdict === 'verified') ? 'verified' : 'cannot_assess'
    }
    for (const id of [...Object.keys(CLAIMS), 'T1', 'T2', 'T3', 'T4', 'T5']) expect([id, verdict(id)]).toEqual([id, 'verified'])
    expect(verdict('TX')).toBe('contradicted')
    const tx = result.findings.find((f) => f.claimIds.includes('TX'))!
    expect(tx.detail).toContain('the paper reports 75.0%')
    expect(tx.detail).toContain('57.8125%')
  })
})
