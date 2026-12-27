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
llama_hf_repo="unsloth/gemma-4-E2B-it-GGUF:Q4_K_XL"

check_is_local_llm() {
	local url="$1"
	if command -v node >/dev/null 2>&1; then
		node -e 'try { const h = new URL(process.argv[1]).hostname; process.stdout.write(["127.0.0.1","localhost","::1","[::1]"].includes(h) ? "true" : "false"); } catch { process.stdout.write("false"); }' "$url"
	else
		local stripped="${url#*://}"
		local authority="${stripped%%/*}"
		authority="${authority%%\?*}"
		authority="${authority%%#*}"
		authority="${authority##*@}"
		local host=""
		if [[ "$authority" == \[*\]* ]]; then
			host="${authority%%]*}]"
		else
			host="${authority%%:*}"
		fi
		host="${host,,}"
		case "$host" in
			127.0.0.1|localhost|::1|"[::1]") printf 'true' ;;
			*) printf 'false' ;;
		esac
	fi
}

escape_systemd_quoted() {
	local val="$1"
	val="${val//\\/\\\\}"
	val="${val//\"/\\\"}"
	val="${val//%/%%}"
	printf '%s' "$val"
}

strip_timebox_block() {
	local startup_file="$1"
	local tmp_file
	tmp_file="$(mktemp)"
	awk '
		/^# Timebox installer$/ {
			pending_blank = 0
			in_timebox = 1
			next
		}
		in_timebox && /^export (PATH="\$HOME\/\.local\/bin:\$PATH"|TIMEBOX_[A-Z0-9_]+=)/ {
			next
		}
		in_timebox {
			in_timebox = 0
		}
		/^$/ && !pending_blank {
			pending_blank = 1
			next
		}
		{
			if (pending_blank) {
				print ""
				pending_blank = 0
			}
			print
		}
		END {
			if (pending_blank) {
				print ""
			}
		}
	' "$startup_file" > "$tmp_file"
	mv "$tmp_file" "$startup_file"
}

# Run all preflight checks before making any changes.
preflight_errors=()

# 1. Node.js & npm check (existence + version from package.json engines.node)
if ! command -v node >/dev/null 2>&1; then
	preflight_errors+=("Node.js is not installed. Install Node.js 24.15.0 or newer (see package.json engines.node).")
else
	if ! node_version_err="$(
		node -e '
			const fs = require("node:fs");
			const pkg = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
			const rawRange = String(pkg?.engines?.node ?? ">=24.15.0");
			const match = rawRange.match(/(\d+)\.(\d+)\.(\d+)/);
			const required = match ? match.slice(1).map(Number) : [24, 15, 0];
			const current = process.versions.node.split(".").map(n => Number.parseInt(n, 10) || 0);
			const ok =
				current[0] > required[0]
				|| (current[0] === required[0] && current[1] > required[1])
				|| (current[0] === required[0] && current[1] === required[1] && current[2] >= required[2]);
			if (!ok) {
				process.stdout.write(`Node.js v${process.versions.node} is installed, but Timebox requires ${rawRange}.`);
				process.exit(1);
			}
		' "$script_dir/package.json" 2>&1
	)"; then
		preflight_errors+=("$node_version_err Upgrade Node.js to meet the required version.")
	fi
fi

if ! command -v npm >/dev/null 2>&1; then
	preflight_errors+=("npm is not installed. Install npm (typically bundled with Node.js 24.15.0 or newer).")
fi

# 2. Docker check
if ! command -v docker >/dev/null 2>&1; then
	preflight_errors+=("Docker is not installed. Install Docker and ensure the daemon is running for the sandboxed agent.")
elif ! docker info >/dev/null 2>&1; then
	preflight_errors+=("Docker is installed, but the Docker daemon is not running or not accessible. Start Docker (and verify your user can run 'docker info').")
fi

# 3. llama.cpp check (required when TIMEBOX_LLM_BASE_URL targets localhost)
is_local_llm="$(check_is_local_llm "$llm_base_url")"
if [[ "$is_local_llm" == true ]] && [[ ! -x "$llama_bin" ]]; then
	preflight_errors+=("llama.cpp binary not found or not executable at $llama_bin. Install llama.cpp there, set TIMEBOX_LLAMA_DIR to your llama.cpp bin directory, or set TIMEBOX_LLM_BASE_URL to a running remote server.")
fi

# 4. systemd user session check
if ! command -v systemctl >/dev/null 2>&1 || ! systemctl --user show-environment >/dev/null 2>&1; then
	preflight_errors+=("An active systemd user session is required to schedule the daily status reset. Run this from a systemd user session (where 'systemctl --user show-environment' succeeds).")
fi

# 5. Supported shell check
startup_file=""
case "$shell_name" in
	bash)
		startup_file="$HOME/.bashrc"
		;;
	zsh)
		startup_file="$HOME/.zshrc"
		;;
	*)
		preflight_errors+=("Unsupported login shell: ${shell_name:-unknown}. Use Bash or Zsh (set SHELL accordingly) to run this installer.")
		;;
