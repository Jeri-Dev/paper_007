# Backend · Paper 007

API en TypeScript + Hono que revisa colecciones de artículos científicos siguiendo el reto al pie de la letra (CONTRACT v4): para cada artículo lee el artículo (PDF o Markdown), sus suplementos/correcciones, datos y código; identifica sus **afirmaciones principales** (3–8, no cada frase), comprueba cada una frente al **artículo completo**, los datos/código y las **URLs de las referencias** que cita, y genera un **dossier corto** con exactamente las secciones del reto, donde cada hallazgo cita el ID del artículo y la ubicación exacta (sección, página, figura, tabla, o archivo y línea). Al final genera un resumen breve de toda la colección.

El contrato de la API (fuente de verdad, compartido con el frontend) está en [`../CONTRACT.md`](../CONTRACT.md) (sección v4); los tipos del dossier, en `src/services/review-dossier/types.ts`. Todos los textos que devuelve la API están en inglés.

## Puesta en marcha

```
npm install
cp .env.example .env
npm run dev          # http://localhost:3000
npm test             # vitest (npx vitest run test/core- test/dossier-v4 para los tests del núcleo)
```

La única configuración externa es el **modelo de lenguaje** (local o por API). La clave de Tavily es opcional (respaldo para descargar las URLs de las referencias). Todo lo demás funciona con los valores por defecto.

### Modelo: local o API

Una sola variable, `LLM_PROVIDER`, elige el modelo:

| `LLM_PROVIDER` | Endpoint | Autenticación | Salida JSON | Modelo de ejemplo |
| --- | --- | --- | --- | --- |
| `ollama` _(por defecto)_ | `OLLAMA_BASE_URL/api/chat` | — | `format` con el JSON Schema | `llama3.2:3b` (`OLLAMA_MODEL`) |
| `openai` | `https://api.openai.com/v1/chat/completions` | `Authorization: Bearer` | `response_format: json_schema` | `gpt-6.2-sol` |
| `groq` | `https://api.groq.com/openai/v1/chat/completions` | `Authorization: Bearer` | `response_format: json_schema` (`strict` solo en `openai/gpt-oss-*`) | `openai/gpt-oss-120b` |
| `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai/chat/completions` (compatible con OpenAI) | `Authorization: Bearer` | `response_format: json_schema` | `gemini-3.8-flash` |
| `anthropic` | `https://api.anthropic.com/v1/messages` (API nativa) | `x-api-key` + `anthropic-version: 2023-06-01` | `output_config.format: json_schema` | `claude-opus-5-5` |
| `openai-compatible` | `LLM_BASE_URL/chat/completions` (LM Studio, vLLM, OpenRouter…) | `Authorization: Bearer` (opcional) | `response_format: json_schema` | el del servidor |

```
# Local (por defecto)
LLM_PROVIDER=ollama
OLLAMA_MODEL=llama3.2:3b          # ollama pull llama3.2:3b

# Por API (ejemplo con Groq)
LLM_PROVIDER=groq
LLM_API_KEY=gsk_...
LLM_MODEL=openai/gpt-oss-120b
# LLM_BASE_URL=                   # opcional; obligatorio con openai-compatible
```

- Con un proveedor por API, `LLM_MODEL` y `LLM_API_KEY` son obligatorios (salvo la clave en `openai-compatible`): si faltan, el servidor no arranca y el error nombra la variable.
- Todas las llamadas piden JSON con el esquema de la tarea y `temperature: 0` (Anthropic no la recibe: sus modelos actuales la rechazan). Si el proveedor rechaza el esquema estructurado (un 400 que menciona `response_format`/`json_schema`/`schema`), se reintenta una vez en modo `json_object` con el esquema en las instrucciones del sistema, y se recuerda para ese proveedor y modelo mientras dure el proceso; si rechaza `temperature` (modelos de razonamiento de OpenAI), se reintenta sin ella. Los 429 (y 503/529) se reintentan hasta 3 veces respetando `Retry-After`; los 401/403 y 404 dan un error claro (clave o modelo).
- Compatibilidad: un `.env` antiguo sin `LLM_PROVIDER` pero con `LLM_API_KEY` sigue funcionando (se trata como `openai-compatible` con sus variables de entonces).

