# Architecture

```
apps/dashboard (Next.js) --/api proxy--> apps/api (Fastify)
                                           ├─ packages/database        SQLite + migrations + repositories
                                           ├─ packages/project-importer  secure ZIP extraction
                                           ├─ packages/project-analyzer  static detection
                                           ├─ packages/adapters          plan generation per detected stack
                                           ├─ packages/test-orchestrator environment probe, plans, RunManager (queue)
                                           │       └─ spawns workers/test-worker under unshare+prlimit
                                           │             └─ packages/engines  web, a11y, perf, security, quality, api, db, mobile
                                           ├─ packages/defect-manager    ingest, dedupe, retest, regression compare
                                           ├─ packages/ai-analyzer       rules, stack traces, optional local provider
                                           └─ packages/report-generator  HTML / JSON / PDF
packages/shared, packages/security-policy are used throughout.
```
Flow: upload → import (validate/extract) → analyze → plan (draft) → user approves → run (queued, one at a time) → worker emits `@@TP@@` JSON lines → executions/artifacts/logs stored → defects ingested → reports/compare.

Adding an adapter: implement it in `packages/adapters/src`, return `CaseDraft`s (use `gate()` to mark unsupported cases honestly), register it in `ADAPTERS`, and add an engine function to `ENGINES` if new checks are needed.
