# Timebox

Timebox is a terminal app for running timed daily workflows. Each workflow opens a configured set of apps, web URLs, and files, starts a countdown timer, and tracks whether you ran it today. You can control it with slash commands or chat with its built-in local AI agent.

## Installation

### Requirements

- Node.js 24.15.0 or newer (with `npm`)
- Docker (installed and running, used to sandbox the AI agent)
- An active `systemd` user session (used for the daily midnight status reset)
- Bash or Zsh as your login shell
- `llama.cpp` installed (default: `$HOME/llama.cpp/build/bin`) or a remote `llama serve` / OpenAI-compatible endpoint

### Install

```sh
cd timebox
./install.sh
```

`install.sh` checks all requirements first and stops with a list of fixes if anything is missing before making any changes. Once checks pass, it downloads the Gemma 4 E2B model (for local setups), builds and installs the `timebox` command and Docker sandbox image, saves your `PATH` and any custom `TIMEBOX_*` settings to `~/.bashrc` or `~/.zshrc`, and enables a daily midnight reset timer.

Open a new terminal (or run `source ~/.bashrc` / `source ~/.zshrc`) and start the app with `timebox`.

To customize the install, pass environment variables when running `install.sh`—any `TIMEBOX_*` variable you set will be saved to your shell startup file for future runs:

```sh
TIMEBOX_LLAMA_DIR=/opt/llama.cpp/bin TIMEBOX_DATA_DIR=~/my-workflows ./install.sh
```

See [Configuration](#configuration) for all available options.

### Uninstall

Run from `timebox/` without flags to remove Timebox while keeping your saved workflows:

```sh
./uninstall.sh
```

This removes the daily reset timer, the sandbox Docker image (and any containers using it), the `timebox` command, the installer block from `~/.bashrc` / `~/.zshrc`, and build artifacts (`dist/`, `dist-test/`). To also delete your saved workflows (`~/.timebox`, or your configured `TIMEBOX_DATA_DIR`), pass `--purge`:

```sh
./uninstall.sh --purge
```

Your `llama.cpp` installation and downloaded models are left untouched either way.

## Configuration

All settings are optional and can be passed to `./install.sh` or set in your shell environment:

| Variable                  | Default                     | Description                                                                                                                                           |
| ------------------------- | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TIMEBOX_DATA_DIR`        | `~/.timebox/workflows`      | Directory where workflow JSON files are stored.                                                                                                       |
| `TIMEBOX_LLAMA_DIR`       | `$HOME/llama.cpp/build/bin` | Directory containing the `llama` binary.                                                                                                              |
| `TIMEBOX_AGENT_IMAGE`     | `timebox-agent:latest`      | Docker image tag used for the sandboxed agent.                                                                                                        |
| `TIMEBOX_LLM_BASE_URL`    | `http://127.0.0.1:9931/v1`  | OpenAI-compatible server URL. Non-localhost URLs skip launching a local `llama serve` process (and skip the local `llama.cpp` check in `install.sh`). |
| `TIMEBOX_LLM_MODEL`       | `gemma-4-e2b`               | Model name sent to the LLM server.                                                                                                                    |
| `TIMEBOX_LLM_API_KEY`     | `not-needed`                | Optional API key for the LLM server (stored in plaintext in your shell startup file if passed to `install.sh`).                                       |
| `TIMEBOX_LLM_TEMPERATURE` | `0`                         | Sampling temperature for the agent.                                                                                                                   |

For local setups, running `timebox` automatically starts `llama serve` on the configured port (reusing an already-healthy server if one is running) and stops it when you exit. Inside the sandbox container, localhost URLs are automatically rewritten to `host.docker.internal`.

## Using Timebox

Your daily workflow status (`Run today:` / `Not run yet:`) appears when you launch Timebox and whenever a workflow finishes or is stopped (which clears the transcript and input box first).

### Commands

Workflows:

- `/show [name]` — view a specific workflow's details and status, or omit the name to list all workflows grouped by complete vs. incomplete
- `/create` — interactively create a workflow (name, duration in minutes, apps, web URLs, and files; type `/cancel` to abort)
- `/delete <name>` — remove a workflow
- `/run <name>` — mark a workflow complete for today, open its apps/URLs/files, and start its timer

While a workflow is running:

- `/alerts <on|off>` — turn the 5-minute and 1-minute reminders on or off
- `/stop` — stop the current workflow and return to the status view

Other:

- `/quit` — close Timebox (`Ctrl+C` also exits)

### Chatting with the agent

Anything entered without a leading `/` is sent to the local AI agent (shown as `agent ›`, with `AGENT idle` / `thinking` in the status bar). The agent runs inside a hardened, read-only Docker container with no host volume mounts—it cannot access your files or apps directly and instead sends allowlisted tool calls back to Timebox to manage workflows and timers safely.

### Tips

- Workflow names are stored in lowercase with spaces replaced by hyphens (punctuation other than hyphens is rejected).
- When entering lists during `/create`, separate items with spaces and double-quote file paths that contain spaces:
  ```text
  /tmp/notes.txt "/Users/me/My Files/outline.md"
  ```
- Scroll the transcript with the arrow keys, `Page Up`/`Page Down`, `Home`/`End`, or your mouse wheel.
- Starting a workflow marks `is_run` as `true` for the day (even if stopped early). It resets to `false` automatically at midnight.
- **WSL users:** Timebox launches apps, URLs, and files through Windows (`powershell.exe` `Start-Process`) and converts Linux paths with `wslpath -w`. Use Windows executable names on `PATH` or `App Paths` (e.g., `notepad`, `calc`, `msedge`), full Windows paths, or protocol URIs rather than Start Menu display names.

## Workflow format

Workflows are stored as JSON files at `~/.timebox/workflows/<name>.json` (or `$TIMEBOX_DATA_DIR/<name>.json`). You can edit them directly:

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

## Development

```sh
cd timebox
npm install
npm run build
npm test
npm run eval
npm start
```

- `npm run eval` runs the agent evaluation suite against `llama serve` using an isolated temporary workflow directory.
- To rebuild just the agent sandbox image: `docker build -f Dockerfile.agent -t timebox-agent:latest .`
- Project layout:
  - `src/core` — workflow model, JSON store, runner, daily reset script (`reset-status.ts`), and tests
  - `src/agent` — LangChain JS ReAct agent, allowlisted tools, Docker sandbox client/worker, and `llama serve` lifecycle manager
  - `src/tui` — Ink terminal UI and command/formatting helpers
