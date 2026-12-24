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

case "$shell_name" in
	bash)
		startup_file="$HOME/.bashrc"
		;;
	zsh)
		startup_file="$HOME/.zshrc"
		;;
	*)
		printf 'Unsupported login shell: %s. Use Bash or Zsh, or add the alias manually.\n' "$shell_name" >&2
		exit 1
		;;
esac

printf 'Installing Timebox from %s...\n' "$script_dir"
cd "$script_dir"
npm ci
npm run build
npm install --global --prefix "$local_prefix" "$script_dir"

mkdir -p "$local_bin"
touch "$startup_file"
if ! grep -Fq '# >>> timebox installer >>>' "$startup_file"; then
	cat >> "$startup_file" <<'EOF'

# >>> timebox installer >>>
export PATH="$HOME/.local/bin:$PATH"
alias timebox='timebox-tui'
# <<< timebox installer <<<
EOF
fi

printf 'Installed Timebox and added the `timebox` TUI alias to %s.\n' "$startup_file"
printf 'Open a new terminal or run: source %s\n' "$startup_file"
