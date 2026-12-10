import { writeFileSync } from 'node:fs'
// Cada página: lista de textos posicionados [x, y, tamaño, texto] (origen abajo a la izquierda).
const body = (y, text) => [56, y, 10, text]
const pages = [
  [
    [56, 790, 18, 'Effects of a Coaching App on Symptom Scores'],
    [56, 750, 13, '1 Results'],
    body(728, 'We enrolled 120 participants. Mean outcome was 30.1 in the control group and 25.0 in the'),
    body(714, 'treatment group (Table 1). Values were 12.5 and 13.1 in 2020 and 2021 respectively.'),
    // Pie encima de la tabla
    [56, 690, 10, 'Table 1: Mean outcome by group at 12 weeks'],
    // Cabecera: "Mean outcome" y "Responders (%)" son cabeceras de varias palabras
    [56, 670, 9, 'Group'], [200, 670, 9, 'n'], [260, 670, 9, 'Mean outcome'], [360, 670, 9, 'Responders (%)'],
    [56, 656, 9, 'Control'], [200, 656, 9, '60'], [260, 656, 9, '30.1'], [360, 656, 9, '41.7%'],
    [56, 642, 9, 'Treatment'], [200, 642, 9, '60'], [260, 642, 9, '25.0'], [360, 642, 9, '58.3%'],
    [56, 628, 9, 'Overall'], [200, 628, 9, '120'], [260, 628, 9, '27.6'], [360, 628, 9, '50.0%'],
    body(600, 'The difference between groups was 5.1 points (95% CI 2.0 to 8.2).'),
    // Lista con números al final: no es una tabla (un solo texto por línea)
    body(580, 'Age 45.9 years'),
    body(566, 'Weight 72.4 kg'),
  ],
  [
    [56, 790, 13, '2 Satisfaction by genre'],
    body(770, 'Satisfaction differed by favourite genre, as shown below.'),
    // Tabla sin pie, números alineados a la derecha
    [56, 748, 9, 'Genre'], [205, 748, 9, 'n'], [262, 748, 9, 'Satisfied'], [330, 748, 9, 'Mean rating'],
    [56, 734, 9, 'Action'], [203, 734, 9, '57'], [270, 734, 9, '64.9%'], [345, 734, 9, '5.44'],
    [56, 720, 9, 'Adventure'], [203, 720, 9, '64'], [270, 720, 9, '57.8%'], [345, 720, 9, '5.25'],
    [56, 706, 9, 'Strategy'], [203, 706, 9, '30'], [270, 706, 9, '73.3%'], [345, 706, 9, '4.90'],
    [56, 670, 13, 'References'],
    body(650, '[1] K. Schulz, D. Altman. CONSORT 2010 Statement. BMJ, 340:c332, 2010.'),
    body(636, '[2] A. Smith. Trials in 2019. Journal of Trials, 12(3):45-67, 2019.'),
  ],
]
const B = String.fromCharCode(92); const esc = (s) => s.split('(').join(B + '(').split(')').join(B + ')')
const objs = []
objs[1] = '<< /Type /Catalog /Pages 2 0 R >>'
objs[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`
const fontId = 3 + pages.length * 2
pages.forEach((items, i) => {
  const content = items.map(([x, y, size, text]) => `BT /F1 ${size} Tf ${x} ${y} Td (${esc(text)}) Tj ET`).join('\n')
  objs[3 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`
  objs[4 + i * 2] = `<< /Length ${content.length} >>\nstream\n${content}\nendstream`
})
objs[fontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
let out = '%PDF-1.4\n'
const offsets = []
for (let i = 1; i < objs.length; i++) { offsets[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n` }
const xref = out.length
out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offsets.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('')
out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
writeFileSync(process.argv[2], out, 'latin1')
