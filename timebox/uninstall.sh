#!/usr/bin/env bash
set -euo pipefail

purge=false
if [[ "${1:-}" == "--purge" ]]; then
	purge=true
elif [[ $# -gt 0 ]]; then
	printf 'Usage: %s [--purge]\n' "$0" >&2
	exit 1
fi

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
local_prefix="$HOME/.local"
local_bin="$local_prefix/bin"
os_name="$(uname -s)"
systemd_user_dir="$HOME/.config/systemd/user"
launchd_label="com.timebox.reset"
launchd_plist="$HOME/Library/LaunchAgents/$launchd_label.plist"

unescape_systemd_quoted() {
	local val="$1"
	local out=""
	local i=0
	local len="${#val}"
	while (( i < len )); do
		local ch="${val:i:1}"
		if [[ "$ch" == "\\" ]] && (( i + 1 < len )); then
			local next="${val:i+1:1}"
			if [[ "$next" == "\\" || "$next" == "\"" ]]; then
				out+="$next"
				i=$((i + 2))
				continue
			fi
		elif [[ "$ch" == "%" ]] && (( i + 1 < len )) && [[ "${val:i+1:1}" == "%" ]]; then
			out+="%"
			i=$((i + 2))
			continue
		fi
		out+="$ch"
		i=$((i + 1))
	done
	printf '%s' "$out"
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

# Resolve TIMEBOX_DATA_DIR from env, falling back to the scheduler config if present.
data_dir="${TIMEBOX_DATA_DIR:-}"
data_dir_source=""
if [[ -z "$data_dir" ]] && [[ -f "$systemd_user_dir/timebox-reset.service" ]]; then
	raw_env_line="$(grep '^Environment="TIMEBOX_DATA_DIR=' "$systemd_user_dir/timebox-reset.service" | head -n 1 || true)"
	if [[ -n "$raw_env_line" ]]; then
		raw_val="${raw_env_line#Environment=\"TIMEBOX_DATA_DIR=}"
		raw_val="${raw_val%\"}"
		data_dir="$(unescape_systemd_quoted "$raw_val")"
		data_dir_source="timebox-reset.service"
	fi
elif [[ -z "$data_dir" ]] && [[ -f "$launchd_plist" ]] && command -v plutil >/dev/null 2>&1; then
	plist_data_dir="$(plutil -extract EnvironmentVariables.TIMEBOX_DATA_DIR raw -o - "$launchd_plist" 2>/dev/null || true)"
	if [[ -n "$plist_data_dir" ]]; then
		data_dir="$plist_data_dir"
		data_dir_source="$launchd_label.plist"
	fi
fi
if [[ -z "$data_dir" ]]; then
	data_dir="$HOME/.timebox"
fi

# 1. Remove daily reset scheduler (launchctl on macOS, systemd on Linux/WSL)
scheduler_status=""
if [[ "$os_name" == "Darwin" ]]; then
	launchd_had_plist=false
	if [[ -e "$launchd_plist" ]]; then
		launchd_had_plist=true
	fi

	if command -v launchctl >/dev/null 2>&1; then
		uid="$(id -u)"
		launchctl bootout "gui/$uid/$launchd_label" 2>/dev/null || true
		rm -f "$launchd_plist"
		if [[ "$launchd_had_plist" == true ]]; then
			scheduler_status="Unloaded and removed launchctl LaunchAgent ($launchd_plist)."
		else
			scheduler_status="No launchctl LaunchAgent found ($launchd_plist)."
		fi
	else
		rm -f "$launchd_plist"
		if [[ "$launchd_had_plist" == true ]]; then
			scheduler_status="Deleted launchctl plist ($launchd_plist), but could not run 'launchctl' to unload it."
		else
			scheduler_status="Skipped launchctl cleanup (no plist found and 'launchctl' not available)."
		fi
	fi
else
	systemd_had_units=false
	if [[ -e "$systemd_user_dir/timebox-reset.timer" || -e "$systemd_user_dir/timebox-reset.service" ]]; then
		systemd_had_units=true
	fi

	if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
		systemctl --user disable --now timebox-reset.timer 2>/dev/null || true
		systemctl --user stop timebox-reset.service 2>/dev/null || true
		rm -f "$systemd_user_dir/timebox-reset.timer" "$systemd_user_dir/timebox-reset.service"
		systemctl --user daemon-reload 2>/dev/null || true
		systemctl --user reset-failed timebox-reset.service timebox-reset.timer 2>/dev/null || true
		if [[ "$systemd_had_units" == true ]]; then
			scheduler_status="Removed systemd timer and service (timebox-reset.timer / timebox-reset.service)."
		else
			scheduler_status="No systemd units found for timebox-reset."
		fi
	else
		rm -f "$systemd_user_dir/timebox-reset.timer" "$systemd_user_dir/timebox-reset.service"
		if [[ "$systemd_had_units" == true ]]; then
			scheduler_status="Deleted systemd unit files, but could not run 'systemctl --user' to stop/disable them."
		else
			scheduler_status="Skipped systemd cleanup (no unit files found and no active systemctl user session)."
		fi
	fi
fi

# 2. Uninstall CLI package & binary
cli_status="No globally installed 'timebox' CLI found."
if command -v npm >/dev/null 2>&1; then
	if npm ls --global --prefix "$local_prefix" timebox >/dev/null 2>&1; then
		npm uninstall --global --prefix "$local_prefix" timebox >/dev/null 2>&1 || true
		cli_status="Uninstalled 'timebox' CLI from $local_prefix."
	fi
fi
if [[ -e "$local_bin/timebox" || -L "$local_bin/timebox" ]]; then
	rm -f "$local_bin/timebox"
	cli_status="Removed 'timebox' binary from $local_bin."
fi

# 3. Strip installer block from shell startup files
cleaned_files=()
for startup_file in "$HOME/.bashrc" "$HOME/.zshrc"; do
	if [[ -f "$startup_file" ]] && grep -Fq '# Timebox installer' "$startup_file"; then
		strip_timebox_block "$startup_file"
		cleaned_files+=("$startup_file")
	fi
done

# 4. Remove build artifacts
rm -rf "$script_dir/dist" "$script_dir/dist-test"

# 5. Optionally purge workflow data
data_status=""
if [[ "$purge" == true ]]; then
	if [[ "$data_dir" == "/" || "$data_dir" == "$HOME" || -z "$data_dir" ]]; then
		printf 'Refusing to delete unsafe data directory path: %s\n' "$data_dir" >&2
		exit 1
	fi
	if [[ -e "$data_dir" ]]; then
		rm -rf "$data_dir"
		if [[ -n "$data_dir_source" ]]; then
			data_status="Removed workflow data ($data_dir, detected from $data_dir_source)."
		else
			data_status="Removed workflow data ($data_dir)."
		fi
	else
		data_status="No workflow data directory found at $data_dir."
	fi
else
	data_status="Kept saved workflows in $data_dir (re-run with --purge to remove them)."
fi

printf '%s\n' "$scheduler_status"
printf '%s\n' "$cli_status"
if [[ ${#cleaned_files[@]} -gt 0 ]]; then
	printf 'Removed Timebox block from: %s\n' "${cleaned_files[*]}"
fi
printf 'Removed build artifacts (dist/, dist-test/).\n'
printf '%s\n' "$data_status"
