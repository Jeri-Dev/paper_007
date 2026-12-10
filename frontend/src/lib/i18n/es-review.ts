// Spanish strings for the review part of the interface (English text → Spanish).
export const ES_REVIEW: Record<string, string> = {
  // --- lib/labels.ts: verdicts ---
  Verified: 'Verificada',
  Contradicted: 'Contradicha',
  'Cannot be assessed': 'No evaluable',
  Unassessed: 'Sin evaluar',
  // One-letter column header (V / C / U): "No evaluable" → N.
  U: 'N',
  'The paper’s results, tables, figures, data or cited source support the claim.':
    'Los resultados, tablas, figuras, datos o la fuente citada del artículo respaldan la afirmación.',
  'Counter-evidence about the same quantity: a different value or a source stating the opposite.':
    'Hay evidencia en contra sobre la misma magnitud: un valor distinto o una fuente que afirma lo contrario.',
  'No evidence either way in the material available (it says where it looked).':
    'No hay evidencia en ningún sentido en el material disponible (indica dónde se buscó).',

  // --- lib/labels.ts: decisions and confidence ---
  Accept: 'Aceptar',
  'Minor revision': 'Revisión menor',
  'Major revision': 'Revisión mayor',
  Reject: 'Rechazar',
  'Low confidence': 'Confianza baja',
  'Medium confidence': 'Confianza media',
  'High confidence': 'Confianza alta',

  // --- lib/labels.ts: checks and stages ---
  'Reference URLs': 'URL de las referencias',
  'Data & code': 'Datos y código',
  Read: 'Lectura',
  'Main claims': 'Afirmaciones principales',
  Evidence: 'Evidencia',
  'Vs. paper': 'Vs. artículo',
  References: 'Referencias',
  Dossier: 'Dossier',
  Internal: 'Interna',
  Web: 'Web',
  Audit: 'Auditoría',
  'Not selected for this review': 'No seleccionada para esta revisión',

  // --- lib/labels.ts: evidence kinds ---
  Paper: 'Artículo',
  Supplement: 'Material suplementario',
  Correction: 'Corrección',
  Data: 'Datos',
  Code: 'Código',
  Reference: 'Referencia',

  // --- Review and paper statuses (StatusBadge shows the raw status, capitalized by CSS) ---
  queued: 'en cola',
  running: 'en curso',
  completed: 'completada',
  failed: 'fallida',
  cancelled: 'cancelada',
  interrupted: 'interrumpida',

  // --- Stage step statuses (review-progress) ---
  pending: 'pendiente',
  'in progress': 'en curso',
  done: 'hecha',
  skipped: 'omitida',
  'not selected': 'no seleccionada',

  // --- lib/review.ts: describeCounts ---
  'verified main claim': 'afirmación principal verificada',
  'verified main claims': 'afirmaciones principales verificadas',
  'contradicted main claim': 'afirmación principal contradicha',
  'contradicted main claims': 'afirmaciones principales contradichas',
  'main claim that cannot be assessed': 'afirmación principal no evaluable',
  'main claims that cannot be assessed': 'afirmaciones principales no evaluables',
  'no main claims': 'sin afirmaciones principales',

  // --- Plural nouns ---
  paper: 'artículo',
  papers: 'artículos',
  'main claim': 'afirmación principal',
  'main claims': 'afirmaciones principales',
  reference: 'referencia',
  references: 'referencias',
  page: 'página',
  pages: 'páginas',
  section: 'sección',
  sections: 'secciones',

  // --- review-page ---
  'Review not available': 'Revisión no disponible',
  'Could not cancel the review.': 'No se pudo cancelar la revisión.',
  'New review': 'Nueva revisión',
  'Review of {papers}': 'Revisión de {papers}',
  'Started {time}': 'Iniciada el {time}',
  '{done} / {total} papers done': '{done} / {total} artículos terminados',
  'Cancel review': 'Cancelar revisión',
  'Re-evaluation of {review} on the same files.': 'Reevaluación de {review} con los mismos archivos.',
  'Review progress': 'Progreso de la revisión',
  'The server restarted while this review was running, so it was stopped. Papers that finished keep their dossiers.':
    'El servidor se reinició mientras esta revisión estaba en curso, así que se detuvo. Los artículos que terminaron conservan sus dossiers.',
  'Pipeline details': 'Detalles del proceso',
  'stages, skipped checks and errors per paper': 'etapas, comprobaciones omitidas y errores por artículo',
  Papers: 'Artículos',
  'No paper finished, so there is no collection summary for this review.':
    'Ningún artículo terminó, así que esta revisión no tiene resumen de la colección.',
  'Checks in this review': 'Comprobaciones de esta revisión',
  'Main claims vs. the paper': 'Afirmaciones principales frente al artículo',
  always: 'siempre',
  'Not selected': 'No seleccionada',
  'Server unreachable — retrying in {seconds}s': 'Servidor inaccesible — reintentando en {seconds} s',
  'Loading the review…': 'Cargando la revisión…',
  'Connection lost — retrying in {seconds}s': 'Conexión perdida — reintentando en {seconds} s',
  'Reconnecting…': 'Reconectando…',
  Live: 'En directo',
  'Back to start': 'Volver al inicio',

  // --- review-progress ---
  'Working…': 'Trabajando…',
  '{stage} progress': 'Progreso: {stage}',
  Extraction: 'Extracción',
  '{done} / {total} pages read': '{done} / {total} páginas leídas',
  '{done} / {total} sections read': '{done} / {total} secciones leídas',
  'reading {where}': 'leyendo {where}',
  'p. {page}': 'pág. {page}',
  'part {page}': 'parte {page}',
  '{count} in the PDF': '{count} en el PDF',
  '{count} in the Markdown file': '{count} en el archivo Markdown',
  'Latest claims found': 'Últimas afirmaciones encontradas',
  '{stage} failed': '{stage}: falló',
  '{stage} skipped': '{stage}: omitida',
  'Not selected: {stages}': 'No seleccionadas: {stages}',
  'Legacy review — re-evaluate to get the v4 dossier.': 'Revisión antigua — reevalúala para obtener el dossier v4.',
  'Open dossier': 'Abrir dossier',
  Stages: 'Etapas',

  // --- reevaluation ---
  'Re-evaluate': 'Reevaluar',
  'Could not start the re-evaluation.': 'No se pudo iniciar la reevaluación.',
  'Re-evaluate this review?': '¿Reevaluar esta revisión?',
  'A new review is created on the same files; this one stays as it is.':
    'Se crea una revisión nueva con los mismos archivos; esta se queda como está.',
  'It {reuses} of every paper — nothing is uploaded again.': '{reuses} de cada artículo: no se vuelve a subir nada.',
  'reuses the stored files': 'Reutiliza los archivos guardados',
  'It runs the whole flow again: {steps}, and a new short dossier with its recommendation.':
    'Vuelve a ejecutar todo el proceso: {steps}, y un dossier breve nuevo con su recomendación.',
  'main claims, checks against the paper, data & code, reference URLs':
    'afirmaciones principales, comprobaciones frente al artículo, datos y código, URL de las referencias',
  'It {calls} and fetches reference URLs, which can use API credits.':
    '{calls} y descarga las URL de las referencias, lo que puede consumir créditos de API.',
  'calls the configured language model': 'Llama al modelo de lenguaje configurado',
  Cancel: 'Cancelar',
  'Legacy review': 'Revisión antigua',
  'Legacy review — re-evaluate.': 'Revisión antigua — reevalúala.',
  'It was made with an earlier version of the reviewer, so its results are not shown here. Re-evaluate to get the short dossier: main claims, evidence, data & code, gaps, questions and a recommendation.':
    'Se hizo con una versión anterior del revisor, así que sus resultados no se muestran aquí. Reevalúala para obtener el dossier breve: afirmaciones principales, evidencia, datos y código, lagunas, preguntas y una recomendación.',

  // --- collection-summary ---
  Results: 'Resultados',
  'Collection summary': 'Resumen de la colección',
  '{completed} of {papers} reviewed': 'Revisados: {completed} de {papers}',
  generated: 'generado el',
  'Papers of the collection with their recommendation': 'Artículos de la colección con su recomendación',
  Decision: 'Decisión',
  Confidence: 'Confianza',
  'Verified, contradicted, cannot be assessed': 'Verificadas, contradichas, no evaluables',
  'open the dossier': 'abrir el dossier',
}
