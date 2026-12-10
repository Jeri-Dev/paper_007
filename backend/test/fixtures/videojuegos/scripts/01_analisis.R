# Análisis reproducible del miniestudio de videojuegos.
# Ejecutar desde la carpeta raíz: Rscript scripts/01_analisis.R

paquetes <- c("readr", "dplyr", "ggplot2", "broom")
faltan <- paquetes[!vapply(paquetes, requireNamespace, logical(1), quietly = TRUE)]
if (length(faltan) > 0) {
  stop("Instale primero los paquetes: ", paste(faltan, collapse = ", "))
}
library(readr)
library(dplyr)
library(ggplot2)

dir.create("results", showWarnings = FALSE)
datos <- read_csv("data/videojuegos_encuesta_sintetica.csv", show_col_types = FALSE)

# Comprobaciones básicas
stopifnot(nrow(datos) > 0)
stopifnot(all(datos$satisfied %in% c(0, 1)))
stopifnot(all(datos$hours_per_week >= 0))

# Resumen descriptivo por género
resumen_genero <- datos %>%
  group_by(favorite_genre) %>%
  summarise(
    n = n(),
    satisfaction_rate = mean(satisfied),
    mean_rating = mean(game_rating_1_10),
    mean_hours = mean(hours_per_week),
    .groups = "drop"
  )
write_csv(resumen_genero, "results/resumen_por_genero.csv")

# Modelo logístico: satisfacción binaria
modelo <- glm(
  satisfied ~ hours_per_week + multiplayer + age + favorite_genre,
  data = datos,
  family = binomial()
)
tabla_modelo <- broom::tidy(modelo, conf.int = TRUE, exponentiate = TRUE)
write_csv(tabla_modelo, "results/modelo_logistico.csv")

# Gráfico 1: satisfacción por nivel de horas semanales
datos_plot <- datos %>%
  mutate(hours_group = cut(
    hours_per_week,
    breaks = c(-Inf, 5, 10, 20, Inf),
    labels = c("0-5", "5-10", "10-20", "20+"),
    right = FALSE
  )) %>%
  group_by(hours_group) %>%
  summarise(satisfaction_rate = mean(satisfied), n = n(), .groups = "drop")

p1 <- ggplot(datos_plot, aes(hours_group, satisfaction_rate)) +
  geom_col(fill = "#4778A8") +
  geom_text(aes(label = paste0(round(satisfaction_rate * 100), "%")),
            vjust = -0.4, size = 3.5) +
  scale_y_continuous(limits = c(0, 1), labels = scales::percent) +
  labs(title = "Satisfacción por horas de juego semanales",
       x = "Horas por semana", y = "Proporción satisfecha") +
  theme_minimal()
ggsave("results/satisfaccion_por_horas.png", p1, width = 7, height = 4, dpi = 150)

# Gráfico 2: satisfacción por género favorito
p2 <- ggplot(resumen_genero, aes(
  reorder(favorite_genre, satisfaction_rate), satisfaction_rate
)) +
  geom_col(fill = "#4C956C") +
  coord_flip() +
  scale_y_continuous(limits = c(0, 1), labels = scales::percent) +
  labs(title = "Satisfacción por género favorito",
       x = "Género", y = "Proporción satisfecha") +
  theme_minimal()
ggsave("results/satisfaccion_por_genero.png", p2, width = 7, height = 4, dpi = 150)

cat("N =", nrow(datos), "\n")
cat("Satisfacción media =", round(mean(datos$satisfied), 3), "\n")
cat("Horas semanales medias =", round(mean(datos$hours_per_week), 2), "\n")
cat("Análisis terminado. Consulte la carpeta results/.\n")