### Web: solo las URLs de las referencias

La web **solo** se usa para descargar las URLs de las referencias **citadas por las afirmaciones principales** que tienen URL, DOI o id de arXiv en la bibliografía del artículo (DOI → `https://doi.org/<doi>`, arXiv → `https://arxiv.org/abs/<id>`). No hay búsqueda web libre ni búsqueda por título. Primero se intenta la descarga directa; si falla y hay `TAVILY_API_KEY`, se usa **Tavily Extract** como respaldo (cada extracción gasta créditos de Tavily). Las referencias sin URL/DOI/arXiv quedan `no_url` y, si una afirmación principal depende de ellas, aparecen en "Missing information".

```
TAVILY_API_KEY=tvly-...     # opcional
HTTP_TIMEOUT_MS=20000
```

## Variables de entorno

Todas tienen valor por defecto; `.env.example` las agrupa con comentarios. Los módulos las leen con `env`/`envInt`/`envBool` de `src/config.ts`.

| Variable | Por defecto | Descripción |
| --- | --- | --- |
| `PORT` | `3000` | Puerto HTTP |
| `MAX_UPLOAD_MB` | `200` | Tamaño máximo de cada envío (todos los archivos juntos) |
| `DATA_DIR` | `./data` | Raíz de datos: `submissions/`, `reviews/` y `cache/` |
| `LLM_PROVIDER` | `ollama` | Modelo de lenguaje: `ollama` (local), `openai`, `groq`, `gemini`, `anthropic` u `openai-compatible` |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Servidor de Ollama (con `LLM_PROVIDER=ollama`) |
| `OLLAMA_MODEL` | `llama3.2:3b` | Modelo local |
| `OLLAMA_NUM_CTX` | `8192` | Ventana de contexto (tokens) |
| `OLLAMA_NUM_PREDICT` | `3072` | Máximo de tokens generados por llamada |
| `LLM_API_KEY` | _(vacío)_ | Clave del proveedor por API (obligatoria salvo con `openai-compatible`) |
| `LLM_MODEL` | _(vacío)_ | Id del modelo de la API (obligatorio con un proveedor por API) |
| `LLM_BASE_URL` | _(según el proveedor)_ | URL base alternativa (obligatoria con `openai-compatible`) |
| `LLM_TIMEOUT_MS` | `300000` | Tiempo máximo por llamada al modelo |
| `MAIN_CLAIMS_MAX` | `8` | Máximo de afirmaciones principales por artículo (normalmente salen 3–8) |
| `VERIFY_MODE` | `auto` | Etapa `paper`: `whole` (el modelo lee el artículo completo), `fragments` (registro de evidencias + juez por fragmentos) o `auto` (`whole` con un modelo por API, `fragments` con Ollama) |
| `REANALYSIS` | `auto` | Etapa `data`: el modelo escribe un script de Python por afirmación que recalcula sus cifras con los datos entregados (`on`, `off` o `auto` = activado con un modelo por API) |
| `LLM_SMALL_MODEL` | _(vacío)_ | Modelo más barato del mismo proveedor para las preguntas a los autores (p. ej. `claude-haiku-4-5-20251001`); sin él, el modelo principal |
| `PAPER_CONCURRENCY` | `2` | Artículos de una colección que se revisan a la vez |
| `VERIFY_LLM_MAX_CALLS` | `20` | Máximo de llamadas al modelo por artículo y etapa de verificación (juez del artículo; juicio de las referencias). `0` = solo comprobaciones deterministas |
| `MAX_UNASSESSED_SHARE` | `0.5` | Fracción máxima de afirmaciones principales sin evaluar (`cannot_assess`) para que la recomendación pueda ser Accept o Minor revision (ver "Recomendación") |
| `TAVILY_API_KEY` | _(vacío)_ | Opcional: Tavily Extract como respaldo para descargar las URLs de las referencias cuando la descarga directa falla (se acepta también el nombre antiguo `WEB_SEARCH_API_KEY`) |
| `HTTP_TIMEOUT_MS` | `20000` | Tiempo máximo por petición HTTP externa |
| `R_ENABLED` | `true` | Ejecutar los scripts de R |
| `RSCRIPT_PATH` | _(vacío)_ | Ruta de `Rscript` (vacío = detección automática) |
| `R_TIMEOUT_MS` | `180000` | Tiempo máximo por script de R |
| `R_AUTO_INSTALL` | `true` | Instalar paquetes que falten en una librería privada (`DATA_DIR/cache`) |
| `R_CRAN_MIRROR` | `https://cloud.r-project.org` | Mirror de CRAN |
| `PYTHON_ENABLED` | `true` | Ejecutar los scripts de Python (`.py`) |
| `PYTHON_PATH` | _(vacío)_ | Ruta del intérprete de Python (vacío = detección automática; nunca el alias de Microsoft Store) |
| `PY_TIMEOUT_MS` | `180000` | Tiempo máximo por script de Python |
| `PY_AUTO_INSTALL` | `true` | Instalar con pip los paquetes que falten en una carpeta privada |

