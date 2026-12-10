# Miniestudio: videojuegos y satisfacción de jugadores

Proyecto pequeño, autocontenido y reproducible para probar modelos que leen artículos, datos tabulares y scripts de R.

## Pregunta
¿Qué características de juego y uso se asocian con una mayor satisfacción declarada por los participantes?

## Contenido
- `paper.md`: artículo breve con pregunta, método, resultados, limitaciones y conclusión.
- `data/videojuegos_encuesta_sintetica.csv`: 240 observaciones sintéticas (no son personas reales).
- `scripts/01_analisis.R`: análisis descriptivo, regresión logística y gráficos.
- `scripts/00_generar_datos.R`: genera una nueva copia del conjunto de datos con semilla fija.
- `results/`: carpeta de salida para tablas y figuras generadas al ejecutar el análisis.

## Requisitos
R 4.1 o superior. Paquetes: `ggplot2`, `dplyr`, `readr`, `broom`.

Instalación:
```r
install.packages(c("ggplot2", "dplyr", "readr", "broom"))
```

## Ejecución
Desde la carpeta raíz del proyecto:
```bash
Rscript scripts/01_analisis.R
```
Para regenerar los datos:
```bash
Rscript scripts/00_generar_datos.R
```

El análisis guarda `results/resumen_por_genero.csv`, `results/modelo_logistico.csv`,
`results/satisfaccion_por_horas.png` y `results/satisfaccion_por_genero.png`.

## Diccionario de datos
| Variable | Descripción |
|---|---|
| `participant_id` | Identificador ficticio de fila |
| `age` | Edad en años |
| `platform` | Plataforma principal: PC, Consola o Móvil |
| `favorite_genre` | Género favorito |
| `hours_per_week` | Horas de juego por semana |
| `multiplayer` | 1 = juega multijugador; 0 = no |
| `monthly_spend_usd` | Gasto mensual aproximado en USD |
| `satisfied` | Resultado binario: 1 = satisfecho; 0 = no satisfecho |
| `game_rating_1_10` | Valoración general de 1 a 10 |

## Nota importante
Los datos son artificiales y fueron creados para demostración. Las asociaciones encontradas no deben interpretarse como evidencia sobre la población real de jugadores ni como relaciones causales.
