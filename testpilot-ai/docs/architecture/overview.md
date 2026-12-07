# Architecture (Phase 1)

```
browser ──► Next.js dashboard (:3000) ──/api/* rewrite──► Fastify API (:4000) ──► SQLite file
```
- The browser only talks to the dashboard origin, so the session cookie is same-origin (works with Codespaces forwarded URLs).
- `packages/shared`: statuses (`PASSED FAILED BLOCKED SKIPPED NOT_RUN ERROR`), severities, limits, DTO types.
- `packages/database`: `node:sqlite` + numbered SQL migrations (`migrations/*.sql`, applied in a transaction, tracked in `schema_migrations`). Every project query is scoped by `owner_id`.
- `packages/security-policy`: scrypt hashing, session tokens (only SHA-256 hashes are stored), rate limiter, secret redaction.
- `apps/api`: routes, validation (zod), error handling. Unknown/foreign project ids both return 404.

## Decisions
| Decision | Reason |
|---|---|
| `node:sqlite` instead of Prisma | No native engine download; works offline-ish in restricted environments. Experimental API in Node 22 (warning is expected). Requires Node >= 22.5. |
| `node:sqlite` loaded via `createRequire` | Vite strips the `node:` prefix of this prefix-only builtin and fails. |
| Bearer-less cookie sessions + custom CSRF header | The API grants no CORS, so cross-site pages cannot send the custom header. |
| Dashboard metrics are `null` when the subsystem is missing | Never show a fabricated number. |

## Environment limits (measured in the build sandbox)
Node 22, 4 CPU, 16 GB RAM, Chromium and Python/Ruff/Pytest present, **Semgrep absent**, no Android emulator. Docker existed there but is never assumed. Strong sandboxing for uploaded code is **not available** in Phase 1: no uploaded code is executed at all.
