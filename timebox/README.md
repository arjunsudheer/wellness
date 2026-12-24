# Timebox

Timebox stores each workflow in a validated JSON file with a duration, lists of apps, web URLs, and files to open when its timer starts, and a daily `is_run` completion flag.

## Requirements

- Node.js 24.15.0 or newer
- Active `systemd` user session (required by `install.sh` for the daily reset timer)

## Build, test, and run

```sh
cd timebox
npm install
npm run build
npm test
npm start
```

## Install and uninstall

```sh
./install.sh
```

`install.sh` builds Timebox, installs the `timebox` command into `~/.local/bin`, adds `~/.local/bin` to your shell `PATH` (Bash or Zsh), and enables the `timebox-reset.timer` systemd user timer to reset every workflow's `is_run` flag to `false` daily at midnight.

```sh
./uninstall.sh
```

`uninstall.sh` stops and removes the systemd timer, uninstalls the `timebox` binary, strips the `PATH` block from `~/.bashrc` / `~/.zshrc`, and deletes `dist/` and `dist-test/`. Saved workflows are kept unless you pass `--purge`.

## Using Timebox

Workflows:
- `/list` — see all saved workflows
- `/status` — see which workflows have been run today
- `/show <name>` — view a workflow, or leave out the name to see them all
- `/create` — create a workflow (name, minutes, apps, web URLs, files)
- `/edit <name>` — update a workflow's time, apps, links, or files (name stays fixed)
- `/delete <name>` — remove a workflow
- `/run <name>` — open everything in a workflow and start its timer

While a workflow is running:
- `/add <minutes>` — add extra minutes to the running timer
- `/mute` / `/unmute` — toggle the 5-minute and 1-minute reminders
- `/stop` — stop the workflow and ask whether to mark it complete for today

Other:
- `/cancel` — cancel creating or editing a workflow (or the completion prompt)
- `/quit` — close Timebox (`Ctrl+C` also exits)

Scroll the transcript with the arrow keys, `Page Up`/`Page Down`, `Home`/`End`, or your mouse wheel. Anything entered without a leading `/` is sent to the agent.

Workflow names are stored in lowercase with spaces replaced by hyphens (punctuation other than hyphens is rejected). Separate list items with spaces and double-quote file paths containing spaces:

```text
/tmp/notes.txt "/Users/me/My Files/outline.md"
```

When a workflow timer finishes, `is_run` is marked `true`. If you stop it early, Timebox asks whether to mark it complete for today.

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

`src/core` contains the workflow model, store, runner, daily reset entrypoint (`reset-status.ts`), and tests—ready to be imported directly by the TUI or LangChain agent tools. `src/tui` contains the Ink interface and display helpers.