## Revisiones (`/reviews`)

Una revisión es una colección de 1..N artículos. Se procesa en segundo plano: cola en memoria, una revisión a la vez y sus artículos en secuencia. El estado se guarda en disco, así que la página se puede recargar. Al arrancar, las revisiones que quedaron `queued`/`running` pasan a `interrupted` (no se reanudan).

| Método | Ruta | Descripción |
| --- | --- | --- |
| `POST` | `/reviews` | Subida multipart → `202 { reviewId, review }` |
| `GET` | `/reviews` | `{ reviews: ReviewListItem[] }`, las más recientes primero (con `version: 4` o `legacyVersion`, y la decisión de cada artículo en v4) |
| `GET` | `/reviews/:id` | `ReviewState` |
| `GET` | `/reviews/:id/events` | NDJSON: `{ type: 'state', review }` al conectar y en cada cambio (como mucho cada ~300 ms) y `{ type: 'end', review }` al terminar; después se cierra. Si ya terminó, un único `end` |
| `DELETE` | `/reviews/:id` | Cancela si está en cola o en curso (→ `cancelled`); `204` |
| `GET` | `/reviews/:id/papers/:paperId` | `ReviewDossierV4` (`version: 4`) en las revisiones nuevas; el `PaperDossier` antiguo en las legacy (404 hasta que exista) |
| `GET` | `/reviews/:id/papers/:paperId/dossier.md` | Dossier en Markdown (descarga) |
| `GET` | `/reviews/:id/papers/:paperId/files/<ruta>` | Archivo subido tal cual (`text/plain; charset=utf-8` para .R/.Rmd/.md/.csv/.tsv/.txt/.json; `application/pdf`; tipo xlsx) para enlazar citas `archivo:línea` |
| `GET` | `/reviews/:id/summary.md` | Resumen de la colección en Markdown |
| `POST` | `/reviews/:id/reevaluate` | Reevaluación (JSON opcional `{ "checks": [...] }`) → `202 { reviewId, review }` de una revisión NUEVA (ver abajo) |
| `GET` | `/reviews/:id/papers/:paperId/reevaluation.md` | Solo reevaluaciones legacy v3 (secciones B, C y D); 404 en otro caso |

Errores: JSON `{ "error": "…" }` con su código HTTP (400 manifiesto o envío inválido, 404, 409, 413 tamaño, 415/422 PDF ilegible).

### Subida

