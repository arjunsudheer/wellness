#!/bin/sh
set -eu

# Watch source files and recompile into target/classes so Spring Boot DevTools
# automatically restarts the application on changes without tearing down the container.
(
  while inotifywait -r -e modify,create,delete,move /app/src /app/pom.xml >/dev/null 2>&1; do
    echo "[dev-watch] Change detected, recompiling..."
    ./mvnw compile -o -q -DskipTests || ./mvnw compile -q -DskipTests || true
  done
) &

exec ./mvnw spring-boot:run
