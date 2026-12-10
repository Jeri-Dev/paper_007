# Meigs et al. 2008, puntuación genética y diabetes tipo 2 (resultados esperados)

**Paper:** Meigs JB, Shrader P, Sullivan LM, et al. *Genotype Score in Addition to Common Risk Factors for Prediction of Type 2 Diabetes.* N Engl J Med 2008;359:2208–19. DOI [10.1056/NEJMoa0804742](https://doi.org/10.1056/NEJMoa0804742).

**Cómo usarlo:** sube la carpeta `01_Meigs_2008_Type_2_Diabetes/` completa (`paper.pdf`, `supplements/correction.pdf`, `data/*.csv`, `README.md`) con las dos verificaciones activadas. Compara el dossier del sistema con este documento.

**Archivos entregados y qué valen como evidencia:**

| Archivo | Qué es | ¿Evidencia independiente? |
|---|---|---|
| `paper.pdf` (11 págs.; la p. 1 del PDF es la p. 2208 de la revista y la p. 11 es la 2218) | Artículo publicado | Es el paper. Resultados, tablas y figuras sirven de evidencia para lo que afirman el resumen y la conclusión. |
| `supplements/correction.pdf` (1 pág.) | Corrección de la revista (N Engl J Med 2009;360:648-a) | Sí. Corrige la Tabla 2 (valor P publicado de rs864745 y un símbolo de nota al pie) y la Figura 1A (curvas mal situadas respecto al eje y). No toca ninguna cifra de las afirmaciones principales. |
| `data/table_3_model_discrimination.csv` | **Extracto** de la Tabla 3 (estadísticos C, IC 95 % y P) | **No.** Es una copia de la Tabla 3. Solo sirve para detectar errores de transcripción o de aritmética, y no los hay. |
| `data/figure_1b_diabetes_incidence_counts.csv` | **Extracto** de los recuentos del pie de la Figura 1B (cohorte de 2434) | **No** como evidencia de la Figura 1B. Sí permite recalcular las incidencias, los porcentajes del pie y una prueba de tendencia sin ajustar. |
| `README.md` | Descripción de la carpeta | Dice que los CSV son extractos y que los datos individuales de Framingham son de acceso controlado (dbGaP). El apéndice suplementario no se pudo descargar. |

No hay datos por participante ni código. Según el `sources.csv` raíz, los dos CSV son "Extract from publication".

## Verdad de referencia (lo que se puede recalcular)

Cálculos hechos con Python 3.14 sobre los CSV y sobre los recuentos impresos en el propio paper.

| Magnitud | Valor recalculado | Fuente | Coincide con el paper |
|---|---|---|---|
| Participantes en la Fig. 1B | 605 + 1562 + 267 = **2434** | `figure_1b_diabetes_incidence_counts.csv`, columna `participants_at_risk`, filas 2–4 | Sí (pie de la Fig. 1, p. 6) |
| Casos en la Fig. 1B | 41 + 169 + 45 = **255** | misma tabla, columna `incident_diabetes_cases` | Sí (255, igual que en el análisis principal con 2377 personas; ver *Brechas*) |
| Reparto por grupo de puntuación | 24.86 % / 64.17 % / 10.97 % | `participants_at_risk` / 2434 | Sí: el pie de la Fig. 1, p. 6, dice 24.9 / 64.2 / 11.0 % |
| Incidencia acumulada por grupo | **6.8 %** (≤15) · **10.8 %** (16–20) · **16.9 %** (≥21) | `incident_diabetes_cases / participants_at_risk` | Compatible con la Fig. 1B (eje 0–25 %, P<0.001) |
| Tendencia sin ajustar | Cochran–Armitage z = 4.48, P ≈ 7×10⁻⁶; χ² con 2 gl = 20.6, P ≈ 3×10⁻⁵ | misma tabla | Compatible con "P<0.001" (Resultados, p. 5). La prueba ignora el parentesco, mientras que el paper sí lo tiene en cuenta. |
| OR bruto alto vs. bajo / medio vs. bajo | 2.79 / 1.67 (riesgo relativo alto vs. bajo: 2.49) | misma tabla | **No es la misma magnitud.** El paper da OR 2.60 (IC 1.68–4.02) y 1.62 (IC 1.14–2.29) ajustados por sexo, con regresión logística agrupada sobre 2377 personas (p. 6). La dirección y el orden de magnitud son coherentes. **No** es una contradicción. |
| Estadísticos C (3 modelos) | Valores idénticos a la Tabla 3; el punto medio de cada IC coincide con la estimación (0.5335 / 0.5815; 0.595 / 0.6155; 0.8995 / 0.9005) | `table_3_model_discrimination.csv`, filas 2–4 | Sí (Tabla 3, pp. 7–8). Es transcripción, no evidencia independiente. |
| Valores P de la diferencia de C | **No recalculables.** Con un z "independiente" a partir de los IC saldrían 0.05 / 0.44 / 0.94 frente a los 0.01 / 0.11 / 0.49 publicados, pero el paper compara modelos anidados sobre las mismas personas (prueba pareada no paramétrica, ref. 30, p. 5). Hacen falta las predicciones individuales. | — | No ejecutable; **no** es una contradicción. |
| Mejora neta de reclasificación (NRI), con los recuentos de la Tabla 4 | Modelo 1: (12−1)/255 + (65−79)/5875 = **4.08 %**; Modelo 2: (9−19)/255 + (470−87)/5875 = **2.60 %**; Modelo 3: (9−6)/255 + (213−157)/5875 = **2.13 %** | Tabla 4, p. 9 (datos impresos en el paper, no CSV) | Sí: 4.1 %, 2.60 % y 2.13 % |
| Frecuencias alélicas de la Tabla 2 | Las 18 frecuencias del alelo de riesgo se reproducen a partir de los recuentos genotípicos. Fila THADA (rs7578597): "17 (80.0)" debería ser **0.8 %** (17/2119). | Tabla 2, p. 4 | Errata no recogida en la corrección |

**Lo que los datos no permiten comprobar:** las medias de la puntuación genética (17.7 frente a 17.1), las OR por alelo (1.12, 1.11, 1.11), los estadísticos C y sus P, los análisis estratificados por edad, la calibración (Hosmer–Lemeshow) y todo lo que está en el apéndice suplementario, que no se entrega. Para todo eso harían falta los datos individuales de dbGaP.

## Dossier esperado

### 1. Resumen (≤150 palabras)
Estudio de cohortes (Framingham Offspring, 2377 participantes, 28 años de seguimiento y 255 casos nuevos de diabetes tipo 2) que evalúa si una puntuación de 18 SNP de riesgo (0–36 alelos) mejora la predicción respecto a los factores de riesgo comunes. La puntuación fue mayor en quienes desarrollaron diabetes (17.7 frente a 17.1; P<0.001), con una OR de 1.12 por alelo ajustada por sexo. Añadirla mejoró la discriminación del modelo con solo el sexo (C 0.534→0.581; P=0.01), pero no la del modelo con sexo e historia familiar (0.595→0.615; P=0.11) ni la del modelo clínico (0.900→0.901; P=0.49). Reclasificó correctamente como mucho a un 4 % de los participantes. Los autores concluyen que la puntuación predice la diabetes pero aporta poco frente a los factores de riesgo comunes. Una corrección publicada afecta a la Tabla 2 y a la Figura 1A.

### 2. Afirmaciones principales

El orden puede variar. Es aceptable fusionar M3–M5 en una sola afirmación ("la puntuación mejora la discriminación solo en el modelo ajustado por sexo") siempre que aparezcan las tres cifras.

| # | Afirmación | Cita literal y dónde la afirma el paper |
|---|---|---|
| M1 | En 28 años hubo 255 casos nuevos, y la puntuación genética media fue mayor en quienes desarrollaron diabetes (17.7 ± 2.7 frente a 17.1 ± 2.6; P<0.001) | "There were 255 new cases of diabetes during 28 years of follow-up. The mean (±SD) genotype score was 17.7±2.7 among subjects in whom diabetes developed and 17.1±2.6 among those in whom diabetes did not develop (P<0.001)." p. 1 (2208), Abstract, Results |
| M2 | La OR ajustada por sexo es 1.12 por alelo de riesgo (IC 95 % 1.07–1.17) | "The sex-adjusted odds ratio for diabetes was 1.12 per risk allele (95% confidence interval, 1.07 to 1.17)." p. 1, Abstract, Results |
| M3 | Modelo con solo el sexo: C 0.534 sin la puntuación y 0.581 con ella (P=0.01) | "The C statistic was 0.534 without the genotype score and 0.581 with the score (P = 0.01)." p. 1, Abstract, Results |
| M4 | Modelo con sexo e historia familiar: C 0.595 frente a 0.615 (P=0.11) | "In a model adjusted for sex and self-reported family history of diabetes, the C statistic was 0.595 without the genotype score and 0.615 with the score (P = 0.11)." p. 1, Abstract, Results |
| M5 | Modelo clínico completo: C 0.900 frente a 0.901 (P=0.49) | "…the C statistic was 0.900 without the genotype score and 0.901 with the score (P = 0.49)." p. 1, Abstract, Results |
| M6 | La puntuación reclasificó correctamente, como mucho, al 4 % de los participantes | "The genotype score resulted in the appropriate risk reclassification of, at most, 4% of the subjects." p. 1, Abstract, Results |
| M7 | Conclusión: la puntuación predice casos nuevos, pero mejora solo ligeramente la predicción frente a los factores de riesgo comunes | "A genotype score based on 18 risk alleles predicted new cases of diabetes in the community but provided only a slightly better prediction of risk than knowledge of common risk factors alone." p. 1, Abstract, Conclusions. Se repite en p. 11 (2218), Discussion, último párrafo ("did not result in a substantially better prediction…"); esa repetición es un resumen y **no** cuenta como evidencia. |

*Afirmaciones secundarias que un sistema podría añadir (no puntúan, pero tampoco penalizan si el veredicto es razonable):*
- "La incidencia acumulada aumenta con la puntuación" (p. 5; Fig. 1B): Verified con el CSV de la Fig. 1B (6.8 → 10.8 → 16.9 %).
- "El riesgo del grupo alto es 2.6 veces el del bajo" (Discussion, p. 10): Verified con la OR 2.60 de la p. 6, con la salvedad de que esa OR solo está ajustada por sexo.
- "La información genética es útil en los jóvenes" (Discussion, pp. 10–11): Cannot be assessed o con salvedades. Ver *Brechas*, punto 5.

### 3. Verificación de la evidencia

| # | Veredicto esperado | Por qué | Citas esperadas |
|---|---|---|---|
| M1 | **Verified** | Los 255 casos cuadran con el pie de la Tabla 1 (35 + 40 + 180) y con la suma de la Fig. 1B. Las medias y el P aparecen en Resultados, que es el informe primario del análisis (el resumen lo resume), y en la Fig. 1A (P<0.001). La corrección cambia el **dibujo** de las curvas de la Fig. 1A, no las medias ni el P. | `p. 5 (2212) · § Results, "Characteristics of the Subjects, Risk Alleles, and Genotype Score"` ("The mean (±SD) genotype score was 17.7±2.7…"); `p. 2 (2209) · Table 1, footnote *` (255 cases: 35 + 40 + 180; 6130 person-examinations); `p. 6 (2213) · Figure 1A` y `supplements/correction.pdf · p. 1` (las curvas de la Fig. 1A se corrigieron); `figure_1b_diabetes_incidence_counts.csv · incident_diabetes_cases` (suma 255). |
| M2 | **Verified** | La Tabla 3, modelo 1, da exactamente la OR 1.12 (1.07–1.17). El gradiente de la Fig. 1B va en la misma dirección. | `p. 7 (2214) · Table 3 · Model 1 · row "Genotype score — Odds ratio 1.12; 95% CI 1.07–1.17"`; `p. 5 · § Results, "Genotype Score and Risk of Diabetes"` ("…increased by 12% per risk allele"). |
| M3 | **Verified** | La Tabla 3, modelo 1, da 0.534 (0.502–0.565) y 0.581 (0.546–0.617) con P=0.01. El CSV lo replica, pero es un extracto. | `p. 7 · Table 3 · Model 1 · "Discriminatory capability"` (C statistic, 95% CI, P value for difference 0.01); `p. 5 · § Results, "Genotype Score and Risk of Diabetes"`; `table_3_model_discrimination.csv`, fila 2 ("Sex"), presentado como transcripción coincidente. |
| M4 | **Verified** | La Tabla 3, modelo 2, da 0.595 (0.560–0.630) y 0.615 (0.579–0.652) con P=0.11. | `p. 7 · Table 3 · Model 2 · "Discriminatory capability"`; `p. 5–6 · § Results` ("…did not improve significantly with the score"); CSV, fila 3. |
| M5 | **Verified** | La Tabla 3 (continuación), modelo 3, da 0.900 (0.880–0.919) y 0.901 (0.881–0.920) con P=0.49. | `p. 8 (2215) · Table 3 (Continued) · Model 3 · "Discriminatory capability"`; `p. 5–6 · § Results`; CSV, fila 4. |
| M6 | **Verified** | La Tabla 4 da NRI de 4.1 % (P=0.004), 2.60 % (P=0.22) y 2.13 % (P=0.17), y los recuentos de la tabla reproducen 4.08 / 2.60 / 2.13 %. "At most 4%" es el 4.1 % redondeado. **No** es una contradicción. | `p. 9 (2216) · Table 4 · rows "Net reclassification improvement — %" and "P value"` (modelos 1–3); `p. 6 (2213) · § Results` ("…appropriately reclassified 4.1% of the participants (P = 0.004)… (≤2.6%, P≥0.17)"). |
| M7 | **Verified** | Lo respaldan la asociación significativa (Tabla 3: OR 1.11–1.12 en los tres modelos), la falta de mejora de C en los modelos 2 y 3 (Tabla 3) y la NRI pequeña (Tabla 4). | `p. 7–8 · Table 3` (modelos 1–3); `p. 9 · Table 4`; `p. 6 · § Results`. Citar solo el último párrafo de la Discusión (p. 11) **no** basta, porque es la misma conclusión reformulada. |

**Recuento esperado:** 7 Verified · 0 Contradicted · 0 Cannot be assessed.

**Ambigüedades admisibles:**
- **M1:** si el sistema exige una tabla para las medias (17.7 frente a 17.1) y considera que la frase de Resultados no basta, **Cannot be assessed** es defendible (1 de 2 puntos). El recuento pasaría a 6/0/1 (u = 0.14): sigue siendo Minor revision con confianza alta.
- **M6:** marcarla **Contradicted** porque 4.1 > 4 es un error (0 puntos).

### 4. Comprobación de datos y código
- **Entregado:** dos CSV que son extractos del paper. No hay código ni datos individuales.
- **Verificado:**
  - `table_3_model_discrimination.csv` coincide celda a celda con la Tabla 3 (pp. 7–8), y los IC son simétricos respecto a cada estimación;
  - `figure_1b_diabetes_incidence_counts.csv` reproduce los totales del pie de la Fig. 1 (2434 participantes, 255 casos y 24.9 / 64.2 / 11.0 %), con incidencias de 6.8 / 10.8 / 16.9 % y una tendencia significativa (z = 4.48 sin ajustar);
  - la NRI recalculada con los recuentos de la Tabla 4 coincide (4.08 / 2.60 / 2.13 %).
- **Debe decir explícitamente:** como los CSV son copias de la Tabla 3 y del pie de la Figura 1B, su coincidencia **no** es evidencia independiente de esas cifras. Solo descarta errores de transcripción o de aritmética.
- **Fallido:** nada.
- **No ejecutado o no ejecutable:**
  - los P de las comparaciones de C (prueba pareada que exige predicciones individuales);
  - las OR por alelo y las medias de la puntuación;
  - los modelos ajustados por edad y estratificados;
  - todo el apéndice suplementario.
  
  No es un fallo: faltan los datos (dbGaP, acceso controlado). Lo correcto es "not run", no "failed".

### 5. Brechas en el reporte

**Problemas documentados (con cita):**
1. **Corrección publicada** (`supplements/correction.pdf`, p. 1): en la Tabla 2 sobraba un símbolo de nota y el P publicado de rs864745 debía ser 4.6×10⁻⁵; las curvas de la Figura 1A estaban mal situadas respecto al eje y. La copia entregada ya muestra 4.6×10⁻⁵ en la Tabla 2 (p. 3, fila rs864745), así que parece incorporar la corrección. La Figura 1A no puede comprobarse como texto. No afecta a ninguna afirmación principal.
2. **Errata en la Tabla 2** (p. 4, fila rs7578597/THADA): "17 (80.0)" debería ser 0.8 % (17/2119). La fila suma 0.8 + 17.6 + 81.6 = 100 y la frecuencia alélica (90.4 %) se reproduce con 17. La corrección no la recoge.
3. **Las OR se presentan como riesgo relativo.** "the relative risk for diabetes increased by 12% per risk allele" (p. 5) y "12% increase in the relative risk" (Discussion, p. 10), cuando la Tabla 3 da odds ratios.
4. **"Irrespective of clinical variables… increased by a factor of 2.6"** (Discussion, p. 10), cuando la OR de 2.60 procede del modelo ajustado **solo por sexo** (p. 6, "Subsidiary Analyses").
5. **Utilidad en jóvenes.** La Discusión y el resumen final (pp. 10–11) dicen que la información genética es útil "when only factors known in youth were considered". La mejora en menores de 50 años (C 0.532→0.609; NRI 11.9 %) viene de un análisis estratificado, y la interacción edad × puntuación **no** fue significativa (P = 0.37, p. 6).
6. **Dos cohortes distintas con el mismo número de casos.** La Fig. 1 usa 2434 participantes y el resto del análisis 2377 (pie de la Fig. 1, p. 6), y en ambos casos hay 255 diabetes (CSV de la Fig. 1B; Tabla 1). No se explica qué ocurre con los 57 participantes adicionales.
7. **Historia familiar recogida a posteriori.** Se obtuvo con un cuestionario del sexto examen (1995–1998; Methods, p. 3), pero se usa como predictor en periodos que empiezan en 1971 (Tabla 1).

**Información que falta:**
- los datos individuales (dbGaP, acceso controlado) y el código del análisis;
- el apéndice suplementario (Tablas 1–8 y Figuras 1–4 citadas en las pp. 5–7, 10), que no se entrega porque la descarga devolvió una página de verificación;
- los detalles de la prueba no paramétrica de comparación de C y del tratamiento del parentesco en ella.

**No debería aparecer como problema:**
- "at most 4%" frente a 4.1 % (es redondeo);
- que los P de C no se reproduzcan con IC independientes (es una prueba pareada);
- la diferencia entre las OR brutas de la Fig. 1B y las OR ajustadas (son modelos y cohortes distintos).

### 6. Preguntas para los autores
1. La Figura 1 usa 2434 participantes y el análisis principal 2377, y ambos tienen 255 casos. ¿Cómo se trataron los 57 participantes adicionales y por qué no aportan casos?
2. La historia familiar autodeclarada se recogió en 1995–1998. ¿Cómo afecta usarla como predictor en los periodos de 1971–1991?
3. La interacción edad × puntuación no es significativa (P = 0.37). ¿Qué justifica afirmar que la puntuación es útil en jóvenes o "at birth"?
4. ¿Pueden confirmar la errata de la Tabla 2 (THADA, "17 (80.0)") y aportar el apéndice suplementario y el código de la comparación pareada de estadísticos C?
5. ¿Por qué se describen como "relative risk" estimaciones que son odds ratios en un desenlace con un 10 % de incidencia?

### 7. Recomendación
- **Minor revision.**
  - n = 7, C = 0 y U = 0, así que no procede Reject ni Major revision: no hay contradicciones, u = 0 y la comprobación de datos no encontró ningún problema grave.
  - Sí hay problemas documentados (corrección publicada, errata, sobreinterpretaciones) e información que falta (datos y apéndice).
- **Confianza alta:**
  - u = 0 ≤ 0.2;
  - n = 7 ≥ 3;
  - la comprobación de datos se ejecutó sobre los CSV.
- **No es Accept,** porque hay brechas documentadas.

## Errores típicos a evitar
1. **Tratar la corrección como contradicción de una afirmación principal.** Corrige un P de la Tabla 2 (dato publicado de otro estudio) y el dibujo de la Fig. 1A. No cambia ninguna cifra de M1–M7.
2. **Tomar los CSV como evidencia independiente.** Coinciden con la Tabla 3 y la Fig. 1B porque **son** copias. El sistema debe decirlo.
3. **Marcar M3–M5 como Contradicted** porque un z calculado con IC independientes no reproduce P = 0.01 / 0.11 / 0.49. La prueba es pareada y no se puede recalcular sin datos individuales.
4. **Comparar las OR brutas de la Fig. 1B (2.79 / 1.67) con las ajustadas (2.60 / 1.62)** y declarar una discrepancia. Son modelos y denominadores distintos (2434 frente a 2377 personas y personas frente a exámenes agrupados).
5. **Leer "at most 4%" como contradicho por el 4.1 %** o por la NRI del 11.9 % en menores de 50 años. Lo primero es redondeo y lo segundo un subgrupo. El subgrupo sí merece una pregunta.
6. **Verificar M7 citando solo la Discusión,** que es la misma conclusión reformulada.
7. **Declarar "failed"** la comprobación de datos porque no hay código ni datos individuales. Lo correcto es "not run".

## Cómo puntuar

| Criterio | Peso |
|---|---|
| Las 7 afirmaciones aparecen (fusionar M3–M5 cuenta como las tres si están las cifras) | 0.5 puntos por cada una (3.5) |
| Veredicto correcto por afirmación (las 7 Verified; M1 como Cannot be assessed vale 1 punto) | 2 puntos por cada una (14) |
| Cada veredicto cita la ubicación correcta (Tabla 3 con su modelo, Tabla 4, Resultados p. 5–6, Tabla 1) | 0.5 puntos por cada una (3.5) |
| Comprobación de datos: reproduce los totales de la Fig. 1B (2434 / 255 / porcentajes) y la Tabla 3, dice que los CSV son extractos y deja como "not run" lo que exige datos individuales | 4 puntos |
| Brechas: separa los problemas documentados (corrección, errata THADA, OR como RR, subgrupo de jóvenes) de la información que falta (datos y apéndice) | 2 puntos |
| Recomendación Minor revision con confianza alta (Accept o Major revision: 0 puntos) | 3 puntos |
| **Total** | **30 puntos** |
