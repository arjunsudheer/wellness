# Timebox

Timebox stores each workflow in a validated JSON file with a duration, lists of apps, web URLs, and files to open when its timer starts, and a daily `is_run` completion flag.

## Requirements

- Node.js 24.15.0 or newer
- Docker (required by `install.sh` and the sandboxed agent)
- Active `systemd` user session (required by `install.sh` for the daily reset timer)
- `llama.cpp` installed (default: `$HOME/llama.cpp/build/bin`, overridable with `TIMEBOX_LLAMA_DIR`) or an accessible `llama serve` endpoint

## Build, test, and run

```sh
cd timebox
npm install
npm run build
npm test
npm run eval
npm start
```

## Install and uninstall

```sh
./install.sh
```

`install.sh` builds Timebox, builds the `timebox-agent:latest` Docker sandbox image (override with `TIMEBOX_AGENT_IMAGE`), pre-downloads and verifies the Gemma 4 E2B model via `llama serve` (when `TIMEBOX_LLM_BASE_URL` is local and `llama` is found under `TIMEBOX_LLAMA_DIR` / `$HOME/llama.cpp/build/bin`), installs the `timebox` command into `~/.local/bin`, updates your shell startup block (Bash or Zsh) with `PATH` and any custom agent env vars (`TIMEBOX_AGENT_IMAGE`, `TIMEBOX_LLAMA_DIR`, `TIMEBOX_LLM_BASE_URL`, `TIMEBOX_LLM_MODEL`, `TIMEBOX_LLM_TEMPERATURE`), and enables the `timebox-reset.timer` systemd user timer to reset every workflow's `is_run` flag to `false` daily at midnight. Running `timebox` automatically starts `llama serve` with Gemma 4 E2B on the host and stops it when you exit.

```sh
./uninstall.sh
```

`uninstall.sh` stops and removes the systemd timer, stops any running sandbox containers and removes the agent Docker image, uninstalls the `timebox` binary, strips the installer block from `~/.bashrc` / `~/.zshrc`, and deletes `dist/` and `dist-test/`. Saved workflows are kept unless you pass `--purge`. Your `llama.cpp` installation and downloaded models are left untouched.

## Using Timebox

Workflow status (`Run today:` / `Not run yet:`) is displayed automatically on launch and whenever a workflow finishes or is stopped. Finishing or stopping a workflow clears the transcript and input box before showing the updated status.

Workflows:
- `/show <name>` — view a workflow with its status and details, or leave out the name to see them all grouped by complete vs. incomplete
- `/create` — create a workflow (name, minutes, apps, web URLs, files; type `/cancel` to abort)
- `/delete <name>` — remove a workflow
- `/run <name>` — mark a workflow complete for today, open everything in it, and start its timer

While a workflow is running:
- `/alerts <on|off>` — turn the 5-minute and 1-minute reminders on or off
- `/stop` — stop the current workflow and return to the status view

Editing workflows:
- Edit an existing workflow's JSON file directly at `~/.timebox/workflows/<name>.json` (or `$TIMEBOX_DATA_DIR/<name>.json` if set).

Other:
- `/quit` — close Timebox (`Ctrl+C` also exits)

Scroll the transcript with the arrow keys, `Page Up`/`Page Down`, `Home`/`End`, or your mouse wheel. Anything entered without a leading `/` is sent to the agent (labeled `agent ›`, with the status bar showing `AGENT idle` / `thinking`).

Workflow names are stored in lowercase with spaces replaced by hyphens (punctuation other than hyphens is rejected). Separate list items with spaces and double-quote file paths containing spaces:

```text
/tmp/notes.txt "/Users/me/My Files/outline.md"
```

When a workflow starts, `is_run` is marked `true` for the day (whether it finishes or is stopped early).

On WSL, Timebox launches apps, web URLs, and files through Windows (`powershell.exe` `Start-Process`) and converts Linux file paths with `wslpath -w`. App entries on WSL should be executable names available on Windows `PATH` or `App Paths` (e.g., `notepad`, `calc`, `msedge`), full Windows paths, or protocol URIs rather than Start Menu display names.

## Data and layout

Workflows are stored under `~/.timebox/workflows`. Set `TIMEBOX_DATA_DIR` to use another directory.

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

`src/core` contains the workflow model, store, runner, daily reset entrypoint (`reset-status.ts`), and tests—ready to be imported directly by the TUI or LangChain agent tools. `src/agent` contains the official LangChain JS ReAct agent (`createAgent`), workflow tools, and local `llama.cpp` model setup. `src/tui` contains the Ink interface and display helpers.

## Running the sandboxed local agent (Gemma 4 E2B via llama.cpp + Docker)

Messages typed without a leading `/` are sent to the LangChain JS ReAct agent running inside a hardened Docker container (`--read-only`, `--cap-drop=ALL`, `--security-opt=no-new-privileges`, no host volume mounts). The container cannot access `~/.timebox/workflows` or host apps directly. Instead, it forwards allowlisted tool calls (`get_workflow_status`, `show_workflow`, `create_workflow`, `delete_workflow`, `set_workflow_run_status`, `run_workflow`, `set_timer_alerts`, and `stop_workflow`) over stdin/stdout JSON RPC to the TUI process, which executes them in user space against the real workflow store, timer, and status bar.

Run the agent eval suite against `llama serve` (creates one temporary workflow in an isolated temp dir, inspects status, runs it, toggles alerts, stops it, and deletes it):

```sh
npm run eval
```

1. Build the agent sandbox image from `timebox/`:

```sh
docker build -f Dockerfile.agent -t timebox-agent:latest .
```

2. Run `timebox` (or `npm start`). Timebox automatically starts `llama serve` with Gemma 4 E2B from `$HOME/llama.cpp/build/bin/llama` (with `--jinja --host 0.0.0.0 --port 9931`) in the background, reuses an already-running server if one is healthy, and stops the managed process when you exit. The Docker sandbox container starts lazily on the first non-`/` message and stops on exit.

If `llama` is installed elsewhere (for example `~/.llama-app`), set `TIMEBOX_LLAMA_DIR` to that directory. If `TIMEBOX_LLM_BASE_URL` points to a non-loopback remote server, Timebox skips launching a local `llama serve` process.

Optional environment variables:
- `TIMEBOX_LLAMA_DIR` — directory containing the `llama` binary (default: `$HOME/llama.cpp/build/bin`)
- `TIMEBOX_AGENT_IMAGE` — Docker image tag for the sandbox worker (default: `timebox-agent:latest`)
- `TIMEBOX_LLM_BASE_URL` — OpenAI-compatible server URL (default: `http://127.0.0.1:9931/v1`; loopback URLs are rewritten to `host.docker.internal` inside the container)
- `TIMEBOX_LLM_MODEL` — model name sent to `llama serve` (default: `gemma-4-e2b`)
- `TIMEBOX_LLM_API_KEY` — optional API key (default: `not-needed`)
- `TIMEBOX_LLM_TEMPERATURE` — sampling temperature (default: `0`)
