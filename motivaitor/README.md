# motivAItor

motivAItor is a local-first, AI-powered to-do list web app. Organize tasks across lists, edit items inline, track overdue work, and chat with a built-in AI coach running locally on `llama.cpp` inside a hardened Docker sandbox—no account or cloud API key required.

## Installation

### Requirements

- Docker (installed and running) with the Docker Compose v2 plugin
- The Gemma 4 E2B GGUF model downloaded in your Hugging Face cache (default: `~/.cache/huggingface/hub/models--unsloth--gemma-4-E2B-it-GGUF`)
- Optional: an NVIDIA GPU with the NVIDIA Container Toolkit for CUDA-accelerated inference (automatically falls back to CPU when unavailable)

If you don't have the model cached yet, download it once beforehand:

```sh
huggingface-cli download unsloth/gemma-4-E2B-it-GGUF gemma-4-E2B-it-UD-Q4_K_XL.gguf
```

### Install

```sh
cd motivaitor
./install.sh
```

`install.sh` checks all requirements first and stops with a list of fixes if anything is missing before making any changes. Once checks pass, it detects whether Docker has access to an NVIDIA GPU (selecting CUDA via `compose.gpu.yaml` or falling back to CPU with `compose.yaml`), locates your cached Gemma 4 E2B snapshot, writes `COMPOSE_FILE` and model settings into `motivaitor/.env`, builds the app images, and pulls the database and `llama.cpp` images.

Pass `--start` to start the stack immediately after installing, or override GPU detection with `MOTIVAITOR_GPU`:

```sh
./install.sh --start
MOTIVAITOR_GPU=false ./install.sh   # force CPU
MOTIVAITOR_GPU=true ./install.sh    # force NVIDIA CUDA
```

Once installed, plain `docker compose up` inside `motivaitor/` automatically picks the configured CPU or GPU image via `COMPOSE_FILE` in `.env`:

```sh
cd motivaitor
docker compose up
```

