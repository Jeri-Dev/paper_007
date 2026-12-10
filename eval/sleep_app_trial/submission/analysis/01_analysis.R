# Análisis principal del ensayo Sleepwise (solo R base).
# Ejecutar desde la carpeta raíz: Rscript analysis/01_analysis.R

d <- read.csv("data/sleep_trial.csv")
d$psqi_change <- d$psqi_week8 - d$psqi_baseline
d$se_change <- d$se_week8 - d$se_baseline

cat("N =", nrow(d), "\n")
cat("N app =", sum(d$group == "app"), "\n")
cat("N control =", sum(d$group == "control"), "\n")
cat("Mean age =", round(mean(d$age), 1), "\n")
cat("Female (%) =", round(100 * mean(d$sex == "F"), 1), "\n")

# Resultado principal: cambio en PSQI a las 8 semanas
app <- d$psqi_change[d$group == "app"]
ctl <- d$psqi_change[d$group == "control"]
cat("Mean PSQI change app =", round(mean(app), 2), "\n")
cat("Mean PSQI change control =", round(mean(ctl), 2), "\n")
tt <- t.test(app, ctl)
cat("PSQI difference (app - control) =", round(mean(app) - mean(ctl), 2), "\n")
cat("PSQI difference 95% CI =", round(tt$conf.int[1], 2), "to", round(tt$conf.int[2], 2), "\n")
cat("PSQI difference p =", signif(tt$p.value, 2), "\n")

# Resultado secundario: eficiencia del sueño (puntos porcentuales)
se_app <- d$se_change[d$group == "app"]
se_ctl <- d$se_change[d$group == "control"]
cat("Sleep efficiency change difference (pp) =", round(mean(se_app) - mean(se_ctl), 1), "\n")

# Interacción grupo x sexo
fit <- lm(psqi_change ~ group * sex, data = d)
p_int <- summary(fit)$coefficients["groupcontrol:sexM", "Pr(>|t|)"]
cat("Group x sex interaction p =", round(p_int, 2), "\n")

# Adherencia (solo grupo app)
a <- d[d$group == "app", ]
r <- cor(a$adherence_min, -a$psqi_change)
cat("Correlation adherence vs PSQI improvement (app) r =", round(r, 2), "\n")
