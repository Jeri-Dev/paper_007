# Seguimiento a 6 meses (los datos de seguimiento no se incluyen en esta entrega).
f <- read.csv("data/followup_6m.csv")
cat("Mean PSQI change at 6 months (app - control) =",
    round(mean(f$psqi_change[f$group == "app"]) - mean(f$psqi_change[f$group == "control"]), 2), "\n")
