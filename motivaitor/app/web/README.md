# Web

The `web` project is the React 19 + Vite 7 + React Router 7 frontend for motivAItor.

## Requirements

- Node.js `^20.19.0 || >=22.12.0`
- npm

## Run and build

```sh
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The API runs at `http://localhost:8080` by default (override with `VITE_API_BASE_URL`).

```sh
npm run build
npm run preview
```

## Tests

```sh
npm test
npm run test:coverage
npm run lint
npx playwright install chromium
npm run test:e2e
```

Playwright tests run against mocked API responses by default. Set `E2E_LIVE_API=1` to run the CRUD flow tests against a live Docker Compose stack.
