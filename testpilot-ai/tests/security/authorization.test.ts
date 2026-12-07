import { afterEach, describe, expect, it } from "vitest";
import { makeApp } from "../helpers/app.ts";

let ctx: ReturnType<typeof makeApp>;
afterEach(async () => { await ctx.app.close(); ctx.db.close(); });

async function twoUsers() {
  ctx = makeApp({ allowRegistration: true });
  const a = await ctx.authed("alice");
  const b = await ctx.authed("bob");
  return { a, b };
}

describe("authentication required", () => {
  it.each([
    ["GET", "/api/projects"], ["GET", "/api/dashboard/summary"], ["GET", "/api/auth/me"],
    ["GET", "/api/projects/00000000-0000-4000-8000-000000000000"],
  ])("%s %s -> 401 without a session", async (method, url) => {
    ctx = makeApp();
    const r = await ctx.app.inject({ method: method as "GET", url });
    expect(r.statusCode).toBe(401);
  });
  it("rejects forged and expired session cookies", async () => {
    ctx = makeApp();
    await ctx.register("alice");
    expect((await ctx.app.inject({ url: "/api/projects", headers: { cookie: "tp_session=forged" } })).statusCode).toBe(401);
    const u = ctx.db.findUserByUsername("alice")!;
    ctx.db.createSession("deadbeef", u.id, -1000);
    const { hashToken } = await import("@testpilot/security-policy");
    ctx.db.createSession(hashToken("expired-token"), u.id, -1000);
    expect((await ctx.app.inject({ url: "/api/projects", headers: { cookie: "tp_session=expired-token" } })).statusCode).toBe(401);
  });
});

describe("object-level authorization", () => {
  it("a user cannot read, modify or delete another user's project (404, not 403)", async () => {
    const { a, b } = await twoUsers();
    const p = (await ctx.app.inject({ method: "POST", url: "/api/projects", headers: a, payload: { name: "Private" } })).json().project;
    expect((await ctx.app.inject({ url: `/api/projects/${p.id}`, headers: { cookie: b.cookie } })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "PATCH", url: `/api/projects/${p.id}`, headers: b, payload: { name: "hacked" } })).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "DELETE", url: `/api/projects/${p.id}`, headers: b })).statusCode).toBe(404);
    expect((await ctx.app.inject({ url: "/api/projects", headers: { cookie: b.cookie } })).json().total).toBe(0);
    expect((await ctx.app.inject({ url: `/api/projects/${p.id}`, headers: { cookie: a.cookie } })).json().project.name).toBe("Private");
  });
  it("attempts on foreign objects are audited", async () => {
    const { a, b } = await twoUsers();
    const p = (await ctx.app.inject({ method: "POST", url: "/api/projects", headers: a, payload: { name: "Private" } })).json().project;
    await ctx.app.inject({ url: `/api/projects/${p.id}`, headers: { cookie: b.cookie } });
    const row = ctx.db.raw.prepare("SELECT action, target_id FROM audit_logs WHERE action = 'access.not_found'").get() as { target_id: string };
    expect(row.target_id).toBe(p.id);
  });
});

describe("CSRF", () => {
  it("rejects state-changing requests without the custom header, even with a valid session", async () => {
    ctx = makeApp();
    const h = await ctx.authed("alice");
    expect((await ctx.app.inject({ method: "POST", url: "/api/projects", headers: { cookie: h.cookie }, payload: { name: "x" } })).statusCode).toBe(403);
    expect((await ctx.app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "alice", password: "correct-horse-battery" } })).statusCode).toBe(403);
  });
});

describe("secrets and error safety", () => {
  it("never stores or returns plaintext passwords or session tokens", async () => {
    ctx = makeApp();
    const r = await ctx.register("alice", "very-secret-password-123");
    const { cookie } = await ctx.login("alice", "very-secret-password-123");
    const token = cookie.split("=")[1]!;
    const dump = JSON.stringify([
      ctx.db.raw.prepare("SELECT * FROM users").all(), ctx.db.raw.prepare("SELECT * FROM sessions").all(), ctx.db.raw.prepare("SELECT * FROM audit_logs").all(),
    ]);
    expect(dump).not.toContain("very-secret-password-123");
    expect(dump).not.toContain(token);
    expect(r.body).not.toContain("very-secret-password-123");
  });
  it("audit details redact sensitive fields", async () => {
    ctx = makeApp();
    await ctx.register("alice");
    await ctx.login("alice", "wrong-password-1");
    const rows = ctx.db.raw.prepare("SELECT details FROM audit_logs").all() as { details: string }[];
    expect(rows.map((r) => r.details).join()).not.toContain("wrong-password-1");
  });
  it("unknown routes and malformed JSON return safe JSON errors without stack traces", async () => {
    ctx = makeApp();
    const nf = await ctx.app.inject({ url: "/api/nope" });
    expect(nf.statusCode).toBe(404);
    const bad = await ctx.app.inject({ method: "POST", url: "/api/auth/login", headers: { ...ctx.H, "content-type": "application/json" }, payload: "{not json" });
    expect(bad.statusCode).toBe(400);
    expect(bad.body).not.toMatch(/at .*\.ts|node_modules|stack/i);
  });
  it("internal failures return a generic 500", async () => {
    ctx = makeApp();
    const h = await ctx.authed("alice");
    ctx.db.raw.exec("DROP TABLE projects");
    const orig = console.error; console.error = () => {};
    const r = await ctx.app.inject({ url: "/api/projects", headers: { cookie: h.cookie } });
    console.error = orig;
    expect(r.statusCode).toBe(500);
    expect(r.json()).toEqual({ error: { code: "internal_error", message: "Internal server error." } });
  });
  it("oversized bodies are rejected", async () => {
    ctx = makeApp();
    const h = await ctx.authed("alice");
    const r = await ctx.app.inject({ method: "POST", url: "/api/projects", headers: h, payload: { name: "x", description: "a".repeat(70_000) } });
    expect(r.statusCode).toBe(413);
  });
  it("sets hardening headers", async () => {
    ctx = makeApp();
    const r = await ctx.app.inject({ url: "/api/health" });
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(r.headers["cache-control"]).toBe("no-store");
  });
});

describe("SQL injection resistance", () => {
  it("treats hostile search strings and names as data", async () => {
    ctx = makeApp();
    const h = await ctx.authed("alice");
    const evil = "x'; DROP TABLE projects;--";
    expect((await ctx.app.inject({ method: "POST", url: "/api/projects", headers: h, payload: { name: evil } })).statusCode).toBe(201);
    const r = await ctx.app.inject({ url: `/api/projects?q=${encodeURIComponent(evil)}`, headers: { cookie: h.cookie } });
    expect(r.json().total).toBe(1);
  });
});