- `files`: un campo por archivo (repetido).
- `manifest`: JSON que agrupa los archivos en artículos y, opcionalmente, elige las verificaciones (`checks`). `index` es la posición en `files`; `path`, la ruta relativa dentro de la carpeta del artículo:

  ```json
  {
    "checks": ["references", "data"],
    "papers": [
      { "paperId": "P1", "paperFile": "paper/main.pdf", "files": [
        { "index": 0, "path": "paper/main.pdf" }, { "index": 1, "path": "data/trial.csv" }, { "index": 2, "path": "analysis/model.R" } ] },
      { "files": [{ "index": 3, "path": "other.pdf" }, { "index": 4, "path": "README.md" }] }
    ]
  }
  ```

  - `checks` es opcional: en v4 solo se pueden elegir `references` y `data` (por defecto, ambas). Los nombres antiguos `internal` y `web` se aceptan pero se ignoran; un nombre desconocido → 400. Las no elegidas no se ejecutan: su etapa queda `skipped` con el mensaje `Not selected for this review`. La comprobación frente al artículo (`paper`) siempre se ejecuta. `ReviewState.checks` guarda la selección.
  - `paperId` es opcional (por defecto, el nombre del archivo principal sin extensión). Se sanea (letras, números, `_`, `.`, `-`) y se hace único dentro de la revisión: `main`, `main-2`, `main-3`…
  - `paperFile` es opcional y puede ser un PDF o un Markdown. Reglas para elegir el archivo principal del artículo:
    - Si el artículo tiene algún PDF, el principal es un PDF, salvo que `paperFile` apunte a un Markdown. Entre varios PDF: `paperFile` o, si falta o no coincide (aviso en `warnings`), el de más páginas entre los que no parecen suplementos (`supp`, `supplement`, `appendix`, `si`). Los demás PDF son `supplementary-pdf` (las correcciones/erratas se detectan por nombre o contenido y prevalecen sobre el original).
    - Si no tiene PDF: `paperFile` (si es un Markdown) o, si no, el Markdown más grande cuyo nombre no parece de contexto (README, notes, changelog, license, todo…).
    - El archivo principal tiene `kind: 'paper'` (también si es Markdown); los demás Markdown son contexto (`markdown`). `PaperState.paperFormat` indica `pdf` o `markdown`.
  - Los archivos que el manifiesto no asigna a ningún artículo aparecen como ignorados en el primero.
- Sin `manifest`, todos los archivos forman un artículo y se aceptan `paths` (JSON con la ruta de cada archivo), `paperFile`, `paperId` y `checks` (JSON `["references","data"]`, lista separada por comas o el campo repetido).

```
curl -X POST http://localhost:3000/reviews \
  -F "files=@paper/main.pdf" -F "files=@data/trial.csv" -F "files=@other.pdf" \
  -F 'manifest={"papers":[{"paperId":"P1","files":[{"index":0,"path":"paper/main.pdf"},{"index":1,"path":"data/trial.csv"}]},{"files":[{"index":2,"path":"other.pdf"}]}]}'
```

Tipos de archivo (por extensión, sin distinguir mayúsculas):

| Extensión | Tipo | Inventario |
| --- | --- | --- |
| `.pdf` | `paper` / `supplementary-pdf` | Se valida la firma `%PDF-` |
| `.csv`, `.tsv` | `csv` | Delimitador, columnas y filas |
| `.xlsx` | `xlsx` | Cada hoja: nombre, columnas (primera fila no vacía) y filas de datos |
| `.r`, `.rmd` | `r-script` | Líneas, librerías y archivos de datos que lee (también llamadas repartidas en varias líneas), con su línea y si están en el envío (`found`) |
| `.py` | `python-script` | Líneas, imports y archivos de datos que lee, con su línea y si están en el envío |
| `.md`, `.markdown` | `paper` / `markdown` | Líneas y encabezados. El Markdown principal es el artículo (ver reglas arriba); el resto es contexto (p. ej. un README de datos y código) |
| `.rds`, `.rdata`, `.rda`, `.xls`, `.json`, `.txt` | `data-other` | Se guardan para que los scripts los lean; no se inspeccionan |

Los archivos ocultos, `__MACOSX/` y el resto van a `submission.ignored` con el motivo. Cada artículo necesita un archivo principal (PDF o Markdown). Todos los artículos se validan antes de escribir nada en disco.

### Artículos en Markdown

`src/lib/markdown-paper.ts` convierte el .md en un objeto compatible con el de un PDF:

- Título: `title:` del front matter YAML o, si no hay, el primer encabezado `# `.
- "Páginas" = tramos consecutivos cortados en los encabezados (un encabezado solo abre tramo si el actual ya tiene ~400 caracteres) y, si un tramo pasa de ~3.000 caracteres, en el último párrafo completo. Cada página lleva `startLine`, la línea (1-based) del .md donde empieza.
- El texto de cada tramo tiene una línea por cada línea del archivo, sin sintaxis Markdown (tablas `| a | b |` como filas, `## References` con entradas numeradas, `[n]` o autor-año se detecta como bibliografía).
- Las afirmaciones y las citas de un artículo en Markdown llevan `line` (la línea del .md) y se muestran como `P001 · line 120 · § Results`.

