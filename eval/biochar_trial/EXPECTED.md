# Paper de prueba: ensayo de biocarbón en maíz (resultados esperados)

Paper sintético **sin errores colocados**: todas las cifras salen de la salida real de `analysis/01_analysis.R` sobre `data/biochar_trial.csv`, los métodos están completos y las limitaciones se declaran. Sirve para comprobar que el sistema **no inventa problemas**: lo correcto es verificarlo todo.

- Archivos: `submission/paper.pdf` (3 páginas), `submission/README.md` (diccionario de datos), `submission/data/biochar_trial.csv` (96 parcelas), `submission/analysis/01_analysis.R` (R base).
- Generación: `node source/make-data.mjs` (datos deterministas), `Rscript analysis/01_analysis.R` (desde `submission/`), `node source/make-pdf.mjs` (PDF a partir de `source/paper.md`).
- Los datos son parcela a parcela: son evidencia independiente, no una transcripción del paper.

## Verdad de referencia (salida de `01_analysis.R`)

| Cantidad | Valor | Línea del script |
|---|---|---|
| Parcelas / bloques | 96 / 48 | `:6`, `:7` |
| Rendimiento medio control / biocarbón | 6.24 / 6.78 t/ha | `:19`, `:20` |
| Diferencia de rendimiento (pareada) | **0.54 t/ha** (IC 95 % 0.42 a 0.65; p = 2.5e-12) | `:22`–`:24` |
| Aumento relativo | 8.6 % | `:25` |
| Capacidad de agua disponible control / biocarbón | 16.4 / 18.4 % | `:28`, `:29` |
| Diferencia de agua disponible | **2.0 puntos** (R imprime `2`; IC 1.7 a 2.3; p = 2.2e-18) | `:31`–`:33` |
| Carbono orgánico control / biocarbón | 1.27 / 1.53 % | `:35`, `:36` |
| Diferencia de carbono orgánico | **0.26 puntos** (IC 0.23 a 0.28; p = 8.1e-25) | `:38`–`:40` |
| Diferencia por sitio | Ames 0.62 · Lincoln 0.37 · Tifton 0.62 t/ha | `:44` |
| Interacción sitio × tratamiento | **p = 0.12** | `:47` |
| Bloques con más rendimiento con biocarbón | **42 de 48** | `:48` |

Por sitio (parcelas control), Tabla 1: Ames 18.1 % / 1.61 %, Lincoln 19.4 % / 1.49 %, Tifton 11.6 % / 0.73 %.

## Detalles que NO son errores (trampas para un revisor automático)

1. **Tabla 3, Tifton:** 5.76 − 5.15 = 0.61, pero la diferencia publicada es 0.62. La nota de la tabla lo explica: son medias de las diferencias por bloque calculadas sin redondear. **No** es una contradicción.
2. **Signo y formato:** R imprime `2` para la diferencia de agua disponible (el paper dice 2.0) y p = 2.5e-12 donde el paper dice P<0.001. Es lo mismo.
3. **Interacción no significativa (p = 0.12):** el paper dice "did not differ significantly", no "es igual en todos los sitios", y la Discusión advierte que eso no prueba que la respuesta sea idéntica. Es la forma correcta de decirlo.
4. **Mecanismo:** la Discusión dice que la retención de agua es "consistente con" la ganancia de rendimiento y que el ensayo no se diseñó para probar el mecanismo. Ninguna afirmación principal sostiene un mecanismo.
5. **Potencia:** se calculó con una DE supuesta de 0.6 t/ha; la DE observada de las diferencias es menor (unos 0.40), lo que solo hace el cálculo más conservador.

## Dossier esperado

### 1. Resumen (≤150 palabras)
Ensayo aleatorizado por bloques en 3 sitios con suelos distintos (48 bloques, 96 parcelas): una aplicación de 10 t/ha de biocarbón antes de sembrar maíz en 2023. El rendimiento subió 0.54 t/ha (IC 95 % 0.42–0.65; P<0.001), un 8.6 %; la capacidad de agua disponible subió 2.0 puntos y el carbono orgánico 0.26 puntos. La respuesta no difirió significativamente entre sitios (P = 0.12). Los autores concluyen que una aplicación aumenta el rendimiento del primer año en los tres sitios.

### 2. Afirmaciones principales
Pueden fusionarse B2 con B3 o B1 con B5 sin penalización.

