#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
local_prefix="$HOME/.local"
local_bin="$local_prefix/bin"
shell_name="${SHELL##*/}"
agent_image="${TIMEBOX_AGENT_IMAGE:-timebox-agent:latest}"
llama_dir="${TIMEBOX_LLAMA_DIR:-$HOME/llama.cpp/build/bin}"
llama_bin="$llama_dir/llama"
llm_base_url="${TIMEBOX_LLM_BASE_URL:-http://127.0.0.1:9931/v1}"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
	printf 'Timebox install requires Node.js and npm.\n' >&2
	exit 1
fi

if ! command -v docker >/dev/null 2>&1 || ! docker info >/dev/null 2>&1; then
	printf 'Timebox install requires Docker to be installed and running for the sandboxed agent.\n' >&2
	exit 1
fi

if ! command -v systemctl >/dev/null 2>&1 || ! systemctl --user show-environment >/dev/null 2>&1; then
	printf 'Timebox install requires an active systemd user session to schedule the daily status reset.\n' >&2
	exit 1
fi

case "$shell_name" in
	bash)
		startup_file="$HOME/.bashrc"
		;;
	zsh)
		startup_file="$HOME/.zshrc"
		;;
	*)
		printf 'Unsupported login shell: %s. Use Bash or Zsh, or add ~/.local/bin to PATH manually.\n' "$shell_name" >&2
		exit 1
		;;
esac

printf 'Installing Timebox from %s...\n' "$script_dir"
cd "$script_dir"
npm ci
npm run build
npm install --global --prefix "$local_prefix" "$script_dir"

printf 'Building Docker sandbox image %s...\n' "$agent_image"
docker build -f "$script_dir/Dockerfile.agent" -t "$agent_image" "$script_dir"

mkdir -p "$local_bin"
touch "$startup_file"
if grep -Fq '# Timebox installer' "$startup_file"; then
	tmp_file="$(mktemp)"
	awk '
		/^# Timebox installer$/ {in_timebox = 1; next}
		in_timebox && /^export (PATH="\$HOME\/\.local\/bin:\$PATH"|TIMEBOX_[A-Z0-9_]+=)/ {next}
		in_timebox {in_timebox = 0}
		{print}
	' "$startup_file" > "$tmp_file"
	mv "$tmp_file" "$startup_file"
fi

{
	printf '\n# Timebox installer\n'
	printf 'export PATH="$HOME/.local/bin:$PATH"\n'
	for var_name in TIMEBOX_AGENT_IMAGE TIMEBOX_LLAMA_DIR TIMEBOX_LLM_BASE_URL TIMEBOX_LLM_MODEL TIMEBOX_LLM_TEMPERATURE; do
		if [[ -n "${!var_name:-}" ]]; then
			printf 'export %s=%q\n' "$var_name" "${!var_name}"
		fi
	done
} >> "$startup_file"

node_bin="$(command -v node)"
reset_script="$script_dir/dist/core/reset-status.js"
data_dir_env=""
if [[ -n "${TIMEBOX_DATA_DIR:-}" ]]; then
	data_dir_env="Environment=\"TIMEBOX_DATA_DIR=$TIMEBOX_DATA_DIR\""
fi

systemd_user_dir="$HOME/.config/systemd/user"
mkdir -p "$systemd_user_dir"
cat > "$systemd_user_dir/timebox-reset.service" <<EOF
[Unit]
Description=Reset Timebox daily workflow run status

[Service]
Type=oneshot
$data_dir_env
ExecStart="$node_bin" "$reset_script"
EOF
cat > "$systemd_user_dir/timebox-reset.timer" <<'EOF'
[Unit]
Description=Run Timebox daily status reset at midnight

[Timer]
OnCalendar=daily
Persistent=true

[Install]
WantedBy=timers.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now timebox-reset.timer

llm_port="$(node -e 'try { const u = new URL(process.argv[1]); process.stdout.write(u.port || "9931"); } catch { process.stdout.write("9931"); }' "$llm_base_url")"
is_local_llm="$(node -e 'try { const h = new URL(process.argv[1]).hostname; process.stdout.write(["127.0.0.1","localhost","::1","[::1]"].includes(h) ? "true" : "false"); } catch { process.stdout.write("false"); }' "$llm_base_url")"
llama_hf_repo="unsloth/gemma-4-E2B-it-GGUF:Q4_K_XL"

if [[ "$is_local_llm" == true ]]; then
	if [[ -x "$llama_bin" ]]; then
		printf 'Downloading and verifying Gemma 4 E2B model (%s) via llama serve...\n' "$llama_hf_repo"
		prefetch_port="$(node -e 'const net = require("node:net"); const s = net.createServer(); s.listen(0, "127.0.0.1", () => { process.stdout.write(String(s.address().port)); s.close(); });')"
		prefetch_pid=""
		cleanup_prefetch() {
			if [[ -n "$prefetch_pid" ]] && kill -0 "$prefetch_pid" 2>/dev/null; then
				kill "$prefetch_pid" 2>/dev/null || true
				wait "$prefetch_pid" 2>/dev/null || true
			fi
		}
		trap cleanup_prefetch EXIT INT TERM

		"$llama_bin" serve -hf "$llama_hf_repo" --jinja --host 127.0.0.1 --port "$prefetch_port" &
		prefetch_pid=$!

		prefetch_ready=false
		for _ in $(seq 1 600); do
			if ! kill -0 "$prefetch_pid" 2>/dev/null; then
				wait "$prefetch_pid" || true
				printf 'Failed to download or load Gemma 4 E2B via %s.\n' "$llama_bin" >&2
				exit 1
			fi
			if node -e 'fetch(process.argv[1], {signal: AbortSignal.timeout(1000)}).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))' "http://127.0.0.1:$prefetch_port/health"; then
				prefetch_ready=true
				break
			fi
			sleep 1
		done

		cleanup_prefetch
		prefetch_pid=""
		trap - EXIT INT TERM

		if [[ "$prefetch_ready" != true ]]; then
			printf 'Timed out downloading or loading Gemma 4 E2B via %s.\n' "$llama_bin" >&2
			exit 1
		fi
		printf 'Gemma 4 E2B model is downloaded and cached.\n'
	else
		printf 'Warning: `llama` binary not found at %s.\n' "$llama_bin" >&2
		printf 'Set TIMEBOX_LLAMA_DIR to your llama.cpp bin directory or TIMEBOX_LLM_BASE_URL to a running server.\n' >&2
	fi
fi

printf 'Installed `timebox` and updated PATH in %s.\n' "$startup_file"
printf 'Built sandboxed agent Docker image `%s`.\n' "$agent_image"
printf 'Enabled systemd user timer `timebox-reset.timer` to reset workflow status daily at midnight.\n'
if [[ "$is_local_llm" == true && -x "$llama_bin" ]]; then
	printf 'Running `timebox` will automatically start `%s serve` on port %s with Gemma 4 E2B (and stop it on exit).\n' "$llama_bin" "$llm_port"
fi
printf 'Open a new terminal or run: source %s\n' "$startup_file"
