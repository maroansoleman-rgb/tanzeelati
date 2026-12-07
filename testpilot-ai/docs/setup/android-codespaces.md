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

Reports download is not available yet (Phase 7). Data lives in `testpilot-ai/data/` inside the codespace, which is lost if you delete the codespace.

## Modes
| Mode | Status |
|---|---|
| Project management + dashboard | Works now |
| Static analysis | Phase 2+ |
| Web testing | Phase 4 |
| Isolated worker | Phase 3+, only if isolation can be proven; otherwise disabled |

Do not make port 3000 public: password auth is on, but this is Phase 1 software.
