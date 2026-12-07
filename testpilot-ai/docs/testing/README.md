# Testing TestPilot AI itself
- `npm run check`: typecheck + Vitest (`tests/unit`, `tests/integration`, `tests/security`).
- `npm run test:e2e`: Playwright against a freshly built dashboard and API using a temporary database. Covers login/setup, project lifecycle, Arabic RTL, dark mode, no horizontal overflow at 320/390/768 px in both languages, logout.
Phase 1 does not yet include: upload/ZIP tests, report tests, worker-isolation tests (those features do not exist yet).
