# Biochar maize trial: data and code

- `paper.pdf`: the article.
- `data/biochar_trial.csv`: plot-level data from the trial (96 plots; one row per plot).
- `analysis/01_analysis.R`: the analysis reported in the article (base R; run from this folder with `Rscript analysis/01_analysis.R`).

## Data dictionary (`data/biochar_trial.csv`)

| Column | Description |
|---|---|
| plot_id | Plot identifier |
| site | Research farm: Ames, Lincoln or Tifton |
| block | Block number within the site (1 to 16); each block has one control and one biochar plot |
| soil_texture | Soil texture class of the site |
| treatment | control or biochar (10 t/ha, applied once before sowing) |
| yield_t_ha | Grain yield, t/ha at 15.5% moisture |
| awc_pct | Available water capacity at harvest, 0 to 30 cm, volumetric % |
| soc_pct | Soil organic carbon at harvest, 0 to 30 cm, % |
