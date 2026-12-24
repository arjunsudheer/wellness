# Timebox

Timebox stores each workflow in one validated JSON file. A workflow has one duration and lists of apps, web URLs, and files to open before its timer starts.

## Requirements

- Node.js 18 or newer

## Build and test

```sh
cd timebox
npm install
npm run build
npm test
```

## Create, edit, and run workflows

Run the interactive TUI with:

```sh
npm start
```

Creating asks for five values: workflow name, time in minutes, apps, web URLs, and files. Editing asks for time, apps, web URLs, and files; the workflow name stays fixed. Names are stored in lowercase with spaces replaced by hyphens, and punctuation other than hyphens is rejected. Separate list items with spaces. Double-quote file paths that contain spaces, for example:

```text
/tmp/notes.txt "/Users/me/My Files/outline.md"
```

Web URLs and files open using their default applications. App entries name the applications to launch.

On WSL, Timebox automatically launches apps, web URLs, and files through Windows (`powershell.exe` `Start-Process`) and converts Linux file paths with `wslpath -w`. App entries on WSL should be executable names available on Windows `PATH` or `App Paths` (e.g., `notepad`, `calc`, `msedge`), full Windows paths, or protocol URIs rather than Start Menu display names.

The core modules expose workflow storage, validation, and execution for the Ink UI and future agent tools.

The TUI supports `/list`, `/status`, `/show <name>`, `/create`, `/edit <name>`, `/delete <name>`, and `/run <name>`. Create and edit validate each prompt answer before moving to the next prompt. `/show` without a name displays every workflow; with a name it displays that workflow only. `/status` shows which workflows have been run today (`is_run`). Running `install.sh` installs the `timebox` command and sets up a systemd user timer to reset `is_run` daily at midnight. Run `uninstall.sh` to remove the binary, build artifacts, shell snippet, and systemd timer (pass `--purge` to also delete saved workflows).

Workflows are stored under `~/.timebox/workflows`. Set `TIMEBOX_DATA_DIR` to use another directory.

The persisted JSON shape is versioned:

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

The core model, storage, runner, and tests live under `src/core`. `src/tui` contains the Ink interface and display helpers.
