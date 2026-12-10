# Genera datos sintéticos para el miniestudio.
set.seed(2026)
n <- 240
generos <- c("Acción", "Aventura", "Deportes", "Estrategia", "Simulación")
plataformas <- c("PC", "Consola", "Móvil")

genero <- sample(generos, n, replace = TRUE, prob = c(.28, .22, .18, .17, .15))
plataforma <- sample(plataformas, n, replace = TRUE, prob = c(.42, .38, .20))
edad <- sample(16:45, n, replace = TRUE)
horas <- round(pmin(rgamma(n, shape = 2.2, scale = 5), 35), 1)
multijugador <- rbinom(n, 1, .48)
gasto <- round(pmax(0, pmin(rnorm(n, 24, 17), 100)), 2)

efecto_genero <- c("Acción"=.15, "Aventura"=.25, "Deportes"=.05,
                   "Estrategia"=.10, "Simulación"=.18)[genero]
logit <- -.45 + .055 * horas + .38 * multijugador + efecto_genero -
  .012 * pmax(edad - 30, 0) + rnorm(n, 0, .25)
prob <- 1 / (1 + exp(-logit))
satisfecho <- rbinom(n, 1, prob)
valoracion <- pmax(1, pmin(10, round(5 + 2 * (prob - .5) + rnorm(n, 0, 1.15))))

datos <- data.frame(
  participant_id = sprintf("P%03d", 1:n),
  age = edad,
  platform = plataforma,
  favorite_genre = genero,
  hours_per_week = horas,
  multiplayer = multijugador,
  monthly_spend_usd = gasto,
  satisfied = satisfecho,
  game_rating_1_10 = as.integer(valoracion)
)

dir.create("data", showWarnings = FALSE)
write.csv(datos, "data/videojuegos_encuesta_sintetica.csv",
          row.names = FALSE, fileEncoding = "UTF-8")
message("Datos guardados en data/videojuegos_encuesta_sintetica.csv")