### Flujo de cada artículo (CONTRACT v4.1)

`PaperState.stages` tiene, en orden:

1. `extract`: lee el artículo (PDF o Markdown), los PDF suplementarios y correcciones, los Markdown de contexto, las tablas y la bibliografía (`extractPaperMaterials` en `src/services/claims.ts`: localización determinista + estructurado con el modelo, con respaldo por expresiones regulares). **No** se extraen afirmaciones página a página. Se guarda `materials.json`. Si falla, el artículo falla.
2. `claims`: solo las **afirmaciones principales** del artículo completo (`src/services/main-claims/`; `MAIN_CLAIMS_MAX`, normalmente 3–8): lo que el resumen y las conclusiones presentan como hallazgos o contribuciones, numeradas, cada una con una cita literal validada contra el texto y su ubicación; además, el **resumen** (≤ 150 palabras). Si el modelo falla hay un respaldo determinista. Se guarda `claims.json`. `PaperState.mainClaims` y `latestClaims` muestran el resultado.
3. `evidence`: registro de evidencias (`src/services/evidence/`) con el texto completo del artículo, celdas de tablas, pies de figura, suplementos, **correcciones/erratas**, README/contexto y estadísticas de los datos, cada una con su ubicación exacta. Si falla, el artículo falla.
4. `paper` (siempre; se ejecuta después de `data`): cada afirmación principal frente al **artículo completo**. Con un modelo por API (`VERIFY_MODE=auto|whole`, `src/services/verify/whole-paper.ts`) el modelo lee todo el texto página a página, los suplementos, las correcciones y el README, y da un veredicto por afirmación con citas literales; el código valida cada cita (literal, no la propia frase, no el resumen ni una frase de Introducción/Discusión/Conclusiones que la repite) y la ubica con página, sección, tabla y fila; un `verified` cuyas citas no contienen ninguna cifra de la afirmación pasa a `cannot_assess`; si falta una cita válida se pregunta una vez más. El modelo también señala problemas (con cita) e información que falta para la sección "Reporting gaps". Si el texto no cabe o el modelo falla, y siempre con Ollama, se usa la verificación por fragmentos (`src/services/verify/paper.ts`; `VERIFY_LLM_MAX_CALLS`). `contradicted` solo con contraevidencia de la misma magnitud.
5. `references` (seleccionable): solo las referencias citadas por las afirmaciones principales con URL/DOI/arXiv (ver "Web: solo las URLs de las referencias"); se juzga lo que la afirmación les atribuye. Un fallo deja la etapa `failed` y el artículo continúa. Se guarda `checks/references/result.json`.
6. `data` (seleccionable; se ejecuta antes de `paper`): (a) los scripts de R/Python de los autores se ejecutan en un sandbox y sus salidas se comparan con las cifras de las afirmaciones; (b) **reanálisis** (`REANALYSIS`, `src/services/reanalysis/`): cada tabla entregada (CSV/TSV, cada hoja de XLSX/XLS, cada objeto de un `.rda`/`.rds`) se convierte en un CSV limpio con un resumen por columna; el modelo, con el artículo completo a la vista, escribe un script de Python por afirmación (solo biblioteca estándar, sin escribir archivos) que recalcula sus cifras; el sistema lo ejecuta y compara cada valor con el publicado (redondeo, ±1 en la última cifra o ±1 %; umbrales como P<0.001). Un valor distinto pasa una segunda vuelta en la que el modelo corrige el script o confirma que es la misma magnitud; solo una discrepancia confirmada es `contradicted`. Los números que no están en la afirmación o que el script escribe a mano no cuentan. Scripts y salidas quedan en `files/_paper007/reanalysis/` (citables con archivo y línea). Un fallo deja la etapa `failed` y el artículo continúa. Se guardan `checks/data/result.json` y `checks/data/reanalysis.json`.
7. `dossier`: veredicto final por afirmación (contradicción de la misma magnitud en artículo/referencias/datos → `contradicted`; si no, algún apoyo → `verified`; si no, `cannot_assess`), lagunas, preguntas y recomendación. Se guardan `dossier.json` y `dossier.md`; `PaperState.counts` (`Record<Verdict, number>`), `decision` y `confidence` se rellenan.