esac

if [[ ${#preflight_errors[@]} -gt 0 ]]; then
	printf 'Timebox installation aborted. Please fix the following issue(s) and rerun %s:\n' "$0" >&2
	for err in "${preflight_errors[@]}"; do
		printf '  - %s\n' "$err" >&2
	done
	exit 1
fi

llm_port="$(node -e 'try { const u = new URL(process.argv[1]); process.stdout.write(u.port || "9931"); } catch { process.stdout.write("9931"); }' "$llm_base_url")"

# Prefetch and verify Gemma 4 E2B before mutating the system so a download failure leaves no partial install.
if [[ "$is_local_llm" == true ]]; then
	printf 'Downloading and verifying Gemma 4 E2B model (%s) via llama serve...\n' "$llama_hf_repo"
	prefetch_port="$(node -e 'const net = require("node:net"); const s = net.createServer(); s.listen(0, "127.0.0.1", () => { process.stdout.write(String(s.address().port)); s.close(); });')"
	prefetch_pid=""
	cleanup_prefetch() {
		if [[ -n "$prefetch_pid" ]] && kill -0 "$prefetch_pid" 2>/dev/null; then
			kill "$prefetch_pid" 2>/dev/null || true
			for _ in $(seq 1 10); do
				if ! kill -0 "$prefetch_pid" 2>/dev/null; then
					break
				fi
				sleep 0.5
			done
			if kill -0 "$prefetch_pid" 2>/dev/null; then
				kill -9 "$prefetch_pid" 2>/dev/null || true
			fi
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
			printf 'Failed to download or load Gemma 4 E2B via %s. No changes were installed; fix the issue and rerun %s.\n' "$llama_bin" "$0" >&2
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
		printf 'Timed out downloading or loading Gemma 4 E2B via %s. No changes were installed; check your connection and rerun %s.\n' "$llama_bin" "$0" >&2
		exit 1
	fi
	printf 'Gemma 4 E2B model is downloaded and cached.\n'
fi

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
	strip_timebox_block "$startup_file"
fi

{
	if [[ -s "$startup_file" ]]; then
		printf '\n'
	fi
	printf '# Timebox installer\n'
	printf 'export PATH="$HOME/.local/bin:$PATH"\n'
	for var_name in TIMEBOX_DATA_DIR TIMEBOX_LOG_DIR TIMEBOX_AGENT_IMAGE TIMEBOX_LLAMA_DIR TIMEBOX_LLM_BASE_URL TIMEBOX_LLM_MODEL TIMEBOX_LLM_API_KEY TIMEBOX_LLM_TEMPERATURE; do
		if [[ -n "${!var_name:-}" ]]; then
			printf 'export %s=%q\n' "$var_name" "${!var_name}"
		fi
	done
} >> "$startup_file"

node_bin="$(command -v node)"
reset_script="$script_dir/dist/core/reset-status.js"
escaped_node_bin="$(escape_systemd_quoted "$node_bin")"
escaped_reset_script="$(escape_systemd_quoted "$reset_script")"

systemd_user_dir="$HOME/.config/systemd/user"
mkdir -p "$systemd_user_dir"
{
	printf '[Unit]\n'
	printf 'Description=Reset Timebox daily workflow run status\n\n'
	printf '[Service]\n'
	printf 'Type=oneshot\n'
	if [[ -n "${TIMEBOX_DATA_DIR:-}" ]]; then
		printf 'Environment="TIMEBOX_DATA_DIR=%s"\n' "$(escape_systemd_quoted "$TIMEBOX_DATA_DIR")"
	fi
	if [[ -n "${TIMEBOX_LOG_DIR:-}" ]]; then
		printf 'Environment="TIMEBOX_LOG_DIR=%s"\n' "$(escape_systemd_quoted "$TIMEBOX_LOG_DIR")"
	fi
	printf 'ExecStart="%s" "%s"\n' "$escaped_node_bin" "$escaped_reset_script"
} > "$systemd_user_dir/timebox-reset.service"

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

printf 'Installed `timebox` and updated PATH in %s.\n' "$startup_file"
printf 'Built sandboxed agent Docker image `%s`.\n' "$agent_image"
printf 'Enabled systemd user timer `timebox-reset.timer` to reset workflow status daily at midnight.\n'
if [[ "$is_local_llm" == true ]]; then
	printf 'Running `timebox` will automatically start `%s serve` on port %s with Gemma 4 E2B (and stop it on exit).\n' "$llama_bin" "$llm_port"
fi
printf 'Note: Keep %s in place (the installed CLI and systemd reset timer reference it).\n' "$script_dir"
case "$node_bin" in
	*"/.nvm/"*|*"/.fnm/"*|*"/.volta/"*|*"/.asdf/"*|*"/.nodenv/"*)
		printf 'Note: The systemd reset timer points to %s; rerun %s if you upgrade or remove that Node.js version.\n' "$node_bin" "$0"
		;;
esac
printf 'Open a new terminal or run: source %s\n' "$startup_file"
