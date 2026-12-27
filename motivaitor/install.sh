#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
cd "$script_dir"

env_file="$script_dir/.env"
env_example="$script_dir/.env.example"
hf_home="${HF_HOME:-$HOME/.cache/huggingface}"
model_repo="unsloth/gemma-4-E2B-it-GGUF"
model_dir_name="models--unsloth--gemma-4-E2B-it-GGUF"
model_file="${LLAMA_MODEL_FILE:-gemma-4-E2B-it-UD-Q4_K_XL.gguf}"
gpu_mode="${MOTIVAITOR_GPU:-auto}"
start_after_install=false

for arg in "$@"; do
  case "$arg" in
    --start) start_after_install=true ;;
    -h|--help)
      cat <<'EOF'
Usage: ./install.sh [--start]

Checks prerequisites, detects NVIDIA GPU support for llama.cpp (falling back to CPU),
writes motivaitor/.env with the matching COMPOSE_FILE setting, and builds all Docker images.

Options:
  --start    Start the Docker Compose stack in detached mode after building.
  -h, --help Show this help message.

Environment overrides:
  MOTIVAITOR_GPU=auto|true|false   Control GPU vs. CPU image selection (default: auto).
  HF_HOME                          Path to Hugging Face cache (default: ~/.cache/huggingface).
EOF
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

errors=()

if ! command -v docker >/dev/null 2>&1; then
  errors+=("Docker CLI not found. Install Docker Engine or Docker Desktop and ensure 'docker' is on PATH.")
elif ! docker info >/dev/null 2>&1; then
  errors+=("Docker daemon is not running or not accessible. Start Docker Desktop/Engine and try again.")
fi

if command -v docker >/dev/null 2>&1 && ! docker compose version >/dev/null 2>&1; then
  errors+=("Docker Compose v2 plugin not found. Install the docker-compose-plugin package or update Docker Desktop.")
fi

snapshot_hash="${LLAMA_MODEL_SNAPSHOT:-}"
model_repo_dir="$hf_home/hub/$model_dir_name"
if [ -z "$snapshot_hash" ] && [ -d "$model_repo_dir/snapshots" ]; then
  found_file="$(find "$model_repo_dir/snapshots" -maxdepth 2 -name "$model_file" 2>/dev/null | head -n 1 || true)"
  if [ -n "$found_file" ]; then
    snapshot_hash="$(basename -- "$(dirname -- "$found_file")")"
  fi
fi

if [ -z "$snapshot_hash" ] || [ ! -e "$model_repo_dir/snapshots/$snapshot_hash/$model_file" ]; then
  errors+=("Local Gemma 4 E2B model not found at $model_repo_dir/snapshots/*/$model_file. Download it once with: huggingface-cli download $model_repo $model_file")
fi

if [ ${#errors[@]} -gt 0 ]; then
  echo "motivAItor installation cannot proceed because of missing requirements:" >&2
  for err in "${errors[@]}"; do
    echo "  - $err" >&2
  done
  exit 1
fi

has_nvidia_gpu() {
  if ! command -v nvidia-smi >/dev/null 2>&1 || ! nvidia-smi -L >/dev/null 2>&1; then
    return 1
  fi
  local docker_info
  docker_info="$(docker info --format '{{json .Runtimes}} {{json .CDIDevices}}' 2>/dev/null || true)"
  echo "$docker_info" | grep -qi 'nvidia'
}

use_gpu=false
case "$gpu_mode" in
  true|1|yes) use_gpu=true ;;
  false|0|no) use_gpu=false ;;
  auto)
    if has_nvidia_gpu; then
      use_gpu=true
    fi
    ;;
  *)
    echo "Invalid MOTIVAITOR_GPU='$gpu_mode' (expected auto, true, or false)." >&2
    exit 1
    ;;
esac

if [ "$use_gpu" = true ]; then
  compose_files="compose.yaml:compose.gpu.yaml"
  echo "[motivAItor] Using NVIDIA CUDA image for llama.cpp (compose.gpu.yaml)."
else
  compose_files="compose.yaml"
  echo "[motivAItor] Using CPU image for llama.cpp (compose.yaml)."
fi

if [ ! -f "$env_file" ]; then
  cp "$env_example" "$env_file"
fi

set_env_var() {
  local key="$1"
  local value="$2"
  local tmp_file
  tmp_file="$(mktemp)"
  awk -v k="$key" -v v="$value" '
    BEGIN { found = 0 }
    $0 ~ "^" k "=" {
      print k "=" v
      found = 1
      next
    }
    { print }
    END {
      if (!found) {
        print k "=" v
      }
    }
  ' "$env_file" > "$tmp_file"
  mv "$tmp_file" "$env_file"
}

set_env_var "COMPOSE_FILE" "$compose_files"
set_env_var "HF_HOME" "$hf_home"
set_env_var "LLAMA_MODEL_SNAPSHOT" "$snapshot_hash"
set_env_var "LLAMA_MODEL_FILE" "$model_file"

echo "[motivAItor] Updated $env_file with COMPOSE_FILE=$compose_files"
echo "[motivAItor] Building Docker images..."
docker compose build

echo "[motivAItor] Pulling llama.cpp image..."
docker compose pull llama-cpp db

if [ "$start_after_install" = true ]; then
  echo "[motivAItor] Starting motivAItor..."
  docker compose up -d
  echo "[motivAItor] Running at http://localhost:${WEB_PORT:-3000}"
else
  echo ""
  echo "[motivAItor] Install complete!"
  echo "Start the app anytime from this directory with:"
  echo "  docker compose up"
  echo "Then open http://localhost:${WEB_PORT:-3000}"
fi
