# Timebox

Timebox is a terminal app for running timed daily workflows. Each workflow opens a configured set of apps, web URLs, and files, starts a countdown timer, and tracks whether you ran it today. Control it directly with slash commands.

## Installation

### Requirements

- Node.js 24.15.0 or newer (with `npm`)
- An active `systemd` user session on Linux/WSL, or `launchctl` on macOS (used for the daily midnight status reset)
- Bash or Zsh as your login shell

### Install

```sh
cd timebox
./install.sh
```

`install.sh` checks all requirements first and stops with a list of fixes if anything is missing before making any changes. Once checks pass, it builds and installs the `timebox` command, saves your `PATH` and any custom `TIMEBOX_DATA_DIR` or `TIMEBOX_LOG_DIR` settings to `~/.bashrc` or `~/.zshrc`, and enables a daily midnight reset timer.

Open a new terminal (or run `source ~/.bashrc` / `source ~/.zshrc`) and start the app with `timebox`.

To customize the install, pass environment variables when running `install.sh`—any `TIMEBOX_DATA_DIR` or `TIMEBOX_LOG_DIR` value you set will be saved to your shell startup file for future runs:

```sh
TIMEBOX_DATA_DIR=~/my-workflows ./install.sh
```

See [Configuration](#configuration) for all available options.

### Uninstall

Run from `timebox/` without flags to remove Timebox while keeping your saved workflows:

```sh
./uninstall.sh
```

This removes the daily reset timer, the `timebox` command, the installer block from `~/.bashrc` / `~/.zshrc`, and build artifacts (`dist/`, `dist-test/`). To also delete your saved workflows (`~/.timebox`, or your configured `TIMEBOX_DATA_DIR`), pass `--purge`:

```sh
./uninstall.sh --purge
```

## Configuration

All settings are optional and can be passed to `./install.sh` or set in your shell environment:

| Variable           | Default                | Description                                             |
| ------------------ | ---------------------- | ------------------------------------------------------- |
| `TIMEBOX_DATA_DIR` | `~/.timebox/workflows` | Directory where workflow JSON files are stored.         |
| `TIMEBOX_LOG_DIR`  | `~/.timebox/logs`      | Directory where `info.log` and `error.log` are written. |

## Using Timebox

After installing, launch the app from any terminal with:

```sh
timebox
```

### Getting started

- Run `/help` for the complete command reference.
- Create your first workflow with `/create`.
- Scroll the transcript with the arrow keys, `Page Up`/`Page Down`, `Home`/`End`, or your mouse wheel.
- Run `/quit` to exit.

All commands start with `/` and are handled directly and deterministically by Timebox.

## Development

- `npm run build` compiles TypeScript into `dist/`.
- `npm test` builds and runs the unit tests across `src/core` and `src/tui`.
- `npm run lint` checks formatting and lint rules with `xo`.
- `npm start` runs the compiled TUI directly (`node dist/tui/cli.js`).

Project layout:

- `src/core` — workflow model, JSON store, platform launchers (`platform.ts`), runner, daily reset script (`reset-status.ts`), and tests
- `src/tui` — Ink terminal UI, slash-command dispatcher, formatters, and component-scoped tests

## How Timebox Works

### Workflow format

Workflows are stored as plain JSON files at `~/.timebox/workflows/<name>.json` (or `$TIMEBOX_DATA_DIR/<name>.json`). Keeping each workflow as its own human-readable file avoids a database dependency and lets you edit existing workflows directly in any editor—there is intentionally no in-app edit command:

```json
{
	"schema_version": 1,
	"name": "homework",
	"duration_minutes": 30,
	"apps": ["Calculator"],
	"web_urls": ["https://example.com"],
	"files": ["/Users/me/My Files/outline.md"],
	"is_run": false
}
```

- **Naming:** workflow names are normalized to lowercase with spaces replaced by single hyphens (punctuation other than hyphens is rejected), keeping filenames portable and predictable.
- **Lists in `/create`:** items are space-separated; wrap paths containing spaces in double quotes:

  ```text
  /tmp/notes.txt "/Users/me/My Files/outline.md"
  ```

- **Schema validation:** reads and writes validate `schema_version: 1`, allowed keys, positive integer durations, and matching filenames. Updates are written atomically via a temporary sibling file and rename.

### Completion tracking & daily reset

Starting a workflow sets `is_run` to `true` immediately (even if you stop the timer early) so starting the session counts as running it for the day. On Linux/WSL, a `systemd` user timer (`timebox-reset.timer`) invokes `dist/core/reset-status.js` daily at midnight to reset `is_run` back to `false` across all workflows. On macOS, a `launchctl` LaunchAgent (`~/Library/LaunchAgents/com.timebox.reset.plist`) runs the same reset script daily at `00:00`.

### App launching & WSL support

Workflow actions launch detached via OS-native commands (`open` on macOS, `xdg-open` on Linux) before the countdown timer starts. Inside WSL, Timebox launches apps, URLs, and files through Windows (`powershell.exe` `Start-Process`) and converts Linux paths with `wslpath -w`. Because of that, WSL users should specify Windows executable names on `PATH` or `App Paths` (e.g., `notepad`, `calc`, `msedge`), full Windows paths, or protocol URIs rather than Start Menu display names.

### Logging

Timebox writes structured backend JSON-lines logs via `tslog` into two separate files under `~/.timebox/logs/` (or `$TIMEBOX_LOG_DIR` if set):

- `info.log` — informational lifecycle and operational events from the backend store, runner, and daily reset script
- `error.log` — backend errors and failures

### Terminal UI behavior

The TUI runs in the terminal's alternate screen buffer and enables xterm alternate scroll mode so mouse-wheel events translate to arrow-key scrolling. Status updates append to the transcript instead of wiping prior messages or interrupting an in-progress draft or `/create` prompt. Timer updates are polled every second but only trigger re-renders when the visible whole-minute count or state flag changes.