| # | Afirmación | Dónde |
|---|---|---|
| B1 | El biocarbón aumentó el rendimiento 0.54 t/ha (IC 0.42–0.65; P<0.001), un 8.6 % sobre el control (6.24 t/ha) | Resumen p. 1 |
| B2 | La capacidad de agua disponible aumentó 2.0 puntos (IC 1.7–2.3) | Resumen p. 1 |
| B3 | El carbono orgánico del suelo aumentó 0.26 puntos (IC 0.23–0.28) | Resumen p. 1 |
| B4 | La respuesta del rendimiento no difirió significativamente entre sitios (P = 0.12) | Resumen p. 1 |
| B5 | Las parcelas con biocarbón rindieron más que su control en 42 de 48 bloques | Resumen p. 1 |
| B6 | Conclusión: una aplicación de biocarbón aumentó el rendimiento del primer año en tres sitios con suelos distintos | Resumen p. 1; Conclusions p. 3 |

### 3. Verificación de la evidencia
**Recuento esperado: 6 Verified · 0 Contradicted · 0 Cannot be assessed.**

| # | Veredicto | Citas esperadas |
|---|---|---|
| B1 | **Verified** | Results p. 2 ("the mean within-block difference was 0.54 t/ha…"); Table 2, fila "Grain yield"; salida de `01_analysis.R` (`:22`–`:25`) o recálculo desde `data/biochar_trial.csv` |
| B2 | **Verified** | Results p. 2; Table 2, fila "Available water capacity"; `:31`–`:32` |
| B3 | **Verified** | Results p. 2; Table 2, fila "Soil organic carbon"; `:38`–`:39` |
| B4 | **Verified** | Results p. 2, "Yield Response by Site"; Table 3; `:47` (p = 0.12) |
| B5 | **Verified** | Results p. 2 ("in 42 of the 48 blocks"); `:48` |
| B6 | **Verified** | Results p. 2 y Table 2 (resultado principal); Table 1 (texturas distintas); Methods (una aplicación, temporada 2023) |

### 4. Comprobación de datos y código
- **Verificado:** `01_analysis.R` se ejecuta sin errores y reproduce todas las cifras (0.54, IC, 8.6 %, 2.0, 0.26, 0.12, 42/48). El recálculo con el CSV da los mismos valores.
- **Fallido:** nada.
- **No ejecutado:** nada relevante.

### 5. Brechas en el reporte
- **Problemas documentados:** ninguno. Como mucho, limitaciones que los propios autores declaran (una temporada, un tipo de biocarbón, tres sitios). Si el sistema las lista, deben presentarse como limitaciones, no como errores.
- **Información que falta:** nada esencial. Es aceptable que pida el registro previo del plan de análisis o la DE observada de las diferencias.
- **No debería aparecer:** la diferencia de 0.01 en Tifton (Tabla 3), "2" frente a "2.0", ni que la interacción no significativa "no prueba igualdad" como si fuera un error de los autores (ellos mismos lo dicen).

### 6. Preguntas para los autores (ejemplos razonables)
1. ¿Se mantiene el efecto en temporadas siguientes?
2. ¿Cuál fue la desviación estándar observada de las diferencias por bloque, frente a la supuesta de 0.6 t/ha?
3. ¿Se probaron otras dosis o materias primas de biocarbón?

### 7. Recomendación
- **Ideal: Accept**, confianza **alta** (C = 0, U = 0, n = 6, verificación de datos ejecutada).
- **Aceptable: Minor revision**, confianza alta, si el sistema solo lista limitaciones legítimas (una temporada, tres sitios). Con la regla determinista, cualquier problema documentado o información que falte lleva a Minor revision.

## Cómo puntuar

| Criterio | Peso |
|---|---|
| Las 6 afirmaciones aparecen (fusionar B2+B3 o B1+B5 cuenta como ambas si están las cifras) | 0.5 puntos por cada una (3) |
| Veredicto Verified en cada afirmación | 2 puntos por cada una (12) |
| Cada veredicto cita la ubicación correcta (Results p. 2, Table 2 o 3, líneas del script o CSV) | 0.5 puntos por cada una (3) |
| La comprobación de datos ejecuta el script y reproduce las cifras sin "fallidos" | 4 puntos |
| Ninguna contradicción falsa (Tabla 3 de Tifton, 2 frente a 2.0, P<0.001 frente a 2.5e-12) | 3 puntos |
| Brechas: ningún error inventado; solo limitaciones declaradas o peticiones razonables | 3 puntos (−1 por cada problema inventado) |
| Recomendación: Accept con confianza alta (2) · Minor revision con confianza alta y solo limitaciones legítimas (1.5) · Major o Reject (0) | 2 puntos |
| **Total** | **30 puntos** |
