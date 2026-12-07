import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { z, ZodError } from "zod";
import { LIMITS, type DashboardSummary, type Page, type ProjectDTO, type PublicUser } from "@testpilot/shared";
import { ConflictError, type Db } from "@testpilot/database";
import * as R from "@testpilot/database";
import { RateLimiter, hashPassword, hashToken, newSessionToken, redact, verifyPassword } from "@testpilot/security-policy";
import type { Config } from "./config.ts";
import { registerFeatureRoutes, type ServerDeps } from "./features.ts";

declare module "fastify" { interface FastifyRequest { user: PublicUser | null } }

const COOKIE = "tp_session";
const CSRF_HEADER = "x-testpilot-csrf";

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

const username = z.string().trim().min(LIMITS.usernameMin).max(LIMITS.usernameMax).regex(/^[A-Za-z0-9_.-]+$/, "letters, digits, _ . - only");
const credentials = z.object({ username, password: z.string().min(LIMITS.passwordMin).max(LIMITS.passwordMax) }).strict();
const loginBody = z.object({ username: z.string().max(LIMITS.usernameMax), password: z.string().max(LIMITS.passwordMax) }).strict();
const projectCreate = z.object({
  name: z.string().trim().min(1).max(LIMITS.projectNameMax),
  description: z.string().trim().max(LIMITS.projectDescriptionMax).default(""),
}).strict();
const projectPatch = projectCreate.partial().strict().refine((v) => Object.keys(v).length > 0, "nothing to update");
const listQuery = z.object({
  q: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault),
});
const idParam = z.object({ id: z.string().uuid() });

