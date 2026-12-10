# Biochar Amendment Increases First-Season Maize Yield: A Multi-Site Randomized Block Field Trial

## Abstract

Background: Biochar is proposed as a soil amendment that improves water retention and crop yield, but field evidence from replicated multi-site trials remains limited.

Methods: We conducted a randomized complete block trial at three sites with contrasting soils (loam, silt loam and loamy sand). At each site, 16 blocks each contained one control plot and one plot amended once with 10 t/ha of pine-wood biochar before planting maize in 2023 (48 blocks, 96 plots). The primary outcome was grain yield; secondary outcomes were available water capacity and soil organic carbon at harvest.

Results: Biochar increased maize grain yield by 0.54 t/ha (95% CI, 0.42 to 0.65; P<0.001), an 8.6% increase over control plots (6.24 t/ha). Available water capacity increased by 2.0 percentage points (95% CI, 1.7 to 2.3), and soil organic carbon by 0.26 percentage points (95% CI, 0.23 to 0.28). The yield response did not differ significantly among the three sites (P = 0.12 for the site-by-treatment interaction). Biochar plots out-yielded their paired control plots in 42 of 48 blocks.

Conclusions: A single application of biochar increased first-season maize yield at three sites with contrasting soils.

## Methods

### Sites and Design

The trial was carried out in 2023 at three research farms: Ames (loam), Lincoln (silt loam) and Tifton (loamy sand). Each site had 16 blocks of two adjacent 6 m by 9 m plots. Within each block, one plot was assigned to biochar and the other to control by computer-generated random allocation. All plots received the same fertilizer, hybrid, sowing density and management.

### Biochar Application

Pine-wood biochar produced by slow pyrolysis at 550 degrees C was applied once at 10 t/ha (dry weight) and incorporated to 15 cm two weeks before sowing. Control plots were tilled in the same way without biochar.

### Measurements

Grain yield was measured on the two central rows of each plot and adjusted to 15.5% moisture. Harvest staff were unaware of treatment allocation. At harvest, soil cores (0 to 30 cm) were taken from each plot. Available water capacity was the difference between volumetric water content at -33 kPa and -1500 kPa measured with a pressure plate, and soil organic carbon was measured by dry combustion.

### Statistical Analysis

Because each block contains one plot of each treatment, effects were estimated from the within-block differences (biochar minus control) with paired t-tests, reported with 95% confidence intervals. Whether the yield response differed among sites was tested with a one-way analysis of variance of the within-block yield differences by site, which is equivalent to the site-by-treatment interaction. With 48 blocks, the trial had 90% power to detect a yield difference of 0.3 t/ha, assuming a standard deviation of the within-block differences of 0.6 t/ha (two-sided alpha 0.05). The analysis plan was fixed before harvest. Analyses used R; the plot-level data and the analysis script are provided with this article.

## Results

### Sites

Table 1 describes the control plots at each site. The loamy sand at Tifton had the lowest available water capacity and soil organic carbon.

Table 1: Control plots by site (means of 16 plots)

| Site | Soil texture | AWC, % | SOC, % |
|---|---|---|---|
| Ames | loam | 18.1 | 1.61 |
| Lincoln | silt loam | 19.4 | 1.49 |
| Tifton | loamy sand | 11.6 | 0.73 |

### Outcomes

All 96 plots were harvested and analysed. Mean grain yield was 6.24 t/ha in control plots and 6.78 t/ha in biochar plots; the mean within-block difference was 0.54 t/ha (95% CI, 0.42 to 0.65; P<0.001), a relative increase of 8.6% (Table 2). Biochar plots out-yielded their paired control plot in 42 of the 48 blocks. Available water capacity was 16.4% in control plots and 18.4% in biochar plots (difference, 2.0 percentage points; 95% CI, 1.7 to 2.3; P<0.001). Soil organic carbon was 1.27% and 1.53%, respectively (difference, 0.26 percentage points; 95% CI, 0.23 to 0.28; P<0.001).

Table 2: Outcomes at harvest (48 blocks)

| Outcome | Control | Biochar | Difference (95% CI) |
|---|---|---|---|
| Grain yield, t/ha | 6.24 | 6.78 | 0.54 (0.42 to 0.65) |
| Available water capacity, % | 16.4 | 18.4 | 2.0 (1.7 to 2.3) |
| Soil organic carbon, % | 1.27 | 1.53 | 0.26 (0.23 to 0.28) |

### Yield Response by Site

The yield increase was 0.62 t/ha at Ames, 0.37 t/ha at Lincoln and 0.62 t/ha at Tifton (Table 3). These differences among sites were not statistically significant (P = 0.12 for the site-by-treatment interaction).

Table 3: Grain yield by site, t/ha (16 blocks per site)

| Site | Control | Biochar | Difference |
|---|---|---|---|
| Ames | 7.11 | 7.73 | 0.62 |
| Lincoln | 6.47 | 6.84 | 0.37 |
| Tifton | 5.15 | 5.76 | 0.62 |

Differences are means of the within-block differences, computed from unrounded values.

## Discussion

In this trial, a single application of biochar increased first-season maize yield by 0.54 t/ha across three sites with contrasting soils, and the response did not differ significantly among sites. Biochar also increased available water capacity and soil organic carbon. The higher water retention is consistent with the yield gain, but the trial was not designed to establish the mechanism, and we did not test whether water retention mediates the yield response.

The study has limitations. It covers one growing season, so the persistence of the effect is unknown; it used a single biochar feedstock and rate; and three sites cannot represent all soils and climates. The non-significant interaction does not prove that the response is identical at every site.

## Conclusions

A single application of biochar increased first-season maize yield at three sites with contrasting soils.

## Data Availability

The plot-level data (data/biochar_trial.csv) and the analysis script (analysis/01_analysis.R) are provided with this article.

## References

1. Jeffery S, Verheijen FGA, van der Velde M, Bastos AC. A quantitative review of the effects of biochar application to soils on crop productivity using meta-analysis. Agric Ecosyst Environ 2011;144:175-187. doi:10.1016/j.agee.2011.08.015

2. Lehmann J, Rillig MC, Thies J, Masiello CA, Hockaday WC, Crowley D. Biochar effects on soil biota - a review. Soil Biol Biochem 2011;43:1812-1836. doi:10.1016/j.soilbio.2011.04.022
