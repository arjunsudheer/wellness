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
systemd_user_dir="$HOME/.config/systemd/user"
data_dir="${TIMEBOX_DATA_DIR:-$HOME/.timebox}"
agent_image="${TIMEBOX_AGENT_IMAGE:-timebox-agent:latest}"

if command -v systemctl >/dev/null 2>&1; then
	systemctl --user disable --now timebox-reset.timer 2>/dev/null || true
	systemctl --user stop timebox-reset.service 2>/dev/null || true
fi

rm -f "$systemd_user_dir/timebox-reset.timer" "$systemd_user_dir/timebox-reset.service"

if command -v systemctl >/dev/null 2>&1; then
	systemctl --user daemon-reload 2>/dev/null || true
	systemctl --user reset-failed timebox-reset.service timebox-reset.timer 2>/dev/null || true
fi

if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
	running_containers="$(docker ps -q --filter "ancestor=$agent_image" 2>/dev/null || true)"
	if [[ -n "$running_containers" ]]; then
		# shellcheck disable=SC2086
		docker stop $running_containers >/dev/null 2>&1 || true
	fi
	docker image rm "$agent_image" >/dev/null 2>&1 || true
fi

if command -v npm >/dev/null 2>&1; then
	npm uninstall --global --prefix "$local_prefix" timebox 2>/dev/null || true
fi
rm -f "$local_bin/timebox"

for startup_file in "$HOME/.bashrc" "$HOME/.zshrc"; do
	if [[ -f "$startup_file" ]] && grep -Fq '# Timebox installer' "$startup_file"; then
		tmp_file="$(mktemp)"
		awk '
			/^# Timebox installer$/ {in_timebox = 1; next}
			in_timebox && /^export (PATH="\$HOME\/\.local\/bin:\$PATH"|TIMEBOX_[A-Z0-9_]+=)/ {next}
			in_timebox {in_timebox = 0}
			{print}
		' "$startup_file" > "$tmp_file"
		mv "$tmp_file" "$startup_file"
	fi
done

rm -rf "$script_dir/dist" "$script_dir/dist-test"

if [[ "$purge" == true ]]; then
	rm -rf "$data_dir"
	printf 'Removed Timebox, agent Docker image (%s), systemd timer, build artifacts, and workflow data (%s).\n' "$agent_image" "$data_dir"
else
	printf 'Removed Timebox, agent Docker image (%s), systemd timer, and build artifacts.\n' "$agent_image"
	printf 'Saved workflows were kept in %s (re-run with --purge to remove them).\n' "$data_dir"
fi
printf 'Your llama.cpp installation and downloaded models were left untouched.\n'
