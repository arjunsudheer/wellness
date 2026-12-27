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
| `TIMEBOX_LOG_DIR`         | `~/.timebox/logs`           | Directory where `info.log`, `error.log`, and `traces.log` are written.                                                                                |
| `TIMEBOX_LLAMA_DIR`       | `$HOME/llama.cpp/build/bin` | Directory containing the `llama` binary.                                                                                                              |
| `TIMEBOX_AGENT_IMAGE`     | `timebox-agent:latest`      | Docker image tag used for the sandboxed agent.                                                                                                        |
| `TIMEBOX_LLM_BASE_URL`    | `http://127.0.0.1:9931/v1`  | OpenAI-compatible server URL. Non-localhost URLs skip launching a local `llama serve` process (and skip the local `llama.cpp` check in `install.sh`). |
| `TIMEBOX_LLM_MODEL`       | `gemma-4-e2b`               | Model name sent to the LLM server.                                                                                                                    |
| `TIMEBOX_LLM_API_KEY`     | `not-needed`                | Optional API key for the LLM server (stored in plaintext in your shell startup file if passed to `install.sh`).                                       |
| `TIMEBOX_LLM_TEMPERATURE` | `0`                         | Sampling temperature for the agent.                                                                                                                   |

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

### Slash commands vs. agent prompts

Everything you enter into the input box takes one of two paths:

- **Slash commands** (start with `/`): handled directly and deterministically by Timebox. Type `/help` inside the app to see the full list of available commands.
- **Agent prompts** (no leading `/`): sent to the local AI agent which understands natural language and can inspect, create, delete, start, stop, or configure workflows and reminders on your behalf.

## Development

- `npm run build` compiles TypeScript into `dist/`.
- `npm test` builds and runs the unit tests across `src/core`, `src/agent`, and `src/tui`.
- `npm run eval` runs the agent evaluation suite against `llama serve` using an isolated temporary workflow directory.
- `npm start` runs the compiled TUI directly (`node dist/tui/cli.js`).
- To rebuild just the agent sandbox image: `docker build -f Dockerfile.agent -t timebox-agent:latest .`

Project layout:

- `src/core` — workflow model, JSON store, runner, timer clock, daily reset script (`reset-status.ts`), and tests
- `src/agent` — LangChain JS ReAct agent, allowlisted tools, Docker sandbox client/worker, and `llama serve` lifecycle manager
- `src/tui` — Ink terminal UI, slash-command dispatcher, formatters, hooks, and component-scoped tests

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

Starting a workflow sets `is_run` to `true` immediately (even if you stop the timer early) so starting the session counts as running it for the day. A `systemd` user timer (`timebox-reset.timer`) invokes `dist/core/reset-status.js` daily at midnight to reset `is_run` back to `false` across all workflows.

### Sandboxed AI agent

The LangChain ReAct agent runs inside a hardened, read-only Docker container (`--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, memory/PID limits, and no host volume mounts). Because the container has no direct access to your filesystem or desktop, it sends JSON tool calls over `stdio` back to the host Timebox process, where only allowlisted, Zod-validated workflow tools can execute. The container is spawned lazily on your first agent message so TUI startup stays fast.

### Local LLM lifecycle

When `TIMEBOX_LLM_BASE_URL` points to localhost, `timebox` automatically launches `llama serve` on the configured port (reusing an already-healthy server without killing it on exit) and stops any server it started when you quit. Loopback URLs are rewritten to `host.docker.internal` inside the Docker container so the sandbox can reach the host model server.

### App launching & WSL support

Workflow actions launch detached via OS-native commands (`open` on macOS, `xdg-open` on Linux, `explorer.exe` on Windows) before the countdown timer starts. Inside WSL, Timebox launches apps, URLs, and files through Windows (`powershell.exe` `Start-Process`) and converts Linux paths with `wslpath -w`. Because of that, WSL users should specify Windows executable names on `PATH` or `App Paths` (e.g., `notepad`, `calc`, `msedge`), full Windows paths, or protocol URIs rather than Start Menu display names.

### Logging

Timebox writes structured logs into three separate files under `~/.timebox/logs/` (or `$TIMEBOX_LOG_DIR` if set):

- `info.log` — informational lifecycle and operational events from `frontend`, `backend`, and `agent`
- `error.log` — errors and failures from `frontend`, `backend`, and `agent`
- `traces.log` — correlated agent execution traces (`prompt.start`, `llm.request`, `tool.call.request`, `tool.call.response`, `llm.response`, `prompt.complete`, and trace errors)

Because the agent runs inside a read-only Docker container without host mounts, the worker streams trace frames back to the host over its existing `stdio` NDJSON protocol so all three files are written safely on the host.

### Terminal UI behavior

The TUI runs in the terminal's alternate screen buffer and enables xterm alternate scroll mode so mouse-wheel events translate to arrow-key scrolling. Status updates append to the transcript instead of wiping prior messages or interrupting an in-progress draft or `/create` prompt. Timer updates are polled every second but only trigger re-renders when the visible whole-minute count or state flag changes.
