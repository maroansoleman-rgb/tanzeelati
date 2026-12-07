# Security overview

## Threat model
Uploaded projects are **untrusted**. The API and dashboard never execute them; only the test worker does, and only inside isolation.

## Controls
- **Auth**: scrypt, hashed session tokens, HttpOnly SameSite=Lax cookie, CSRF header on all non-GET, rate limiting, uniform login timing, audit log with secret redaction. `local` mode only on loopback.
- **Authorization**: every object is resolved through its owning project; foreign and unknown ids both return 404 (and are audited).
- **ZIP import**: see README. Limits are enforced on bytes actually streamed. Secret-looking files are skipped and never stored.
- **Downloads**: artifacts/reports are served as attachments (images inline only) with a restrictive CSP and a MIME allow-list; paths are confined to the storage directory.
- **Worker**: network namespace (loopback only), pid and mount namespaces, data directory hidden by tmpfs, rlimits (cpu, processes, file size, fds), scrubbed environment (no parent secrets), copy of the project in a temp workspace, wall-clock/memory/disk watchdog, process-group kill on cancel/timeout, cleanup.
- **Live targets**: only when the user supplies a URL and confirms authorization; safe methods only; cloud metadata addresses blocked.
- **Reports**: HTML is escaped and has a CSP; PDF is rendered with JavaScript disabled; secrets are masked in evidence.
- **AI**: off by default; no source code is ever sent; explicit per-request consent.

## Known gaps
No seccomp, cgroup limits or separate root filesystem; the worker shares the host kernel. Treat it as defence in depth, not a hardened sandbox. Use a throw-away machine or container for hostile code.
