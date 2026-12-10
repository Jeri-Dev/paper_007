// Genera data/sleep_trial.csv de forma determinista (semilla fija) para el paper de prueba.
import { writeFileSync } from 'node:fs'
let s = 20261209
const rand = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const normal = (m, sd) => { const u = 1 - rand(), v = rand(); return m + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) }
const rows = ['id,group,sex,age,psqi_baseline,psqi_week8,se_baseline,se_week8,adherence_min']
for (let i = 1; i <= 200; i++) {
  const group = i % 2 === 0 ? 'app' : 'control'
  const sex = rand() < 0.55 ? 'F' : 'M'
  const age = Math.round(normal(38.5, 9))
  const base = Math.max(6, Math.min(18, Math.round(normal(11, 2.5))))
  const adherence = group === 'app' ? Math.max(0, Math.round(normal(12, 5))) : 0
  const effect = group === 'app' ? 1.2 + 0.08 * adherence : 0
  const week8 = Math.max(2, Math.round(base - 0.6 - effect + normal(0, 1.8)))
  const seb = Math.round(normal(78, 6) * 10) / 10
  const sew = Math.round((seb + (group === 'app' ? 8 : 0.5) + normal(0, 4)) * 10) / 10
  rows.push([`S${String(i).padStart(3, '0')}`, group, sex, age, base, week8, seb, Math.min(100, sew), adherence].join(','))
}
writeFileSync(new URL('../submission/data/sleep_trial.csv', import.meta.url), rows.join('\n') + '\n')
console.log('ok', rows.length - 1)