Al terminar todos los artículos se genera el resumen de la colección (`summary` en el estado y `summary.md`). Estado final de la revisión: `completed` si al menos un artículo terminó, `failed` si ninguno, `cancelled` si se canceló.

### Dossier (`ReviewDossierV4`, CONTRACT V4.2)

`dossier.md` es corto (≤ ~2 páginas con 8 afirmaciones) y tiene una cabecera (ID del artículo, título, archivos revisados, modelo, fecha) y exactamente estas 7 secciones:

1. **Summary** — lo que afirma el artículo (≤ 150 palabras).
2. **Main claims** — numeradas, con su ubicación.
3. **Evidence verification** — por afirmación: Verified / Contradicted / Cannot be assessed, 1–2 frases y citas (`P001 · p. 5 · Table 2` + fragmento literal corto; como mucho 2 por afirmación).
4. **Data and code check** — qué se verificó, qué falló y qué no se pudo ejecutar (con el motivo).
5. **Reporting gaps** — *Documented problems* (afirmaciones contradichas con sus citas, fallos de datos/código, correcciones publicadas que cambian valores, referencias que contradicen lo que se les atribuye) separados de *Missing information* (no se aportan datos o código, datos que no se pudieron comprobar —transcripciones, acceso restringido—, referencias de las afirmaciones principales sin URL/DOI, afirmaciones que no se pudieron evaluar, partes ilegibles del envío). Los duplicados se agrupan en una línea.
6. **Questions for the authors** — 3–6 preguntas concretas (una llamada al modelo con un prompt pequeño; si falla, plantillas deterministas por contradicción, afirmación sin evaluar y laguna).
7. **Recommendation** — decisión, confianza, justificación y recuentos.

Implementación: `src/services/review-dossier/` (`assemble.ts`, `gaps.ts`, `questions.ts`, `recommend.ts`, `markdown.ts`).

### Recomendación (CONTRACT V4.3, determinista)

Con n = afirmaciones principales, C = contradichas, U = sin evaluar y u = U / n:

- n = 0 → **Major revision**, confianza baja.
- C / n ≥ 0,5 → **Reject**.
- C ≥ 1, o u > `MAX_UNASSESSED_SHARE` (0,5), o un problema documentado grave (fallo de la verificación de datos y código: script de análisis que falla, datos que contradicen un valor publicado, datos que no se regeneran) → **Major revision**. **Si más de la mitad de las afirmaciones principales no se pueden evaluar, el resultado nunca puede ser Accept ni Minor revision.**
- u > 0, o algún problema documentado o información relevante que falta → **Minor revision**.
- Si no → **Accept**.

Confianza: `low` si u > `MAX_UNASSESSED_SHARE` o n < 3; `high` si u ≤ 0,2, n ≥ 3 y (si se aportaron datos/código) la verificación de datos se ejecutó; si no, `medium`.

### Resumen de la colección (CONTRACT V4.4)

`CollectionSummaryV4` (`ReviewState.summary`, `version: 4`): una fila por artículo (decisión, confianza, recuentos y una frase) y un párrafo breve determinista. `summary.md` ocupa como mucho una página: el párrafo y una tabla `| Paper | Decision | Confidence | Verified | Contradicted | Cannot assess | Key point |`.

### Reevaluación

`POST /reviews/:id/reevaluate` (cuerpo JSON opcional `{ "checks": ["references", "data"] }`; por defecto, las de la revisión original restringidas a las de v4) crea una revisión **nueva** (`ReviewState.basedOn = <id>`, `version: 4`) que copia los archivos de cada artículo y ejecuta **todo** el flujo v4, incluida la extracción de las afirmaciones principales. Sirve también para revisiones legacy (v2/v3). Respuesta `202 { reviewId, review }`; `404` si la revisión no existe; `409` si sigue en cola/en curso o ningún artículo tiene archivos; `400` con un cuerpo o una verificación inválidos. La revisión original no se modifica.

### Revisiones anteriores a v4 ("legacy")

