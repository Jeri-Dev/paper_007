// Convierte source/paper.md en submission/paper.pdf con texto posicionado (títulos, párrafos y tablas
// en columnas), para que el sistema lo lea como un PDF real. Sin dependencias.
import { readFileSync, writeFileSync } from 'node:fs'

const md = readFileSync(new URL('./paper.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const W = 595, H = 842, LEFT = 56, TOP = 790, BOTTOM = 60, MAX_CHARS = 98

const pages = [[]]
let y = TOP
const page = () => pages[pages.length - 1]
const newPage = () => { pages.push([]); y = TOP }
const need = (h) => { if (y - h < BOTTOM) newPage() }
const put = (x, size, text, bold = false) => page().push({ x, y, size, text, bold })

function wrap(text, max) {
  const words = text.split(/\s+/).filter(Boolean)
  const lines = []
  let line = ''
  for (const w of words) {
    if ((line + ' ' + w).trim().length > max) { lines.push(line); line = w } else line = (line + ' ' + w).trim()
  }
  if (line) lines.push(line)
  return lines
}

const blocks = md.split(/\n{2,}/)
for (const raw of blocks) {
  const block = raw.trim()
  if (!block) continue
  if (block.startsWith('# ')) {
    for (const l of wrap(block.slice(2), 52)) { need(22); put(LEFT, 16, l, true); y -= 21 }
    y -= 12
    continue
  }
  if (block.startsWith('## ')) { need(24); y -= 4; put(LEFT, 13, block.slice(3), true); y -= 18; continue }
  if (block.startsWith('### ')) { need(20); put(LEFT, 11, block.slice(4), true); y -= 16; continue }
  if (block.startsWith('|')) {
    const rows = block.split('\n').filter((l) => !/^\|[-:|\s]+\|$/.test(l)).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
    const cols = [LEFT, 330, 410, 490]
    need(rows.length * 14 + 8)
    for (const r of rows) { r.forEach((cell, i) => put(cols[i] ?? LEFT + i * 90, 9, cell, r === rows[0])); y -= 14 }
    y -= 8
    continue
  }
  // Párrafo o lista de referencias
  // El pie de una tabla va en la misma página que la tabla.
  if (/^Table \d+:/.test(block)) need(13 + 14 * 5 + 8)
  const lines = block.split('\n').flatMap((l) => wrap(l.replace(/\*\*/g, ''), MAX_CHARS))
  need(Math.min(lines.length, 6) * 13)
  for (const l of lines) { need(13); put(LEFT, 10, l); y -= 13 }
  y -= 7
}

const B = String.fromCharCode(92)
const esc = (s) => s.split(B).join(B + B).split('(').join(B + '(').split(')').join(B + ')')
const objs = []
objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`
const font = 3 + pages.length * 2
pages.forEach((items, i) => {
  const content = items.map((t) => `BT /${t.bold ? 'F2' : 'F1'} ${t.size} Tf ${t.x} ${t.y} Td (${esc(t.text)}) Tj ET`).join('\n')
  objs[3 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${font} 0 R /F2 ${font + 1} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`
  objs[4 + i * 2] = `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`
})
objs[font] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'
objs[font + 1] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
let out = '%PDF-1.4\n'
const offsets = []
for (let i = 1; i < objs.length; i++) { offsets[i] = Buffer.byteLength(out, 'latin1'); out += `${i} 0 obj\n${objs[i]}\nendobj\n` }
const xref = Buffer.byteLength(out, 'latin1')
out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offsets.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')
out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
writeFileSync(new URL('../submission/paper.pdf', import.meta.url), out, 'latin1')
console.log('paper.pdf:', pages.length, 'pages')
