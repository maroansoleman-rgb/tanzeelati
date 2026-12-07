# TestPilot AI

Open-source application testing platform with an Arabic/English (RTL/LTR), mobile-first dashboard.
Upload a project as a ZIP, get a detected tech stack and a test plan, run real tests in an isolated worker, review defects, compare runs and download reports.

**Core rule: a test is `PASSED` only if it actually ran and passed.** Anything that could not run is `NOT_RUN`, `BLOCKED`, `UNSUPPORTED` or `ERROR`, with the reason shown. No metrics, results or AI output are simulated. A passing run never means a project is secure or bug-free.

## What works
| Area | Implementation |
|---|---|
| Auth | scrypt passwords, server-side sessions (token stored hashed), HttpOnly cookie, CSRF header, login rate limiting, object-level authorization, audit log. Optional `local` mode (loopback only). |
| Secure ZIP import | Path traversal, absolute/backslash paths, symlinks, special files, duplicates, encrypted entries, zip bombs, entry/size limits (enforced on streamed bytes), secret files (`.env`, keys) and `node_modules`/`.git` skipped, cleanup on failure, cancellable upload, storage quota. Nothing is executed on upload. |
| Analysis | Static detection of languages, frameworks, package managers, build/test tools, databases, API specs (OpenAPI), static sites, Flutter/Android/React Native. Every detection lists its evidence and confidence. |
| Test plans | Generated from evidence only; user can enable/disable cases and must approve before running. Cases that cannot be supported here are listed as `UNSUPPORTED` with a reason and recorded as `NOT_RUN`. |
| Execution | Linux namespaces (network, pid, mount) + rlimits + memory/disk/time watchdog + scrubbed env + throw-away workspace copy. If isolation cannot be verified, tests that execute uploaded code are `BLOCKED`. Cancellation kills the process group. |
| Engines | Web (Playwright: page load, console, network, links, navigation, forms, validation, responsive screenshots), accessibility (axe-core, keyboard), performance (resource checks, Lighthouse if installed), security (secret scan with masked evidence, code patterns, Semgrep CE with a small bundled offline rule set, dependency inventory, opt-in `npm audit`), quality (JSON/deps/syntax, Ruff, Pytest), API (OpenAPI static checks; live contract/header checks only against an explicitly authorized target, safe methods only), SQL schema checks, Flutter/Android static checks. |
| Defects | Fingerprint de-duplication, severity, evidence, status workflow, retest (a defect is auto-resolved only when its test really ran and no longer finds it). Rule-based root-cause hints, always labelled as suggestions. |
| Regression | Compare two runs: new/resolved/persistent defects, regressed/improved tests, metric changes, screenshot diffs (pixelmatch), trend. |
| Reports | HTML (en/ar), JSON, PDF (needs Chromium, JS disabled). Always include the "does not guarantee" disclaimer. |
| AI (optional) | **Disabled by default.** Local Ollama adapter only when `TESTPILOT_AI_PROVIDER=ollama`, and each request needs explicit consent. Only finding text is sent, never source code. |

## Quick start
```bash
node -v                 # >= 22.5 (uses node:sqlite)
npm install             # never run automatically by the platform
npm run dev:api         # terminal 1 -> http://127.0.0.1:4000
npm run dev:dashboard   # terminal 2 -> http://127.0.0.1:3000
```
The first account created becomes the administrator. Android / Codespaces: `docs/setup/android-codespaces.md`.

## Configuration (environment variables)
| Variable | Default | Meaning |
|---|---|---|
| `TESTPILOT_AUTH_MODE` | `password` | `local` = no login, refuses non-loopback host |
| `TESTPILOT_API_HOST` / `_PORT` | `127.0.0.1` / `4000` | API bind |
| `TESTPILOT_DATA_DIR` | `./data` | database, uploads, storage |
| `TESTPILOT_ALLOW_REGISTRATION` | `false` | allow more accounts after the first |
| `TESTPILOT_MAX_UPLOAD_MB` / `TESTPILOT_QUOTA_MB` | `50` / `1024` | archive size / per-user storage |
| `TESTPILOT_API_URL` | `http://127.0.0.1:4000` | where the dashboard proxies `/api` |
| `PLAYWRIGHT_CHROMIUM_PATH` | auto | Chromium for web tests, PDF and e2e |
| `TESTPILOT_AI_PROVIDER` | `none` | `ollama` to enable the optional local adapter |

## Checks
```bash
npm run check                    # typecheck + Vitest (unit, integration, security, pipeline)
npm run test:e2e                 # Playwright against a fresh DB (builds the dashboard)
```

## Honest limitations
- Isolation needs Linux with unprivileged user namespaces, `unshare`, `prlimit`, `python3`. Settings → Execution environment shows what was actually verified. Without it, code-executing tests are `BLOCKED`.
- Not a full container sandbox: there is no seccomp profile or separate filesystem root. Do not run hostile code on a machine you care about; see `docs/security/overview.md`.
- React/Next/Vue/Angular sources are only tested when a built static output is included; building uploaded projects is not done automatically. Flutter/Android emulator tests are not supported (static checks only).
- Semgrep uses a small bundled offline rule set; dependency audit needs network and is opt-in.
- Rule-based analysis is heuristic. No external AI is ever used unless you enable and consent to it.
- SQLite via `node:sqlite` is experimental in Node 22; a single-process job queue (one run at a time) is used.

Docs: `docs/architecture/overview.md`, `docs/security/overview.md`, `docs/testing/README.md`, `docs/ROADMAP.md`. License: MIT.
