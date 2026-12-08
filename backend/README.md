# Backend · Paper 007

API en TypeScript + Hono que revisa colecciones de artículos científicos. Para cada artículo lee el PDF, sus suplementos, datos y código; extrae las afirmaciones (claims) con su ubicación exacta, estructura la bibliografía, ejecuta cuatro verificaciones (consistencia interna, referencias, datos y código R, búsqueda web) y genera un **dossier** donde cada hallazgo apunta a su fuente exacta (página/sección/figura/tabla del artículo, página de un suplemento, `archivo:línea`, referencia o URL). Al final genera un resumen de toda la colección.

El contrato de la API (fuente de verdad, compartido con el frontend) está en [`../CONTRACT.md`](../CONTRACT.md); los tipos de las verificaciones, en `src/services/checks/types.ts`. Todos los textos que devuelve la API están en inglés.

## Puesta en marcha

```
npm install
cp .env.example .env
npm run dev          # http://localhost:3000
npm test             # vitest (npx vitest run test/core- para los tests del núcleo)
```

Por defecto usa Ollama en local con `llama3.2:3b` (`ollama pull llama3.2:3b`). Para usar una API compatible con OpenAI, rellena `LLM_API_KEY`, `LLM_API_MODEL` y, si hace falta, `LLM_API_BASE_URL`.

## Variables de entorno

Todas tienen valor por defecto; `.env.example` las agrupa con comentarios. Las de las verificaciones las leen sus módulos con `env`/`envInt`/`envBool` de `src/config.ts`.

| Variable | Por defecto | Descripción |
| --- | --- | --- |
| `PORT` | `3000` | Puerto HTTP |
| `MAX_UPLOAD_MB` | `200` | Tamaño máximo de cada envío (todos los archivos juntos) |
| `DATA_DIR` | `./data` | Raíz de datos: `submissions/`, `reviews/` y `cache/` |
| `OLLAMA_BASE_URL` | `http://localhost:11434` | Servidor de Ollama (se usa si `LLM_API_KEY` está vacío) |
| `OLLAMA_MODEL` | `llama3.2:3b` | Modelo local |
| `OLLAMA_NUM_CTX` | `8192` | Ventana de contexto (tokens) |
| `OLLAMA_NUM_PREDICT` | `3072` | Máximo de tokens generados por llamada |
| `LLM_API_KEY` | _(vacío)_ | Si tiene valor, se usa la API compatible con OpenAI |
| `LLM_API_BASE_URL` | `https://api.openai.com/v1` | URL base de la API |
| `LLM_API_MODEL` | _(vacío)_ | Modelo de la API (obligatorio con `LLM_API_KEY`) |
| `LLM_TIMEOUT_MS` | `300000` | Tiempo máximo por llamada al modelo |
| `SCHOLARLY_MAILTO` | _(vacío)_ | Email de contacto para Crossref/OpenAlex ("polite pool") |
| `SEMANTIC_SCHOLAR_API_KEY` | _(vacío)_ | Clave opcional de Semantic Scholar |
| `OPENALEX_API_KEY` | _(vacío)_ | Clave opcional de OpenAlex (sin clave, ~100 búsquedas por título al día; las consultas por DOI son gratis) |
| `REFERENCE_LOOKUP_MAX` | `40` | Máximo de referencias consultadas por artículo |
| `HTTP_TIMEOUT_MS` | `20000` | Tiempo máximo por petición HTTP externa |
| `R_ENABLED` | `true` | Ejecutar los scripts de R |
| `RSCRIPT_PATH` | _(vacío)_ | Ruta de `Rscript` (vacío = detección automática) |
| `R_TIMEOUT_MS` | `180000` | Tiempo máximo por script de R |
| `R_AUTO_INSTALL` | `true` | Instalar paquetes que falten en una librería privada (`DATA_DIR/cache`) |
| `R_CRAN_MIRROR` | `https://cloud.r-project.org` | Mirror de CRAN |
| `WEB_SEARCH_PROVIDER` | `duckduckgo` | Proveedor de búsqueda web |
| `WEB_SEARCH_API_KEY` | _(vacío)_ | Clave del proveedor, si la necesita |
| `WEB_SEARCH_MAX_CLAIMS` | `5` | Máximo de afirmaciones buscadas en la web por artículo |

