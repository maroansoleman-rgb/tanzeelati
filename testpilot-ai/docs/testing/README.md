# Testing the platform itself
`npm run check` runs typecheck and Vitest:
- `tests/unit` – security-policy, database, analyzers/adapters, AI rules.
- `tests/security` – ZIP import attacks, object-level authorization, worker isolation (hostile code: network, memory, timeout, disk, cancel, escape of data dir).
- `tests/integration` – API (auth, upload, plan, run, defects, reports) and real pipelines on the fixtures in `tests/fixtures/` (static site, React app, Node API, Python, mobile). Fixtures contain deliberate defects and fake credentials only.
- `npm run test:e2e` – Playwright: login, projects, upload rejection, full workflow, RTL/LTR, 320 px layouts.
Tests that need Chromium use `PLAYWRIGHT_CHROMIUM_PATH` or Playwright's browser. Isolation tests require Linux user namespaces and fail loudly if unavailable instead of silently passing.
