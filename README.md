# Wellness

A monorepo containing personal wellness and productivity apps:

- [**motivAItor**](./motivaitor/README.md) — Local-first AI-powered to-do list app (React 19 + Vite, Spring Boot 4.2.1 on Java 25, PostgreSQL, sandboxed Embabel agent, and local `llama.cpp` with Gemma 4 E2B).
  - Quick start: `cd motivaitor && ./install.sh --start`
  - Uninstall: `cd motivaitor && ./uninstall.sh` (add `--purge` to wipe data volumes and `.env`)
- [**Timebox**](./timebox/README.md) — Terminal app for running timed daily workflows that launch configured apps, web URLs, and files, start a countdown timer, and track daily completion with automatic midnight resets (TypeScript, Node.js 24.15+, Ink + React 19, `zod`, `tslog`, and `systemd`/`launchctl` timers).
  - Quick start: `cd timebox && ./install.sh` (then run `timebox` in a new terminal)
  - Uninstall: `cd timebox && ./uninstall.sh` (add `--purge` to delete saved workflows)
