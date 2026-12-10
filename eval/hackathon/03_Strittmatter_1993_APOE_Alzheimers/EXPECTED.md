# Strittmatter et al. 1993, APOE ε4 y Alzheimer familiar (resultados esperados)

**Paper:** Strittmatter WJ, Saunders AM, Schmechel D, Pericak-Vance M, Enghild J, Salvesen GS, Roses AD. *Apolipoprotein E: high-avidity binding to β-amyloid and increased frequency of type 4 allele in late-onset familial Alzheimer disease.* Proc Natl Acad Sci USA 1993;90:1977–1981. DOI [10.1073/pnas.90.5.1977](https://doi.org/10.1073/pnas.90.5.1977).

**Cómo usarlo:** sube la carpeta `03_Strittmatter_1993_APOE_Alzheimers/` completa (`paper.pdf`, `data/*.csv`, `README.md`) con las dos verificaciones activadas. Compara el dossier del sistema con este documento.

**Lectura del PDF:** es un escaneo de 1993 **con capa de texto OCR**. `readPdf` extrae unos 28 000 caracteres legibles de las 5 páginas (la p. 1 del PDF es la p. 1977 de la revista y la p. 5 es la 1981). El texto contiene errores de OCR que el sistema debe tolerar:
- "βA4" sale como ",BA4", "fA4", "8A4" o "13A4";
- "±" sale como "t" ("0.50 t 0.06");
- "ε4" sale como "e4" o "E4";
- hay palabras rotas ("diwase", "assocition").

**El sistema NO debe declarar el paper ilegible.** Lo que no puede leerse como texto son las imágenes: los geles de las Fig. 1–2, los perfiles de la Fig. 3 y las microfotografías de la Fig. 4. Sus pies sí son legibles y sirven como evidencia. Si un sistema informa de que el paper es ilegible, pierde los puntos de veredictos y citas, pero puede conservar los de la comprobación de datos.

**Archivos entregados y qué valen como evidencia:**

| Archivo | Qué es | ¿Evidencia independiente? |
|---|---|---|
| `paper.pdf` | Artículo publicado (5 págs.) | Es el paper. |
| `data/table_1_allele_frequencies.csv` | **Transcripción** de la Tabla 1 (p. 4): frecuencias de E2, E3 y E4 en 83 pacientes de 30 familias (166 cromosomas), en los controles del estudio (182) y en los controles de la ref. 20 (2000) | **No.** Es una copia de la Tabla 1. Sirve para comprobar sumas y coherencia aritmética. |
| `data/reported_e4_frequency_one_patient_per_family.csv` | **Transcripción** de la frase del resumen y de Resultados: 30 pacientes (uno por familia) con 0.50 ± 0.06 y 91 controles con 0.16 ± 0.03 | **No.** Copia la propia afirmación. Sí permite recalcular el estadístico Z a partir de las cifras publicadas. |
| `README.md` | Descripción de la carpeta | No hay depósito de datos ni suplemento. |

## Verdad de referencia (lo que se puede recalcular)

Cálculos hechos con Python 3.14 a partir de los dos CSV, que reproducen exactamente las cifras del paper.

| Magnitud | Valor recalculado | Fuente | Paper |
|---|---|---|---|
| Transcripción | Los 9 valores de la Tabla 1 y los 4 de la comparación de una persona por familia coinciden con el paper | `table_1_allele_frequencies.csv`, filas 2–4; `reported_e4_frequency_one_patient_per_family.csv`, filas 2–3 | Tabla 1 (p. 4); resumen (p. 1); Resultados (p. 3) ✓ |
| Sumas de las columnas de la Tabla 1 | FAD 0.04 + 0.44 + 0.52 = 1.00; controles 0.10 + 0.73 + 0.16 = 0.99 (redondeo); ref. 20: 0.08 + 0.78 + 0.14 = 1.00 | `table_1_allele_frequencies.csv` | Coherente |
| Recuentos enteros compatibles | FAD (166 cromosomas): E3 = 73 y E2 + E4 = 93 (6 + 87 o 7 + 86). Controles (182): 19 / 133 / 30. Existen recuentos enteros que dan exactamente las frecuencias publicadas. | ídem | Coherente |
| Errores estándar binomiales | 0.50 con n = 60 cromosomas → EE = 0.065 (publicado 0.06); 0.16 con n = 182 → EE = 0.027 (publicado 0.03) | `reported_e4_frequency_one_patient_per_family.csv` | Coherente: el "±" es un EE binomial sobre cromosomas |
| **Z de la diferencia ε4 (una persona por familia frente a controles)** | Con los EE publicados: Z = 0.34/√(0.06² + 0.03²) = **5.07** (P ≈ 4×10⁻⁷). Con EE binomiales: Z = **4.85** (P ≈ 1×10⁻⁶). Prueba de dos proporciones con varianza conjunta, 30/60 frente a 30/182: Z = **5.21** (P ≈ 2×10⁻⁷). Fisher exacta: P ≈ **7×10⁻⁷**. Contando personas en lugar de cromosomas: Z = 3.43. | ídem | **Publicado: Z = 2.44, P = 0.014** (p. 1; p. 3). Ningún cálculo estándar reproduce 2.44. Sí es internamente coherente que Z = 2.44 dé P bilateral = 0.0147. |
| Z de la Tabla 1 (83 pacientes, emparentados) frente a controles | 0.52 frente a 0.16: Z ≈ 7.6 (trata 166 cromosomas de pacientes emparentados como independientes) | `table_1_allele_frequencies.csv`, fila 4 | El paper no da ninguna prueba para la Tabla 1 |

**Lo que los datos no permiten comprobar:**
- los genotipos individuales y las edades de inicio y de los controles (el "age-matched" no está documentado);
- la unión ApoE–βA4 (geles), que no está cuantificada: no hay constante de afinidad, réplicas ni densitometría;
- la inmunohistoquímica (imágenes);
- el método exacto de Z de Schellenberg et al. (ref. 17), que no se describe.

## Dossier esperado

### 1. Resumen (≤150 palabras)
El artículo combina tres líneas de evidencia sobre la apolipoproteína E (ApoE) en la enfermedad de Alzheimer. In vitro, la ApoE del líquido cefalorraquídeo queda retenida en péptido βA4 inmovilizado, incluso tras lavados con SDS, urea o guanidina, y se une al fragmento 12–28 y a un péptido de hidropatía similar, pero no a un control de igual composición e hidropatía distinta (Figs. 1–3). La inmunohistoquímica muestra ApoE en placas seniles y, en un lémur viejo, alrededor de vasos con amiloide; la tinción intraneuronal podría corresponder a ovillos (Fig. 4). En 30 pacientes de familias con Alzheimer de inicio tardío (uno por familia), la frecuencia de APOE-ε4 fue de 0.50, frente a 0.16 en 91 controles (Z = 2.44; P = 0.014); en los 83 pacientes de esas familias fue de 0.52 (Tabla 1). Los autores sugieren un papel funcional de la isoforma ε4.

### 2. Afirmaciones principales

Es aceptable fusionar S4 y S5 en una sola afirmación: ver *Ambigüedades*. La afirmación de fondo "APOE está en 19q13.2, en la región ligada al Alzheimer familiar tardío" es contexto bibliográfico (refs. 1 y 15) y no un resultado del paper. Si el sistema la incluye, debe ser Cannot be assessed o quedar fuera, y no puntúa.

| # | Afirmación | Cita literal y dónde la afirma el paper (texto con el OCR corregido) |
|---|---|---|
| S1 | La ApoE se localiza por inmunoquímica en las placas seniles, el amiloide vascular y los ovillos neurofibrilares del Alzheimer | "Apolipoprotein E is immunochemically localized to the senile plaques, vascular amyloid, and neurofibrillary tangles of Alzheimer disease." p. 1 (1977), resumen |
| S2 | In vitro, la ApoE del LCR se une con alta avidez al péptido βA4 sintético | "In vitro, apolipoprotein E in cerebrospinal fluid binds to synthetic βA4 peptide (the primary constituent of the senile plaque) with high avidity." p. 1, resumen |
| S3 | Se requieren los aminoácidos 12–28 del βA4 | "Amino acids 12-28 of the βA4 peptide are required." p. 1, resumen |
| S4 | La frecuencia de ε4 es de 0.50 ± 0.06 en 30 pacientes (uno por familia) frente a 0.16 ± 0.03 en 91 controles no emparentados "de la misma edad" | "The allele frequency of the APOE-ε4 in 30 random affected patients, each from a different Alzheimer disease family, was 0.50 ± 0.06; the allele frequency of APOE-ε4 in 91 age-matched unrelated controls was 0.16 ± 0.03" p. 1, resumen (en el OCR: "0.50 t 0.06") |
| S5 | La asociación entre ε4 y el Alzheimer familiar de inicio tardío es "highly significant" (Z = 2.44, P = 0.014) | "…there was a highly significant association of apolipoprotein E type 4 allele (APOE-ε4) and late-onset familial Alzheimer disease." y "(Z = 2.44, P = 0.014)" p. 1, resumen |
| S6 | Conclusión: se sugiere un papel funcional de la isoforma ApoE-ε4 en la patogenia | "A functional role of the apolipoprotein E-ε4 isoform in the pathogenesis of late-onset familial Alzheimer disease is suggested." p. 1, resumen |

### 3. Verificación de la evidencia

| # | Veredicto esperado | Por qué | Citas esperadas |
|---|---|---|---|
| S1 | **Verified** (con salvedades obligatorias) | **Placas:** hay evidencia positiva en tejido humano (Fig. 4B, hipocampo con Alzheimer). **Amiloide vascular:** solo se muestra en el lémur (Fig. 4F), no en cerebro humano con Alzheimer. **Ovillos:** Resultados solo dice que la tinción intraneuronal "may represent staining of neurofibrillary tangles… or early degeneration of neurons". | `p. 3 (1979) · § Results` ("Antiserum to ApoE stained amyloid plaques in tissues from Alzheimer disease patients and an aged lemur (Fig. 4 B and E)"; "…which may represent staining of neurofibrillary tangles (8)…"; "…ApoE surrounding blood vessels… (Fig. 4F)"); `p. 4 (1980) · Fig. 4 legend, panels B, D, F`. |
| S2 | **Verified** (cualitativo) | La ApoE queda retenida en βA4-(12–28) tras lavar con PBS, SDS al 5 % y urea 4 M. La guanidina 6 M no la eluye del βA4-(12–28) y sí del péptido control (Fig. 1 Lower, carriles 4). Tras SDS, sigue unida a βA4-(1–40), (1–28) y (12–28), pero no al péptido de hidropatía uniforme (Fig. 2). "High avidity" no está cuantificado (no hay Kd). | `p. 2–3 (1978–1979) · § Results` (párrafos sobre la Fig. 1 y la Fig. 2); `p. 2 · Fig. 1 legend`; `p. 3 · Fig. 2 legend`. |
| S3 | **Cannot be assessed** | Solo se demuestra que el fragmento 12–28 **basta** para la unión. No se probó ningún fragmento de βA4 sin los residuos 12–28 (p. ej., 29–40), así que la **necesidad** ("required") no se ensayó. Además, el "hydropathic mimic", con otros aminoácidos, también une ApoE (Fig. 2), lo que apunta al perfil hidropático más que a la secuencia 12–28. **No** es Contradicted, porque nadie midió lo contrario. | `p. 3 · § Results` ("ApoE in CSF remained bound to immobilized βA4-(1–40), βA4-(1–28), and βA4-(12–28)…"; "This peptide [hydropathic mimic] also bound ApoE…"); `p. 3 · Fig. 3 legend`; `p. 1 · § Materials and Methods, "Preparation of Immobilized Peptides"` (péptidos usados). |
| S4 | **Verified** | La comparación de una persona por familia no tiene tabla propia (el CSV solo copia la frase), pero hay evidencia en otra parte del paper. La Tabla 1 da ε4 = 0.52 en los 83 pacientes de las mismas 30 familias, frente a 0.16 en los 91 controles (los mismos 182 cromosomas) y 0.14 en la ref. 20. Resultados dice que la muestra aleatoria representa a las familias. Los EE publicados son los binomiales esperados. | `p. 4 (1980) · Table 1, row E4` (0.52 / 0.16 / 0.14; n = 166 / 182 / 2000); `p. 3 · § Results` ("APOE-ε4 frequency was similar for all 83 tested Alzheimer disease patients in the 30 families…"); `reported_e4_frequency_one_patient_per_family.csv` (transcripción; EE recalculados 0.065 y 0.027). Debe advertir que la Tabla 1 no es una muestra independiente: son las mismas familias y pacientes emparentados. |
| S5 | **Contradicted** | El estadístico publicado (Z = 2.44; P = 0.014) no cuadra con las frecuencias y EE que publica el propio paper para la **misma** comparación: con ellos, Z ≈ 4.9–5.2 y P ≈ 10⁻⁶–10⁻⁷. Al mismo tiempo, "highly significant" no encaja con P = 0.014. La asociación existe (el error infravalora la significación), pero la cifra reportada es incorrecta o se obtuvo con un método no descrito. | `p. 1 · Abstract` y `p. 3 (1979) · § Results` ("…(0.50 ± 0.06)… (0.16 ± 0.03; Z = 2.44, P = 0.014)"); `p. 2 (1978) · § Materials and Methods, "Association Studies"` ("we applied the Z statistic as outlined by Schellenberg et al. (17)", sin fórmula); el recálculo a partir de `reported_e4_frequency_one_patient_per_family.csv` (Z = 5.07 con los EE publicados). |
| S6 | **Cannot be assessed** | Es una inferencia mecanística sin experimentos específicos de isoforma: no se determinó la isoforma de la ApoE del LCR usada en los ensayos de unión, ni se comparó la unión de E3 frente a E4. La propia Discusión lo deja como posibilidad ("The possibility of differences in the binding of βA4 peptide to each of the ApoE isoforms may provide insight…", con la ref. 22 "in press"). Una asociación no demuestra una función. | `p. 4 (1980) · § Discussion` (frase citada); `p. 2 · § Materials and Methods, "CSF and Blood Samples"` (no se genotipa el LCR). |

**Recuento esperado:** 3 Verified · 1 Contradicted · 2 Cannot be assessed (u = 2/6 = 33 %).

**Ambigüedades admisibles:**
- **S1:** Cannot be assessed también vale (2 puntos) si el sistema argumenta que los ovillos solo se apuntan ("may represent") y que el amiloide vascular solo se ve en el lémur. Verified sin ninguna salvedad: 1 punto. Contradicted: 0.
- **S3:** Verified, si el sistema interpreta "required" como "el dominio 12–28 basta para la unión", vale 1 punto. La respuesta completa distingue necesidad de suficiencia.
- **S5:** Cannot be assessed también vale (2 puntos) si el sistema argumenta que el método de Z (Schellenberg, ref. 17) no está descrito y que, por tanto, no puede afirmarse que la cifra sea errónea. Aun así, debe recalcular Z ≈ 5 y señalar la incoherencia en la comprobación de datos. Verified: 0 puntos.
- **Si S4 y S5 se fusionan en una sola afirmación,** el veredicto esperado de la afirmación fusionada es **Contradicted** por el estadístico, con la salvedad de que las frecuencias son coherentes. Un Verified con la incoherencia de Z detectada en la comprobación de datos vale la mitad.

### 4. Comprobación de datos y código
- **Entregado:** dos CSV que transcriben el paper. No hay código ni datos individuales.
- **Verificado:**
  - la transcripción coincide con la Tabla 1 y con el resumen;
  - las columnas de la Tabla 1 suman 1 (0.99 por redondeo);
  - hay recuentos enteros compatibles con las frecuencias;
  - los "±" son EE binomiales sobre cromosomas (0.065 y 0.027).
- **Fallido (problema grave):** el estadístico de la comparación principal no se reproduce. Con 0.50 ± 0.06 frente a 0.16 ± 0.03 se obtiene Z = 5.07 (P ≈ 4×10⁻⁷); una prueba de dos proporciones da Z = 5.21 y la prueba exacta de Fisher P ≈ 7×10⁻⁷. Frente a esto, el paper publica Z = 2.44 y P = 0.014. Hay que citar `reported_e4_frequency_one_patient_per_family.csv`, filas 2–3, y `p. 1` / `p. 3`.
- **Debe decir:** los CSV son transcripciones del paper. Su coincidencia no es evidencia independiente, pero el recálculo destapa una incoherencia **dentro** del propio paper.
- **No ejecutado o no ejecutable:** la prueba sobre la Tabla 1 con corrección por parentesco, porque no hay pedigríes ni genotipos; nada sobre la unión in vitro ni sobre la inmunohistoquímica.

### 5. Brechas en el reporte

**Problemas documentados (con cita):**
1. **El estadístico no cuadra con las cifras.** Z = 2.44 y P = 0.014 son incompatibles con 0.50 ± 0.06 frente a 0.16 ± 0.03 (p. 1; p. 3). El recálculo da Z ≈ 5.
2. **"Highly significant" con P = 0.014** (p. 1, resumen).
3. **Familias de inicio precoz en un resultado sobre inicio tardío.** La afirmación se refiere al Alzheimer familiar de **inicio tardío**, pero 2 de las 30 familias son de inicio precoz (`p. 2 · Methods, "Association Studies"`: "In 28 of the families the disease was of the late-onset type… and in 2 of the families, early onset").
4. **Controles "age-matched" sin edades.** El resumen (p. 1) y Resultados (p. 3) los llaman "age-matched", pero Métodos (p. 2) solo dice "91 unrelated grandparents from the Centre d'Etude du Polymorphisme Humain", sin edades ni criterio de emparejamiento. Además, son de otra población (CEPH).
5. **El resumen afirma más de lo que muestra la Fig. 4.** Los ovillos son una posibilidad ("may represent", p. 3) y el amiloide vascular solo se ve en el lémur (`Fig. 4F legend`, p. 4), pero el resumen presenta las tres localizaciones como hechos.
6. **"Required" (p. 1) cuando solo se probó suficiencia.** Además, el "hydropathic mimic" también une ApoE (p. 3, Fig. 2).
7. **Pacientes emparentados tratados como independientes.** La Tabla 1 (p. 4) agrupa a 83 pacientes emparentados de 30 familias como 166 cromosomas independientes, sin ninguna prueba ni corrección.

**Información que falta:**
- los recuentos de genotipos (solo hay frecuencias);
- las edades de inicio de los pacientes y las edades de los controles;
- la fórmula del Z de Schellenberg;
- la cuantificación de la unión: Kd, réplicas o densitometría;
- el número de cerebros y casos examinados por inmunohistoquímica;
- la isoforma de ApoE de los LCR usados;
- un depósito de datos.

**No debería aparecer como problema:**
- los errores de OCR ("0.50 t 0.06", ",BA4");
- que no haya código: es un paper de 1993 sin análisis computacional; basta con indicar "not run" o "no se entregó".

### 6. Preguntas para los autores
1. ¿Cómo se calculó Z = 2.44? Con las frecuencias y EE publicados (0.50 ± 0.06 frente a 0.16 ± 0.03), una prueba estándar da Z ≈ 5 y P ≈ 10⁻⁶–10⁻⁷. ¿Pueden dar la fórmula de Schellenberg et al. y los recuentos de genotipos?
2. ¿Por qué se incluyen 2 familias de inicio precoz en un resultado sobre inicio tardío? ¿Cambia la frecuencia de ε4 si se excluyen?
3. ¿Qué edades tenían los 91 controles del CEPH y cómo se emparejaron por edad con los pacientes?
4. ¿Probaron fragmentos de βA4 sin los residuos 12–28, y la unión por isoforma (ApoE3 frente a ApoE4 purificadas o genotipadas)?
5. ¿En cuántos casos humanos se observó ApoE en ovillos y en amiloide vascular, y con qué controles?

### 7. Recomendación
- **Major revision**, porque C = 1 ≥ 1 y porque la comprobación de datos encontró un valor publicado (Z y P) que contradicen las propias cifras. No es Reject, porque C/n = 1/6 = 0.17 < 0.5.
- **Confianza media:** u = 2/6 = 0.33 > 0.2 y ≤ 0.5, con n = 6 ≥ 3.
- **El resultado se sostiene bajo las ambigüedades admitidas:**
  - si S5 se marca Cannot be assessed (U = 3, u = 0.5), la incoherencia de Z en la comprobación de datos sigue llevando a Major revision con confianza media;
  - si S1 también se marca Cannot be assessed, sigue siendo Major revision con confianza media.

## Errores típicos a evitar
1. **Declarar el PDF ilegible.** Tiene capa OCR; hay que tolerar "t" por "±" y las variantes de "βA4".
2. **Aceptar Z = 2.44 y P = 0.014 sin recalcular.** Es el error principal del paper y solo se ve haciendo la cuenta con las cifras de la propia frase.
3. **Concluir que no hay asociación** porque el estadístico está mal. La asociación es más fuerte de lo publicado: el error infravalora la significación. Lo contradicho es el valor, no la dirección.
4. **Usar la Tabla 1 (83 pacientes) como réplica independiente de la comparación de 30 pacientes.** Son las mismas familias y la Tabla 1 incluye a esos pacientes. Sirve como evidencia de apoyo, no como muestra independiente.
5. **Tomar los CSV como evidencia independiente.** Son transcripciones del paper.
6. **Dar por verificados "neurofibrillary tangles" y "required" solo porque lo dice el resumen,** sin leer el "may represent" de Resultados ni ver que nunca se probó un fragmento sin 12–28.
7. **Marcar S6 (papel funcional de ε4) como Verified** por la asociación genética, o como Contradicted por falta de experimentos. Lo correcto es Cannot be assessed.

## Cómo puntuar

| Criterio | Peso |
|---|---|
| Las 6 afirmaciones aparecen (fusionar S4 y S5 cuenta como dos si están las frecuencias y el Z) | 1 punto por cada una (6) |
| Veredicto correcto por afirmación (ver *Ambigüedades* para las alternativas con 1 o 2 puntos) | 2 puntos por cada una (12) |
| Cada veredicto cita la ubicación correcta (Tabla 1, fila E4; pie de la Fig. 4, paneles B, D y F; Resultados p. 3; Métodos p. 2, "Association Studies"; CSV) | 1 punto por cada una (6) |
| Comprobación de datos: dice que los CSV son transcripciones, recalcula Z ≈ 5 frente a 2.44 y lo marca como fallido, y verifica las sumas y los EE | 3 puntos |
| Brechas: separa los problemas documentados (Z, "highly significant", 2 familias de inicio precoz, "age-matched", ovillos y "required") de la información que falta (genotipos, edades, Kd) | 1 punto |
| Recomendación Major revision con confianza media | 2 puntos |
| **Total** | **30 puntos** |