## Revisiones (`/reviews`)

Una revisión es una colección de 1..N artículos. Se procesa en segundo plano: cola en memoria, una revisión a la vez y sus artículos en secuencia. El estado se guarda en disco, así que la página se puede recargar. Al arrancar, las revisiones que quedaron `queued`/`running` pasan a `interrupted` (no se reanudan).

| Método | Ruta | Descripción |
| --- | --- | --- |
| `POST` | `/reviews` | Subida multipart → `202 { reviewId, review }` |
| `GET` | `/reviews` | `{ reviews: ReviewListItem[] }`, las más recientes primero |
| `GET` | `/reviews/:id` | `ReviewState` |
| `GET` | `/reviews/:id/events` | NDJSON: `{ type: 'state', review }` al conectar y en cada cambio (como mucho cada ~300 ms) y `{ type: 'end', review }` al terminar; después se cierra. Si ya terminó, un único `end` |
| `DELETE` | `/reviews/:id` | Cancela si está en cola o en curso (→ `cancelled`); `204` |
| `GET` | `/reviews/:id/papers/:paperId` | `PaperDossier` (404 hasta que exista) |
| `GET` | `/reviews/:id/papers/:paperId/dossier.md` | Dossier en Markdown (descarga) |
| `GET` | `/reviews/:id/papers/:paperId/files/<ruta>` | Archivo subido tal cual (`text/plain; charset=utf-8` para .R/.Rmd/.md/.csv/.tsv/.txt/.json; `application/pdf`; tipo xlsx) para enlazar evidencias `archivo:línea` |
| `GET` | `/reviews/:id/summary.md` | Resumen de la colección en Markdown |

Errores: JSON `{ "error": "…" }` con su código HTTP (400 manifiesto o envío inválido, 404, 413 tamaño, 415/422 PDF ilegible).

### Subida

- `files`: un campo por archivo (repetido).
- `manifest`: JSON que agrupa los archivos en artículos. `index` es la posición en `files`; `path`, la ruta relativa dentro de la carpeta del artículo:

  ```json
  {
    "papers": [
      { "paperId": "P1", "paperFile": "paper/main.pdf", "files": [
        { "index": 0, "path": "paper/main.pdf" }, { "index": 1, "path": "data/trial.csv" }, { "index": 2, "path": "analysis/model.R" } ] },
      { "files": [{ "index": 3, "path": "other.pdf" }, { "index": 4, "path": "README.md" }] }
    ]
  }
  ```

  - `paperId` es opcional (por defecto, el nombre del PDF principal). Se sanea (letras, números, `_`, `.`, `-`) y se hace único dentro de la revisión: `main`, `main-2`, `main-3`…
  - `paperFile` es opcional: si falta o no coincide (aviso en `warnings`), el PDF principal se elige solo: el único PDF o, si hay varios, el de más páginas entre los que no parecen suplementos (`supp`, `supplement`, `appendix`, `si`). Los demás PDF son `supplementary-pdf`.
  - Los archivos que el manifiesto no asigna a ningún artículo aparecen como ignorados en el primero.
- Sin `manifest`, todos los archivos forman un artículo y se aceptan `paths` (JSON con la ruta de cada archivo), `paperFile` y `paperId`, como en `/papers/claims`.

```
curl -X POST http://localhost:3000/reviews \
  -F "files=@paper/main.pdf" -F "files=@data/trial.csv" -F "files=@other.pdf" \
  -F 'manifest={"papers":[{"paperId":"P1","files":[{"index":0,"path":"paper/main.pdf"},{"index":1,"path":"data/trial.csv"}]},{"files":[{"index":2,"path":"other.pdf"}]}]}'
```

Tipos de archivo (por extensión, sin distinguir mayúsculas):

