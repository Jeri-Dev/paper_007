import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Sin modelo: cada página devuelve las afirmaciones que el test prepara (nunca se llama a un proveedor real).
const llm = vi.hoisted(() => ({ byPage: new Map<number, unknown[]>(), calls: 0 }))
vi.mock('../src/lib/llm.js', () => ({
  completeJson: async ({ messages }: { messages: { content: string }[] }) => {
    llm.calls++
    const page = Number(messages.at(-1)!.content.match(/Page (\d+) of/)?.[1])
    return JSON.stringify({ claims: llm.byPage.get(page) ?? [] })
  },
  describeLlm: () => ({ provider: 'test', model: 'stub', baseUrl: null }),
}))

const { readMarkdownPaper } = await import('../src/lib/markdown-paper.js')
const { readPdf } = await import('../src/lib/pdf.js')
const { normalizeForMatch } = await import('../src/lib/references.js')
const { extractClaims } = await import('../src/services/claims.js')
const { createInternalCheck, compareWithTableRows } = await import('../src/services/checks/internal.js')
type Claim = import('../src/services/claims.js').Claim
type ClaimsProgress = import('../src/services/claims.js').ClaimsProgress
type CheckContext = import('../src/services/checks/types.js').CheckContext
type PdfDocument = import('../src/lib/pdf.js').PdfDocument

const GENRE_PAPER = [
  '# Hábitos de juego y satisfacción declarada',
  '',
  '## Resultados',
  '',
  'La muestra contiene 240 registros. La proporción de satisfacción fue 65.0%; la satisfacción en Aventura fue 60% y en Acción 64.9%.',
  '',
  '### Satisfacción por género favorito',
  '',
  '| Género | n | Proporción satisfecha | Valoración media |',
  '|---|---:|---:|---:|',
  '| Acción | 57 | 64.9% | 5.44 |',
  '| Aventura | 64 | 57.8% | 5.25 |',
  '| Deportes | 55 | 63.6% | 5.20 |',
  '',
  '## Discusión',
  '',
  'Las diferencias observadas entre grupos forman parte del conjunto artificial y no son efectos reales del género.',
].join('\n')

const submission = { id: 's', paperFile: 'paper.md', files: [] } as unknown as CheckContext['submission']

function llmClaim(quote: string, extra: Record<string, unknown> = {}) {
  return { statement: quote, quote, type: 'result', importance: 'secondary', section: null, evidence: [], ...extra }
}

async function extract(pdf: PdfDocument) {
  const events: ClaimsProgress[] = []
  const report = await extractClaims({ paperId: 'P', fileName: 'paper', pdf, submission, onProgress: (e) => void events.push(e) })
  return { report, events }
}

beforeEach(() => {
  llm.byPage.clear()
  llm.calls = 0
})

