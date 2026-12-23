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

```sh
npm start -- create
npm start -- list
npm start -- show homework
npm start -- edit homework
npm start -- run homework
npm start -- delete homework
```

Creating or editing asks for five values: workflow name, time in minutes, apps, web URLs, and files. Separate list items with spaces. Double-quote file paths that contain spaces, for example:

```text
/tmp/notes.txt "/Users/me/My Files/outline.md"
```

Web URLs and files open using their default applications. App entries name the applications to launch.

The core service exposes complete-workflow operations for the CLI, Ink UI, and future agent tools: create, update, delete, list, read, and run. The CLI collects all five answers before calling the same validated create or update operation.

Workflows are stored under `~/.timebox/workflows`. Set `TIMEBOX_DATA_DIR` to use another directory.

The persisted JSON shape is versioned:

```json
{
	"schema_version": 1,
	"id": "homework",
	"name": "Homework",
	"duration_minutes": 30,
	"apps": ["Calculator"],
	"web_urls": ["https://example.com"],
	"files": ["/Users/me/My Files/outline.md"]
}
```

The core model, storage, service, CLI, and tests live under `src/core`. `src/tui` contains only the Ink interface.
