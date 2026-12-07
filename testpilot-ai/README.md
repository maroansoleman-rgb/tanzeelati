# TestPilot AI

Open-source application testing platform. **Current state: Phase 1 of 8.**
Only what is listed under "Implemented" works. Everything else is explicitly marked *not implemented* in the UI and in the docs. No result, metric or AI output is ever simulated.

## Implemented (Phase 1)
- Monorepo, TypeScript, Vitest, Playwright.
- SQLite database (`node:sqlite`) with SQL migrations.
- REST API (Fastify + zod): password authentication (scrypt, server-side sessions, HttpOnly cookie, CSRF header, login rate limiting), optional loopback-only local mode, object-level authorization, audit log, project CRUD with search and pagination, dashboard summary.
- Dashboard (Next.js + Tailwind): Arabic/English with RTL/LTR, light/dark, mobile-first layout, honest empty/loading/error states.

## NOT implemented yet
ZIP upload, project analysis, test plans, test execution, defects, reports, AI analysis. Their pages say so and name the phase. Dashboard metrics that depend on them show "—" / "Not available yet".

## Quick start
```bash
node -v            # needs >= 22.5
npm install
npm run dev:api    # terminal 1  -> http://127.0.0.1:4000
npm run dev:dashboard   # terminal 2 -> http://127.0.0.1:3000
```
Open the dashboard; the first account you create becomes the administrator. Android / Codespaces: see `docs/setup/android-codespaces.md`.

## Checks
```bash
npm run check                  # typecheck + unit/integration/security tests (Vitest)
npx playwright install chromium   # once
npm run test:e2e               # end-to-end tests of the dashboard (builds it first)
```
If Chromium is preinstalled elsewhere: `PLAYWRIGHT_CHROMIUM_PATH=/path/to/chrome npm run test:e2e`.

## Layout
`apps/api`, `apps/dashboard`, `packages/{shared,database,security-policy}` are real. Other folders are labelled placeholders. See `docs/architecture/overview.md`.

License: MIT.
