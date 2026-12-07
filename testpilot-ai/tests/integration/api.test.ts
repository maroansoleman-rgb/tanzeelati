import { afterEach, describe, expect, it } from "vitest";
import { makeApp } from "../helpers/app.ts";

let ctx: ReturnType<typeof makeApp>;
afterEach(async () => { await ctx.app.close(); ctx.db.close(); });

describe("auth flow", () => {
  it("first registered user becomes admin; later registration is closed by default", async () => {
    ctx = makeApp();
    const r1 = await ctx.register("alice");
    expect(r1.statusCode).toBe(201);
    expect(r1.json().user.role).toBe("admin");
    expect(JSON.stringify(r1.json())).not.toMatch(/hash|password/i);
    const r2 = await ctx.register("bob");
    expect(r2.statusCode).toBe(403);
    expect(r2.json().error.code).toBe("registration_closed");
  });
  it("allows extra registrations as role=user when enabled", async () => {
    ctx = makeApp({ allowRegistration: true });
    await ctx.register("alice");
    const r = await ctx.register("bob");
    expect(r.statusCode).toBe(201);
    expect(r.json().user.role).toBe("user");
  });
  it("login sets an HttpOnly SameSite cookie and /me works; logout invalidates the session", async () => {
    ctx = makeApp();
    await ctx.register("alice");
    const { res, cookie } = await ctx.login("alice");
    expect(res.statusCode).toBe(200);
    const sc = String(res.headers["set-cookie"]);
    expect(sc).toMatch(/HttpOnly/); expect(sc).toMatch(/SameSite=Lax/);
    const me = await ctx.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(me.json().user.username).toBe("alice");
    await ctx.app.inject({ method: "POST", url: "/api/auth/logout", headers: { ...ctx.H, cookie } });
    const after = await ctx.app.inject({ method: "GET", url: "/api/auth/me", headers: { cookie } });
    expect(after.statusCode).toBe(401);
  });
  it("wrong password and unknown user give the same generic error", async () => {
    ctx = makeApp();
    await ctx.register("alice");
    const a = await ctx.login("alice", "wrong-password-1");
    const b = await ctx.login("nobody", "wrong-password-1");
    expect(a.res.statusCode).toBe(401);
    expect(b.res.statusCode).toBe(401);
    expect(a.res.json()).toEqual(b.res.json());
  });
  it("rate limits repeated failed logins", async () => {
    ctx = makeApp();
    await ctx.register("alice");
    const codes: number[] = [];
    for (let i = 0; i < 12; i++) codes.push((await ctx.login("alice", "wrong-password-1")).res.statusCode);
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
    // even the right password is blocked while limited
    expect((await ctx.login("alice")).res.statusCode).toBe(429);
  });
  it("validates input", async () => {
    ctx = makeApp();
    expect((await ctx.register("a")).statusCode).toBe(400);
    expect((await ctx.register("alice", "short")).statusCode).toBe(400);
    expect((await ctx.register("bad name!")).statusCode).toBe(400);
  });
  it("reports setup state honestly", async () => {
    ctx = makeApp();
    expect((await ctx.app.inject({ url: "/api/auth/config" })).json()).toMatchObject({ mode: "password", firstUserSetup: true, registrationOpen: true });
    await ctx.register("alice");
    expect((await ctx.app.inject({ url: "/api/auth/config" })).json()).toMatchObject({ firstUserSetup: false, registrationOpen: false });
  });
});

describe("projects API", () => {
  it("CRUD with pagination and search", async () => {
    ctx = makeApp();
    const h = await ctx.authed("alice");
    const c = await ctx.app.inject({ method: "POST", url: "/api/projects", headers: h, payload: { name: "  Shop  ", description: "demo" } });
    expect(c.statusCode).toBe(201);
    const p = c.json().project;
    expect(p.name).toBe("Shop");
    for (let i = 0; i < 3; i++) await ctx.app.inject({ method: "POST", url: "/api/projects", headers: h, payload: { name: `Extra ${i}` } });
    const list = await ctx.app.inject({ url: "/api/projects?pageSize=2&page=2", headers: { cookie: h.cookie } });
    expect(list.json()).toMatchObject({ total: 4, page: 2, pageSize: 2 });
    expect(list.json().items.length).toBe(2);
    const found = await ctx.app.inject({ url: "/api/projects?q=shop", headers: { cookie: h.cookie } });
    expect(found.json().items.map((x: { id: string }) => x.id)).toEqual([p.id]);
    const patched = await ctx.app.inject({ method: "PATCH", url: `/api/projects/${p.id}`, headers: h, payload: { description: "new" } });
    expect(patched.json().project.description).toBe("new");
    expect((await ctx.app.inject({ method: "DELETE", url: `/api/projects/${p.id}`, headers: h })).statusCode).toBe(204);
    expect((await ctx.app.inject({ url: `/api/projects/${p.id}`, headers: { cookie: h.cookie } })).statusCode).toBe(404);
  });
  it("conflicts on duplicate names and validates bodies", async () => {
    ctx = makeApp();
    const h = await ctx.authed("alice");
    await ctx.app.inject({ method: "POST", url: "/api/projects", headers: h, payload: { name: "X" } });
    expect((await ctx.app.inject({ method: "POST", url: "/api/projects", headers: h, payload: { name: "X" } })).statusCode).toBe(409);
    expect((await ctx.app.inject({ method: "POST", url: "/api/projects", headers: h, payload: { name: "" } })).statusCode).toBe(400);
    expect((await ctx.app.inject({ method: "POST", url: "/api/projects", headers: h, payload: { name: "Y", extra: 1 } })).statusCode).toBe(400);
    expect((await ctx.app.inject({ url: "/api/projects/not-a-uuid", headers: { cookie: h.cookie } })).statusCode).toBe(400);
  });
});

describe("dashboard summary", () => {
  it("reports real counts and null for unimplemented subsystems", async () => {
    ctx = makeApp();
    const h = await ctx.authed("alice");
    let s = (await ctx.app.inject({ url: "/api/dashboard/summary", headers: { cookie: h.cookie } })).json();
    expect(s.totalProjects).toBe(0);
    expect(s.recentProjects).toEqual([]);
    expect(s.totalTestRuns).toBeNull(); expect(s.passedTests).toBeNull(); expect(s.failedTests).toBeNull(); expect(s.criticalDefects).toBeNull();
    await ctx.app.inject({ method: "POST", url: "/api/projects", headers: h, payload: { name: "P1" } });
    s = (await ctx.app.inject({ url: "/api/dashboard/summary", headers: { cookie: h.cookie } })).json();
    expect(s.totalProjects).toBe(1);
    expect(s.recentActivity.map((a: { action: string }) => a.action)).toContain("project.create");
  });
});

describe("local mode", () => {
  it("works without login and refuses non-loopback hosts", async () => {
    ctx = makeApp({ authMode: "local" });
    const r = await ctx.app.inject({ method: "POST", url: "/api/projects", headers: ctx.H, payload: { name: "L" } });
    expect(r.statusCode).toBe(201);
    expect((await ctx.app.inject({ method: "POST", url: "/api/auth/login", headers: ctx.H, payload: { username: "local", password: "x" } })).statusCode).toBe(404);
    const { loadConfig } = await import("../../apps/api/src/config.ts");
    expect(() => loadConfig({ TESTPILOT_AUTH_MODE: "local", TESTPILOT_API_HOST: "0.0.0.0" })).toThrow(/loopback/);
    expect(() => loadConfig({ TESTPILOT_AUTH_MODE: "local" })).not.toThrow();
  });
});
