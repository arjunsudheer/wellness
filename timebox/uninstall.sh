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

if command -v systemctl >/dev/null 2>&1; then
	systemctl --user disable --now timebox-reset.timer 2>/dev/null || true
	systemctl --user stop timebox-reset.service 2>/dev/null || true
fi

rm -f "$systemd_user_dir/timebox-reset.timer" "$systemd_user_dir/timebox-reset.service"

if command -v systemctl >/dev/null 2>&1; then
	systemctl --user daemon-reload 2>/dev/null || true
	systemctl --user reset-failed timebox-reset.service timebox-reset.timer 2>/dev/null || true
fi

if command -v npm >/dev/null 2>&1; then
	npm uninstall --global --prefix "$local_prefix" timebox 2>/dev/null || true
fi
rm -f "$local_bin/timebox" "$local_bin/timebox-tui"

for startup_file in "$HOME/.bashrc" "$HOME/.zshrc"; do
	if [[ -f "$startup_file" ]] && grep -Fq '# >>> timebox installer >>>' "$startup_file"; then
		tmp_file="$(mktemp)"
		awk '
			/# >>> timebox installer >>>/ {skip = 1; next}
			/# <<< timebox installer <<</ {skip = 0; next}
			!skip {print}
		' "$startup_file" > "$tmp_file"
		mv "$tmp_file" "$startup_file"
	fi
done

rm -rf "$script_dir/dist" "$script_dir/dist-test"

if [[ "$purge" == true ]]; then
	rm -rf "$data_dir"
	printf 'Removed Timebox, systemd timer, build artifacts, and workflow data (%s).\n' "$data_dir"
else
	printf 'Removed Timebox, systemd timer, and build artifacts.\n'
	printf 'Saved workflows were kept in %s (re-run with --purge to remove them).\n' "$data_dir"
fi
