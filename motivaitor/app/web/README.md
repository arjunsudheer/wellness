# Web

The `web` project is the Next.js App Router frontend for motivAItor. Its React UI is shared between the app's client components and the Vitest unit tests.

## Requirements

- Node.js `^20.19.0 || >=22.12.0`
- npm

The Node version range preserves the existing toolchain floor. Next.js 16 itself requires Node.js 20.9 or newer; Vitest's Vite-based test tooling sets the higher effective minimum.

## Run and build

From this directory:

```sh
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The API must also be running at `http://localhost:8080` for task and list data.

```sh
npm run build
npm start
```

`npm run preview` is an alias for starting the production build.

## Tests

```sh
npm test
npx playwright install chromium
npm run test:e2e
npm run lint
```

Playwright starts the Next.js development server automatically. Its browser tests cover desktop layout and mobile navigation, task creation, and horizontal overflow at a 390x844 viewport.

The recommended VS Code extensions expose Vitest and Playwright tests in the Testing view. Vite remains only as Vitest's test-runner infrastructure; it no longer serves or builds the application.
