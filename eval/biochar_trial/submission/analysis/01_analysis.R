# Biochar field trial: primary and secondary analyses (base R only).
# Each block contains one control and one biochar plot; effects are paired within block.
d <- read.csv("data/biochar_trial.csv", stringsAsFactors = FALSE)
d$site <- factor(d$site, levels = c("Ames", "Lincoln", "Tifton"))

cat("Plots =", nrow(d), "\n")
cat("Blocks =", length(unique(paste(d$site, d$block))), "\n")

pairs <- merge(
  d[d$treatment == "control", c("site", "block", "yield_t_ha", "awc_pct", "soc_pct")],
  d[d$treatment == "biochar", c("site", "block", "yield_t_ha", "awc_pct", "soc_pct")],
  by = c("site", "block"), suffixes = c("_control", "_biochar")
)
pairs$d_yield <- pairs$yield_t_ha_biochar - pairs$yield_t_ha_control
pairs$d_awc <- pairs$awc_pct_biochar - pairs$awc_pct_control
pairs$d_soc <- pairs$soc_pct_biochar - pairs$soc_pct_control

# Primary outcome: grain yield (paired t-test across blocks)
cat("Mean yield control (t/ha) =", round(mean(pairs$yield_t_ha_control), 2), "\n")
cat("Mean yield biochar (t/ha) =", round(mean(pairs$yield_t_ha_biochar), 2), "\n")
ty <- t.test(pairs$yield_t_ha_biochar, pairs$yield_t_ha_control, paired = TRUE)
cat("Yield difference (t/ha) =", round(unname(ty$estimate), 2), "\n")
cat("Yield difference 95% CI =", round(ty$conf.int[1], 2), "to", round(ty$conf.int[2], 2), "\n")
cat("Yield difference p =", signif(ty$p.value, 2), "\n")
cat("Relative yield increase (%) =", round(100 * mean(pairs$d_yield) / mean(pairs$yield_t_ha_control), 1), "\n")

# Secondary outcomes
cat("Mean AWC control (%) =", round(mean(pairs$awc_pct_control), 1), "\n")
cat("Mean AWC biochar (%) =", round(mean(pairs$awc_pct_biochar), 1), "\n")
ta <- t.test(pairs$awc_pct_biochar, pairs$awc_pct_control, paired = TRUE)
cat("AWC difference (pp) =", round(unname(ta$estimate), 1), "\n")
cat("AWC difference 95% CI =", round(ta$conf.int[1], 1), "to", round(ta$conf.int[2], 1), "\n")
cat("AWC difference p =", signif(ta$p.value, 2), "\n")

cat("Mean SOC control (%) =", round(mean(pairs$soc_pct_control), 2), "\n")
cat("Mean SOC biochar (%) =", round(mean(pairs$soc_pct_biochar), 2), "\n")
ts <- t.test(pairs$soc_pct_biochar, pairs$soc_pct_control, paired = TRUE)
cat("SOC difference (pp) =", round(unname(ts$estimate), 2), "\n")
cat("SOC difference 95% CI =", round(ts$conf.int[1], 2), "to", round(ts$conf.int[2], 2), "\n")
cat("SOC difference p =", signif(ts$p.value, 2), "\n")

# Effect by site and site x treatment interaction (one-way ANOVA of the within-block differences)
for (s in levels(pairs$site)) {
  cat("Yield difference", s, "(t/ha) =", round(mean(pairs$d_yield[pairs$site == s]), 2), "\n")
}
fit <- lm(d_yield ~ site, data = pairs)
cat("Site x treatment interaction p =", round(anova(fit)[["Pr(>F)"]][1], 2), "\n")
cat("Blocks with higher yield under biochar =", sum(pairs$d_yield > 0), "of", nrow(pairs), "\n")