Las revisiones guardadas antes de v4 se cargan sin reescribir nada en disco y se marcan con `ReviewState.legacyVersion` (`2` o `3`; las nuevas llevan `version: 4`). Sus recuentos pasan a `PaperState.legacy` (`{ version: 3, counts: Record<AuditStatus, number>, veracity }` en v3; `{ counts: Record<Verdict, number>, veracity }` en v2) y `PaperState.counts`/`decision`/`confidence` quedan en `null`; conservan sus etapas antiguas (`internal`, `web`, `audit`…). `GET …/papers/:paperId` devuelve su `PaperDossier` antiguo (sin `version`), y sus `dossier.md`/`summary.md`/`reevaluation.md` se sirven tal cual.

### Almacenamiento

```
DATA_DIR/reviews/<reviewId>/review.json                    estado (escritura atómica, como mucho ~1/s salvo cambios de etapa)
DATA_DIR/reviews/<reviewId>/summary.md
DATA_DIR/reviews/<reviewId>/papers/<paperId>/files/...     archivos subidos
DATA_DIR/reviews/<reviewId>/papers/<paperId>/materials.json  bibliografía, tablas y avisos de lectura (etapa extract)
DATA_DIR/reviews/<reviewId>/papers/<paperId>/claims.json   afirmaciones principales y resumen (v4: { version: 4, summary, mainClaims, warnings })
DATA_DIR/reviews/<reviewId>/papers/<paperId>/checks/references/result.json
DATA_DIR/reviews/<reviewId>/papers/<paperId>/checks/data/result.json  (y lo que la verificación deje en su carpeta)
DATA_DIR/reviews/<reviewId>/papers/<paperId>/dossier.json  ReviewDossierV4
DATA_DIR/reviews/<reviewId>/papers/<paperId>/dossier.md
DATA_DIR/cache/...                                         cachés HTTP, librería de R
DATA_DIR/submissions/<paperId>-<fecha>/...                 endpoints antiguos /papers/claims*
```

La ruta de `/files/<ruta>` se decodifica segmento a segmento y se rechaza (404) cualquier `..`, `.`, segmento vacío, barra invertida, `:` o carácter de control, y todo lo que quede fuera de la carpeta `files/` del artículo.

## Endpoints anteriores

### `POST /papers/claims` y `POST /papers/claims/stream`

Siguen funcionando para un único artículo sin verificaciones. Campos `multipart/form-data`: `files` (repetido), `paths` (JSON con la ruta de cada archivo), `paperFile`, `paperId`, o el formato antiguo `file` (un PDF). Los archivos se guardan en `DATA_DIR/submissions/<paperId>-<yyyyMMddHHmmss>/` junto con `report.json`.

`/papers/claims` responde con el `ClaimsReport` completo (`submission`, `bibliography`, `claims`, `discardedClaims`, `pages`, `warnings`). `/papers/claims/stream` responde con NDJSON:

```
{"type":"start","paperId":"P001","totalPages":15,"pagesToAnalyze":13,"submission":{…}}
{"type":"bibliography","entries":[…]}
{"type":"page-start","page":1}
{"type":"page-done","report":{"page":1,"status":"analyzed","claims":4},"claims":[…]}
…
{"type":"done","report":{…}}
{"type":"error","message":"…"}
```

Si el cliente cierra la conexión, el análisis se cancela.

Detalles de la extracción:

- El PDF se analiza página a página; cada afirmación queda ligada a su página, sección y referencias (figuras, tablas, ecuaciones, material suplementario, citas). `quoteMatch` indica si la cita literal se encontró en la página (`exact`/`approximate`); las que no aparecen van a `discardedClaims`.
- `citedReferences` enlaza cada afirmación con las entradas de la bibliografía que cita (numéricas por número, autor-año por apellido + año).
- La bibliografía se localiza y separa de forma determinista; DOI, URL, arXiv y año salen de expresiones regulares; autores, título y revista los propone el modelo y se validan contra el texto de la entrada.
- Estados de página: `analyzed`, `failed`, `skipped` (vacía o escaneada) y `bibliography`.

### `GET /health`

Proveedor y modelo configurados (nunca la clave): `{ "status": "ok", "llm": { "provider": "groq", "model": "openai/gpt-oss-120b", "baseUrl": "https://api.groq.com/openai/v1" } }`.
