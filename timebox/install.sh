#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
local_prefix="$HOME/.local"
local_bin="$local_prefix/bin"
shell_name="${SHELL##*/}"
os_name="$(uname -s)"
launchd_label="com.timebox.reset"
launchd_plist="$HOME/Library/LaunchAgents/$launchd_label.plist"

escape_systemd_quoted() {
	local val="$1"
	val="${val//\\/\\\\}"
	val="${val//\"/\\\"}"
	val="${val//%/%%}"
	printf '%s' "$val"
}

escape_xml() {
	node -e 'process.stdout.write(process.argv[1].replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll("\"","&quot;").replaceAll("\x27","&apos;"));' "$1"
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

# 2. Daily reset scheduler check (systemd on Linux/WSL, launchctl on macOS)
case "$os_name" in
	Linux)
		if ! command -v systemctl >/dev/null 2>&1 || ! systemctl --user show-environment >/dev/null 2>&1; then
			preflight_errors+=("An active systemd user session is required to schedule the daily status reset. Run this from a systemd user session (where 'systemctl --user show-environment' succeeds).")
		fi
		;;
	Darwin)
		if ! command -v launchctl >/dev/null 2>&1; then
			preflight_errors+=("launchctl is required on macOS to schedule the daily status reset.")
		fi
		;;
	*)
		preflight_errors+=("Unsupported operating system: $os_name. Timebox supports Linux/WSL and macOS.")
		;;
esac

# 3. Supported shell check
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

printf 'Installing Timebox from %s...\n' "$script_dir"
cd "$script_dir"
npm ci
npm run build
npm install --global --prefix "$local_prefix" "$script_dir"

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
	for var_name in TIMEBOX_DATA_DIR TIMEBOX_LOG_DIR; do
		if [[ -n "${!var_name:-}" ]]; then
			printf 'export %s=%q\n' "$var_name" "${!var_name}"
		fi
	done
} >> "$startup_file"

node_bin="$(command -v node)"
reset_script="$script_dir/dist/core/reset-status.js"

if [[ "$os_name" == "Darwin" ]]; then
	escaped_node_bin="$(escape_xml "$node_bin")"
	escaped_reset_script="$(escape_xml "$reset_script")"
	mkdir -p "$HOME/Library/LaunchAgents"
	{
		printf '<?xml version="1.0" encoding="UTF-8"?>\n'
		printf '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n'
		printf '<plist version="1.0">\n'
		printf '<dict>\n'
		printf '\t<key>Label</key>\n'
		printf '\t<string>%s</string>\n' "$launchd_label"
		printf '\t<key>ProgramArguments</key>\n'
		printf '\t<array>\n'
		printf '\t\t<string>%s</string>\n' "$escaped_node_bin"
		printf '\t\t<string>%s</string>\n' "$escaped_reset_script"
		printf '\t</array>\n'
		if [[ -n "${TIMEBOX_DATA_DIR:-}" || -n "${TIMEBOX_LOG_DIR:-}" ]]; then
			printf '\t<key>EnvironmentVariables</key>\n'
			printf '\t<dict>\n'
			if [[ -n "${TIMEBOX_DATA_DIR:-}" ]]; then
				printf '\t\t<key>TIMEBOX_DATA_DIR</key>\n'
				printf '\t\t<string>%s</string>\n' "$(escape_xml "$TIMEBOX_DATA_DIR")"
			fi
			if [[ -n "${TIMEBOX_LOG_DIR:-}" ]]; then
				printf '\t\t<key>TIMEBOX_LOG_DIR</key>\n'
				printf '\t\t<string>%s</string>\n' "$(escape_xml "$TIMEBOX_LOG_DIR")"
			fi
			printf '\t</dict>\n'
		fi
		printf '\t<key>StartCalendarInterval</key>\n'
		printf '\t<dict>\n'
		printf '\t\t<key>Hour</key>\n'
		printf '\t\t<integer>0</integer>\n'
		printf '\t\t<key>Minute</key>\n'
		printf '\t\t<integer>0</integer>\n'
		printf '\t</dict>\n'
		printf '</dict>\n'
		printf '</plist>\n'
	} > "$launchd_plist"

	uid="$(id -u)"
	launchctl bootout "gui/$uid/$launchd_label" 2>/dev/null || true
	launchctl bootstrap "gui/$uid" "$launchd_plist"
	scheduler_summary="Loaded launchctl LaunchAgent \`$launchd_label\` ($launchd_plist) to reset workflow status daily at midnight."
	scheduler_label="launchd reset job"
else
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
	scheduler_summary="Enabled systemd user timer \`timebox-reset.timer\` to reset workflow status daily at midnight."
	scheduler_label="systemd reset timer"
fi

printf 'Installed `timebox` and updated PATH in %s.\n' "$startup_file"
printf '%s\n' "$scheduler_summary"
printf 'Note: Keep %s in place (the installed CLI and %s reference it).\n' "$script_dir" "$scheduler_label"
case "$node_bin" in
	*"/.nvm/"*|*"/.fnm/"*|*"/.volta/"*|*"/.asdf/"*|*"/.nodenv/"*)
		printf 'Note: The %s points to %s; rerun %s if you upgrade or remove that Node.js version.\n' "$scheduler_label" "$node_bin" "$0"
		;;
esac
printf 'Open a new terminal or run: source %s\n' "$startup_file"