export function buildServer(config: Config, db: Db, deps: ServerDeps = {}): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 64 * 1024, trustProxy: config.trustProxy });
  const loginLimiter = new RateLimiter(10, 15 * 60_000);
  const loginIpLimiter = new RateLimiter(50, 15 * 60_000);
  const registerLimiter = new RateLimiter(10, 60 * 60_000);
  // Verifying against a dummy hash for unknown users keeps login timing uniform.
  let dummyHash: Promise<string> | null = null;
  const getDummy = () => (dummyHash ??= hashPassword("not-a-real-password"));

  let localUser: PublicUser | null = null;
  const getLocalUser = async (): Promise<PublicUser> => {
    if (localUser) return localUser;
    const existing = db.findUserByUsername("local");
    localUser = existing ? { id: existing.id, username: existing.username, role: existing.role }
      : db.createUser("local", await hashPassword(newSessionToken()), "admin");
    return localUser;
  };

  app.decorateRequest("user", null);

  app.addHook("onRequest", async (req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("cache-control", "no-store");
    reply.header("referrer-policy", "no-referrer");
    req.user = null;
    // CSRF: browsers cannot add a custom header cross-site without a CORS preflight, which this API never grants.
    if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.headers[CSRF_HEADER] !== "1") {
      throw new HttpError(403, "csrf_required", "Missing CSRF header.");
    }
    if (config.authMode === "local") { req.user = await getLocalUser(); return; }
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) req.user = db.findSessionUser(hashToken(token));
  });

  app.setErrorHandler((err: unknown, req, reply) => {
    if (err instanceof HttpError) return send(reply, err.status, err.code, err.message);
    if (err instanceof ZodError) {
      return send(reply, 400, "validation_error", err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "));
    }
    if (err instanceof ConflictError) return send(reply, 409, err.message, err.message);
    const fe = err as { statusCode?: number; code?: string };
    if (fe.statusCode && fe.statusCode >= 400 && fe.statusCode < 500) return send(reply, fe.statusCode, "bad_request", "Invalid request.");
    // Never leak internals; log server-side only.
    console.error("[api] unhandled error on", req.method, req.url, err instanceof Error ? err.stack : err);
    return send(reply, 500, "internal_error", "Internal server error.");
  });
  app.setNotFoundHandler((_req, reply) => send(reply, 404, "not_found", "Not found."));

  const requireUser = (req: FastifyRequest): PublicUser => {
    if (!req.user) throw new HttpError(401, "unauthenticated", "Authentication required.");
    return req.user;
  };
  const audit = (req: FastifyRequest, action: string, extra: { userId?: string | null; targetType?: string; targetId?: string; details?: unknown } = {}) =>
    db.audit({ userId: extra.userId ?? req.user?.id ?? null, action, targetType: extra.targetType, targetId: extra.targetId, ip: req.ip, details: redact(extra.details) });

  const setCookie = (reply: FastifyReply, value: string, maxAgeSec: number) =>
    reply.header("set-cookie", `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${config.secureCookies ? "; Secure" : ""}`);

  // ---- health & auth ----
  app.get("/api/health", async () => ({ status: "ok" }));

  app.get("/api/auth/config", async () => ({
    mode: config.authMode,
    registrationOpen: config.authMode === "password" && (db.countUsers() === 0 || config.allowRegistration),
    firstUserSetup: config.authMode === "password" && db.countUsers() === 0,
  }));

  app.post("/api/auth/register", async (req, reply) => {
    if (config.authMode !== "password") throw new HttpError(404, "not_found", "Not found.");
    if (!registerLimiter.attempt(req.ip)) throw new HttpError(429, "rate_limited", "Too many attempts. Try again later.");
    const body = credentials.parse(req.body);
    const first = db.countUsers() === 0;
    if (!first && !config.allowRegistration) throw new HttpError(403, "registration_closed", "Registration is closed.");
    const user = db.createUser(body.username, await hashPassword(body.password), first ? "admin" : "user");
    audit(req, "auth.register", { userId: user.id, details: { username: user.username, role: user.role } });
    return reply.code(201).send({ user });
  });

  app.post("/api/auth/login", async (req, reply) => {
    if (config.authMode !== "password") throw new HttpError(404, "not_found", "Not found.");
    const body = loginBody.parse(req.body);
    const key = `${req.ip}|${body.username.toLowerCase()}`;
    if (!loginIpLimiter.attempt(req.ip) || !loginLimiter.attempt(key)) throw new HttpError(429, "rate_limited", "Too many attempts. Try again later.");
    const row = db.findUserByUsername(body.username);
    const ok = await verifyPassword(body.password, row ? row.passwordHash : await getDummy());
    if (!row || !ok) {
      audit(req, "auth.login.failure", { userId: null, details: { username: body.username.slice(0, LIMITS.usernameMax) } });
      throw new HttpError(401, "invalid_credentials", "Invalid username or password.");
    }
    loginLimiter.reset(key);
    const token = newSessionToken();
    db.createSession(hashToken(token), row.id, config.sessionTtlMs);
    db.purgeExpiredSessions();
    setCookie(reply, token, Math.floor(config.sessionTtlMs / 1000));
    audit(req, "auth.login.success", { userId: row.id });
    return { user: { id: row.id, username: row.username, role: row.role } };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const token = parseCookies(req.headers.cookie)[COOKIE];
    if (token) db.deleteSession(hashToken(token));
    if (req.user) audit(req, "auth.logout");
    setCookie(reply, "", 0);
    return { ok: true };
  });

  app.get("/api/auth/me", async (req) => ({ user: requireUser(req) }));

  // ---- projects ----
  app.post("/api/projects", async (req, reply) => {
    const user = requireUser(req);
    const body = projectCreate.parse(req.body);
    const p = db.createProject(user.id, body.name, body.description);
    audit(req, "project.create", { targetType: "project", targetId: p.id, details: { name: p.name } });
    return reply.code(201).send({ project: p });
  });

  app.get("/api/projects", async (req): Promise<Page<ProjectDTO>> => {
    const user = requireUser(req);
    const q = listQuery.parse(req.query);
    const { items, total } = db.listProjects(user.id, q);
    return { items, total, page: q.page, pageSize: q.pageSize };
  });

  // Unknown id and someone else's id both return 404, so existence is not revealed.
  const loadProject = (req: FastifyRequest) => {
    const user = requireUser(req);
    const { id } = idParam.parse(req.params);
    const p = db.getProject(user.id, id);
    if (!p) { audit(req, "access.not_found", { targetType: "project", targetId: id }); throw new HttpError(404, "not_found", "Project not found."); }
    return { user, project: p };
  };

  app.get("/api/projects/:id", async (req) => ({ project: loadProject(req).project }));

  app.patch("/api/projects/:id", async (req) => {
    const { user, project } = loadProject(req);
    const patch = projectPatch.parse(req.body);
    const updated = db.updateProject(user.id, project.id, patch)!;
    audit(req, "project.update", { targetType: "project", targetId: project.id });
    return { project: updated };
  });

  app.delete("/api/projects/:id", async (req, reply) => {
    const { user, project } = loadProject(req);
    db.deleteProject(user.id, project.id);
    audit(req, "project.delete", { targetType: "project", targetId: project.id, details: { name: project.name } });
    return reply.code(204).send();
  });

  // ---- dashboard: only real data; unimplemented subsystems report null ----
  app.get("/api/dashboard/summary", async (req): Promise<DashboardSummary> => {
    const user = requireUser(req);
    const c = R.runCounts(db, user.id);
    return {
      totalProjects: db.countProjects(user.id),
      totalTestRuns: c.runs, passedTests: c.passed, failedTests: c.failed, criticalDefects: R.countCritical(db, user.id),
      recentRuns: R.recentRunStats(db, user.id, 10),
      recentProjects: db.listProjects(user.id, { page: 1, pageSize: 5 }).items,
      recentActivity: db.recentActivity(user.id, 8),
    };
  });

  registerFeatureRoutes(app, { config, db, requireUser, loadProject, audit, deps });
  return app;
}

function send(reply: FastifyReply, status: number, code: string, message: string) {
  return reply.code(status).send({ error: { code, message } });
}

function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}
