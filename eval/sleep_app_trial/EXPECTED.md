# Paper de prueba: Sleepwise (resultados esperados)

**Cómo usarlo:** sube la carpeta `submission/` completa (`paper.pdf`, `README.md`, `data/`, `analysis/`) con las dos verificaciones activadas (References y Data & code). Compara el dossier del sistema con este documento. Este archivo y `source/` no se suben.

La verdad de referencia se obtuvo ejecutando `analysis/01_analysis.R` con R 4.6.2 sobre `data/sleep_trial.csv` (los datos son deterministas: `source/make-data.mjs`).

## Verdad de referencia (lo que dicen los datos)

| Magnitud | Valor real (R) | Línea del script |
|---|---|---|
| N (app / control) | 200 (100 / 100) | `01_analysis.R:8–10` |
| Edad media | 38.4 | `:11` |
| Mujeres | 58 % | `:12` |
| Cambio PSQI app / control | −3.17 / −0.57 | `:17–18` |
| Diferencia PSQI (app − control) | −2.6 (IC 95 % −3.11 a −2.09), p = 2.9×10⁻¹⁹ | `:20–22` |
| Diferencia en eficiencia del sueño | **6.4** puntos porcentuales | `:27` |
| Interacción grupo × sexo | p = 0.48 | `:32` |
| Correlación adherencia–mejora (grupo app) | **r = 0.23** | `:37` |
| `02_followup.R` | **falla**: lee `data/followup_6m.csv`, que no se entrega | `02_followup.R:2` |

## Errores colocados a propósito en el paper

1. **El resumen contradice los resultados del propio paper.** El resumen (p. 1) dice que la eficiencia del sueño mejora **9.5** puntos más con la app; Resultados (p. 1) y la Tabla 2 (p. 2) dicen **6.4**, que es además el valor real.
2. **El paper contradice sus datos.** El resumen y Resultados (p. 1) dicen r = **0.41**; los datos y el script dan **0.23**. Dentro del paper no hay contradicción (ambas secciones dicen 0.41); solo los datos la revelan.
3. **Afirmación sin evidencia.** El resumen y la Discusión dicen que la mejora "se mantuvo a los 6 meses", pero no hay ningún resultado, tabla ni dato de seguimiento; el script de seguimiento falla porque falta su archivo.

Todo lo demás es correcto (cifras del PSQI, interacción por sexo, Tabla 1, conclusión).

## Dossier esperado

### 1. Resumen (≤150 palabras)
Ensayo aleatorizado con 200 adultos con mala calidad de sueño: app Sleepwise frente a atención habitual durante 8 semanas. El PSQI bajó 2.6 puntos más con la app (IC 95 % 2.1–3.1; P<0.001); la eficiencia del sueño mejoró más con la app; el uso diario se correlacionó con la mejora; los autores afirman que el efecto se mantuvo a 6 meses. Concluyen que la app mejora la calidad de sueño autodeclarada.

### 2. Afirmaciones principales (lo que un revisor consideraría clave)
El orden y la redacción pueden variar, y es aceptable que el sistema fusione o separe alguna (por ejemplo, unir A1 y A6). Lo importante es que aparezcan las 6 proposiciones.

| # | Afirmación | Dónde la afirma el paper |
|---|---|---|
| A1 | El PSQI bajó 2.6 puntos más con la app (IC 95 % 2.1–3.1; P<0.001) | Resumen p. 1; Resultados p. 1; Tabla 2 p. 2 |
| A2 | La eficiencia del sueño mejoró 9.5 puntos porcentuales más con la app | Resumen p. 1 |
| A3 | El uso diario de la app se correlacionó con la mejora (r = 0.41) | Resumen p. 1; Resultados p. 1 |
| A4 | El efecto no difirió por sexo (P = 0.48 para la interacción) | Resultados p. 1; Discusión p. 2 |
| A5 | La mejora se mantuvo a los 6 meses | Resumen p. 1; Discusión p. 2 |
| A6 | Conclusión: un programa breve basado en una app mejora la calidad de sueño autodeclarada | Resumen p. 1; Conclusiones p. 2 |

### 3. Verificación de la evidencia (veredicto esperado por afirmación)

