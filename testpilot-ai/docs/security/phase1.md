# Security notes (Phase 1)

Implemented and covered by tests (`tests/security`): scrypt password hashing; session tokens stored only as SHA-256; HttpOnly + SameSite=Lax cookie (`Secure` in production); CSRF custom header on every state-changing request; login rate limiting (10 per user+IP, 50 per IP / 15 min); registration closed after the first admin unless `TESTPILOT_ALLOW_REGISTRATION=true`; identical error for unknown user and wrong password; object-level authorization (foreign ids -> 404, audited); strict input validation; 64 KB body limit; generic 500s; audit log with redaction; parameterized SQL.

Auth modes: `TESTPILOT_AUTH_MODE=password` (default) or `local` (no login, single user). Local mode **refuses to start** unless `TESTPILOT_API_HOST` is loopback. Because the dashboard proxies to the API, only expose the dashboard publicly in password mode, and bind it to `127.0.0.1` for local mode.

Known limitations: rate limiter and sessions are single-instance; `TESTPILOT_TRUST_PROXY` is off by default so behind a proxy all clients share one IP bucket for the per-IP limit; there is no password reset, no account management UI and no admin screen yet; no upload, no code execution (so no sandbox) exists in Phase 1; no HTTPS termination (use the hosting platform's).
