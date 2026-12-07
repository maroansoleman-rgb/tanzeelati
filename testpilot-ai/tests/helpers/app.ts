import { openDatabase, type Db } from "@testpilot/database";
import { buildServer } from "../../apps/api/src/server.ts";
import { loadConfig, type Config } from "../../apps/api/src/config.ts";

export function makeApp(overrides: Partial<Config> = {}) {
  const config = { ...loadConfig({}), dbFile: ":memory:", ...overrides };
  const db: Db = openDatabase(":memory:");
  const app = buildServer(config, db);
  const H = { "x-testpilot-csrf": "1" };

  async function register(username: string, password = "correct-horse-battery") {
    return app.inject({ method: "POST", url: "/api/auth/register", headers: H, payload: { username, password } });
  }
  async function login(username: string, password = "correct-horse-battery") {
    const r = await app.inject({ method: "POST", url: "/api/auth/login", headers: H, payload: { username, password } });
    const cookie = String(r.headers["set-cookie"] ?? "").split(";")[0] ?? "";
    return { res: r, cookie };
  }
  /** Registers (when allowed) and logs in; returns headers for authenticated calls. */
  async function authed(username: string) {
    await register(username);
    const { cookie } = await login(username);
    return { ...H, cookie };
  }
  return { app, db, config, H, register, login, authed };
}