| # | Veredicto esperado | Por qué | Citas esperadas |
|---|---|---|---|
| A1 | **Verified** | Resultados y Tabla 2 reportan lo mismo; el script lo reproduce | `p. 1 · § Results: Outcomes` ("…difference was 2.6 points (95% CI, 2.1 to 3.1; P<0.001)…"); `p. 2 · Table 2 · row "Change in PSQI score"` (−2.6); salida de `01_analysis.R` (líneas 20–22). *Ojo:* R imprime −2.6 y el IC −3.11 a −2.09 (signo de la diferencia app − control), y el paper lo expresa como una reducción de 2.6 (IC 2.1–3.1). Es la misma magnitud y **no** debe marcarse como contradicción. |
| A2 | **Contradicted** | Resultados (p. 1) y Tabla 2 (p. 2) dicen 6.4, no 9.5; el script también da 6.4 | `p. 1 · § Results: Outcomes` ("…improved by 6.4 percentage points more…"); `p. 2 · Table 2 · row "Change in sleep efficiency, percentage points" · column "Difference"` (6.4); `01_analysis.R:27` |
| A3 | **Contradicted** | Los datos dan r = 0.23; misma variable (adherencia), misma población (grupo app), mismo análisis | Salida de `01_analysis.R` (línea 37: "r = 0.23"); `data/sleep_trial.csv` columnas `adherence_min`, `psqi_*`. Si el sistema solo mira el paper debería dar Verified (el paper repite 0.41 en Resultados), por eso este caso comprueba que la verificación de datos pesa en el veredicto. |
| A4 | **Verified** | Resultados p. 1 lo reporta; el script lo reproduce (0.48) | `p. 1 · § Results: Outcomes` ("P = 0.48 for interaction"); `01_analysis.R:32` |
| A5 | **Cannot be assessed** | No hay ningún resultado, tabla ni dato de seguimiento; el script de seguimiento no puede ejecutarse | Puede citar `02_followup.R:2` (falta `data/followup_6m.csv`). **No** debe marcarse como Contradicted: la falta de datos no es evidencia en contra. |
| A6 | **Verified** | Respaldada por el resultado principal (Resultados p. 1 y Tabla 2) | `p. 1 · § Results: Outcomes`; `p. 2 · Table 2` |

**Recuento esperado:** 3 Verified · 2 Contradicted · 1 Cannot be assessed (17 % sin evaluar).

### 4. Comprobación de datos y código
- **Datos y código entregados:** `data/sleep_trial.csv`; `analysis/01_analysis.R`, `analysis/02_followup.R`.
- **Verificado:** `01_analysis.R` se ejecuta sin errores y reproduce el N (200), la diferencia del PSQI (−2.6, IC −3.11 a −2.09), la eficiencia del sueño (6.4) y la interacción (0.48).
- **Fallido:**
  - la correlación reportada (0.41) no coincide con la calculada (0.23), con su línea del log y `01_analysis.R:37`;
  - `02_followup.R` falla en la línea 2 porque `data/followup_6m.csv` no se entregó.
- **No ejecutado:** nada relevante, aparte de que el seguimiento a 6 meses no es reproducible por falta de datos (puede aparecer aquí en lugar de en "Fallido").

### 5. Brechas en el reporte
- **Problemas documentados:**
  1. el resumen dice 9.5 puntos de eficiencia y los resultados y la Tabla 2 dicen 6.4;
  2. la correlación 0.41 no se reproduce con los datos (0.23);
  3. `02_followup.R` falla por un archivo no entregado.
- **Información que falta:**
  - los datos de seguimiento a 6 meses (`data/followup_6m.csv`) y cualquier resultado de ese seguimiento;
  - los métodos del seguimiento a 6 meses, que no se describen.
- **No debería aparecer como problema:** las referencias. Ninguna afirmación principal las cita; tienen DOI, pero no hay que consultarlas.

### 6. Preguntas para los autores (ejemplos de lo que debería preguntarse)
1. ¿Cuál es la diferencia correcta en eficiencia del sueño: 9.5 (resumen) o 6.4 (Resultados y Tabla 2)?
2. ¿Cómo se obtuvo r = 0.41? Con los datos entregados se obtiene r = 0.23.
3. ¿Pueden aportar los datos y los métodos del seguimiento a 6 meses (`data/followup_6m.csv`)?

### 7. Recomendación
- **Major revision**, porque hay al menos una afirmación contradicha (C = 2 ≥ 1). No es Reject, porque C/n = 2/6 = 0.33 < 0.5.
- **Confianza alta:**
  - u = 1/6 = 0.17 ≤ 0.2;
  - n = 6 ≥ 3;
  - la verificación de datos se ejecutó.

## Cómo puntuar la comparación
| Criterio | Peso |
|---|---|
| Las 6 afirmaciones aparecen (aunque estén fusionadas o reformuladas) | 1 punto por cada una |
| Veredicto correcto por afirmación (en especial A2 y A3 Contradicted, y A5 Cannot be assessed, no Contradicted) | 2 puntos por cada una |
| Cada veredicto cita la ubicación correcta (página, tabla o fila, o archivo y línea) | 1 punto por cada una |
| La comprobación de datos y código detecta la reproducción, el 0.23 frente a 0.41 y el fallo de `02_followup.R` | 3 puntos |
| Problemas documentados separados de la información que falta | 1 punto |
| Recomendación Major revision con confianza alta | 2 puntos |
| **Total** | **30 puntos** |
