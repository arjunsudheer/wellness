# motivAItor

An AI-powered to-do list app organized as a monorepo:

- [Web frontend](./motivaitor/app/web/): Next.js App Router
- [API backend](./motivaitor/app/api/): Spring Boot

## Run locally

The API requires JDK 25. The web app requires Node.js `^20.19.0 || >=22.12.0` and npm.

Start PostgreSQL with the `motivaitor` database configured for the API, then run the backend:

```sh
cd motivaitor/app/api
./mvnw spring-boot:run
```

In another terminal, run the web app:

```sh
cd motivaitor/app/web
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Test

Run frontend unit, lint, and responsive browser tests from `motivaitor/app/web`:

```sh
npm test
npm run lint
npx playwright install chromium
npm run test:e2e
```

For backend integration tests, PostgreSQL, the API, and the web app must be running. The VS Code Testing view can discover Java, Vitest, and Playwright tests after installing the recommended extensions.
