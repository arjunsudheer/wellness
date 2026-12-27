#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$script_dir"

purge=false
for arg in "$@"; do
  case "$arg" in
    --purge) purge=true ;;
    -h|--help)
      cat <<'EOF'
Usage: ./uninstall.sh [--purge]

Stops motivAItor containers and removes locally built Docker images while preserving
your PostgreSQL database volume, Maven caches, and downloaded Hugging Face models.

Options:
  --purge    Also delete Docker named volumes (wiping the database), motivaitor/.env,
             and local build/test artifacts (target/, dist/, coverage/, test-results/).
  -h, --help Show this help message.
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1 && docker compose version >/dev/null 2>&1; then
  if [ "$purge" = true ]; then
    echo "[motivAItor] Stopping containers and removing images and named volumes..."
    docker compose down -v --rmi local --remove-orphans
  else
    echo "[motivAItor] Stopping containers and removing locally built images (keeping data volumes)..."
    docker compose down --rmi local --remove-orphans
  fi
else
  echo "[motivAItor] Docker daemon not reachable — skipping container/image cleanup."
fi

if [ "$purge" = true ]; then
  echo "[motivAItor] Removing motivaitor/.env and local build/test artifacts..."
  rm -f "$script_dir/.env"
  rm -rf \
    "$script_dir/logs" \
    "$script_dir/app/api/target" \
    "$script_dir/app/agent/target" \
    "$script_dir/app/web/dist" \
    "$script_dir/app/web/coverage" \
    "$script_dir/app/web/test-results" \
    "$script_dir/app/web/playwright-report"
  echo "[motivAItor] Purge complete. Your Hugging Face cache and downloaded models were left untouched."
else
  echo "[motivAItor] Uninstall complete. Your PostgreSQL volume and downloaded models were preserved."
  echo "Run './uninstall.sh --purge' to also delete the database volume, .env, and build artifacts."
fi
