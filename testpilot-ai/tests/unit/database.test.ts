import { describe, expect, it } from "vitest";
import { ConflictError, openDatabase } from "@testpilot/database";

const mk = () => openDatabase(":memory:");

describe("migrations", () => {
  it("applies once and is idempotent", () => {
    const db = mk();
    expect(db.migrate()).toEqual([]);
    const names = (db.raw.prepare("SELECT name FROM schema_migrations").all() as { name: string }[]).map((r) => r.name);
    expect(names).toEqual(["001_init.sql", "002_versions.sql", "003_testing.sql", "004_defects_reports.sql"]);
  });
  it("enforces foreign keys", () => {
    const db = mk();
    expect(() => db.createProject("missing-user", "p", "")).toThrow();
  });
});

describe("users and sessions", () => {
  it("rejects duplicate usernames case-insensitively", () => {
    const db = mk();
    db.createUser("Alice", "h", "user");
    expect(() => db.createUser("alice", "h", "user")).toThrow(ConflictError);
  });
  it("expired sessions are not returned", () => {
    const db = mk();
    const u = db.createUser("bob", "h", "user");
    db.createSession("live", u.id, 60_000);
    db.createSession("dead", u.id, -1000);
    expect(db.findSessionUser("live")?.id).toBe(u.id);
    expect(db.findSessionUser("dead")).toBeNull();
  });
  it("deleting a user cascades to sessions and projects", () => {
    const db = mk();
    const u = db.createUser("carol", "h", "user");
    db.createSession("t", u.id, 60_000);
    db.createProject(u.id, "p", "");
    db.raw.prepare("DELETE FROM users WHERE id = ?").run(u.id);
    expect(db.findSessionUser("t")).toBeNull();
    expect(db.countProjects(u.id)).toBe(0);
  });
});

describe("projects", () => {
  it("scopes every operation to the owner", () => {
    const db = mk();
    const a = db.createUser("a", "h", "user"), b = db.createUser("b", "h", "user");
    const p = db.createProject(a.id, "Shop", "desc");
    expect(db.getProject(b.id, p.id)).toBeNull();
    expect(db.updateProject(b.id, p.id, { name: "x" })).toBeNull();
    expect(db.deleteProject(b.id, p.id)).toBe(false);
    expect(db.getProject(a.id, p.id)?.name).toBe("Shop");
  });
  it("enforces unique names per owner but not across owners", () => {
    const db = mk();
    const a = db.createUser("a", "h", "user"), b = db.createUser("b", "h", "user");
    db.createProject(a.id, "Same", "");
    expect(() => db.createProject(a.id, "Same", "")).toThrow(ConflictError);
    expect(db.createProject(b.id, "Same", "").name).toBe("Same");
  });
  it("paginates and searches, treating LIKE wildcards literally", () => {
    const db = mk();
    const a = db.createUser("a", "h", "user");
    for (let i = 0; i < 7; i++) db.createProject(a.id, `proj-${i}`, "");
    db.createProject(a.id, "100%_done", "");
    const p1 = db.listProjects(a.id, { page: 1, pageSize: 5 });
    const p2 = db.listProjects(a.id, { page: 2, pageSize: 5 });
    expect(p1.total).toBe(8);
    expect(p1.items.length).toBe(5);
    expect(p2.items.length).toBe(3);
    expect(new Set([...p1.items, ...p2.items].map((p) => p.id)).size).toBe(8);
    expect(db.listProjects(a.id, { q: "%", page: 1, pageSize: 10 }).total).toBe(1);
    expect(db.listProjects(a.id, { q: "proj-3", page: 1, pageSize: 10 }).total).toBe(1);
  });
});

describe("audit", () => {
  it("stores events and hides login failures from recent activity", () => {
    const db = mk();
    const a = db.createUser("a", "h", "user");
    db.audit({ userId: a.id, action: "project.create", details: { x: 1 } });
    db.audit({ userId: a.id, action: "auth.login.failure" });
    expect(db.recentActivity(a.id, 10).map((e) => e.action)).toEqual(["project.create"]);
  });
});