describe('claims from table rows', () => {
  it('adds one deterministic claim per Markdown table row, after the page claims, with exact quotes and lines', async () => {
    const doc = readMarkdownPaper(GENRE_PAPER)
    const page = doc.tables![0]!.page
    llm.byPage.set(page, [
      llmClaim('La muestra contiene 240 registros.'),
      // El modelo copió una fila de la tabla: se sustituye por la afirmación de la fila.
      llmClaim('Aventura 64 57.8% 5.25', { importance: 'main' }),
    ])
    const { report, events } = await extract(doc)

    const rows = report.claims.filter((c) => c.tableRow)
    expect(rows).toHaveLength(3)
    expect(report.claims.map((c) => c.id)).toEqual(report.claims.map((_, i) => `P-C${String(i + 1).padStart(3, '0')}`))
    expect(report.claims.filter((c) => normalizeForMatch(c.quote) === normalizeForMatch('Aventura 64 57.8% 5.25'))).toHaveLength(1)

    const aventura = rows.find((c) => c.tableRow!.label === 'Aventura')!
    expect(aventura).toMatchObject({
      type: 'result',
      importance: 'main', // la fila que el modelo marcó como principal
      section: 'Satisfacción por género favorito',
      statement: 'Satisfacción por género favorito — Aventura: n = 64; Proporción satisfecha = 57.8%; Valoración media = 5.25',
      quote: 'Aventura 64 57.8% 5.25',
      quoteMatch: 'exact',
      line: 12,
      location: 'line 12, § Satisfacción por género favorito',
      tableRow: {
        table: 'Satisfacción por género favorito',
        labelHeader: 'Género',
        label: 'Aventura',
        cells: [
          { header: 'n', value: '64' },
          { header: 'Proporción satisfecha', value: '57.8%' },
          { header: 'Valoración media', value: '5.25' },
        ],
      },
    })
    expect(rows.find((c) => c.tableRow!.label === 'Acción')!.importance).toBe('secondary')
    for (const c of rows) expect(c.quoteMatch).toBe('exact')

    // Los eventos de progreso incluyen las filas en su página.
    const done = events.filter((e) => e.type === 'page-done' && e.report.page === page)
    expect(done).toHaveLength(1)
    const pageEvent = done[0] as Extract<ClaimsProgress, { type: 'page-done' }>
    expect(pageEvent.claims.filter((c) => c.tableRow)).toHaveLength(3)
    expect(pageEvent.report.claims).toBe(pageEvent.claims.length)
    // Orden: las del modelo de la página primero, luego las filas.
    expect(pageEvent.claims.at(-1)!.tableRow?.label).toBe('Deportes')
  })

  it('builds PDF table-row claims with the "Table N" reference, and promotes rows of a table cited by a main claim', async () => {
    const pdf = await readPdf(new Uint8Array(readFileSync(new URL('./fixtures/tables/positioned-tables.pdf', import.meta.url))))
    llm.byPage.set(1, [
      llmClaim('Mean outcome was 30.1 in the control group and 25.0 in the treatment group (Table 1).', { importance: 'main', evidence: ['Table 1'] }),
    ])
    const { report } = await extract(pdf)
    const rows = report.claims.filter((c) => c.tableRow)
    // Tabla 1 (3 filas, p. 1) y la tabla sin pie (3 filas, p. 2); la bibliografía no genera filas.
    expect(rows.map((c) => `${c.page}:${c.tableRow!.label}`)).toEqual(['1:Control', '1:Treatment', '1:Overall', '2:Action', '2:Adventure', '2:Strategy'])
    const treatment = rows[1]!
    expect(treatment).toMatchObject({
      id: 'P-C003',
      section: 'Table 1: Mean outcome by group at 12 weeks',
      statement: 'Table 1: Mean outcome by group at 12 weeks — Treatment: n = 60; Mean outcome = 25.0; Responders (%) = 58.3%',
      quote: 'Treatment 60 25.0 58.3%',
      quoteMatch: 'exact',
      importance: 'main',
      location: 'p. 1, § Table 1: Mean outcome by group at 12 weeks',
    })
    expect(treatment.references.tables).toEqual(['Table 1'])
    expect(treatment.line).toBeUndefined()
    expect(rows[3]).toMatchObject({ importance: 'secondary', section: '2 Satisfaction by genre', location: 'p. 2, § 2 Satisfaction by genre' })
    expect(rows[3]!.references.tables).toEqual([])
  })

  it('keeps table-row claims when the model fails on that page', async () => {
    // Una introducción larga: la tabla queda en otro tramo (si fallan todos, la extracción falla entera).
    const intro = `## Introducción\n\n${'Los videojuegos ofrecen experiencias variadas según el género y la plataforma. '.repeat(8)}\n\n`
    const doc = readMarkdownPaper(GENRE_PAPER.replace('## Resultados', `${intro}## Resultados`))
    const page = doc.tables![0]!.page
    expect(doc.totalPages).toBeGreaterThan(1)
    llm.byPage.set(page, 'not an array' as never)
    const { report } = await extract(doc)
    expect(report.pages.find((p) => p.page === page)).toMatchObject({ status: 'failed', claims: 3 })
    expect(report.claims.filter((c) => c.tableRow)).toHaveLength(3)
  })
})

