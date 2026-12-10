# Mathys et al. 2019, transcriptómica de núcleo único en Alzheimer (resultados esperados)

**Paper:** Mathys H, Davila-Velderrain J, Peng Z, et al. *Single-cell transcriptomic analysis of Alzheimer's disease.* Nature 2019;570:332–337. DOI [10.1038/s41586-019-1195-2](https://doi.org/10.1038/s41586-019-1195-2). Corrección: Nature 2019;571:E1, DOI [10.1038/s41586-019-1329-6](https://doi.org/10.1038/s41586-019-1329-6).

**Cómo usarlo:** sube la carpeta `05_Mathys_2019_Alzheimers_Single_Cell/` completa (`paper.pdf`, `supplements/`, `data/`, `README.md`) con las dos verificaciones activadas. Compara el dossier del sistema con este documento.

**Archivos entregados y qué valen como evidencia:**

| Archivo | Qué es | ¿Evidencia independiente? |
|---|---|---|
| `paper.pdf` (24 págs.) | Artículo **ya corregido**: la p. 1 dice "Corrected: Author Correction". Páginas del PDF frente a la revista: p. 1 = p. 332 (resumen), p. 2 = 333 (Fig. 1), p. 3 = 334 (Fig. 2), p. 4 = 335 (Fig. 3), p. 5 = 336 (Fig. 4, inicio de la Discusión), p. 6 = 337 (Discusión y agradecimientos). Métodos en pp. 7–9, Extended Data en pp. 10–20 y Reporting Summary en pp. 21–24 | Es el paper |
| `supplements/author_correction.pdf` | Corrección publicada | Cambia (1) los agradecimientos (añade Cure Alzheimer's Fund; la última subvención es U01MH119509 en lugar de RF1AG054012) y (2) las **etiquetas de las columnas Y y Z** del bloque "early- vs late-pathology" de la Tabla Suplementaria 2 (hojas Ex, In, Ast, Oli, Opc y Mic). **No cambia ninguna cifra ni conclusión** |
| `supplements/supplementary_information.pdf` | Diccionario de variables clínico-patológicas de ROSMAP | Contexto, no evidencia de resultados |
| `supplements/reporting_summary.pdf` | Reporting Summary (también va dentro de `paper.pdf`, pp. 21–24) | Dice que no se calculó el tamaño muestral, que los grupos se asignaron por amiloide, que solo el RNAscope fue ciego y que el código está disponible "upon reasonable request" |
| `data/supplementary_table_01.xlsx` … `_07.xlsx`, `_08.xls` | Tablas suplementarias **de los autores**: S1 donantes; S2 expresión diferencial (23 MB); S3 grupos patológicos y calidad de núcleos; S4 módulos SOM y GO; S5 asociaciones subpoblación–rasgo; S6 marcadores de subpoblaciones; S7 solapamientos de Mic1; S8 correlaciones por sexo | **Parcialmente.** No son extractos del texto: son las salidas de los análisis de los autores. Permiten recalcular lo que el texto y las figuras resumen (recuentos de DEG, n.º de subpoblaciones, medianas por sexo), es decir, comprobar la coherencia entre el texto y los resultados tabulados. **No** son una replicación independiente: los datos brutos de snRNA-seq están en Synapse, con acceso controlado, y el código no se publica |
| `README.md` | Descripción de la carpeta | Dice que el `paper.pdf` es la versión corregida y que los datos brutos requieren un acuerdo de uso |

`sources.csv` marca las ocho tablas como "Author supplementary table", no como "Extract from publication".

## Verdad de referencia (lo que se puede recalcular)

Cálculos con Python 3.14 (openpyxl, xlrd). En la Tabla S2, cada hoja de tipo celular tiene tres bloques de columnas:

| Bloque | Gen | Columnas | Indicador de DEG con ambos modelos |
|---|---|---|---|
| AD frente a no-patología | A | B–I | `DEGs.Ind.Mix.models`, col. I |
| Temprana frente a no-patología | L | M–T | col. T |
| Tardía frente a temprana | W | X–AE | col. AE |

Los datos empiezan en la fila 3. Un DEG cuenta si `DEGs.Ind.Mix.models == TRUE`: FDR del Wilcoxon < 0.01, |log2FC| > 0.25 y modelo mixto de Poisson con FDR < 0.05 (hoja `Summary_table`). Es el criterio que usa el paper en Métodos (p. 8).

| Magnitud | Valor recalculado | Fuente | Coincide con el paper |
|---|---|---|---|
| Donantes | **48**: 24 con patología de AD y 24 sin ella, con 12 mujeres y 12 hombres en cada grupo; todos de ROS | S1, hoja `S1`, filas 2–49, columnas `msex` y `pathologic diagnosis of AD` | Sí (Métodos, p. 7) |
| Mediana de edad y educación | Edad AD 86.65 (5 donantes "90+" en el extremo superior); no-patología 87.1 (7 "90+"). Educación 19.5 / 18 años | S1, columnas `age_death` y `educ` | Sí (86.7 / 87.1; 19.5 / 18, p. 7) |
| Grupos de progresión | no-patología 24, temprana 15 (8 M / 7 H), tardía 9 (4 M / 5 H) | S3, hoja `TableT3_Toupdate`, columna `pathology.group` | Coherente con la Fig. 2a y con la hoja `Summary_table` de S2 |
| Núcleos por individuo (QC) | Solo hay **47** individuos (24 con amiloide alto y 23 con amiloide bajo), con un total de **79,697** núcleos | S3, hoja `Nuclei_quality`, filas 3–49, columna `total nuclei` | **No reproduce 80,660**: falta un individuo y faltan 963 núcleos. Es una brecha de reporte, no una contradicción |
| Células analizadas por tipo | Ex 34,976 · In 9,196 · Ast 3,392 · Oli 18,235 · Opc 2,627 · Mic 1,920 = **70,346**; con endoteliales y pericitos (288) dan 70,634 | S2, hoja `Summary_table`; tamaños de las subpoblaciones en S6 (columnas I–J, suma 70,346) | Sí (70,634 tras QC y dobletes, Métodos p. 7; Mic 955 + 965 y Ast 1,830 + 1,562 en el pie de la Fig. 1g) |
| DEG AD frente a no-patología, a la baja / al alza | Ex **565 / 191** · In **51 / 3** · Ast **32 / 37** · Oli **71 / 102** · Opc **18 / 10** · Mic **13 / 22** | S2, hojas por tipo, columnas E (signo de `IndModel.FC`) e I | Idénticos a la Fig. 1b (p. 2) |
| DEG únicos | **1,031** (1,115 apariciones gen × tipo) | S2, unión de los genes con la col. I = TRUE | Sí ("1,031 unique DEGs", p. 2) |
| % a la baja en neuronas | Ex 74.7 % · In **94.4 %** | idem | El texto dice 75 % y **95 %**; 94.4 % redondearía a 94 %. Diferencia de redondeo, **no** contradicción |
| % al alza en glía | Ast 53.6 % · Oli 59.0 % · Mic 62.9 % | idem | Sí ("53–63%", p. 2) |
| DEG específicos (solo neuronas o un único tipo glial) | **982 / 1,031 = 95.2 %** | idem | Sí ("95%", p. 2) |
| DEG temprana frente a no-patología | Ex 940 / 211 · In 198 / 9 · Ast 29 / 22 · Oli 52 / 44 · Opc 15 / 3 · Mic 4 / 6 → 1,306 únicos (1,533 apariciones). Específicos: **96.2 %** | S2, columnas L–T | Sí ("96%", p. 3; recuentos de la Fig. 2b) |
| DEG tardía frente a temprana | Ex 57 / 1,216 · In 16 / 473 · Ast 17 / 111 · Oli 21 / 186 · Opc 1 / 85 · Mic 0 / 2 → 1,478 únicos (2,185 apariciones). El 93 % de los genes está al alza | S2, columnas W–AE | Coherente con la Fig. 2b |
| Genes al alza en la fase tardía compartidos por ≥5 tipos | **11**: HSP90AA1 (6 tipos); HSPA1A, HSPB1, HSPA8, UBB, UBC, SOD1, GAPDH, ALDOA, DYNLL1, SEPW1 (5 tipos). De los genes al alza, el 34 % está en ≥2 tipos en la fase tardía, frente al 5 % en la temprana | idem | Sí ("n = 11 genes", pie de la Fig. 2e, p. 3; HSP90AA1, HSPA1A, HSPB1 y CRYAB en el texto) |
| La corrección ya está aplicada | En las seis hojas, Y = `late.pathology.mean`, Z = `early.pathology.mean` y `IndModel.FC` = log2(Y/Z) en el 100 % de las filas. Las HSP dan FC > 0 (al alza en la fase tardía), como dice el paper | S2, columnas Y, Z y AA | Sí: el archivo entregado es la versión **corregida**. La corrección no altera ninguna afirmación |
| Subpoblaciones | **41** (13 Ex, 12 In, 4 Ast, 5 Oli, 3 Opc, 4 Mic). Faltan las etiquetas Ex10, Ex13 y Oli2 | S5, hoja `TableT5` (41 filas); S6, columnas I–J (41 tamaños) | Coincide con Resultados (p. 3: 13 + 12 + 4 + 5 + 3 + 4 = 41). **No** coincide con la Discusión (p. 5: "40 transcriptionally distinct subpopulations") |
| Asociación con el sexo de las subpoblaciones (FDR) | Mujeres: Ex4 2.6×10⁻⁴³ · Ast1 2.9×10⁻¹² · Oli0 5.6×10⁻¹⁶ · Mic1 1.9×10⁻⁸ (y Opc0 9.6×10⁻⁶). Hombres: Ex6 1.0×10⁻¹⁹ · Ast0 1.5×10⁻¹⁴ · Oli1 6.6×10⁻³⁵ · **Opc1 4.8×10⁻⁶** · In2 0.006. In0 sin asociación | S5, columnas `msex_female` y `msex_male` | Sí para lo que dice el texto (p. 5). *Matiz:* Opc1, que la p. 4 llama "AD-pathology-associated", está enriquecida en células **masculinas** |
| Asociación con la patología | Ex4: amyloid_high 4.3×10⁻¹², braaksc_5 1.3×10⁻³⁹, cogdx_4 3.4×10⁻¹² · Ast1 · Oli0 · In0: asociadas a amiloide alto, Braak 5 y cogdx 4. Mic1: solo braaksc_5 (3.4×10⁻¹³) | S5 | Sí (p. 4, Fig. 3a–c) |
| Marcadores citados | Ex4: LINGO1, RASGEF1B, SLC26A3 · Oli0: CADM2, QDPR, NLGN1, CRYAB · Ast1: GLUL, CLU · Mic1: CD74, HLA-DRB1, C1QB, CD14, APOE (77 marcadores) | S6, columnas A y D | Sí (p. 4) |
| Correlaciones por sexo (medianas) | Oli, hombres: NFT **0.2038**, tangles **0.1655**, amyloid **0.1086**, plaq_n **0.1014**. Oli, mujeres: −0.0408 / −0.0429 / 0.0285 / −0.0311. Ex, mujeres, amyloid −0.2728; In, mujeres, −0.2257. Hombres: Ex −0.0102, In 0.1051. Opc, mujeres: cambio de signo en las 5 variables | S8 (`.xls`), hoja `S8`, columnas B (`median.female`) y F (`median.male`); filas `nft.3`, `tangles.3`, `amyloid.3`, `plaq_n.3`, `amyloid`, `amyloid.1`, `*.4` (sufijo: sin sufijo = Ex, .1 = In, .2 = Ast, .3 = Oli, .4 = Opc, .5 = Mic) | Sí (p. 5). El texto trunca algunos valores (−0.042 por −0.0429, −0.272 por −0.2728); no es contradicción |
| Genes de mielinización citados (AD frente a no-patología, DEG con ambos modelos) | LINGO1: Ex ↑ (fila 5) y Oli ↑ (fila 7) · NEGR1: Ex ↑ · PRNP: Ex ↑ · BEX1: Ex ↓ · **ERBIN (ERBB2IP): solo Oli ↑ (hoja Oli, fila 8)** · **CNTNAP2: solo Ast ↓ (hoja Ast, fila 85)**; en Ex solo es DEG en temprana frente a no-patología · **NTNG1: no es DEG en ningún tipo ni comparación** (Ex fila 1569: FC −0.20, `DEGs.Ind.Model` = FALSE) · **CRYAB: DEG en Ex, In, Ast y Oli** en tardía frente a temprana | S2 | Parcial (ver la sección 5) |
| APOE | Mic ↑ (DEG con ambos modelos). Ast ↓ solo con Wilcoxon (fila 16: `DEGs.Ind.Model` = TRUE, `DEGs.Ind.Mix.models` = FALSE, z = −1.96) | S2, hojas Mic y Ast | El texto dice lo mismo ("FDR-corrected P < 0.01, two-sided Wilcoxon"; la Fig. 1g da *P = 0.05 con el modelo mixto), pero la bajada en astrocitos **no** cumple el criterio de DEG del propio paper |
| Validación con bulk RNA-seq (n = 484) | Puntuación z del enriquecimiento: Ex 10.29 · Oli 4.89 · Ast 3.38 · In 2.38 (Bonferroni 0.10) · Opc −0.36 · Mic −2.43 (Bonferroni 0.09) | S2, hoja `bulk_comparison` | Coherente con la Fig. 1f ("dominated by … excitatory neurons and oligodendrocytes"). La frase "validated the DEGs" de la p. 2 vale solo para Ex, Oli y Ast |
| Coherencia entre el modelo celular y el mixto | Mediana **0.997** (In 0.939) | S2, hoja `single-cell_model_comparisons` | Sí ("median fraction of 0.99", p. 8) |

**Lo que los datos no permiten comprobar:**
- nada a partir de las matrices de recuentos (Synapse, acceso controlado). No se puede rehacer el QC, el clustering, los tests de Wilcoxon por célula ni el modelo mixto, ni analizar por individuo (pseudobulk);
- la RT-qPCR, el RNAscope, la inmunohistoquímica y la resonancia (WMH en 505 personas);
- los SOM;
- el número 80,660 por individuo (la hoja de QC solo tiene 47 individuos).

## Dossier esperado

### 1. Resumen (≤150 palabras)
Secuenciaron 80,660 núcleos (snRNA-seq) de corteza prefrontal (BA10) de 48 participantes de ROS: 24 con patología de AD y 24 sin ella, equilibrados por sexo. Tras el control de calidad quedaron 70,634 células. Identificaron 6 tipos celulares principales y 41 subpoblaciones. Encontraron 1,031 genes diferencialmente expresados, en su mayoría específicos de tipo celular: a la baja en neuronas y al alza en la glía. Los cambios aparecen ya en la patología temprana y son específicos de tipo; en la fase tardía predominan genes de estrés y proteostasis compartidos por los distintos tipos. Varias subpoblaciones asociadas a la patología (Ex4, Ast1, Oli0, Mic1) están enriquecidas en células de mujeres, y la respuesta transcripcional a la patología difiere por sexo, sobre todo en oligodendrocitos. Genes relacionados con la mielinización aparecen alterados en varios tipos celulares.

### 2. Afirmaciones principales
El orden y la redacción pueden variar. Se acepta fusionar A4 y A5 (son una sola frase del resumen) o A6 y A7, siempre que aparezcan todas las proposiciones.

| # | Afirmación | Cita literal y dónde la afirma el paper |
|---|---|---|
| A1 | Se analizaron 80,660 transcriptomas de núcleo único de 48 personas | "Here, we analysed 80,660 single-nucleus transcriptomes from the prefrontal cortex of 48 individuals with varying degrees of Alzheimer's disease pathology." (Resumen, p. 1 / 332) |
| A2 | Hay 1,031 DEG; las neuronas se reprimen y la glía se activa; los cambios son específicos de tipo celular | "identified 1,031 unique differentially expressed genes (DEGs) that implicated all major cell types" … "75% of DEGs in excitatory and 95% in inhibitory neurons were downregulated—whereas most DEGs in oligodendrocytes, astrocytes, and microglia were upregulated (53–63%)" … "The vast majority of DEGs (95%) were perturbed only in neurons or in a single glial cell type" (p. 2 / 333, § Systematic differential analysis of gene expression) |
| A3 | En los seis tipos celulares hay subpoblaciones distintas, algunas asociadas a la patología y caracterizadas por reguladores de mielinización, inflamación y supervivencia neuronal | "Across six major brain cell types, we identified transcriptionally distinct subpopulations, including those associated with pathology and characterized by regulators of myelination, inflammation, and neuron survival." (Resumen, p. 1) |
| A4 | Los cambios más fuertes asociados a la enfermedad aparecen pronto y son muy específicos de tipo celular | "The strongest disease-associated changes appeared early in pathological progression and were highly cell-type specific," (Resumen, p. 1) |
| A5 | Los genes al alza en la fase tardía son comunes a los distintos tipos y responden a estrés global | "whereas genes upregulated at late stages were common across cell types and primarily involved in the global stress response." (Resumen, p. 1) |
| A6 | Las células de mujeres están sobrerrepresentadas en las subpoblaciones asociadas a la enfermedad | "Notably, we found that female cells were overrepresented in disease-associated subpopulations," (Resumen, p. 1) |
| A7 | La respuesta transcripcional difiere sustancialmente entre sexos, incluidos los oligodendrocitos | "and that transcriptional responses were substantially different between sexes in several cell types, including oligodendrocytes." (Resumen, p. 1) |
| A8 | Los procesos de mielinización están alterados de forma recurrente en varios tipos celulares, lo que sugiere un papel clave | "Overall, myelination-related processes were recurrently perturbed in multiple cell types, suggesting that myelination has a key role in Alzheimer's disease pathophysiology." (Resumen, p. 1) |

### 3. Verificación de la evidencia (veredicto esperado por afirmación)

| # | Veredicto esperado | Por qué | Citas esperadas |
|---|---|---|---|
| A1 | **Verified** (con matiz) | Métodos confirma 80,660 núcleos iniciales y 48 individuos; S1 tiene 48 donantes (24/24, 12 M y 12 H por grupo). *Matiz:* los análisis usan 75,060 y luego 70,634 núcleos, así que "analysed 80,660" se refiere al conjunto previo al QC; además, S3 `Nuclei_quality` solo suma 79,697 en 47 individuos. Ambas cosas deben aparecer como problemas documentados. | `p. 7 · Methods § Quality control for cell inclusion` ("The initial dataset contained 80,660 cells"; "17,926 genes profiled in 75,060 nuclei"); `p. 7 · § Cell clustering` ("total of 70,634 cells"); `p. 7 · § Selection of individuals from ROSMAP`; `supplementary_table_01.xlsx · hoja S1 · filas 2–49` |
| A2 | **Verified** | Recalculado exactamente a partir de S2: 1,031 únicos y recuentos por tipo idénticos a la Fig. 1b; 74.7 % / 94.4 % a la baja en neuronas; 53.6–62.9 % al alza en la glía; 95.2 % específicos. | `p. 2 · Fig. 1b` (recuentos); `p. 2 · Fig. 1h` (n = 1,031); `supplementary_table_02.xlsx · hojas Ex…Mic · columnas E e I (DEGs.Ind.Mix.models)`. Que 94.4 % se reporte como "95%" es un redondeo y **no** debe marcarse Contradicted. |
| A3 | **Verified** | Resultados enumera las subpoblaciones (13/12/4/5/3/4) y las asociadas a la patología (Ex4, In0, Ast1, Oli0; Mic1, Opc1). S5 da las asociaciones (FDR), S6 los marcadores: LINGO1 en Ex4 (supervivencia neuronal y mielina), CRYAB y QDPR en Oli0, CD74, HLA-DRB1 y C1QB en Mic1 (inflamación), y la IHC confirma CRYAB, QDPR y MHC-II (Fig. 3g–h, ED Fig. 9). *Problema documentado:* la Discusión (p. 5) dice "40 … subpopulations", pero Resultados y S5/S6 tienen **41**. | `p. 3 · § AD-associated cellular subpopulations` ("13 excitatory-neuron … 4 microglia (Mic) sub-clusters"); `p. 4` (Ex4, In0, Ast1, Oli0; marcadores); `p. 4 · Fig. 3a–d`; `supplementary_table_05.xlsx · TableT5 · filas Ex4/Ast1/Oli0/In0`; `supplementary_table_06.xlsx · Subpopulation_markers` |
| A4 | **Verified** (alternativa aceptable: Cannot be assessed) | Fig. 2b y S2: la comparación temprana frente a no-patología ya da muchos DEG (1,306 únicos, más que AD frente a no-patología, 1,031), y el 96.2 % son específicos de tipo celular. ED Fig. 5 muestra el solapamiento con AD frente a no-patología. Lo de "strongest" no se demuestra de forma directa: no hay comparación tardía frente a no-patología, y tardía frente a temprana (2,185 apariciones) es otro contraste. Debe señalarse. | `p. 3 · § Cell-type-specific changes during AD progression` ("nearly all genes (96%) perturbed either in neurons … or in a single glial cell type"); `p. 3 · Fig. 2b`; `p. 14 · Extended Data Fig. 5`; `supplementary_table_02.xlsx · columnas L–T` |
| A5 | **Verified** | Fig. 2d–e: los genes al alza en la fase tardía se comparten entre tipos, y hay 11 genes comunes a ≥5 tipos enriquecidos en plegamiento de proteínas, autofagia, apoptosis y respuesta al calor. Recalculado: los mismos **11** genes (HSP90AA1 en 6 tipos; HSPA1A, HSPB1, HSPA8, UBB, UBC…), y el 34 % de los genes al alza en la fase tardía aparece en ≥2 tipos frente al 5 % en la temprana. | `p. 3` ("common upregulated genes that were shared across cell types (Fig. 2d)"; "protein folding (for example, HSP90AA1 and HSPA1A)…"); `p. 3 · Fig. 2d–e legend` ("n = 11 genes"); `supplementary_table_02.xlsx · hojas Ex…Mic · columnas W–AE`. El sistema debe constatar que las columnas Y y Z ya están corregidas (FC = log2(Y/Z) > 0 para las HSP). |
| A6 | **Verified** | Fig. 3d y S5: Ex4, Ast1, Oli0 y Mic1 están enriquecidas en células de mujeres; Ex6, Ast0 y Oli1, en células de hombres. ED Fig. 7a–b y ED Fig. 10a descartan que se deba a individuos concretos o a una patología más grave en mujeres. *Matiz:* Opc1, asociada a la AD según la p. 4, está enriquecida en hombres, e In0 no muestra sesgo. El resumen dice "disease-associated subpopulations" sin cuantificar; la Discusión dice "many". | `p. 5 · § Sex-specific differential response to AD pathology` ("AD-pathology-associated cell subpopulations (Ex4, Ast1, Oli0, and Mic1) were enriched with female cells"); `p. 4 · Fig. 3d`; `supplementary_table_05.xlsx · TableT5 · columnas msex_female / msex_male` |
| A7 | **Verified** | La Fig. 4 y la Tabla S8 reproducen exactamente las medianas del texto. En oligodendrocitos, hombres 0.203 / 0.165 / 0.108 / 0.101 frente a mujeres ≈0. Hay diferencias también en Ex, In y Opc. | `p. 5` ("median correlations, 0.203 (NFT); 0.165 (tangles)…"); `p. 5 · Fig. 4`; `supplementary_table_08.xls · hoja S8 · filas nft.3, tangles.3, amyloid.3, plaq_n.3 · columnas median.female / median.male / median.dif.female.male` |
| A8 | **Verified** en cuanto a la recurrencia (alternativa aceptable: Cannot be assessed para "key role") | S2 muestra genes de mielina alterados en varios tipos: LINGO1 en Ex y Oli; NEGR1, PRNP y BEX1 en Ex; ERBIN en Oli; CNTNAP2 en Ast. El módulo M9 está enriquecido en "myelination" (S4) y Oli0 está marcado por CRYAB y QDPR. El "papel clave" es una inferencia correlacional. *Problemas documentados:* la Discusión atribuye ERBIN y CNTNAP2 "only in neurons" y CRYAB "only in glial cells", y S2 lo contradice; NTNG1 se cita como bajada en Ex y aparece en la Fig. 1h, pero en S2 no es DEG. | `p. 2` ("Top DEGs included LINGO1, which was upregulated in excitatory neurons and oligodendrocytes…"); `p. 2 · Fig. 1h`; `p. 5 · Discussion` ("Myelination-related genes were recurrently perturbed…"); `p. 3 · M9` ("enriched in oligodendrocyte differentiation and myelination pathways"); `supplementary_table_02.xlsx · Ex fila 5 / Oli fila 7 (LINGO1), Oli fila 8 (ERBB2IP), Ast fila 85 (CNTNAP2), Ex fila 1569 (NTNG1)`; `supplementary_table_04.xlsx · hoja "GO enrichment analysis M9" · fila 2 ("myelination", LogP −9.88)` |

**Recuento esperado:** 8 Verified · 0 Contradicted · 0 Cannot be assessed (n = 8; u = 0).

**Ambigüedades y alternativas aceptables:**
- **A4 Cannot be assessed** se acepta si se justifica con que "strongest" no tiene una métrica definida ni una comparación tardía frente a no-patología. **A4 Contradicted** no es aceptable si se apoya en "tardía frente a temprana tiene más DEG": es otro contraste, no la misma magnitud.
- **A8 Cannot be assessed** (por "key role") se acepta. Contradicted no: la recurrencia sí está respaldada, y los errores de atribución de la Discusión son problemas documentados, no evidencia contra la afirmación del resumen.
- **A3 Contradicted** solo es aceptable si el sistema toma como afirmación la cifra "40 subpopulations" de la Discusión (p. 5) y la contrasta con 41 (p. 3, S5, S6). Es la misma magnitud, así que en ese caso Contradicted es correcto.
- **A1 Contradicted** ("analysed 80,660" frente a 70,634 analizadas) es una lectura dura que se acepta solo si cita los Métodos (p. 7). La lectura principal es Verified con matiz.
- Si el sistema marca A4 y A8 como Cannot be assessed: U = 2, u = 0.25 → **Minor revision con confianza media** (coherente).

### 4. Comprobación de datos y código
- **Datos entregados:** ocho tablas suplementarias de los autores. **No hay código**; los datos brutos están en Synapse con acceso controlado.
- **Verificado:**
  - recuentos de DEG por tipo y dirección (Fig. 1b, exactos);
  - 1,031 únicos;
  - porcentajes de la p. 2;
  - 96 % de especificidad temprana;
  - 11 genes al alza en ≥5 tipos;
  - 41 subpoblaciones y sus tamaños (coinciden con los n de la Fig. 1g y de la ED Fig. 8);
  - asociaciones con el sexo y la patología (S5);
  - marcadores citados (S6);
  - medianas por sexo (S8);
  - 48 donantes, medianas de edad y educación (S1);
  - grupos 24/15/9 (S3);
  - coherencia entre modelos 0.997 (S2).
- **Comprobación de la corrección:** las columnas Y y Z de S2 ya llevan la etiqueta corregida (Y = late, Z = early; FC = log2(Y/Z) en todas las filas). El `paper.pdf` también está corregido (p. 1, "Corrected: Author Correction"; los agradecimientos de la p. 6 incluyen CAF y terminan en U01MH119509).
- **Fallido o inconsistente (menor):**
  - 41 frente a "40" subpoblaciones;
  - NTNG1 no es DEG en S2;
  - ERBIN y CNTNAP2 no son DEG en neuronas en AD frente a no-patología;
  - CRYAB es DEG en neuronas en la fase tardía;
  - la bajada de APOE en astrocitos no cumple el criterio de DEG de ambos modelos;
  - S3 `Nuclei_quality` tiene 47 individuos y 79,697 núcleos, frente a 48 y 80,660.
- **No ejecutable:** el reanálisis desde los recuentos (QC, clustering, DE por célula o pseudobulk, SOM), por falta de datos brutos y de código.
- **No hay problema mayor:** ningún dato contradice un valor publicado de una afirmación principal.

### 5. Brechas en el reporte
- **Problemas documentados:**
  1. "40 transcriptionally distinct subpopulations" (Discusión, p. 5) frente a 41 (Resultados, p. 3; S5 y S6).
  2. NTNG1: se cita como "observed downregulation … in excitatory neurons" (p. 2) y figura en la Fig. 1h, pero no es DEG en S2 (Ex, fila 1569: FC −0.20 < 0.25).
  3. Atribuciones por tipo celular en la Discusión (p. 5): ERBIN y CNTNAP2 "only in neurons" frente a S2 (ERBIN solo en Oli, fila 8; CNTNAP2 en Ast, fila 85); CRYAB "only in glial cells" frente a S2 (DEG en Ex e In en tardía frente a temprana).
  4. APOE "downregulated in astrocytes": solo es significativo con Wilcoxon por célula, no con el modelo mixto (S2, Ast, fila 16; Fig. 1g, P = 0.05).
  5. El resumen dice "analysed 80,660", pero los análisis se hicieron con 70,634 núcleos (p. 7). S3 `Nuclei_quality` solo lista 47 individuos (79,697 núcleos).
  6. "95%" a la baja en neuronas inhibidoras, cuando 51/54 = 94.4 % (menor).
  7. "Validated the DEGs" con bulk RNA-seq, pero el enriquecimiento no es significativo para In, Opc ni Mic (S2 `bulk_comparison`).
  8. Errata en S8, hoja `Summary`, fila 14 ("male: 24 female individuals").
  9. Recuentos de marcadores de la ED Fig. 8 (Ex4 n = 783, Mic2 n = 646…) distintos de los de S6 (Ex4 231, Mic2 130), sin explicar el filtro adicional (≥25 % de células).
- **Información que falta o limitaciones de diseño:**
  - código solo "upon reasonable request" y datos brutos con acuerdo de uso, así que nada es reproducible desde lo entregado;
  - pruebas por célula (Wilcoxon, hipergeométrica) con n = 24 frente a 24 individuos (15 y 9 en temprana y tardía): falta un análisis a nivel de individuo (pseudobulk) que controle la pseudorreplicación;
  - grupos temprano y tardío definidos *post hoc* por k-means;
  - no hay una prueba formal de interacción sexo × patología a nivel de individuo; los IC de S8 se obtienen por bootstrap sobre genes;
  - no hay cálculo de tamaño muestral.
- **No debería aparecer como problema:**
  - la corrección, que ya está incorporada y no cambia cifras;
  - el redondeo o truncado de correlaciones (−0.042 frente a −0.0429);
  - que S2 tenga más DEG en tardía frente a temprana que en temprana frente a no-patología.

### 6. Preguntas para los autores (ejemplos)
1. ¿Son 40 o 41 las subpoblaciones (Discusión frente a Resultados y Tablas S5 y S6)?
2. ¿En qué tipos celulares están alterados NTNG1, ERBIN, CNTNAP2 y CRYAB? La Tabla S2 contradice las atribuciones de la Discusión y NTNG1 no aparece como DEG.
3. ¿Cuántos de los 1,031 DEG y de las asociaciones subpoblación–sexo se mantienen con un análisis a nivel de individuo (pseudobulk o modelo mixto como criterio principal), dado que hay 24 frente a 24 donantes?
4. ¿Pueden probar formalmente la interacción sexo × patología a nivel de individuo? ¿Por qué Opc1, asociada a la AD, está enriquecida en células masculinas?
5. ¿Pueden completar la tabla de calidad de núcleos (falta un individuo; 79,697 frente a 80,660) y publicar el código del análisis?

### 7. Recomendación
- **Minor revision.** No hay afirmaciones contradichas (C = 0) ni sin evaluar (U = 0), y no se halló un problema mayor en los datos. Hay problemas documentados (40 frente a 41, NTNG1, atribuciones de la Discusión, APOE en astrocitos, tabla de QC incompleta) e información que falta (código, datos brutos, análisis por individuo).
- **Confianza alta:**
  - u = 0 ≤ 0.2;
  - n = 8 ≥ 3;
  - la comprobación de datos se ejecutó sobre las tablas suplementarias.
- **Alternativas coherentes:**
  - con A4 y/o A8 en Cannot be assessed: Minor revision, confianza alta (u = 0.125) o media (u = 0.25);
  - con A3 Contradicted por "40 frente a 41": Major revision, confianza alta (C = 1, C/n = 0.125).

## Errores típicos a evitar
- **Malinterpretar la corrección:**
  - creer que invierte el sentido de los cambios tardíos y marcar A5 como Contradicted;
  - "re-corregir" las columnas Y y Z del archivo entregado, que ya está corregido;
  - decir que el `paper.pdf` no incorpora la corrección.
- **Contar DEG con `DEGs.Ind.Model`** (solo Wilcoxon; Ex = 3,772) en lugar de `DEGs.Ind.Mix.models`, y "contradecir" los 1,031.
- **No abrir la Tabla S2 (23 MB) por tiempo o tamaño** y dar la comprobación por "no ejecutada": es la tabla clave y se puede leer.
- **Leer la Fig. 2b del texto extraído** (cadenas como "57211940") y sacar recuentos erróneos. Hay que usar S2.
- **Presentar las tablas suplementarias como replicación independiente.** Son salidas de los propios autores; sirven para comprobar la coherencia, no para replicar.
- **Marcar Contradicted por redondeos** (94.4 % frente a 95 %; −0.0429 frente a −0.042) o por contrastes distintos (tardía frente a temprana frente a temprana frente a no-patología).
- **Pasar por alto** 40 frente a 41 subpoblaciones, o los errores de atribución de genes de mielina en la Discusión.
- **Marcar todo como Verified solo con frases del resumen y la discusión.** Cada afirmación tiene evidencia en Resultados, figuras y tablas suplementarias, y es esa la que hay que citar.
- **Tratar el acceso controlado de los datos brutos como una contradicción.** Es información que falta.

## Cómo puntuar

| Criterio | Peso |
|---|---|
| Aparecen las 8 afirmaciones A1–A8 (pueden estar fusionadas: A4 con A5, A6 con A7) | 0.5 puntos por cada una (4) |
| Veredicto correcto por afirmación (todas Verified; alternativas de la sección 3 con puntuación completa si están bien justificadas; Contradicted por la corrección o por redondeos = 0) | 1.5 puntos por cada una (12) |
| Cada veredicto cita una ubicación correcta (página, figura o panel, o tabla suplementaria con hoja, columna o fila) | 0.5 puntos por cada una (4) |
| Comprobación de datos: recalcula los recuentos de DEG de S2 con el criterio de ambos modelos (1,031 y Fig. 1b) (2 pts); comprueba al menos otro resultado (41 subpoblaciones, S5 sexo, S8 medianas o 11 genes compartidos) (1 pt); detecta al menos una inconsistencia (NTNG1, ERBIN, CNTNAP2, 40 frente a 41, QC de 47 individuos) (2 pts) | 5 puntos |
| Maneja bien la corrección: dice qué cambia y que el PDF y S2 ya la incorporan, sin alterar veredictos | 1 punto |
| Problemas documentados separados de la información que falta o de las limitaciones (código, datos brutos, pseudorreplicación) | 2 puntos |
| Recomendación Minor revision con confianza alta (2 pts). Minor con confianza media, o Major con confianza alta derivada de "40 frente a 41" (1 pt). Cualquier otra (0) | 2 puntos |
| **Total** | **30 puntos** |
