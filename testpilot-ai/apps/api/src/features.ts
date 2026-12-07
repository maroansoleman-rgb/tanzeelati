import type { FastifyInstance, FastifyRequest } from "fastify";
import multipart from "@fastify/multipart";
import { z } from "zod";
import { createWriteStream, mkdirSync, rmSync, existsSync, statSync, createReadStream } from "node:fs";
import { join, resolve, sep, basename } from "node:path";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { DEFECT_STATUSES, LIMITS, SEVERITIES, type ProjectDTO, type PublicUser } from "@testpilot/shared";
import type { Db } from "@testpilot/database";
import * as R from "@testpilot/database";
import { ImportError } from "@testpilot/project-importer";
import { RunManager, createPlanForVersion, detectEnvironment, type EnvironmentInfo } from "@testpilot/test-orchestrator";
import { ingestRun, compareRuns, severityDistribution } from "@testpilot/defect-manager";
import { generateReport } from "@testpilot/report-generator";
import { analyzeFinding, createProvider, loadAiConfig } from "@testpilot/ai-analyzer";
import type { Config } from "./config.ts";
import { HttpError } from "./server.ts";
import { ingestArchive, QuotaError } from "./services.ts";

export interface ServerDeps { env?: EnvironmentInfo; manager?: RunManager }
interface Ctx {
  config: Config; db: Db; deps: ServerDeps;
  requireUser(req: FastifyRequest): PublicUser;
  loadProject(req: FastifyRequest): { user: PublicUser; project: ProjectDTO };
  audit(req: FastifyRequest, action: string, extra?: { targetType?: string; targetId?: string; details?: unknown }): void;
}

const uuid = z.string().uuid();
const page = z.object({ page: z.coerce.number().int().min(1).default(1), pageSize: z.coerce.number().int().min(1).max(LIMITS.pageSizeMax).default(LIMITS.pageSizeDefault) });
const runBody = z.object({
  planId: uuid,
  categories: z.array(z.string().max(40)).max(30).optional(),
  caseKeys: z.array(z.string().max(120)).max(500).optional(),
  targetUrl: z.string().url().max(500).optional(),
  targetAuthorized: z.boolean().default(false),
  allowNetworkChecks: z.boolean().default(false),
}).strict();