describe('internal check with table-row claims', () => {
  async function claimsAndDoc() {
    const doc = readMarkdownPaper(GENRE_PAPER)
    const page = doc.tables![0]!.page
    llm.byPage.set(page, [
      llmClaim('la satisfacción en Aventura fue 60% y en Acción 64.9%.', { importance: 'main' }),
      llmClaim('La proporción de satisfacción fue 65.0%'),
    ])
    const { report } = await extract(doc)
    return { doc, claims: report.claims }
  }

  function ctx(pdf: PdfDocument, claims: Claim[]): CheckContext {
    return {
      paperId: 'P',
      filesDir: '.',
      workDir: '.',
      pdf,
      supplements: [],
      claims,
      bibliography: [],
      submission,
      contextDocs: [],
      priorFindings: [],
      signal: new AbortController().signal,
      progress: () => {},
    }
  }

  it('compares prose numbers with the row and column they name', async () => {
    const { claims } = await claimsAndDoc()
    const rows = claims.filter((c) => c.tableRow)
    const { matches, conflicts } = compareWithTableRows('la satisfacción en Aventura fue 60% y en Acción 64.9%.', rows)
    expect(conflicts.map((c) => [c.row.tableRow!.label, c.cell.header, c.number.raw, c.cellValue])).toEqual([['Aventura', 'Proporción satisfecha', '60%', '57.8%']])
    expect(matches.map((m) => [m.row.tableRow!.label, m.cell.header, m.number.raw])).toEqual([['Acción', 'Proporción satisfecha', '64.9%']])
    // Un número que no es el primero tras la etiqueta y no nombra ninguna columna no se compara.
    expect(compareWithTableRows('Aventura (57.8%) quedó por debajo del total (65.0%).', rows).conflicts).toEqual([])
    // La cabecera desambigua: "valoración media 5.4" frente a 5.25.
    expect(compareWithTableRows('En Aventura, la valoración media fue 5.4.', rows).conflicts.map((c) => c.cell.header)).toEqual(['Valoración media'])
  })

  it('does not support table rows with their own table, and flags prose that conflicts with a row', async () => {
    const { doc, claims } = await claimsAndDoc()
    let asks = 0
    const result = await createInternalCheck({
      ask: async () => {
        asks++
        return null
      },
    })(ctx(doc, claims))

    const rowIds = new Set(claims.filter((c) => c.tableRow).map((c) => c.id))
    expect(rowIds.size).toBe(3)
    // Ningún hallazgo sobre las filas (ni "verified" tautológico ni pares entre filas).
    for (const f of result.findings) for (const id of f.claimIds) expect(rowIds.has(id), f.title).toBe(false)
    for (const s of result.artifacts!.support.filter((s) => rowIds.has(s.claimId))) expect(s).toMatchObject({ status: 'none', sources: [] })
    expect(asks).toBe(0)

    const prose = claims.find((c) => c.quote.startsWith('la satisfacción en Aventura'))!
    const conflict = result.findings.find((f) => f.claimIds.includes(prose.id) && f.verdict === 'contradicted')!
    expect(conflict).toMatchObject({
      check: 'internal',
      severity: 'major',
      title: 'Value differs from the table "Satisfacción por género favorito": 60% in the text vs 57.8% in the table',
    })
    expect(conflict.sources[1]).toMatchObject({ type: 'paper', quote: 'Aventura 64 57.8% 5.25', line: 12, table: 'Satisfacción por género favorito' })
    expect(result.findings.some((f) => f.claimIds.includes(prose.id) && f.verdict === 'verified')).toBe(false)
  })

  it('verifies prose whose values match the named rows', async () => {
    const doc = readMarkdownPaper(GENRE_PAPER.replace('Aventura fue 60%', 'Aventura fue 57.8%'))
    llm.byPage.set(doc.tables![0]!.page, [llmClaim('la satisfacción en Aventura fue 57.8% y en Acción 64.9%.', { importance: 'main' })])
    const { report } = await extract(doc)
    const result = await createInternalCheck({ ask: async () => null })(ctx(doc, report.claims))
    const prose = report.claims.find((c) => !c.tableRow)!
    const found = result.findings.filter((f) => f.claimIds.includes(prose.id))
    expect(found.map((f) => [f.verdict, f.title])).toEqual([['verified', 'Reported values match the table "Satisfacción por género favorito"']])
    expect(result.artifacts!.support.find((s) => s.claimId === prose.id)?.status).toBe('supported')
  })
})
