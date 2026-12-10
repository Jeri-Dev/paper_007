# Sleepwise trial — data and code

- `paper.pdf`: the article.
- `data/sleep_trial.csv`: participant-level data (200 participants, synthetic for this evaluation).
- `analysis/01_analysis.R`: main analysis (base R). Run from this folder: `Rscript analysis/01_analysis.R`.
- `analysis/02_followup.R`: 6-month follow-up analysis.

## Data dictionary

| Variable | Description |
|---|---|
| `id` | Participant identifier |
| `group` | `app` (Sleepwise program) or `control` (usual care) |
| `sex` | `F` or `M` |
| `age` | Age in years |
| `psqi_baseline` | PSQI score at baseline |
| `psqi_week8` | PSQI score at week 8 |
| `se_baseline` | Sleep efficiency (%) at baseline |
| `se_week8` | Sleep efficiency (%) at week 8 |
| `adherence_min` | Mean daily app use in minutes (0 in the control group) |