Open [http://localhost:3000](http://localhost:3000).

See [Configuration](#configuration) for all available options.

### Uninstall

Run from `motivaitor/` without flags to remove the containers and locally built images while keeping your PostgreSQL data volume and downloaded models:

```sh
./uninstall.sh
```

To also delete the PostgreSQL volume, Maven cache volumes, `motivaitor/.env`, and local build/test artifacts (`target/`, `dist/`, `coverage/`, `test-results/`, `playwright-report/`), pass `--purge`:

```sh
./uninstall.sh --purge
```

Your Hugging Face cache and downloaded models are left untouched either way.

## Configuration

All settings are optional and live in `motivaitor/.env` (created from [`.env.example`](./.env.example) by `./install.sh`):

| Variable | Default | Description |
| --- | --- | --- |
| `COMPOSE_FILE` | `compose.yaml` | Set automatically by `./install.sh` to `compose.yaml:compose.gpu.yaml` on GPU hosts or `compose.yaml` on CPU-only hosts. |
| `POSTGRES_DB` | `motivaitor` | PostgreSQL database name. |
| `POSTGRES_USER` | `postgres` | PostgreSQL username. |
| `POSTGRES_PASSWORD` | `postgres` | PostgreSQL password. |
| `WEB_PORT` | `3000` | Host port for the React frontend. |
| `API_PORT` | `8080` | Host port for the core API backend. |
| `VITE_API_BASE_URL` | `http://localhost:8080` | API base URL used by the browser app. |
| `CORS_ALLOWED_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated allowed CORS origins for the API. |
| `CHOKIDAR_USEPOLLING` | `true` | Enables file-watch polling for reliable Vite HMR across bind mounts / WSL2. |
| `APP_AGENT_ENABLED` | `true` | Enables proxying `/ai-chat*` requests from `api` to `agent`. |
| `APP_AI_ENABLED` | `true` | Enables Embabel LLM calls inside the `agent` service. |
| `EMBABEL_DEFAULT_LLM` | `gemma-4-e2b-it` | Model alias exposed by `llama.cpp` and requested by Embabel. |
| `EMBABEL_CUSTOM_MODELS` | `gemma-4-e2b-it` | Comma-separated models registered with Embabel's custom OpenAI provider. |
| `LLAMA_CPP_API_KEY` | `not-required` | Placeholder API key passed to `llama.cpp`. |
| `LLAMA_CTX_SIZE` | `8192` | Context window size passed to `llama-server`. |
| `HF_HOME` | `~/.cache/huggingface` | Host Hugging Face cache directory containing the GGUF model. |
| `LLAMA_MODEL_SNAPSHOT` | *(auto-detected)* | Snapshot hash directory under `models--unsloth--gemma-4-E2B-it-GGUF/snapshots/`. |
| `LLAMA_MODEL_FILE` | `gemma-4-E2B-it-UD-Q4_K_XL.gguf` | GGUF filename inside the snapshot directory. |
| `APP_CHECKIN_CRON` | `0 0 17 * * *` | Cron expression for the daily check-in prompt (default: 5:00 PM). |
| `APP_CHECKIN_ZONE` | `America/Los_Angeles` | Timezone used for the daily check-in clock and schedule. |
| `APP_CHECKIN_HOUR` | `17` | Hour (24h) after which the check-in is available on load/poll. |
| `APP_LOG_DIR` | `./logs` | Host directory mounted into `api` for persistent log storage (`info.log`, `error.log`, `traces.log` alongside `compose.yaml` and `.env`). |
| `APP_LOGGING_ENABLED` | `true` | Enables shipping sandboxed Embabel agent traces over `agent_net` to `api`'s `POST /logs` endpoint. |

## Using motivAItor

After running `docker compose up`, open [http://localhost:3000](http://localhost:3000):

- **Lists & tasks:** Manage multiple lists from the sidebar (`My Tasks` is always present and cannot be deleted). Add tasks with due dates, edit task names and dates inline (auto-saved after a 500ms debounce), toggle completion, and clear completed items.
- **Status & sections:** Tasks are grouped into **Up next**, **Overdue**, and **Completed** collapsible sections, with a header badge indicating whether you're on track or have overdue tasks.
- **Settings:** Switch between Light and Dark themes (persisted in `localStorage`).
- **AI coach:** Click the chat button in the bottom-right corner to chat with the local Gemma 4 E2B coach. Ask it to list, create, rename, or delete lists; inspect, add, edit, complete/uncomplete, or delete tasks; or break large goals into smaller steps. The input expands automatically as you type multiple lines (`Enter` sends, `Shift+Enter` adds a newline).
- **Daily 5:00 PM check-in:** Starting at 5:00 PM local time each day, the coach automatically opens once per day with a summary of incomplete and overdue tasks, asking why overdue items slipped and offering to help restructure or reschedule them.

## Development

Both the frontend and backend reload automatically inside Docker Compose without tearing down containers:

- **Web (`app/web`):** Vite HMR serves updates instantaneously from the bind mount.
- **API (`app/api`) & Agent (`app/agent`):** `docker-dev.sh` watches `/app/src` and `/app/pom.xml` with `inotifywait`, recompiles into `target/classes`, and triggers Spring Boot DevTools fast restarts.

### Project layout

- `app/web` — React 19 + Vite 7 + React Router 7 + Tailwind CSS v4 frontend, Vitest unit tests, and Playwright E2E tests
- `app/api` — Spring Boot 4.2.1 (Java 25) REST API, `JdbcClient` repository, PostgreSQL schema (`src/initialize_db.sql`), and chat proxy to `agent`
- `app/agent` — Sandboxed Spring Boot 4.2.1 (Java 25) + Embabel Agent Framework 1.5.5 service, full-CRUD `@LlmTool` tools, daily check-in scheduler, and `FakeOperationContext` unit tests
- `compose.yaml` / `compose.gpu.yaml` — CPU default and CUDA override Compose configurations
- `install.sh` / `uninstall.sh` — Prerequisite checks, GPU auto-detection, setup, and teardown scripts

### Running tests

```sh
# Core API unit & slice tests (JaCoCo report in app/api/target/site/jacoco)
cd motivaitor/app/api && ./mvnw clean test
# Optional Testcontainers Postgres integration tests (requires Docker):
./mvnw verify -Pintegration

# Sandboxed AI agent unit tests (JaCoCo report in app/agent/target/site/jacoco)
cd motivaitor/app/agent && ./mvnw clean test

# Web lint, production build, unit coverage, and Playwright E2E tests
cd motivaitor/app/web
npm ci
npm run lint
npm run build
npm run test:coverage
npx playwright install chromium
npm run test:e2e
# Run CRUD E2E flows against the live Compose stack:
E2E_LIVE_API=1 npm run test:e2e
```

## How motivAItor Works

```mermaid
flowchart LR
    Web["web\nReact + Vite :3000"] -->|"REST API"| Api["api\nSpring Boot 4.2.1 :8080"]
    Api -->|"db_net (internal)\nJdbcClient / HikariCP"| DB["db\nPostgreSQL 17\n(postgres_data volume)"]
    Api -->|"agent_net (internal)\nProxy /ai-chat*"| Agent["agent (sandbox)\nEmbabel 1.5.5 :8082"]
    Agent -->|"Scoped HTTP tools"| Api
    Agent -->|"llm_net (internal)\n/v1/chat/completions"| LLM["llama-cpp (sandbox)\nGemma 4 E2B Q4_K_XL :8081"]
```

### Network isolation & sandboxed agent

Compose segments the stack across four networks:

- **`edge_net`:** exposes `web` (`:3000`) and `api` (`:8080`) to your host browser.
- **`db_net` (`internal: true`):** connects only `api` and `db`. PostgreSQL credentials never leave `api`.
- **`agent_net` (`internal: true`):** connects only `api` and `agent`. The `agent` service has no PostgreSQL driver, no DB credentials, no published host port, and no outbound internet access.
- **`llm_net` (`internal: true`):** connects only `agent` and `llama-cpp`.

Both `agent` and `llama-cpp` run with dropped Linux capabilities (`cap_drop: [ALL]`), `no-new-privileges:true`, and restricted `tmpfs` mounts. `agent` also enforces CPU, memory, and PID limits, and its `ToDoTools` can only call `api`'s scoped to-do REST endpoints over `agent_net`.

### Local LLM inference

`llama-cpp` mounts your cached `models--unsloth--gemma-4-E2B-it-GGUF` directory read-only (`:ro`) and serves the GGUF snapshot directly on port `8081` with `--jinja` enabled for tool calling. Because `llm_net` is internal, no runtime downloads occur. Embabel uses `generateText` for coaching and check-in replies so Gemma 4 E2B can respond naturally in plain text alongside tool calls without strict JSON parsing retries.

### Persistence & schema initialization

PostgreSQL data is persisted in the named `postgres_data` volume. On first start with an empty volume, `app/api/src/initialize_db.sql` runs via `/docker-entrypoint-initdb.d/01-init.sql` to create `ToDoGroups` and `ToDoLists`, seed `(0, 'My Tasks')`, and align `todogroups_id_seq` so newly created lists start at ID `1`. Stop containers with `docker compose down` to keep data, or run `./uninstall.sh --purge` (`docker compose down -v`) to reset from scratch.

### Daily 5:00 PM check-in & midnight status refresh

`TaskStatusScheduler` in `app/api` transitions past-due `Active` tasks to `Overdue` on startup and every night at midnight (`APP_STATUS_REFRESH_CRON` / `APP_CHECKIN_ZONE`), so all readers trust the persisted `status` column directly.

`DailyCheckInService` in `app/api` schedules a daily run at 5:00 PM (`APP_CHECKIN_CRON` / `APP_CHECKIN_ZONE`) and also checks lazily if the app starts after `APP_CHECKIN_HOUR`. It summarizes incomplete and overdue tasks across all lists, asks why overdue items are overdue, and offers to restructure them—caching one message per calendar day and sending the prompt to `agent`'s single `POST /promptAgent` endpoint under a dedicated `"daily-checkin"` session so internal prompt text does not pollute user chat histories. If `agent` or `llama-cpp` is offline or disabled, a deterministic plain-text fallback summary is returned instead.

### Core API & frontend behavior

The API uses Java 25 record DTOs, HikariCP-backed `JdbcClient`, transactional service validation, and `@RestControllerAdvice` error mapping (`400`, `404`, `409`, `503`). If the sandboxed `agent` or `llama-cpp` is unreachable, `/ai-chat` returns `503` while task CRUD continues unaffected. The frontend is a local-only React 19 + Vite 7 SPA (no authentication layer) with inline debounced edits and persistent dark/light theme selection.

### Split logging & agent traces

Frontend, backend, and Embabel agent-trace logs are written into three rolling log files inside `motivaitor/logs/` (10 MB max per file, 7 days history, 50 MB total cap per stream) alongside `compose.yaml` and `.env`. Using a dedicated `logs/` bind mount lets Logback rotate files safely without Docker single-file mount errors and avoids exposing `.env` to containers.

- **`motivaitor/logs/info.log`:** `INFO` (and lower) logs from the backend and frontend (excluding `WARN`/`ERROR` and agent traces).
- **`motivaitor/logs/error.log`:** `WARN` and `ERROR` logs from backend, frontend, and agent.
- **`motivaitor/logs/traces.log`:** All agent trace events (`source=agent`, all severity levels so failed traces stay intact).

Sources:
- **Backend (`app/api`):** `RequestLoggingFilter` assigns/propagates `X-Trace-Id`, sets MDC context (`source=backend`, `traceId`), and logs HTTP requests, mutations, scheduler runs, agent proxy calls, and errors.
- **Agent (`app/agent`):** A per-invocation `AgentTraceListener` (`AgenticEventListener`) captures Embabel lifecycle, planning, actions, LLM requests/responses/retries/failures, tool loops, tool calls/outcomes, goal achievements, and token usage. `AgentTraceShipper` ships trace events asynchronously over `agent_net` to `api`'s `POST /logs` endpoint so the agent sandbox needs no host filesystem mount.
- **Frontend (`app/web`):** `src/lib/logger.ts` buffers UI events, API errors, chat turns, daily check-in polls, and global `window.error`/`unhandledrejection` events, flushing them asynchronously to `POST /logs` (using `navigator.sendBeacon` on `pagehide`).

Each line includes ISO-8601 timestamp, level, `[backend|frontend|agent]`, logger name, optional `[traceId]` and `[session=...]`, and sanitized single-line message.
