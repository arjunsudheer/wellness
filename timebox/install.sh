#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
local_prefix="$HOME/.local"
local_bin="$local_prefix/bin"
shell_name="${SHELL##*/}"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
	printf 'Timebox install requires Node.js and npm.\n' >&2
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
rm -f "$local_bin/timebox-tui"
npm install --global --prefix "$local_prefix" "$script_dir"

mkdir -p "$local_bin"
touch "$startup_file"
if grep -Fq '# >>> timebox installer >>>' "$startup_file"; then
	tmp_file="$(mktemp)"
	awk '
		/# >>> timebox installer >>>/ {skip = 1; next}
		/# <<< timebox installer <<</ {skip = 0; next}
		!skip {print}
	' "$startup_file" > "$tmp_file"
	mv "$tmp_file" "$startup_file"
fi
cat >> "$startup_file" <<'EOF'

# >>> timebox installer >>>
export PATH="$HOME/.local/bin:$PATH"
# <<< timebox installer <<<
EOF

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

printf 'Installed `timebox` and updated PATH in %s.\n' "$startup_file"
printf 'Enabled systemd user timer `timebox-reset.timer` to reset workflow status daily at midnight.\n'
printf 'Open a new terminal or run: source %s\n' "$startup_file"
