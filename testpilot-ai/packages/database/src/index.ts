import { createRequire } from "node:module";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";
import { readdirSync, readFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import type { ProjectDTO, PublicUser, Role } from "@testpilot/shared";

// Loaded via require: bundlers/test runners (Vite) strip the "node:" prefix of this prefix-only builtin.
const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
type DatabaseSync = DatabaseSyncType;

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

export class ConflictError extends Error {}

export interface UserRow extends PublicUser { passwordHash: string; createdAt: string }
type Row = Record<string, unknown>;
const now = () => new Date().toISOString();

export function openDatabase(file: string): Db {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  const db = new Db(raw);
  db.migrate();
  return db;
}

export class Db {
  constructor(readonly raw: DatabaseSync) {}

  /** Applies pending numbered .sql files in order, each in a transaction. */
  migrate(): string[] {
    this.raw.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
    const done = new Set((this.raw.prepare("SELECT name FROM schema_migrations").all() as Row[]).map((r) => r.name as string));
    const applied: string[] = [];
    for (const f of readdirSync(MIGRATIONS_DIR).filter((n) => n.endsWith(".sql")).sort()) {
      if (done.has(f)) continue;
      this.raw.exec("BEGIN");
      try {
        this.raw.exec(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
        this.raw.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)").run(f, now());
        this.raw.exec("COMMIT");
        applied.push(f);
      } catch (e) { this.raw.exec("ROLLBACK"); throw e; }
    }
    return applied;
  }

  close(): void { this.raw.close(); }

  // ---- users ----
  countUsers(): number { return (this.raw.prepare("SELECT COUNT(*) c FROM users").get() as Row).c as number; }

  createUser(username: string, passwordHash: string, role: Role): PublicUser {
    const id = randomUUID();
    try {
      this.raw.prepare("INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?,?,?,?,?)").run(id, username, passwordHash, role, now());
    } catch (e) {
      if (String(e).includes("UNIQUE")) throw new ConflictError("username_taken");
      throw e;
    }
    return { id, username, role };
  }

  findUserByUsername(username: string): UserRow | null {
    const r = this.raw.prepare("SELECT * FROM users WHERE username = ?").get(username) as Row | undefined;
    return r ? userRow(r) : null;
  }

  // ---- sessions ----
  createSession(tokenHash: string, userId: string, ttlMs: number): void {
    const t = Date.now();
    this.raw.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)")
      .run(tokenHash, userId, new Date(t).toISOString(), new Date(t + ttlMs).toISOString());
  }
  findSessionUser(tokenHash: string): PublicUser | null {
    const r = this.raw.prepare(
      "SELECT u.id, u.username, u.role FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?",
    ).get(tokenHash, now()) as Row | undefined;
    return r ? { id: r.id as string, username: r.username as string, role: r.role as Role } : null;
  }
  deleteSession(tokenHash: string): void { this.raw.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash); }
  purgeExpiredSessions(): void { this.raw.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now()); }

  // ---- projects (every query is scoped to its owner) ----
  createProject(ownerId: string, name: string, description: string): ProjectDTO {
    const id = randomUUID(); const t = now();
    try {
      this.raw.prepare("INSERT INTO projects (id, owner_id, name, description, created_at, updated_at) VALUES (?,?,?,?,?,?)").run(id, ownerId, name, description, t, t);
    } catch (e) {
      if (String(e).includes("UNIQUE")) throw new ConflictError("project_name_taken");
      throw e;
    }
    return { id, name, description, createdAt: t, updatedAt: t };
  }
  getProject(ownerId: string, id: string): ProjectDTO | null {
    const r = this.raw.prepare("SELECT * FROM projects WHERE id = ? AND owner_id = ?").get(id, ownerId) as Row | undefined;
    return r ? projectRow(r) : null;
  }
  listProjects(ownerId: string, opts: { q?: string; page: number; pageSize: number }): { items: ProjectDTO[]; total: number } {
    const like = `%${(opts.q ?? "").replace(/[\\%_]/g, (c) => "\\" + c)}%`;
    const total = (this.raw.prepare("SELECT COUNT(*) c FROM projects WHERE owner_id = ? AND name LIKE ? ESCAPE '\\'").get(ownerId, like) as Row).c as number;
    const rows = this.raw.prepare(
      "SELECT * FROM projects WHERE owner_id = ? AND name LIKE ? ESCAPE '\\' ORDER BY created_at DESC, id LIMIT ? OFFSET ?",
    ).all(ownerId, like, opts.pageSize, (opts.page - 1) * opts.pageSize) as Row[];
    return { items: rows.map(projectRow), total };
  }
  countProjects(ownerId: string): number { return (this.raw.prepare("SELECT COUNT(*) c FROM projects WHERE owner_id = ?").get(ownerId) as Row).c as number; }
  updateProject(ownerId: string, id: string, patch: { name?: string; description?: string }): ProjectDTO | null {
    const cur = this.getProject(ownerId, id);
    if (!cur) return null;
    const name = patch.name ?? cur.name; const description = patch.description ?? cur.description;
    try {
      this.raw.prepare("UPDATE projects SET name = ?, description = ?, updated_at = ? WHERE id = ? AND owner_id = ?").run(name, description, now(), id, ownerId);
    } catch (e) {
      if (String(e).includes("UNIQUE")) throw new ConflictError("project_name_taken");
      throw e;
    }
    return this.getProject(ownerId, id);
  }
  deleteProject(ownerId: string, id: string): boolean {
    return Number(this.raw.prepare("DELETE FROM projects WHERE id = ? AND owner_id = ?").run(id, ownerId).changes) > 0;
  }

  // ---- audit ----
  audit(e: { userId?: string | null; action: string; targetType?: string; targetId?: string; ip?: string; details?: unknown }): void {
    this.raw.prepare("INSERT INTO audit_logs (id, user_id, action, target_type, target_id, ip, details, created_at) VALUES (?,?,?,?,?,?,?,?)")
      .run(randomUUID(), e.userId ?? null, e.action, e.targetType ?? null, e.targetId ?? null, e.ip ?? null, JSON.stringify(e.details ?? {}), now());
  }
  recentActivity(userId: string, limit: number): { id: string; action: string; createdAt: string }[] {
    return (this.raw.prepare("SELECT id, action, created_at FROM audit_logs WHERE user_id = ? AND action NOT LIKE 'auth.login.failure%' ORDER BY created_at DESC, rowid DESC LIMIT ?").all(userId, limit) as Row[])
      .map((r) => ({ id: r.id as string, action: r.action as string, createdAt: r.created_at as string }));
  }
}

function userRow(r: Row): UserRow {
  return { id: r.id as string, username: r.username as string, role: r.role as Role, passwordHash: r.password_hash as string, createdAt: r.created_at as string };
}
function projectRow(r: Row): ProjectDTO {
  return { id: r.id as string, name: r.name as string, description: r.description as string, createdAt: r.created_at as string, updatedAt: r.updated_at as string };
}
export * from "./repos.ts";
