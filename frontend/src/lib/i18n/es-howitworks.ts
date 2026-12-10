// Spanish strings for the howitworks part of the interface (English text → Spanish).
export const ES_HOWITWORKS: Record<string, string> = {
  // Header
  'How it works': 'Cómo funciona',
  'From a paper to a short, sourced dossier.': 'De un artículo a un dossier breve y con fuentes.',
  'For each paper of a collection, Paper 007 reads the paper, its data and its code, checks whether the evidence supports the main claims, and writes a short dossier where every finding cites the paper ID and the exact location.':
    'Para cada artículo de una colección, Paper 007 lee el artículo, sus datos y su código, comprueba si la evidencia respalda las afirmaciones principales y redacta un dossier breve en el que cada hallazgo cita el ID del artículo y la ubicación exacta.',

  // Flow
  'The flow': 'El flujo',
  'From your files to a dossier': 'De tus archivos a un dossier',
  'Review flow': 'Flujo de la revisión',
  'Checks run per claim': 'Comprobaciones por afirmación',
  'Your submission': 'Tu envío',
  'The paper (PDF or Markdown), plus any supplements, corrections, README, data tables and R or Python code.':
    'El artículo (PDF o Markdown), más cualquier material suplementario, correcciones, README, tablas de datos y código en R o Python.',
  'Main claims': 'Afirmaciones principales',
  'The model reads the whole paper and lists only its main claims (usually 3 to 8), each with a verbatim quote that software checks against the text.':
    'El modelo lee el artículo completo y enumera solo sus afirmaciones principales (normalmente de 3 a 8), cada una con una cita literal que el software coteja con el texto.',
  'Whole paper': 'Artículo completo',
  'Each claim is judged against results, tables, figure captions, methods, supplements and corrections. Every quote is verified: verbatim, not the claim itself, not a summary repeating it.':
    'Cada afirmación se contrasta con los resultados, las tablas, los pies de figura, los métodos, el material suplementario y las correcciones. Cada cita se verifica: literal, que no sea la propia afirmación ni un resumen que la repita.',
  'Data & code': 'Datos y código',
  'Authors’ scripts are re-run in a sandbox; the model writes a Python script per claim that recomputes its numbers from the tables. A mismatch counts only once confirmed.':
    'Los scripts de los autores se vuelven a ejecutar en un entorno aislado; el modelo escribe un script de Python por afirmación que recalcula sus cifras a partir de las tablas. Una discrepancia solo cuenta una vez confirmada.',
  'Reference URLs': 'URL de las referencias',
  'Only references cited by the main claims with a URL, DOI or arXiv id are fetched and read against what the claim attributes to them. No free web search.':
    'Solo se descargan las referencias citadas por las afirmaciones principales que tienen URL, DOI o id de arXiv, y se contrastan con lo que la afirmación les atribuye. Sin búsqueda web libre.',
  'Combine the verdicts': 'Combinar los veredictos',
  'Per claim: a confirmed contradiction makes it Contradicted; otherwise any support makes it Verified; otherwise it cannot be assessed.':
    'Por afirmación: una contradicción confirmada la deja como Contradicha; si no, cualquier apoyo la deja como Verificada; si no, queda como No evaluable.',
  'Short dossier': 'Dossier breve',
  'Seven sections, every finding citing the paper ID and its exact location; the recommendation follows fixed rules. Then a brief collection summary.':
    'Siete secciones, con cada hallazgo citando el ID del artículo y su ubicación exacta; la recomendación sigue reglas fijas. Después, un breve resumen de la colección.',
  always: 'siempre',
  'optional check': 'comprobación opcional',
  'fixed rules': 'reglas fijas',
  'Choose the optional checks per review in the {selector} selector next to the upload button. Comparing the main claims with the paper always runs.':
    'Elige las comprobaciones opcionales de cada revisión en el selector {selector}, junto al botón de subida. La comparación de las afirmaciones principales con el artículo se hace siempre.',

  // Dossier
  'The dossier': 'El dossier',
  'Seven sections, kept short': 'Siete secciones, todas breves',
  'What the paper claims, in at most 150 words.': 'Lo que afirma el artículo, en 150 palabras como máximo.',
  'The main claims, numbered, each linked to where it is stated.': 'Las afirmaciones principales, numeradas y enlazadas al lugar donde se formulan.',
  'Per claim: Verified, Contradicted or Cannot be assessed, a one- or two-sentence rationale, and its citations.':
    'Por afirmación: Verificada, Contradicha o No evaluable, una justificación de una o dos frases y sus citas.',
  'What the data and code confirmed, what failed, and what could not be run — with the reason.':
    'Lo que los datos y el código confirmaron, lo que falló y lo que no se pudo ejecutar, con el motivo.',
  'Documented problems (with evidence) kept apart from information that is simply missing.':
    'Los problemas documentados (con evidencia), separados de la información que simplemente falta.',
  'Three to six concrete questions, drawn from contradictions, unassessed claims and gaps.':
    'De tres a seis preguntas concretas, a partir de las contradicciones, las afirmaciones no evaluables y las carencias.',
  'Accept, Minor revision, Major revision or Reject, with a confidence and the reasons.':
    'Aceptar, Revisión menor, Revisión mayor o Rechazar, con un nivel de confianza y los motivos.',
  'The collection gets a brief summary too: one row per paper (decision, confidence, verdict counts, one line) and a short overview. Both download as Markdown.':
    'La colección también recibe un breve resumen: una fila por artículo (decisión, confianza, recuento de veredictos y una línea) y una visión general corta. Ambos se descargan en Markdown.',

  // Verdicts
  Verdicts: 'Veredictos',
  'Three answers per main claim': 'Tres respuestas por afirmación principal',
  'The paper’s results, tables, figures, data or the cited source support the claim.':
    'Los resultados, las tablas, las figuras o los datos del artículo, o la fuente citada, respaldan la afirmación.',
  'Counter-evidence about the same quantity: a different value, or a source stating the opposite.':
    'Hay evidencia en contra sobre la misma magnitud: un valor distinto o una fuente que afirma lo contrario.',
  'Nothing in the available material settles it. Absence of evidence is not a contradiction.':
    'Nada en el material disponible lo resuelve. La ausencia de evidencia no es una contradicción.',
  'The paper, the data and the references are combined per claim: a contradiction about the same quantity makes it {contradicted}; otherwise any support makes it {verified}; otherwise it {unassessed}, and the dossier says where it looked.':
    'El artículo, los datos y las referencias se combinan por afirmación: una contradicción sobre la misma magnitud la deja como {contradicted}; si no, cualquier apoyo la deja como {verified}; si no, queda como {unassessed}, y el dossier indica dónde se buscó.',
  Contradicted: 'Contradicha',
  Verified: 'Verificada',
  'cannot be assessed': 'no evaluable',

  // Recommendation
  Recommendation: 'Recomendación',
  'Decided by rules, not by mood': 'Decidida por reglas, no por intuición',
  'no main claims could be identified': 'no se pudo identificar ninguna afirmación principal',
  'half or more of the main claims contradicted': 'la mitad o más de las afirmaciones principales están contradichas',
  'any contradiction, {highlight}, or a major documented problem (a failing analysis script, data contradicting a reported value, data that cannot be regenerated)':
    'alguna contradicción, {highlight} o un problema documentado grave (un script de análisis que falla, datos que contradicen un valor publicado, datos que no se pueden regenerar)',
  'more than half of the claims unassessed': 'más de la mitad de las afirmaciones no evaluables',
  'some claims unassessed, or any documented problem or relevant missing information':
    'algunas afirmaciones no evaluables, o algún problema documentado o falta de información relevante',
  otherwise: 'en cualquier otro caso',
  'The first rule that matches wins.': 'Se aplica la primera regla que se cumpla.',
  'A paper whose main claims mostly cannot be checked is never recommended for acceptance or a minor revision.':
    'Un artículo cuyas afirmaciones principales no se pueden comprobar en su mayoría nunca se recomienda para aceptación ni para revisión menor.',
  '{confidence} is low when more than half of the claims are unassessed or there are fewer than three main claims; high when at most 20% are unassessed, there are at least three, and any submitted data or code was actually checked; medium otherwise.':
    '{confidence}: baja cuando más de la mitad de las afirmaciones no son evaluables o hay menos de tres afirmaciones principales; alta cuando como mucho el 20 % no son evaluables, hay al menos tres y los datos o el código enviados se comprobaron de verdad; media en los demás casos.',
  Confidence: 'Confianza',

  // Citations
  Traceability: 'Trazabilidad',
  'Every finding cites paper ID + location': 'Cada hallazgo cita el ID del artículo + la ubicación',
  Paper: 'Artículo',
  'Table cell': 'Celda de tabla',
  Supplement: 'Material suplementario',
  Code: 'Código',
  Data: 'Datos',
  Reference: 'Referencia',
  'Quotes are checked to be verbatim before they are shown. In the dossier, each citation opens the file at that page, or the reference’s URL.':
    'Antes de mostrarse, se comprueba que las citas sean literales. En el dossier, cada cita abre el archivo en esa página, o la URL de la referencia.',

  // Inputs
  Inputs: 'Archivos de entrada',
  'What you can drop': 'Qué puedes subir',
  Papers: 'Artículos',
  'The main paper as a PDF or Markdown; extra PDFs are read as supplements or corrections.':
    'El artículo principal en PDF o Markdown; los PDF adicionales se leen como material suplementario o correcciones.',
  'Turned into clean tables (each Excel sheet on its own) and used to recompute the numbers in the main claims.':
    'Se convierten en tablas limpias (cada hoja de Excel por separado) y se usan para recalcular las cifras de las afirmaciones principales.',
  'R code': 'Código R',
  'Re-run with Rscript in an isolated copy; outputs are traced to the line that printed them.':
    'Se vuelve a ejecutar con Rscript en una copia aislada; cada salida se vincula a la línea que la imprimió.',
  'Python code': 'Código Python',
  'Re-run like the R scripts, with missing packages installed privately.':
    'Se vuelve a ejecutar como los scripts de R, instalando de forma privada los paquetes que falten.',
  Context: 'Contexto',
  'A README or notes describing the data and code, read alongside the paper.':
    'Un README o notas que describen los datos y el código, que se leen junto con el artículo.',
  'R data & other': 'Datos de R y otros',
  'R data objects are exported to tables and recomputed like the rest; other files are stored for the scripts.':
    'Los objetos de datos de R se exportan a tablas y se recalculan como el resto; los demás archivos se guardan para los scripts.',

  // Privacy
  Privacy: 'Privacidad',
  'Runs on your machine': 'Se ejecuta en tu equipo',
  'Your files stay local.': 'Tus archivos no salen de tu equipo.',
  'The backend stores and runs them on this machine; the language model runs locally (Ollama) unless an API provider is configured, in which case the paper’s text is sent to it.':
    'El backend los guarda y los ejecuta en este equipo; el modelo de lenguaje se ejecuta en local (Ollama) salvo que se configure un proveedor de API, en cuyo caso se le envía el texto del artículo.',
  'The {references} check only opens the URLs, DOIs and arXiv ids written in the paper’s bibliography (through Tavily Extract when a key is set and a direct fetch fails). Turn it off to keep a review fully offline.':
    'La comprobación de {references} solo abre las URL, los DOI y los id de arXiv que aparecen en la bibliografía del artículo (mediante Tavily Extract cuando hay una clave configurada y la descarga directa falla). Desactívala para que la revisión sea totalmente sin conexión.',
  References: 'Referencias',

  // Final button
  'Review a paper': 'Revisar un artículo',
}
