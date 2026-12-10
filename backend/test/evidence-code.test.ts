import { describe, expect, it } from 'vitest'
import { codeDrafts } from '../src/services/evidence/ingest.js'

describe('codeDrafts', () => {
  const source = [
    '# Genera datos sintéticos para el miniestudio.',
    'set.seed(2026)',
    'n <- 240',
    '',
    'efecto_genero <- c("Acción"=.15, "Aventura"=.25)[genero]',
    'logit <- -.45 + .055 * horas + .38 * multijugador + efecto_genero',
    '',
    '# solo comentario',
  ].join('\n')

  it('splits scripts into blocks with file and starting line', () => {
    const drafts = codeDrafts('scripts/00_generar_datos.R', source)
    expect(drafts.map((d) => d.location)).toEqual([
      { type: 'file', path: 'scripts/00_generar_datos.R', line: 1 },
      { type: 'file', path: 'scripts/00_generar_datos.R', line: 5 },
    ])
    expect(drafts[1]!.text).toContain('.38 * multijugador')
    expect(drafts.every((d) => d.source.kind === 'code' && d.type === 'computational')).toBe(true)
  })

  it('skips comment-only blocks and caps long blocks', () => {
    const long = Array.from({ length: 20 }, (_, i) => `x${i} <- ${i}`).join('\n')
    const drafts = codeDrafts('a.R', long)
    expect(drafts.length).toBe(3)
    expect(drafts.map((d) => d.location.type === 'file' ? d.location.line : 0)).toEqual([1, 9, 17])
    expect(codeDrafts('b.R', '# only\n# comments')).toEqual([])
  })
})
