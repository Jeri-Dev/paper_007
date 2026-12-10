// Datos deterministas del ensayo de biocarbón: 3 sitios × 16 bloques × 2 parcelas (control y biocarbón).
// Efectos realistas: +0.5 t/ha de rendimiento, +1.8 puntos de capacidad de agua disponible, +0.25 puntos
// de carbono orgánico; variación entre sitios pequeña (sin interacción real).
import { mkdirSync, writeFileSync } from 'node:fs'

let seed = 20240611
const rand = () => {
  seed |= 0
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const normal = (mean, sd) => mean + sd * Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand())

const SITES = [
  { name: 'Ames', texture: 'loam', yield: 7.1, awc: 18.0, soc: 1.62 },
  { name: 'Lincoln', texture: 'silt loam', yield: 6.4, awc: 19.5, soc: 1.48 },
  { name: 'Tifton', texture: 'loamy sand', yield: 5.3, awc: 11.5, soc: 0.71 },
]

const rows = []
let plot = 0
for (const s of SITES) {
  for (let b = 1; b <= 16; b++) {
    const blockYield = normal(0, 0.35)
    const blockAwc = normal(0, 0.8)
    const blockSoc = normal(0, 0.08)
    for (const treatment of ['control', 'biochar']) {
      const t = treatment === 'biochar' ? 1 : 0
      plot++
      rows.push({
        plot_id: `P${String(plot).padStart(3, '0')}`,
        site: s.name,
        block: b,
        soil_texture: s.texture,
        treatment,
        yield_t_ha: (s.yield + blockYield + t * normal(0.5, 0.12) + normal(0, 0.28)).toFixed(2),
        awc_pct: (s.awc + blockAwc + t * normal(1.8, 0.5) + normal(0, 0.6)).toFixed(1),
        soc_pct: (s.soc + blockSoc + t * normal(0.25, 0.05) + normal(0, 0.05)).toFixed(2),
      })
    }
  }
}

const dir = new URL('../submission/data/', import.meta.url)
mkdirSync(dir, { recursive: true })
const header = Object.keys(rows[0])
writeFileSync(new URL('biochar_trial.csv', dir), [header.join(','), ...rows.map((r) => header.map((h) => (String(r[h]).includes(' ') ? `"${r[h]}"` : r[h])).join(','))].join('\n') + '\n')
console.log(`${rows.length} parcelas`)
