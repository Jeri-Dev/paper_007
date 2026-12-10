# Parsons et al. 2008, análisis genómico integrado del glioblastoma (resultados esperados)

**Paper:** Parsons DW, Jones S, Zhang X, et al. *An Integrated Genomic Analysis of Human Glioblastoma Multiforme.* Science 2008;321:1807–12 (versión *Science Express* publicada en línea el 4 sep 2008). DOI [10.1126/science.1164382](https://doi.org/10.1126/science.1164382).

**Cómo usarlo:** sube la carpeta `04_Parsons_2008_Glioblastoma/` completa (`paper.pdf`, `README.md`, `data/`) con las dos verificaciones activadas. Compara el dossier del sistema con este documento.

**Archivos entregados y qué valen como evidencia:**

| Archivo | Qué es | ¿Evidencia independiente? |
|---|---|---|
| `paper.pdf` (13 págs.) | Versión *Science Express* (no la maquetación final). Texto en pp. 1–5, referencias en pp. 5–6, pies de figura en pp. 6–7 (Fig. 1 y Fig. 2), Tabla 1 en p. 8, Tabla 2 en p. 9, Tabla 3 en p. 10 y Tabla 4 en p. 11. Las pp. 12–13 son las figuras (imagen, sin texto extraíble). | Es el paper. Resultados, tablas y pies de figura sirven de evidencia para lo que afirman el resumen y la discusión. |
| `data/table_2_frequently_altered_genes.csv` | **Extracto** de la Tabla 2 | **No.** Es una copia de la Tabla 2. Solo sirve para detectar errores de transcripción o de aritmética. |
| `data/figure_2_idh1_survival_summary.csv` | **Extracto** del pie de la Fig. 2 (n = 11 / 79; medianas 3.8 / 1.1 años) | **No.** No contiene tiempos individuales ni censuras. |
| `data/ParsonsGBM08.rda` | Datos procesados del estudio, redistribuidos en el paquete de Bioconductor `CancerMutationAnalysis` 1.20.0: `GeneAlterGBM` (875 alteraciones por gen y muestra), `GeneCovGBM` (nucleótidos secuenciados por gen), `GeneSampGBM` (muestras por gen) y `BackRatesGBM` (tasas de fondo) | **Sí, parcialmente.** Son datos del *Discovery Screen* (22 tumores) a nivel de gen y muestra, de los que se pueden recalcular recuentos del texto y de las Tablas 1–4. No contienen el *Prevalence Screen*, los 44 tumores adicionales, la supervivencia ni la expresión. |
| `data/bioconductor_documentation/*.Rd`, `DESCRIPTION`, `LICENSE` | Documentación de esos objetos | Describe columnas. Dice que solo se considera el *Discovery Screen*. |
| `README.md` | Descripción de la carpeta | Dice que los CSV son extractos y que el material suplementario (SOM: métodos, tablas S1–S9, figs. S1–S2) **no** se pudo obtener. |

`sources.csv` clasifica los dos CSV como "Extract from publication" y el `.rda` como "Processed study data". No hay código.

## Verdad de referencia (lo que se puede recalcular)

Cálculos hechos con R 4.6.2 (`load("ParsonsGBM08.rda")`, paquete `survival`) y a mano sobre las filas impresas en la Tabla 4.

| Magnitud | Valor recalculado | Fuente | Coincide con el paper |
|---|---|---|---|
| Genes con ≥1 mutación no silenciosa | **685** | `GeneAlterGBM`, `Type == "Mut"`, genes únicos | Sí ("685 genes (3.3% of the 20,661)", p. 2 § Analysis of sequence alterations). 685/20,661 = 3.32 % |
| Mutaciones no silenciosas (sin Br27P) | **748** | `GeneAlterGBM`, `Type == "Mut"` (748 filas; Br27P tiene 0) | Sí: 993 − 245 sinónimas de la Tabla 1 (p. 8) = 748 |
| Inserciones/deleciones | **56** (`MutNuc == "ins.del"`) | `GeneAlterGBM` | Sí: 3 + 46 + 7 de la Tabla 1. Sustituciones de una base = (993 − 56)/993 = **94.4 %** (p. 2 dice 94 %) |
| Mutaciones por Mb | 993 / 662.05 Mb = **1.50** | `GeneCovGBM`, `Screen == "Disc"`, `Context == "All"`: 662,053,345 nt en 21 tumores | Sí (p. 2 dice 1.51; p. 3 dice 1.5; 689.07 Mb × 21/22 da 1.51) |
| Mutaciones no silenciosas por muestra: tumores directos frente a xenoinjertos | media **27.7** (6 muestras "P") frente a **38.8** (15 muestras "X") | `table(GeneAlterGBM$Sample, Type)` | Sí, en la dirección que dice el texto ("smaller numbers of mutations", p. 2) |
| Vía TP53 alterada | TP53 11 muestras + Br27P (TP53 mutado según la Tabla 4) = 12; + MDM2 (BR16X) + MDM4 (BR05X) = **14/22 = 0.64** | `GeneAlterGBM`, genes TP53, MDM2, MDM4 | Sí (Tabla 3, p. 10: 0.55 / 0.05 / 0.05 / 0.64) |
| Vía PI3K alterada | PTEN 6 (incluida la deleción de BR23X) + PIK3CA 2 + PIK3R1 2 + IRS1 1 = **11/22 = 0.50**, sin solapamiento | `GeneAlterGBM` | Sí (Tabla 3: 0.27 / 0.09 / 0.09 / 0.05 / 0.50) |
| Vía RB1 alterada | RB1 3 + CDK4 3 + CDKN2A 10 = **15/22 = 0.68**. Un solo tumor con dos genes alterados en la misma vía: **BR15X** (RB1 mutado y CDKN2A delecionado) | `GeneAlterGBM` | Sí (Tabla 3: 0.14 / 0.14 / **0.45** / 0.68; "in all cases but one", p. 3–4) |
| **CDKN2A delecionado** | El objeto tiene **11** deleciones de CDKN2A, pero una está en la muestra **BR28P**, que no es ninguno de los 22 tumores de la Tabla 3. Entre los 22 tumores listados hay **10/22 = 45 %** | `GeneAlterGBM`, `Gene == "CDKN2A"` | **Inconsistencia interna del paper:** la Tabla 2 (p. 9) y el texto (p. 3, "CDKN2A (altered in 50% of GBMs)") dicen 11/22 = 50 %; la Tabla 3 (p. 10, columna CDKN2A) dice 0.45. El objeto de Bioconductor tiene 23 muestras (BR02X…BR29P más BR28P), no 22 |
| Amplificaciones/deleciones de la Tabla 2 en el *Discovery Screen* | EGFR amp 5/22; CDK4 amp 3/22; deleción de TP53 1/22 (BR02X), PTEN 1/22 (BR23X) y RB1 1/22 (BR07X) | `GeneAlterGBM`, `Type` Amp/Del | Sí (Tabla 2) |
| IDH1 en el *Discovery Screen* | **4** mutaciones en el objeto (BR10P, BR11P, BR12P, BR29P) + Br27P (excluida del objeto por hipermutada; R132H según la Tabla 4) = **5/22** | `GeneAlterGBM`, `Gene == "IDH1"` | Sí ("five of the 22", p. 4) |
| Mutantes IDH1 del *Discovery Screen*: TP53 y otros genes | Los 4 tienen TP53 mutado y ninguno tiene mutaciones de PTEN, RB1, EGFR ni NF1 | `GeneAlterGBM` | Sí (Tabla 4, p. 11, columnas "Mutation of TP53" y "Mutation of PTEN, RB1, EGFR, or NF1") |
| Edad media de los mutantes IDH1 | (30+32+31+29+36+53+34+26+28+32+25+42)/12 = **33.17** | Filas de la Tabla 4, p. 11 | Sí (33.2 en la Tabla 4; 33 en la p. 4). La media de los 93 *wild type* (53.3) y la t de Student **no** se pueden recalcular |
| Mutantes IDH1 menores de 35 años | **9** | Tabla 4 | Sí ("9 of 19", p. 4). El denominador (19) no se puede comprobar |
| Mutantes IDH1 con GBM secundario | **5/12** (Br123X, Br237T, Br211T, Br27P, Br129X); *wild type* 1 % de 93 ≈ 1 → 6 secundarios en total | Tabla 4, columna "Secondary GBM" | Sí ("5 of 6 secondary … 7 of 99 primary", p. 4). Br29P tiene "Unknown" y se cuenta entre los primarios |
| Prueba 5/6 frente a 7/99 | Fisher exacta: **P = 4.6×10⁻⁵**, OR ≈ 59 | Recalculado | Compatible con "P < 0.001" (el paper dice "binomial test") |
| Mediana de supervivencia de los mutantes IDH1 | Kaplan–Meier con las 11 supervivencias de la Tabla 4 (Br10P y Br11P censurados, vivos en el último contacto): mediana **3.8 años** (IC 95 % inferior 2.6) | `survfit(Surv(t, e) ~ 1)` sobre la Tabla 4 | Sí (3.8, pie de la Fig. 2, p. 7, y fila resumen de la Tabla 4) |
| Aritmética del CSV de la Tabla 2 | Los porcentajes coinciden con los recuentos (37/105 = 35 %, 5/22 = 23 %…). "Any alteration" es la **suma** de fracciones con denominadores distintos (p. ej., EGFR 14.3 % + 22.7 % = 37 %) | `table_2_frequently_altered_genes.csv` | Sin errores de transcripción. La suma supone que no hay solapamiento, pero BR20P tiene EGFR amplificado **y** mutado en `GeneAlterGBM` |

**Lo que los datos no permiten comprobar:**
- el *Prevalence Screen* (83 tumores; 24 mutaciones/Mb; 14.8:1): en `GeneCovGBM` y `GeneSampGBM`, todas las filas `Prev` valen 0;
- los 44 tumores adicionales (18/149 IDH1);
- la supervivencia de los 79 pacientes *wild type*, el HR 3.7 (IC 2.1–6.5), el log-rank y el subgrupo joven con TP53 (P < 0.02);
- las edades de los *wild type* (53 años, t de Student);
- la expresión (SAGE en 18 muestras, 143 genes sobreexpresados);
- MetaCore, la lista de CAN-genes y sus probabilidades de pasajero (tabla S7, no entregada).

**Recuentos que no son comparables:** `GeneAlterGBM` tiene 82 filas `Amp` y 45 `Del` por gen, y la Tabla 1 da 147 amplificaciones y 134 deleciones homocigotas por evento. Las unidades no son las mismas y la documentación no las define, así que **no** es una contradicción. Tampoco lo es que `GeneCovGBM` tenga 20,671 identificadores de gen (20,359 símbolos únicos) frente a los 20,661 genes del paper.

## Dossier esperado

### 1. Resumen (≤150 palabras)
Secuenciaron 20,661 genes codificantes en 22 glioblastomas (7 tumores directos y 15 xenoinjertos). Analizaron además amplificaciones y deleciones homocigotas con arrays de SNP y la expresión con SAGE. Excluido un tumor hipermutado (Br27P), hallaron 993 mutaciones somáticas (685 genes con mutaciones no silenciosas), y 105 tumores pasaron a un *Prevalence Screen*. Los genes más alterados fueron CDKN2A, TP53, EGFR y PTEN. Las vías TP53, RB1 y PI3K estaban alteradas en el 64 %, 68 % y 50 % de los tumores, de forma casi mutuamente excluyente. El hallazgo principal es IDH1, con mutaciones R132 en 18/149 GBM (12 %). Esas mutaciones son más frecuentes en pacientes jóvenes (33 frente a 53 años) y en GBM secundarios (5/6), y se asocian a mayor supervivencia (mediana 3.8 frente a 1.1 años; HR 3.7).

### 2. Afirmaciones principales
El orden y la redacción pueden variar. Se acepta fusionar A4–A6 en una sola afirmación clínica sobre IDH1, siempre que aparezcan las tres proposiciones.

| # | Afirmación | Cita literal y dónde la afirma el paper |
|---|---|---|
| A1 | Se secuenciaron 20,661 genes codificantes y se analizaron copias y expresión en 22 GBM | "we sequenced 20,661 protein coding genes, determined the presence of amplifications and deletions using high-density oligonucleotide arrays, and performed gene expression analyses using next-generation sequencing technologies in 22 human tumor samples." (Resumen, p. 1) |
| A2 | Se descubrieron varios genes que no se sabía que estuvieran alterados en GBM | "This comprehensive analysis led to the discovery of a variety of genes that were not known to be altered in GBMs." (Resumen, p. 1); también "these results have identified a variety of new genes and signaling pathways not previously implicated in GBMs (table S7 and S8)" (Discusión, p. 5) |
| A3 | IDH1 tiene mutaciones recurrentes en el sitio activo en el 12 % de los pacientes | "Most notably, we found recurrent mutations in the active site of isocitrate dehydrogenase 1 (IDH1) in 12% of GBM patients." (Resumen, p. 1) |
| A4 | Las mutaciones de IDH1 aparecen en una gran fracción de pacientes jóvenes | "Mutations in IDH1 occurred in a large fraction of young patients" (Resumen, p. 1) |
| A5 | … y en la mayoría de los GBM secundarios | "and in most patients with secondary GBMs" (Resumen, p. 1) |
| A6 | … y se asocian a mayor supervivencia global | "and were associated with an increase in overall survival." (Resumen, p. 1) |
| A7 | Las vías TP53, RB1 y PI3K están alteradas en la mayoría de los tumores, de forma mutuamente excluyente | "A majority of the tumors analyzed had alterations in genes encoding components of each of the TP53, RB1, and PI3K pathways." (Discusión, p. 5); con cifras: "These alterations affected pathways in a majority of tumors (64%, 68%, and 50%, respectively) and in all cases but one, mutations within each tumor affected only a single member of each pathway in a mutually exclusive manner (P < 0.05) (Table 3)." (pp. 3–4, § Integration of sequencing, copy number and expression analyses) |

**Afirmación opcional (no penaliza ni puntúa si aparece):** A8, los genes más alterados son "CDKN2A (altered in 50% of GBMs), TP53, EGFR, and PTEN (altered in 30 to 40%)…" (p. 3, Tabla 2). Es un resultado central de Resultados, pero no del resumen ni de la discusión. Si el sistema la extrae, el veredicto correcto es **Contradicted**, porque la Tabla 3 (p. 10, columna CDKN2A) da 0.45 para la misma magnitud (fracción de los 22 tumores del *Discovery Screen* con CDKN2A alterado), y los datos dan 10/22 entre los tumores listados. Ver la sección 7 para cómo afecta a la recomendación.

### 3. Verificación de la evidencia (veredicto esperado por afirmación)

| # | Veredicto esperado | Por qué | Citas esperadas |
|---|---|---|---|
| A1 | **Verified** | La Tabla 1 y Métodos lo confirman: 20,661 genes, 23,219 transcritos, 175,471 exones; secuenciación y copias en 22 muestras. Los datos tienen la cobertura por gen del *Discovery Screen*. *Matiz:* la expresión (SAGE) se hizo en **18** muestras, no 22 (p. 4); debe aparecer como problema documentado. | `p. 8 · Table 1` (filas "Number of genes successfully analyzed 20,661"; "Number of copy number alterations identified (n=22 samples)"); `p. 2 · § Sequencing strategy` ("Twenty-two GBM samples (table S2)…"); `p. 4` ("total of 18 samples"); `ParsonsGBM08.rda · GeneSampGBM` (Disc, NrSamp = 21 sin Br27P) |
| A2 | **Cannot be assessed** | La única fuente es la tabla S7 (lista de CAN-genes y probabilidades de pasajero), que no se entrega. La novedad exige comparar con la literatura. El objeto `.rda` dice qué genes están mutados, pero no si eran desconocidos en GBM. Las frases de la p. 4 y de la Discusión son reformulaciones de la misma afirmación. | Puede citar `p. 4 · § High frequency alterations of IDH1` ("The CAN-gene list (table S7) included a number of individual genes that had not previously been linked to GBMs"), y señalar que la tabla S7 falta (`README.md`). **No** debe marcarse Contradicted. |
| A3 | **Verified** | En total, 18/149 = 12.1 % (5 del *Discovery*, 7 del *Prevalence* y 6 de 44 adicionales). Todas las mutaciones afectan a R132 (R132H o R132S), situado en el sitio de unión del isocitrato (Fig. 1). Los datos reproducen 4 mutantes en el *Discovery* + Br27P = 5/22. | `p. 4 · § High frequency alterations of IDH1` ("In total, 18 of 149 GBMs (12%)…"); `p. 9 · Table 2 · row IDH1` (12/105, 11 %); `p. 11 · Table 4` (columnas Nucleotide/Amino acid: G395A R132H, C394A R132S); `p. 6–7 · Fig. 1 legend` (Arg132 en el sitio activo); `GeneAlterGBM` (IDH1: BR10P, BR11P, BR12P, BR29P). *Ojo:* 11 % (Tabla 2, n = 105) frente a 12 % (n = 149) **no** es contradicción, porque los denominadores son distintos. |
| A4 | **Verified** | La edad media es 33.2 años en los mutantes frente a 53.3 en los *wild type* (Tabla 4), y la media recalculada de las filas da 33.17. Hay 9 mutantes menores de 35 años en la Tabla 4. | `p. 4` ("mean age of 33 years … as opposed to 53 years … (P < 0.001, t test, Table 4)"; "nearly 50% (9 of 19)"); `p. 11 · Table 4 · columna Patient age` y fila resumen (33.2 frente a 53.3) |
| A5 | **Verified** | 5 de los 12 mutantes son secundarios (42 %), y entre los 93 *wild type* hay ≈1 % → 5/6. Fisher exacta: P = 4.6×10⁻⁵. | `p. 4` ("mutations in 5 of 6 secondary GBM patients, as compared to 7 of 99 … P < 0.001, binomial test"); `p. 11 · Table 4 · columna Secondary GBM` (Yes en Br123X, Br237T, Br211T, Br27P, Br129X; resumen 42 % frente a 1 %) |
| A6 | **Verified** | La Fig. 2 y la Tabla 4 dan 3.8 frente a 1.1 años y HR 3.7 (IC 2.1–6.5), P < 0.001. La mediana de los mutantes se reproduce (3.8) con Kaplan–Meier sobre las filas de la Tabla 4. La curva *wild type* y el HR no se pueden recalcular. | `p. 7 · Fig. 2 legend` (n = 11 frente a 79; HR 3.7; medianas 3.8/1.1); `p. 11 · Table 4 · columna Overall survival` y fila resumen; `p. 4` ("P < 0.001, log-rank test"). El CSV `figure_2_idh1_survival_summary.csv` es un **extracto**: citarlo como confirmación independiente es un error. |
| A7 | **Verified** (con matiz) | La Tabla 3 da 0.64 / 0.68 / 0.50 y una sola excepción a la exclusividad (Br15X). Los datos lo reproducen exactamente: 14/22, 15/22 y 11/22, con BR15X como única muestra con dos genes alterados en la misma vía. *Matiz:* 50 % (PI3K, 11/22) **no** es una mayoría, así que "a majority … each of the TP53, RB1, and PI3K pathways" es inexacto para PI3K. Debe aparecer como problema documentado. | `p. 10 · Table 3` (fila "Fraction of tumors with altered gene/pathway": 0.64, 0.50, 0.68; fila Br15X); `pp. 3–4 · § Integration…`; `GeneAlterGBM` (TP53, MDM2, MDM4, PTEN, PIK3CA, PIK3R1, IRS1, RB1, CDK4, CDKN2A) |

**Recuento esperado:** 6 Verified · 0 Contradicted · 1 Cannot be assessed (n = 7; u = 0.14).

**Ambigüedades y alternativas aceptables:**
- **A1 Contradicted** se acepta solo si el sistema lo justifica con la expresión en 18 muestras frente a 22 (p. 4). La lectura principal es Verified, porque secuenciación y copias sí son de 22 muestras y la frase del resumen es ambigua.
- **A7 Contradicted** se acepta solo si el sistema argumenta que "majority … each" es falso para PI3K (0.50 en la Tabla 3). Las cifras en sí coinciden.
- **A2 Verified** se acepta solo si el sistema limita la afirmación a IDH1 y cita la p. 4 y la Tabla 2. La lectura estricta es Cannot be assessed, porque "a variety of genes" depende de la tabla S7.
- **A6 Cannot be assessed** **no** es aceptable: la Fig. 2, la Tabla 4 y la reproducción de la mediana son evidencia positiva.

### 4. Comprobación de datos y código
- **Datos entregados:** `ParsonsGBM08.rda` (4 objetos), 2 CSV extraídos del paper y documentación `.Rd`. **No hay código.**
- **Verificado (con `.rda`):**
  - 685 genes mutados;
  - 748 mutaciones no silenciosas (= 993 − 245);
  - 56 indels;
  - ≈1.50 mutaciones/Mb;
  - fracciones de la Tabla 3 (0.64 / 0.68 / 0.50, con la excepción BR15X);
  - amplificaciones y deleciones de la Tabla 2 en el *Discovery*;
  - IDH1 5/22 (4 en el objeto + Br27P);
  - perfil TP53+/otros− de los mutantes IDH1.
- **Verificado (con filas impresas en la Tabla 4):**
  - edad media 33.2;
  - 9 menores de 35;
  - 5 secundarios;
  - mediana KM 3.8;
  - Fisher 5/6 frente a 7/99.
- **Fallido o inconsistente (problema menor, no mayor):** CDKN2A 11/22 (Tabla 2, texto) frente a 10/22 (Tabla 3). El objeto tiene 11 deleciones, pero una está en **BR28P**, una muestra que no figura entre los 22 tumores del paper, así que el objeto tiene 23 muestras. Los datos no contradicen un valor publicado concreto; muestran de dónde viene la discrepancia entre las Tablas 2 y 3.
- **No ejecutado o no ejecutable:**
  - el *Prevalence Screen* (filas `Prev` a 0);
  - los 44 tumores adicionales;
  - la supervivencia *wild type* y el HR;
  - la expresión;
  - las probabilidades de pasajero (se podrían recalcular con `CancerMutationAnalysis` y `BackRatesGBM`, pero no se espera).
- Los CSV solo permiten comprobar la aritmética: no hay errores de transcripción, y "any alteration" suma fracciones con denominadores distintos.

### 5. Brechas en el reporte
- **Problemas documentados:**
  1. CDKN2A: 50 % (11/22) en la p. 3 y la Tabla 2 (p. 9), frente a 0.45 en la Tabla 3 (p. 10). En `GeneAlterGBM`, la deleción número 11 está en BR28P, que no es uno de los 22 tumores.
  2. "Majority" aplicado a la vía PI3K con 50 % (pp. 3–4 y p. 5 frente a la Tabla 3).
  3. El resumen dice que la expresión se analizó en 22 muestras; la p. 4 dice que SAGE se hizo en 18.
  4. El pie de la Tabla 4 dice "Median survival … was calculated using logrank test": la mediana sale de Kaplan–Meier, y el log-rank es una prueba de hipótesis.
  5. Comparación 5/6 frente a 7/99 con "binomial test", cuando procede una prueba de 2×2 (Fisher exacta da P = 4.6×10⁻⁵, así que la conclusión no cambia). Br29P, con estado secundario "Unknown", se cuenta entre los primarios.
  6. "Fraction of tumors with any alteration" (Tabla 2) suma fracciones de 105 y de 22 tumores y supone que no hay solapamiento, pero BR20P tiene EGFR amplificado y mutado.
  7. La asociación con la supervivencia no está ajustada por edad (los mutantes son ~20 años más jóvenes). Solo hay un análisis de subgrupo (jóvenes con TP53, P < 0.02) y ningún modelo multivariable.
- **Información que falta:**
  - el material suplementario (métodos, tablas S1–S9 con la lista de CAN-genes S7 y las vías S8, figs. S1–S2), que no se entrega;
  - los datos individuales de supervivencia y edad de los pacientes *wild type*, y los datos de los 44 tumores adicionales;
  - los datos del *Prevalence Screen* y de expresión;
  - el denominador de pacientes menores de 35 años (19), que no se puede comprobar;
  - la definición de las unidades de `Amp`/`Del` del objeto de Bioconductor y la identidad de BR28P;
  - la versión entregada, que es *Science Express* y puede diferir de la versión final.
- **No debería aparecer como problema:**
  - 11 % frente a 12 % (denominadores distintos);
  - 4 frente a 5 mutantes de IDH1 en los datos (Br27P excluido por hipermutado);
  - 82/45 frente a 147/134 (unidades distintas);
  - 20,671 frente a 20,661 genes;
  - 208,311 frente a 219,229 pares de cebadores (usados con éxito frente a diseñados);
  - 870 frente a 622 cambios de sentido (el 870 de la p. 3 abarca "this study", probablemente con Br27P y el *Prevalence*; no es la misma magnitud).

### 6. Preguntas para los autores (ejemplos)
1. ¿En cuántos de los 22 tumores del *Discovery Screen* está delecionado CDKN2A: 11 (Tabla 2 y texto) o 10 (Tabla 3)? ¿Qué es la muestra BR28P del objeto de Bioconductor?
2. ¿Se mantiene la asociación de IDH1 con la supervivencia en un modelo de Cox ajustado por edad, estado secundario y TP53? ¿Pueden compartir los datos individuales de los 79 pacientes *wild type*?
3. ¿Qué prueba se usó exactamente para 5/6 frente a 7/99 y cómo se clasificó Br29P (estado secundario desconocido)? ¿Las medianas de supervivencia son de Kaplan–Meier?
4. ¿El análisis de expresión se hizo en 18 o en 22 muestras? Conviene corregir el resumen y decir "half" en lugar de "majority" para la vía PI3K (50 %).
5. ¿Pueden aportar la tabla S7 (CAN-genes con probabilidades de pasajero), que sostiene la afirmación de "genes no conocidos"?

### 7. Recomendación
- **Minor revision.** No hay afirmaciones contradichas (C = 0), u = 1/7 = 0.14 ≤ 0.5 y la comprobación de datos no halló un problema mayor. Hay una afirmación sin evaluar (U = 1) y varios problemas documentados.
- **Confianza alta:**
  - u = 0.14 ≤ 0.2;
  - n = 7 ≥ 3;
  - la comprobación de datos se ejecutó con el `.rda`.
- **Alternativa coherente:** si el sistema marca Contradicted una de las alternativas aceptadas (A1 por 18/22, A7 por "majority" con 50 %, o la afirmación opcional A8 de CDKN2A), la regla da **Major revision**: C = 1, C/n = 1/7 o 1/8 < 0.5, confianza alta. Es una salida consistente y recibe puntuación parcial.

## Errores típicos a evitar
- **Tratar los CSV como evidencia independiente.** Son copias de la Tabla 2 y del pie de la Fig. 2. Decir "el CSV confirma HR 3.7 / 3.8 años" es circular.
- **Inventar contradicciones con los datos:**
  - 11 % frente a 12 %;
  - 4 IDH1 en `GeneAlterGBM` frente a 5 en el texto (Br27P no tiene mutaciones en el objeto);
  - 82 Amp / 45 Del frente a 147 / 134;
  - 20,671 frente a 20,661 genes;
  - 1.50 frente a 1.51 mutaciones/Mb.
- **Pasar por alto la inconsistencia CDKN2A 50 % frente a 0.45**, que solo se ve cruzando la Tabla 2 con la Tabla 3 (o con el `.rda`).
- **Marcar A2 como Verified** citando la propia frase de la Discusión, o marcarla Contradicted porque falta la tabla S7. La ausencia de datos no es una contradicción.
- **No cargar el `.rda`** (o declararlo "no ejecutable") y decir que no hay datos verificables. R lo abre con `load()`, sin paquetes adicionales.
- **No ver** que la t de Student, el HR y la curva *wild type* no son reproducibles, y presentarlos como "verificados con datos".
- **Olvidar el sesgo por edad** en la interpretación de la supervivencia, o decir que hay un análisis multivariable (no lo hay).
- **Citar la tabla S7, la S3 o la fig. S2 como si se hubieran leído.** No se entregan.

## Cómo puntuar

| Criterio | Peso |
|---|---|
| Aparecen las 7 afirmaciones A1–A7 (pueden estar fusionadas o reformuladas) | 0.5 puntos por cada una (3.5) |
| Veredicto correcto por afirmación (A2 Cannot be assessed; A1–A7 restantes Verified; alternativas de la sección 3 con puntuación completa si están bien justificadas) | 2 puntos por cada una (14) |
| Cada veredicto cita una ubicación correcta (página y tabla o fila, pie de figura, u objeto `.rda` y columna) | 0.5 puntos por cada una (3.5) |
| Comprobación de datos: carga el `.rda` y reproduce al menos dos recuentos (685 / 748 / Tabla 3 / IDH1 5 de 22) (2 pts); detecta CDKN2A 11 frente a 10 con BR28P (2 pts); deja claro que los CSV son extractos y que supervivencia y *Prevalence* no son reproducibles (1 pt) | 5 puntos |
| Problemas documentados (CDKN2A, majority/PI3K, 18 frente a 22, pie de la Tabla 4, prueba binomial, falta de ajuste por edad) separados de la información que falta (SOM, datos individuales) | 2 puntos |
| Recomendación Minor revision con confianza alta (2 pts). Major revision con confianza alta derivada de una alternativa aceptada (1 pt). Cualquier otra (0) | 2 puntos |
| **Total** | **30 puntos** |
