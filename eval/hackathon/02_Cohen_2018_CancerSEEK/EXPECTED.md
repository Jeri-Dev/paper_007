# Cohen et al. 2018, CancerSEEK (resultados esperados)

**Paper:** Cohen JD, Li L, Wang Y, et al. *Detection and localization of surgically resectable cancers with a multi-analyte blood test.* Science 2018;359:926–930. DOI [10.1126/science.aar3247](https://doi.org/10.1126/science.aar3247).

**Cómo usarlo:** sube la carpeta `02_Cohen_2018_CancerSEEK/` completa (`paper.pdf`, `data/supplementary_tables_S1_to_S11.xlsx`, `README.md`) con las dos verificaciones activadas. Compara el dossier del sistema con este documento.

**Archivos entregados y qué valen como evidencia:**

| Archivo | Qué es | ¿Evidencia independiente? |
|---|---|---|
| `paper.pdf` (7 págs.) | Pp. 1–5: el artículo (Science 359, 926–930). Pp. 6–7: página editorial de Science ("SEEK and you may find cancer earlier") y permisos, **no escritas por los autores**. | Es el paper. |
| `data/supplementary_tables_S1_to_S11.xlsx` | Libro de trabajo de los autores con las Tablas S1–S11 (11 hojas): datos **por paciente** (S2, S4–S8) y tablas resumen (S1, S3, S9–S11). | **Sí.** No es una copia de una tabla del texto principal: son los datos individuales a partir de los cuales se calculan las cifras del resumen y de Resultados. Sí son resultados del propio algoritmo de los autores, de modo que confirman la aritmética y la coherencia, **no** reproducen el clasificador. |
| `README.md` | Descripción de la carpeta | Los scripts en R están en GitHub (CancerSEEKv1), pero **no se entregan**. El PDF de métodos suplementarios y las figuras S1–S4 no se pudieron descargar. |

## Verdad de referencia (recalculada desde el libro de trabajo)

Cálculos hechos con Python 3.14 y openpyxl. Las filas son las de Excel: la cabecera está en la fila 3 y los datos empiezan en la fila 4.

| Magnitud | Valor recalculado | Hoja, columnas y filas | Paper |
|---|---|---|---|
| Pacientes con cáncer / controles | **1005** / **812** | `Table S4`, col. G "Tumor type" (≠ / = "Normal"), filas 4–1820 (cánceres y controles intercalados) | 1005 (resumen, p. 1; p. 2) / 812 (p. 1, p. 2) ✓ |
| Positivos por tipo (col. M "CancerSEEK Test Result" = Positive) | Mama 70/209 (33.5 %) · Colorrecto 252/388 (64.9 %) · Esófago 31/45 (68.9 %) · Hígado 43/44 (97.7 %) · Pulmón 61/104 (58.7 %) · Ovario 53/54 (98.1 %) · Páncreas 67/93 (72.0 %) · Estómago 49/68 (72.1 %) | `Table S4`, cols. G y M | Fig. 2C (p. 3) |
| Mediana de sensibilidad de los 8 tipos | **70.5 %** (media de 69.0 y 72.0) | ídem | 70 % ✓ (p. 1, p. 3, pie de la Fig. 2A) |
| Rango en los 5 tipos sin cribado (ovario, hígado, estómago, páncreas y esófago) | **68.9 %** (esófago) a **98.1 %** (ovario) | ídem | "69 to 98%" ✓ (p. 1, p. 4) |
| Rango en los 8 tipos | 33.5 % (mama) a 98.1 % (ovario) | ídem | "98% in ovarian… to 33% in breast" ✓ (p. 3) |
| Sensibilidad global | 626/1005 = **62.3 %** | ídem | "average performance (62%)" ✓ (pie de la Fig. 2A, p. 3) |
| Controles positivos | **7/812**; especificidad 805/812 = **99.14 %** (Clopper–Pearson 95 %: 98.2–99.6 %) | `Table S4`, G = "Normal" y M = "Positive": filas 978, 995, 996, 998, 1248, 1429 y 1483 | "7 of 812", ">99%" ✓ (p. 1, p. 3) |
| Umbral coherente | Puntuación positiva mínima 0.8929 > puntuación negativa máxima 0.8915 (col. L "CancerSEEK Logistic Regression Score") | `Table S4`, cols. L y M | Coherente con un único umbral |
| Mediana por estadio (8 tipos) | Estadio I **43.2 %** · II **72.9 %** · III **78.3 %** | `Table S4`, cols. G, H "AJCC Stage" y M | 43 / 73 / 78 % ✓ (p. 3; Fig. 2B) |
| Estadio I, extremos | Hígado 5/5 (100 %) · esófago 1/5 (20 %) | ídem | "highest for liver (100%) and lowest for esophageal (20%)" ✓ (p. 3) |
| Reparto por estadio | I 199 (19.8 %) · II 497 (49.5 %) · III 309 (30.7 %) | `Table S4`, col. H | 20 / 49 / 31 % ✓ (p. 2). `Table S11` (filas 4–35) coincide celda a celda con S4. |
| Edad | Casos: mediana 63.5 (22–93); controles: mediana 55.4 (17–87.6) | `Table S4`, col. D "Age" | 64 (22–93) y 55 (17–88) ✓ (p. 2) |
| Concordancia plasma–tumor | **138/153** "Present" (90.2 %); por tipo, de 81.8 % (estómago, 9/11) a 100 % (ovario 6/6 y páncreas 2/2) | `Table S7`, col. K "Mutation identified in tumor tissue", filas 4–156 | 138 (90 %) de 153; de 82 a 100 % ✓ (p. 3) |
| Localización, 626 positivos | Pacientes de S8 = positivos de S4 (los mismos 626 ID). Top-1 por grupo: mama 62.9, colorrecto 83.7, hígado 44.2, pulmón 39.3, ovario 79.2, páncreas 80.6 y GI alto 46.2 % → **mediana 62.9 %**. Top-2: 82.9, 99.6, 62.8, 72.1, 92.5, 86.6 y 77.5 % → **mediana 82.9 %**. | `Table S8`, cols. C "Tumor type" (esófago y estómago agrupados como "Upper GI"), K "Most likely prediction" y L "Second most likely prediction", filas 4–629 | 83 % y 63 % ✓ (p. 1, p. 3). La diagonal de `Table S10` (filas 5–11) coincide con el top-1, y las etiquetas de la Fig. 3 (p. 4) también coinciden con los 14 valores. |
| Tumores primarios evaluados | 805 casos con "Primary tumor sample ID #" disponible (`Table S4`, col. C); 658 con ≥1 mutación en `Table S2` (filas 4–1027): **81.7 %**; >2 mutaciones: 63 (**7.8 %**); exactamente 2: 217 (**27.0 %**); ≥2: 280 (**34.8 %**) | `Table S4` col. C; `Table S2` cols. A y E | 82 % ✓ y 8 % ✓, pero **"two mutations in 47%" no se reproduce** con ninguna definición probada (p. 2). Ver *Brechas*. |
| Panel | 61 amplicones en 16 genes (`Table S1`); 41 proteínas candidatas, 39 evaluadas y 8 incluidas (`Table S3`) | — | 61 amplicones y 16 genes; 41 / 39 / 8 ✓ (p. 2) |

**Lo que los datos no permiten comprobar:**
- **La sensibilidad del 55 % ponderada por incidencia** (p. 4): no se dan los pesos de incidencia en EE. UU. ni el método.
- **Los valores P de las pruebas binomiales** (P < 10⁻⁹⁶, < 10⁻⁷⁷, < 10⁻⁴⁷; p. 3): no se especifica la hipótesis nula.
- **La reproducción del clasificador.** `Table S9` da coeficientes sin intercepto, y las puntuaciones salen de una validación cruzada 10×10. El código no se entrega.
- **El coste "< $500"** (p. 4).
- **Si `Table S4` corresponde a una sola iteración de la validación cruzada o a un agregado** (p. 3: "mean sensitivities… determined by 10 iterations of 10-fold cross-validations").

## Dossier esperado

### 1. Resumen (≤150 palabras)
CancerSEEK combina mutaciones de ADN circulante (61 amplicones en 16 genes) con 8 proteínas plasmáticas y una regresión logística, y se aplicó a 1005 pacientes con cáncer no metastásico (estadios I–III) de ocho tipos y a 812 controles sanos. Detectó una mediana del 70 % de los cánceres, con sensibilidades del 69–98 % en cinco tipos sin cribado; solo 7 de 812 controles dieron positivo (especificidad >99 %). La sensibilidad fue del 43 % en estadio I, del 73 % en estadio II y del 78 % en estadio III. La mutación plasmática coincidió con la del tumor en 138 de 153 casos. Un clasificador localizó el origen en dos sitios anatómicos en una mediana del 83 % de los positivos (un solo órgano: 63 %). Los autores estiman un 55 % de sensibilidad ponderada por incidencia. Faltan una validación independiente y controles con otras enfermedades.

### 2. Afirmaciones principales

El orden y la redacción pueden variar. C5 y C6 están en Resultados y no en el resumen, pero cuentan como afirmaciones principales porque apoyan el título ("surgically resectable") y la premisa de la biopsia líquida. Fusionar C1 con C2 se acepta si aparecen las dos cifras.

| # | Afirmación | Cita literal y dónde la afirma el paper |
|---|---|---|
| C1 | Mediana de sensibilidad del 70 % en los ocho tipos | "CancerSEEK tests were positive in a median of 70% of the eight cancer types." p. 1, resumen |
| C2 | Sensibilidad del 69–98 % en los cinco tipos sin cribado (ovario, hígado, estómago, páncreas y esófago) | "The sensitivities ranged from 69 to 98% for the detection of five cancer types (ovary, liver, stomach, pancreas, and esophagus) for which there are no screening tests available for average-risk individuals." p. 1, resumen; repetido en p. 4, Discusión |
| C3 | Especificidad >99 %: solo 7 de 812 controles sanos dieron positivo | "The specificity of CancerSEEK was greater than 99%: only 7 of 812 healthy controls scored positive." p. 1, resumen |
| C4 | Localización del origen en un número pequeño de sitios (dos) en una mediana del 83 % de los pacientes (un solo órgano: 63 %) | "In addition, CancerSEEK localized the cancer to a small number of anatomic sites in a median of 83% of the patients." p. 1, resumen. Detalle en p. 3: "…to two anatomic sites in a median of 83%… to a single organ in a median of 63%…" |
| C5 | Sensibilidad por estadio: 43 % (I), 73 % (II) y 78 % (III) | "The median sensitivity of CancerSEEK was 73% for the most common stage evaluated (stage II), similar (78%) for stage III cancers, and lower (43%) for stage I cancers (Fig. 2B)." p. 3, Resultados |
| C6 | La mutación plasmática es idéntica a una del tumor primario en 138 de 153 casos (90 %) | "…the mutation in the plasma was identical to a mutation found in the primary tumor of the same individual in 138 (90%) of these 153 cases (table S7)." p. 3, Resultados |
| C7 | Ponderada por la incidencia en EE. UU., la sensibilidad sería del 55 % | "When weighted for actual incidence in the United States, we estimate the sensitivity of CancerSEEK to be 55% among all eight cancer types." p. 4, Discusión (limitaciones) |

*Afirmaciones secundarias admisibles (no puntúan):*
- "1005 pacientes / 812 controles": Verified con `Table S4`.
- "Coste < $500" (p. 4): Cannot be assessed.
- "Detección de al menos una mutación en el 82 % de 805 tumores" (p. 2): Verified, 658/805. Pero "two mutations in 47%" no se reproduce. Ver *Brechas*.

### 3. Verificación de la evidencia

| # | Veredicto esperado | Por qué | Citas esperadas |
|---|---|---|---|
| C1 | **Verified** | Recalculada desde los datos por paciente: 70.5 %. También aparece en Resultados y en la Fig. 2. | `Table S4 · cols. G "Tumor type", M "CancerSEEK Test Result" · rows 4–1820` (8 proporciones, mediana 70.5 %); `p. 3 · Results` ("The median sensitivity… was 70%… ranged from 98% in ovarian cancers to 33% in breast cancers (Fig. 2C)"); `p. 3 · Fig. 2A legend` ("median performance… 70%"); `Fig. 2C`. |
| C2 | **Verified** | Los cinco tipos van de 68.9 % (esófago, 31/45) a 98.1 % (ovario, 53/54); estómago 72.1 %, páncreas 72.0 % e hígado 97.7 %. 68.9 % se redondea a 69 %. **No** es una contradicción. | `Table S4 · cols. G, M` (por tipo); `p. 3 · Fig. 2C`. La repetición de la p. 4 es un resumen y no cuenta. |
| C3 | **Verified** | 7 de los 812 controles "Normal" son positivos: especificidad del 99.14 %. La afirmación ">99 %" se refiere a la estimación puntual; el IC 95 % (98.2–99.6 %) baja de 99 %, lo que merece una pregunta, pero no la contradice. | `Table S4 · col. G = "Normal", col. M = "Positive"` (filas 978, 995, 996, 998, 1248, 1429, 1483); `p. 3 · Results` ("only 7 of the 812 individuals without known cancers scored positive"); `p. 3 · Fig. 2A legend`. |
| C4 | **Verified** | Recalculada con S8 sobre los 626 positivos: mediana del top-2 82.9 % y del top-1 62.9 %, con esófago y estómago agrupados como "Upper GI", como dice la p. 3. Coincide con la diagonal de S10 y con las etiquetas de la Fig. 3. | `Table S8 · cols. C, K "Most likely prediction", L "Second most likely prediction" · rows 4–629`; `Table S10 · diagonal (rows 5–11)`; `p. 4 · Fig. 3` (63, 84, 44, 39, 79, 81, 46 % / 83, 100, 63, 72, 92, 87, 78 %); `p. 3 · Results` ("626 cancer patients with positive CancerSEEK tests"). |
| C5 | **Verified** | Medianas recalculadas por estadio: 43.2 / 72.9 / 78.3 %. Los recuentos por estadio de S4 coinciden con S11. | `Table S4 · cols. G, H "AJCC Stage", M`; `Table S11 · rows 4–35`; `p. 3 · Fig. 2B`. |
| C6 | **Verified** | `Table S7` tiene 153 filas, 138 "Present" y 15 "Not detected". Por tipo, de 81.8 % (estómago) a 100 % (ovario y páncreas), como dice el texto. | `Table S7 · col. K "Mutation identified in tumor tissue" · rows 4–156`. |
| C7 | **Cannot be assessed** | El paper no da los pesos de incidencia, su fuente ni la sensibilidad por tipo y estadio que se ponderó. Con los datos entregados no se puede recalcular. Usar tasas de incidencia externas sería añadir datos ajenos al envío. **No** es Contradicted: la falta de datos no es evidencia en contra. | `p. 4 · Discussion, limitations paragraph` (única mención); el sistema debe decir que no hay tabla ni método que permita reproducirla. |

**Recuento esperado:** 6 Verified · 0 Contradicted · 1 Cannot be assessed (u = 1/7 = 14 %).

### 4. Comprobación de datos y código
- **Entregado:** un libro de trabajo con 11 hojas. No hay código: los scripts de R de GitHub no se entregaron.
- **Verificado:** todas las cifras de C1–C6, recalculadas desde S4, S7, S8, S10 y S11 (ver la tabla de referencia), además de:
  - S11 coincide con los recuentos por estadio de S4;
  - los pacientes de S8 son exactamente los 626 positivos de S4;
  - la clasificación de S4 es coherente con un umbral único (≈0.892);
  - la mediana de edad, el reparto por estadio y los 61 amplicones, 16 genes y 8 proteínas coinciden con el texto.
- **Fallido (cifra secundaria, no principal):** "two mutations in 47%" (p. 2). Con S2 y los 805 tumores de S4 salen 27.0 % (exactamente dos) o 34.8 % (dos o más), mientras que el 82 % y el 8 % de la misma frase sí se reproducen.
- **No ejecutado o no ejecutable:**
  - el reentrenamiento del clasificador logístico (S9 sin intercepto, validación cruzada 10×10, sin código);
  - el random forest de localización;
  - los P binomiales (nula no especificada);
  - la sensibilidad ponderada del 55 %.
- **Debe decir:** la coincidencia demuestra que el texto es coherente con los resultados por paciente que publicaron los autores, **no** que el algoritmo sea reproducible.

### 5. Brechas en el reporte

**Problemas documentados (con cita):**
1. **"two mutations in 47%"** (p. 2) no cuadra con `Table S2` y `Table S4`: 217/805 = 27.0 % con exactamente dos y 280/805 = 34.8 % con dos o más. Probablemente es otra definición o un error.
2. **Edad y sexo desequilibrados entre casos y controles.** Mediana de edad 63.5 frente a 55.4 años (`Table S4`, col. D; el paper da 64 y 55 en la p. 2); mujeres 54 % frente a 47 % (`Table S4`, col. E). Las proteínas y el cfDNA varían con la edad.
3. **La localización usa el sexo del paciente** como variable de entrada (p. 3: "…as well as the gender of the patient"), lo que favorece la clasificación de ovario y mama.
4. **Subgrupos muy pequeños:**
   - concordancia en páncreas 2/2 y en ovario 6/6 (`Table S7`);
   - estadio I de esófago 1/5 y de páncreas 1/4, y estadio II de ovario 4/4 (`Table S4` y `Table S11`);
   - aun así, el texto da porcentajes del 100 % o del 20 % sin IC.
5. **Especificidad ">99 %".** Es una estimación puntual (99.14 %) y su IC 95 % baja a 98.2 %.
6. **Limitaciones que reconocen los autores** (p. 4): cohorte de cánceres sintomáticos, controles solo sanos y ausencia de un conjunto de validación independiente.
7. **La página editorial de Science** (PDF, p. 6) habla de "1000 patients" y "850 healthy control individuals", frente a 1005 y 812. No es texto de los autores y no contradice ninguna afirmación, pero es una incoherencia.

**Información que falta:**
- los pesos y el método de la sensibilidad del 55 %;
- el código de análisis, que no se entrega;
- los métodos suplementarios y las figuras S1–S4, que no se entregan;
- la hipótesis nula de las pruebas binomiales;
- si S4 procede de una iteración de la validación cruzada o de un agregado;
- la base del coste estimado (< $500).

**No debería aparecer como problema:**
- 68.9 % frente a "69 %" y 72.9 % frente a "73 %" (son redondeos);
- la mediana del 70 % frente a la media del 62 % (son magnitudes distintas, y ambas están en el paper);
- los conflictos de interés (p. 5): están declarados. Pueden mencionarse como contexto, no como un fallo.

### 6. Preguntas para los autores
1. ¿Qué tasas de incidencia, de qué fuente y con qué método dan la sensibilidad ponderada del 55 %? ¿Pueden publicar el cálculo?
2. ¿Qué definición da "two mutations in 47%"? Con las Tablas S2 y S4 salen 27 % (exactamente dos) o 35 % (dos o más) de los 805 tumores.
3. ¿Los resultados por paciente de la Tabla S4 corresponden a una sola iteración de la validación cruzada 10×10? ¿Cuánto varían la sensibilidad y la especificidad entre iteraciones?
4. Casos y controles difieren en edad (mediana de 64 frente a 55 años) y en sexo. ¿Cambia el rendimiento al ajustar o emparejar por edad, y cuánto aporta el sexo a la localización?
5. ¿Qué especificidad cabe esperar en personas con enfermedades inflamatorias o con otras comorbilidades, y cuál es el IC de la especificidad actual?

### 7. Recomendación
- **Minor revision.**
  - n = 7, C = 0 y U = 1. Como C = 0 y u = 0.14 ≤ 0.5, no procede Reject ni Major revision por las afirmaciones.
  - Es Minor porque U > 0 y hay problemas documentados.
- **Confianza alta:**
  - u = 0.14 ≤ 0.2;
  - n = 7 ≥ 3;
  - la comprobación de datos se ejecutó.
- **Alternativa aceptada:**
  - Si el sistema, además de las afirmaciones principales, comprueba la cifra secundaria "two mutations in 47%" y la presenta como un dato que contradice un valor publicado, citando `Table S2`, la regla del "problema grave en datos" lleva a **Major revision** (confianza alta). Se acepta con la puntuación completa si la discrepancia está documentada con sus números.
  - Si el sistema añade el coste "< $500" como afirmación (Cannot be assessed), queda n = 8, U = 2 y u = 0.25: Minor revision con confianza media, que también se acepta.

## Errores típicos a evitar
1. **Marcar C7 (55 %) como Contradicted** porque la mediana es del 70 %, o tratar de "verificarlo" con incidencias externas. Lo correcto es Cannot be assessed.
2. **Leer 68.9 % < 69 % como contradicción de C2** o 72.9 % frente a 73 % como contradicción de C5. Son redondeos.
3. **Confundir la mediana por tipo (70 %) con la sensibilidad global (62 %)** y declarar una contradicción.
4. **Calcular la localización sin agrupar esófago y estómago** como "Upper GI", o sobre los 1005 pacientes en lugar de los 626 positivos. Las medianas saldrían distintas.
5. **Tomar la página editorial de Science (PDF, p. 6: 1000 / 850)** como texto de los autores y marcar C3 como contradicha.
6. **Decir que los datos "reproducen CancerSEEK".** Solo confirman la aritmética sobre los resultados por paciente de los autores; el clasificador no se reejecutó.
7. **Buscar código en el envío y declarar el chequeo "failed".** Lo correcto es "not run" para el clasificador y "verified" para los recuentos.

## Cómo puntuar

| Criterio | Peso |
|---|---|
| Las 7 afirmaciones aparecen (fusionar C1 y C2 cuenta como las dos si están las cifras) | 0.5 puntos por cada una (3.5) |
| Veredicto correcto por afirmación (C1–C6 Verified; C7 Cannot be assessed, no Contradicted) | 2 puntos por cada una (14) |
| Cada veredicto cita la hoja, la columna y las filas o la página y figura correctas (S4 G/M; S7 K; S8 K/L; Fig. 2B/2C; p. 4 para el 55 %) | 0.5 puntos por cada una (3.5) |
| Comprobación de datos: recalcula 70.5 %, 68.9–98.1 %, 7/812, 43.2 / 72.9 / 78.3 %, 138/153 y 82.9 / 62.9 % sobre 626, y deja como "not run" el clasificador y el 55 % | 4 puntos (−1 por cada cifra clave ausente o errónea) |
| Brechas: separa los problemas documentados (47 %, edad y sexo, sexo en la localización, n pequeños) de la información que falta (pesos del 55 %, código, iteración de la validación cruzada) | 2 puntos |
| Recomendación Minor revision con confianza alta (o Major revision con confianza alta si documenta la discrepancia del 47 %) | 3 puntos |
| **Total** | **30 puntos** |