export function registerFeatureRoutes(app: FastifyInstance, ctx: Ctx): void {
  const { config, db, deps, requireUser, loadProject, audit } = ctx;
  const storage = config.storageDir;
  mkdirSync(join(config.dataDir, "uploads"), { recursive: true });
  void app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 1, fields: 5, parts: 8, fieldSize: 200 } });

  let envP: Promise<EnvironmentInfo> | null = null;
  const getEnv = () => (envP ??= deps.env ? Promise.resolve(deps.env) : detectEnvironment());
  let mgr: RunManager | null = deps.manager ?? null;
  const getManager = async () => (mgr ??= new RunManager({ db, storageDir: storage, hideDirs: [config.dataDir], env: await getEnv(), onFinished: (id) => { ingestRun(db, id); } }));

  /** Owner check for anything hanging off a run; foreign and unknown ids are indistinguishable. */
  const ownedRun = (req: FastifyRequest, id: string) => {
    const user = requireUser(req); const run = R.getRun(db, uuid.parse(id));
    const project = run && db.getProject(user.id, run.projectId);
    if (!run || !project) { audit(req, "access.not_found", { targetType: "run", targetId: id }); throw new HttpError(404, "not_found", "Run not found."); }
    return { user, run, project };
  };
  const safeFile = (rel: string) => { const p = resolve(storage, rel); if (!p.startsWith(resolve(storage) + sep) || !existsSync(p)) throw new HttpError(404, "not_found", "File not found."); return p; };
  const sendFile = (reply: import("fastify").FastifyReply, path: string, name: string, mime: string, inline = false) => {
    const safeMime = /^(image\/(png|jpeg|webp)|application\/(json|pdf)|text\/plain)$/.test(mime) ? mime : "application/octet-stream";
    return reply.header("content-type", safeMime).header("content-length", statSync(path).size)
      .header("content-disposition", `${inline && safeMime.startsWith("image/") ? "inline" : "attachment"}; filename="${basename(name).replace(/[^A-Za-z0-9._-]/g, "_")}"`)
      .header("content-security-policy", "sandbox; default-src 'none'").send(createReadStream(path));
  };

  // ---- environment & capabilities ----
  app.get("/api/environment", async (req) => {
    requireUser(req); const env = await getEnv(); const ai = loadAiConfig();
    return { isolation: env.isolation, tools: env.tools, limits: env.limits, node: env.node, platform: env.platform, ai: { provider: ai.provider, enabled: ai.provider !== "none" } };
  });

  // ---- upload & versions ----
  app.post("/api/projects/:id/upload", async (req, reply) => {
    const { user, project } = loadProject(req);
    if (!req.isMultipart()) throw new HttpError(415, "multipart_required", "Send the ZIP as multipart/form-data.");
    const tmp = join(config.dataDir, "uploads", `${randomUUID()}.zip`);
    const ac = new AbortController(); const onClose = () => { if (!reply.sent) ac.abort(); }; req.raw.on("close", onClose);
    try {
      const part = await req.file();
      if (!part || part.fieldname !== "file") throw new HttpError(400, "file_required", "A `file` field is required.");
      if (!/\.zip$/i.test(part.filename || "")) throw new HttpError(400, "zip_required", "Only .zip files are accepted.");
      const label = String((part.fields.label as { value?: string } | undefined)?.value ?? "").trim().slice(0, 80) || (part.filename ?? "upload").slice(0, 80);
      await pipeline(part.file, createWriteStream(tmp, { flags: "wx", mode: 0o600 }));
      if (part.file.truncated) throw new ImportError("ARCHIVE_TOO_LARGE", "Archive is larger than the allowed size.");
      const size = statSync(tmp).size;
      const res = await ingestArchive(db, storage, { ownerId: user.id, projectId: project.id, zipPath: tmp, archiveName: (part.filename ?? "upload.zip").replace(/[^\w.\- ]/g, "_").slice(0, 120), archiveSize: size, label, signal: ac.signal, quotaBytes: config.quotaBytes });
      audit(req, "version.upload", { targetType: "project", targetId: project.id, details: { versionId: res.version.id, files: res.version.fileCount, skippedSecrets: res.version.skippedSecretCount } });
      return reply.code(201).send({ version: res.version, techs: R.getTechs(db, res.version.id), skipped: res.skipped.slice(0, 200) });
    } catch (e) {
      audit(req, "version.upload.rejected", { targetType: "project", targetId: project.id, details: { reason: e instanceof ImportError ? e.code : e instanceof QuotaError ? "quota" : "error" } });
      if (e instanceof ImportError) throw new HttpError(e.code === "CANCELLED" ? 499 : e.code === "ARCHIVE_TOO_LARGE" || e.code === "FILE_TOO_LARGE" || e.code === "TOTAL_TOO_LARGE" ? 413 : 422, e.code.toLowerCase(), e.message);
      if (e instanceof QuotaError) throw new HttpError(413, "quota_exceeded", "Storage quota exceeded.");
      if ((e as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") throw new HttpError(413, "archive_too_large", "Archive is larger than the allowed size.");
      throw e;
    } finally { req.raw.off("close", onClose); rmSync(tmp, { force: true }); }
  });

  app.get("/api/projects/:id/versions", async (req) => ({ items: R.listVersions(db, loadProject(req).project.id) }));
  app.get("/api/projects/:id/versions/:versionId", async (req) => {
    const { project } = loadProject(req); const v = R.getVersion(db, project.id, uuid.parse((req.params as { versionId: string }).versionId));
    if (!v) throw new HttpError(404, "not_found", "Version not found.");
    return { version: v, techs: R.getTechs(db, v.id), analysis: R.getAnalysis(db, v.id), files: R.listVersionFiles(db, v.id).slice(0, 2000) };
  });

  // ---- test plans ----
  app.post("/api/projects/:id/versions/:versionId/test-plan", async (req, reply) => {
    const { project } = loadProject(req); const v = R.getVersion(db, project.id, uuid.parse((req.params as { versionId: string }).versionId));
    if (!v) throw new HttpError(404, "not_found", "Version not found.");
    const plan = createPlanForVersion(db, storage, project.id, v.id, await getEnv());
    audit(req, "plan.create", { targetType: "plan", targetId: plan.id });
    return reply.code(201).send({ plan: R.getPlan(db, project.id, plan.id), adapters: plan.adapters });
  });
  app.get("/api/projects/:id/test-plans", async (req) => ({ items: R.listPlans(db, loadProject(req).project.id) }));
  app.get("/api/projects/:id/test-plans/:planId", async (req) => {
    const { project } = loadProject(req); const plan = R.getPlan(db, project.id, uuid.parse((req.params as { planId: string }).planId));
    if (!plan) throw new HttpError(404, "not_found", "Plan not found."); return { plan };
  });
  app.patch("/api/projects/:id/test-plans/:planId", async (req) => {
    const { project } = loadProject(req); const plan = R.getPlan(db, project.id, uuid.parse((req.params as { planId: string }).planId));
    if (!plan) throw new HttpError(404, "not_found", "Plan not found.");
    const body = z.object({ cases: z.array(z.object({ key: z.string().max(120), enabled: z.boolean() })).max(500).optional(), approve: z.boolean().optional() }).strict().parse(req.body);
    const known = new Set(plan.cases!.map((c) => c.key));
    if (body.cases?.some((c) => !known.has(c.key))) throw new HttpError(400, "unknown_case", "Unknown test case key.");
    R.tx(db, () => { if (body.cases) R.updatePlanCases(db, plan.id, body.cases); if (body.approve) R.approvePlan(db, plan.id); });
    audit(req, body.approve ? "plan.approve" : "plan.update", { targetType: "plan", targetId: plan.id });
    return { plan: R.getPlan(db, project.id, plan.id) };
  });

  // ---- runs ----
  app.post("/api/projects/:id/runs", async (req, reply) => {
    const { project } = loadProject(req); const body = runBody.parse(req.body);
    const plan = R.getPlan(db, project.id, body.planId);
    if (!plan) throw new HttpError(404, "not_found", "Plan not found.");
    if (plan.status !== "APPROVED") throw new HttpError(409, "plan_not_approved", "Approve the test plan before running it.");
    if (body.targetUrl) {
      if (!/^https?:$/.test(new URL(body.targetUrl).protocol)) throw new HttpError(400, "bad_target", "Target must be http(s).");
      if (!body.targetAuthorized) throw new HttpError(400, "target_not_authorized", "Confirm you are authorized to test this target.");
    }
    const options = { ...body, targetUrl: body.targetUrl };
    const selected = plan.cases!.filter((c) => (c.enabled || c.support === "UNSUPPORTED") && (!body.caseKeys || body.caseKeys.includes(c.key)) && (!body.categories || body.categories.includes(c.category)));
    if (!selected.length) throw new HttpError(400, "nothing_selected", "No test cases selected.");
    const run = R.createRun(db, { projectId: project.id, versionId: plan.versionId, planId: plan.id, options, totalCases: selected.length });
    audit(req, "run.start", { targetType: "run", targetId: run.id, details: { cases: selected.length, hasTarget: !!body.targetUrl } });
    (await getManager()).enqueue(run.id);
    return reply.code(202).send({ run });
  });

  app.get("/api/test-runs", async (req) => {
    const user = requireUser(req); const q = page.extend({ projectId: uuid.optional() }).parse(req.query);
    const { items, total } = R.listRuns(db, user.id, q); return { items, total, page: q.page, pageSize: q.pageSize };
  });
  app.get("/api/test-runs/:id", async (req) => {
    const { run, project } = ownedRun(req, (req.params as { id: string }).id);
    const executions = R.listExecutions(db, run.id);
    const counts: Record<string, number> = {}; for (const e of executions) counts[e.status] = (counts[e.status] ?? 0) + 1;
    return { run, projectName: project.name, executions, counts, artifacts: R.listArtifacts(db, run.id).map(({ relPath: _r, ...a }) => a), defects: R.defectsSeenInRun(db, run.id) };
  });
  app.get("/api/test-runs/:id/logs", async (req) => {
    const { run } = ownedRun(req, (req.params as { id: string }).id);
    const q = z.object({ after: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    return { items: R.listLogs(db, run.id, q.after, 500), status: run.status };
  });
  app.post("/api/test-runs/:id/cancel", async (req) => {
    const { run } = ownedRun(req, (req.params as { id: string }).id);
    const ok = (await getManager()).cancel(run.id);
    if (!ok) throw new HttpError(409, "not_cancellable", "Run is not queued or running.");
    audit(req, "run.cancel", { targetType: "run", targetId: run.id }); return { ok: true };
  });
  app.get("/api/artifacts/:id", async (req, reply) => {
    const user = requireUser(req); const a = R.getArtifact(db, uuid.parse((req.params as { id: string }).id));
    const run = a && R.getRun(db, a.runId); const owned = run && db.getProject(user.id, run.projectId);
    if (!a || !owned) throw new HttpError(404, "not_found", "Artifact not found.");
    return sendFile(reply, safeFile(a.relPath), a.name, a.mime, true);
  });

  // ---- defects ----
  app.get("/api/defects", async (req) => {
    const user = requireUser(req);
    const q = page.extend({ projectId: uuid.optional(), severity: z.enum(SEVERITIES).optional(), status: z.enum(DEFECT_STATUSES).optional(), category: z.string().max(40).optional(), q: z.string().max(100).optional() }).parse(req.query);
    const { items, total } = R.listDefects(db, user.id, q);
    return { items, total, page: q.page, pageSize: q.pageSize, severity: severityDistribution(items) };
  });
  const ownedDefect = (req: FastifyRequest) => {
    const user = requireUser(req); const d = R.getDefectOwned(db, user.id, uuid.parse((req.params as { id: string }).id));
    if (!d) { audit(req, "access.not_found", { targetType: "defect", targetId: String((req.params as { id: string }).id) }); throw new HttpError(404, "not_found", "Defect not found."); }
    return d;
  };
  app.get("/api/defects/:id", async (req) => { const d = ownedDefect(req); return { defect: d, evidence: R.listEvidence(db, d.id) }; });
  app.patch("/api/defects/:id", async (req) => {
    const d = ownedDefect(req); const b = z.object({ status: z.enum(DEFECT_STATUSES) }).strict().parse(req.body);
    R.setDefectStatus(db, d.id, b.status); audit(req, "defect.status", { targetType: "defect", targetId: d.id, details: { status: b.status } });
    return { defect: R.getDefectOwned(db, requireUser(req).id, d.id) };
  });
  app.post("/api/defects/:id/retest", async (req, reply) => {
    const d = ownedDefect(req); const run0 = d.latestRunId ? R.getRun(db, d.latestRunId) : null;
    if (!run0) throw new HttpError(409, "no_source_run", "No run to retest from.");
    const plan = R.getPlan(db, d.projectId, run0.planId); if (!plan) throw new HttpError(409, "no_plan", "Plan no longer exists.");
    const options = { ...(run0.options as object), caseKeys: [d.caseKey], retestOf: d.id };
    const run = R.createRun(db, { projectId: d.projectId, versionId: run0.versionId, planId: plan.id, options, totalCases: 1 });
    audit(req, "defect.retest", { targetType: "defect", targetId: d.id, details: { runId: run.id } });
    (await getManager()).enqueue(run.id); return reply.code(202).send({ run });
  });
  app.post("/api/defects/:id/ai-suggestion", async (req) => {
    const d = ownedDefect(req); const cfg = loadAiConfig(); const provider = createProvider(cfg);
    if (!provider) throw new HttpError(409, "ai_disabled", "No AI provider is configured. Built-in rule-based suggestions are always shown.");
    const b = z.object({ consent: z.literal(true) }).strict().safeParse(req.body);
    if (!b.success) throw new HttpError(400, "consent_required", "Explicit consent is required for each AI request.");
    const finding = { title: d.title, description: d.description, severity: d.severity };
    audit(req, "ai.suggest", { targetType: "defect", targetId: d.id, details: { provider: provider.id } });
    return { suggestion: await provider.suggest({ finding }), provider: provider.id, rules: analyzeFinding(finding, { caseKey: d.caseKey, category: d.category }) };
  });

  // ---- reports & comparison ----
  app.post("/api/test-runs/:id/reports", async (req, reply) => {
    const { user, run } = ownedRun(req, (req.params as { id: string }).id);
    if (!["COMPLETED", "FAILED", "CANCELLED"].includes(run.status)) throw new HttpError(409, "run_not_finished", "Run has not finished.");
    const b = z.object({ format: z.enum(["html", "pdf", "json"]), locale: z.enum(["en", "ar"]).default("en") }).strict().parse(req.body);
    try {
      const rep = await generateReport(db, storage, user.id, run.id, b.format, b.locale);
      audit(req, "report.generate", { targetType: "run", targetId: run.id, details: { format: b.format } });
      return reply.code(201).send({ report: { ...rep, relPath: undefined } });
    } catch (e) {
      if (b.format === "pdf") throw new HttpError(503, "pdf_unavailable", "PDF export needs Chromium, which is not available here. Use HTML or JSON.");
      throw e;
    }
  });
  app.get("/api/reports", async (req) => {
    const user = requireUser(req); const q = z.object({ projectId: uuid.optional() }).parse(req.query);
    return { items: R.listReports(db, user.id, q.projectId).map(({ relPath: _r, ...r }) => r) };
  });
  app.get("/api/reports/:id/download", async (req, reply) => {
    const user = requireUser(req); const r = R.getReportOwned(db, user.id, uuid.parse((req.params as { id: string }).id));
    if (!r) throw new HttpError(404, "not_found", "Report not found.");
    const mime = r.format === "json" ? "application/json" : r.format === "pdf" ? "application/pdf" : "text/html";
    const path = safeFile(r.relPath);
    return reply.header("content-type", mime).header("content-disposition", `attachment; filename="testpilot-report-${r.runId.slice(0, 8)}.${r.format}"`)
      .header("content-security-policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:").send(createReadStream(path));
  });
  app.get("/api/projects/:id/compare", async (req) => {
    const { project } = loadProject(req); const q = z.object({ base: uuid, next: uuid }).parse(req.query);
    try { return { comparison: compareRuns(db, storage, project.id, q.base, q.next) }; }
    catch { throw new HttpError(404, "not_found", "Run not found."); }
  });
}