| Extensión | Tipo | Inventario |
| --- | --- | --- |
| `.pdf` | `paper` / `supplementary-pdf` | Se valida la firma `%PDF-`; cada artículo necesita exactamente un PDF principal |
| `.csv`, `.tsv` | `csv` | Delimitador, columnas y filas |
| `.xlsx` | `xlsx` | Cada hoja: nombre, columnas (primera fila no vacía) y filas de datos |
| `.r`, `.rmd` | `r-script` | Líneas, librerías y archivos de datos que lee (también llamadas repartidas en varias líneas), con su línea y si están en el envío (`found`) |
| `.md`, `.markdown` | `markdown` | Líneas y encabezados; se pasa como contexto a las verificaciones (p. ej. un README de datos y código) |
| `.rds`, `.rdata`, `.rda`, `.xls`, `.json`, `.txt` | `data-other` | Se guardan para que los scripts los lean; no se inspeccionan |

Los archivos ocultos, `__MACOSX/` y el resto van a `submission.ignored` con el motivo. Todos los artículos se validan antes de escribir nada en disco.

### Etapas de cada artículo

`PaperState.stages` tiene, en orden:

1. `extract`: afirmaciones y bibliografía del PDF principal (página a página; `extraction` y `latestClaims` muestran el progreso), lectura de los PDF suplementarios y de los Markdown de contexto. Se guarda `claims.json`. Si falla, el artículo falla.
2. `internal`, `references`, `data`, `web`: las verificaciones del registro `src/services/checks/index.ts`, en ese orden, con un `CheckContext` (carpeta de archivos, carpeta de trabajo `checks/<kind>/`, PDFs, afirmaciones, bibliografía, inventario, Markdown, hallazgos de las verificaciones anteriores, señal de cancelación y `progress`). Una verificación `skipped` deja la etapa `skipped` con su motivo; una excepción la deja `failed` y el artículo continúa. Cada resultado se guarda en `checks/<kind>/result.json`.
3. `dossier`: agregación determinista (ver abajo); se guardan `dossier.json` y `dossier.md`.

Al terminar todos los artículos se genera el resumen de la colección (`summary` en el estado y `summary.md`). Estado final de la revisión: `completed` si al menos un artículo terminó, `failed` si ninguno, `cancelled` si se canceló.

### Dossier

- Los hallazgos reciben id `<paperId>-F001`… en el orden de las verificaciones; se descartan los que no tienen ninguna fuente y los ids de afirmaciones inexistentes.
- Veredicto por afirmación: algún hallazgo `contradicted` con severidad ≥ `major` → `contradicted`; solo apoyo (`supported`) → `supported`; apoyo mezclado con `partially_supported`/`unsupported`/`contradicted` leve → `partially_supported`; solo `unsupported` (o contradicciones leves) → `unsupported`; nada → `unverifiable`.
- Confianza: `high` si coinciden ≥ 2 verificaciones distintas e incluyen `data` o `references`; `medium` si coincide una de esas dos, o `internal` con evidencia directa de una tabla o figura; `low` en el resto.
- `overview` es un párrafo generado con una plantilla (recuentos y principales problemas), sin LLM.
- `dossier.md`: cabecera (artículo, título, archivos revisados, modelo, fecha), tabla de veredictos, cada afirmación con su veredicto, enunciado, ubicación y hallazgos con sus fuentes (`p. 8, § 6 Results, Table 2`, `supp.pdf p. 3`, `analysis/model.R:12`, `data.xlsx [Sheet1] column age`, `[12] Title (url)`, `Título (url)`) y citas como blockquote; después los hallazgos generales, el estado de las verificaciones, los problemas de la bibliografía y las ejecuciones de R.

### Almacenamiento

```
DATA_DIR/reviews/<reviewId>/review.json                    estado (escritura atómica, como mucho ~1/s salvo cambios de etapa)
DATA_DIR/reviews/<reviewId>/summary.md
DATA_DIR/reviews/<reviewId>/papers/<paperId>/files/...     archivos subidos
DATA_DIR/reviews/<reviewId>/papers/<paperId>/claims.json   ClaimsReport
DATA_DIR/reviews/<reviewId>/papers/<paperId>/checks/<kind>/result.json  (y lo que cada verificación deje en su carpeta)
DATA_DIR/reviews/<reviewId>/papers/<paperId>/dossier.json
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

Proveedor y modelo configurados.
