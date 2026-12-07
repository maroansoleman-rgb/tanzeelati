# Setup from an Android phone (browser only)

1. Create a GitHub account and open the repository in the Android browser (use "Desktop site" if the editor looks cramped).
2. **Code → Codespaces → Create codespace** (free tier has monthly core-hour and storage quotas; check GitHub's current limits and stop the codespace when done. Nothing here promises unlimited free use).
3. In the terminal:
   ```bash
   cd testpilot-ai
   npm install
   npm run dev:api
   ```
4. Open a second terminal (the `+` icon) and run `npm run dev:dashboard`.
5. In the **Ports** tab open port 3000 ("Open in browser"). Keep port 4000 private; the dashboard reaches it internally.
6. First visit: create the administrator account (password >= 10 characters).

Data lives in `testpilot-ai/data/` inside the codespace and is lost if you delete the codespace; download reports you want to keep.

## What works in a codespace
| Mode | Status |
|---|---|
| Upload, analysis, test plans, defects, reports (HTML/JSON) | Works |
| Static/security/quality tests | Works |
| Web tests, screenshots, accessibility | Needs Chromium: `npx playwright install chromium` (not done automatically) |
| PDF reports | Needs the same Chromium |
| Isolated execution of uploaded code (pytest, etc.) | Only if Settings → Execution environment says *Available*. Codespaces usually allows user namespaces; if not, those tests are shown as Blocked |
| Ruff / Semgrep / Lighthouse | Only if installed; otherwise Not run |
| Flutter / Android emulator | Not supported; static checks only |

Do not make port 3000 public. Keep a strong administrator password.
