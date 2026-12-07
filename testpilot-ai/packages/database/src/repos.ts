import { randomUUID } from "node:crypto";
import type { Db } from "./index.ts";
import type { Severity, TestStatus, DefectStatus } from "@testpilot/shared";

type Row = Record<string, unknown>;
const now = () => new Date().toISOString();
const j = (v: unknown) => JSON.stringify(v ?? null);
const p = <T>(s: unknown, d: T): T => { try { return JSON.parse(String(s)) as T; } catch { return d; } };
const txDepth = new WeakMap<Db, number>();
/** Transaction helper; nested calls join the outer transaction (a failure anywhere rolls everything back). */
export const tx = <T>(db: Db, fn: () => T): T => {
  const depth = txDepth.get(db) ?? 0;
  if (depth > 0) return fn();
  db.raw.exec("BEGIN"); txDepth.set(db, 1);
  try { const r = fn(); db.raw.exec("COMMIT"); return r; } catch (e) { db.raw.exec("ROLLBACK"); throw e; } finally { txDepth.set(db, 0); }
};

// ---------------- versions ----------------
export interface VersionDTO {
  id: string; projectId: string; versionNumber: number; label: string; archiveName: string; archiveSize: number; archiveSha256: string;
  fileCount: number; totalBytes: number; skippedSecretCount: number; skippedOtherCount: number; createdAt: string;
}
const versionRow = (r: Row): VersionDTO => ({
  id: r.id as string, projectId: r.project_id as string, versionNumber: r.version_number as number, label: r.label as string,
  archiveName: r.archive_name as string, archiveSize: r.archive_size as number, archiveSha256: r.archive_sha256 as string,
  fileCount: r.file_count as number, totalBytes: r.total_bytes as number, skippedSecretCount: r.skipped_secret_count as number,
  skippedOtherCount: r.skipped_other_count as number, createdAt: r.created_at as string,
});
export interface TechDTO { kind: string; name: string; confidence: "high" | "medium" | "low"; evidence: string[]; details: Record<string, unknown> }

export function addVersion(db: Db, v: Omit<VersionDTO, "createdAt" | "versionNumber"> & { files: { path: string; size: number; sha256: string }[]; techs: TechDTO[]; analysis: unknown }): VersionDTO {
  return tx(db, () => {
    const n = ((db.raw.prepare("SELECT COALESCE(MAX(version_number),0) m FROM project_versions WHERE project_id = ?").get(v.projectId) as Row).m as number) + 1;
    const t = now();
    db.raw.prepare("INSERT INTO project_versions (id, project_id, version_number, label, archive_name, archive_size, archive_sha256, file_count, total_bytes, skipped_secret_count, skipped_other_count, analysis_json, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(v.id, v.projectId, n, v.label, v.archiveName, v.archiveSize, v.archiveSha256, v.fileCount, v.totalBytes, v.skippedSecretCount, v.skippedOtherCount, j(v.analysis), t);
    const f = db.raw.prepare("INSERT INTO uploaded_files (id, version_id, path, size, sha256) VALUES (?,?,?,?,?)");
    for (const x of v.files) f.run(randomUUID(), v.id, x.path, x.size, x.sha256);
    const d = db.raw.prepare("INSERT INTO detected_technologies (id, version_id, kind, name, confidence, evidence, details) VALUES (?,?,?,?,?,?,?)");
    for (const x of v.techs) d.run(randomUUID(), v.id, x.kind, x.name, x.confidence, j(x.evidence), j(x.details));
    return { ...v, versionNumber: n, createdAt: t };
  });
}
export const listVersions = (db: Db, projectId: string): VersionDTO[] =>
  (db.raw.prepare("SELECT * FROM project_versions WHERE project_id = ? ORDER BY version_number DESC").all(projectId) as Row[]).map(versionRow);
export const getVersion = (db: Db, projectId: string, id: string): VersionDTO | null => {
  const r = db.raw.prepare("SELECT * FROM project_versions WHERE id = ? AND project_id = ?").get(id, projectId) as Row | undefined;
  return r ? versionRow(r) : null;
};
export const latestVersion = (db: Db, projectId: string): VersionDTO | null => listVersions(db, projectId)[0] ?? null;
export const getAnalysis = <T>(db: Db, versionId: string): T | null => {
  const r = db.raw.prepare("SELECT analysis_json a FROM project_versions WHERE id = ?").get(versionId) as Row | undefined;
  return r?.a ? p<T | null>(r.a, null) : null;
};
export const getTechs = (db: Db, versionId: string): TechDTO[] =>
  (db.raw.prepare("SELECT * FROM detected_technologies WHERE version_id = ? ORDER BY kind, name").all(versionId) as Row[])
    .map((r) => ({ kind: r.kind as string, name: r.name as string, confidence: r.confidence as TechDTO["confidence"], evidence: p(r.evidence, []), details: p(r.details, {}) }));
export const listVersionFiles = (db: Db, versionId: string): { path: string; size: number }[] =>
  (db.raw.prepare("SELECT path, size FROM uploaded_files WHERE version_id = ? ORDER BY path").all(versionId) as Row[]).map((r) => ({ path: r.path as string, size: r.size as number }));
export const storageUsed = (db: Db, ownerId: string): number =>
  Number((db.raw.prepare("SELECT COALESCE(SUM(v.total_bytes),0) s FROM project_versions v JOIN projects p ON p.id = v.project_id WHERE p.owner_id = ?").get(ownerId) as Row).s);

// ---------------- plans & cases ----------------
export interface CaseDTO {
  id: string; planId: string; key: string; category: string; name: string; description: string; preconditions: string[]; steps: string[];
  expected: string; requiredTools: string[]; risk: "LOW" | "MEDIUM" | "HIGH"; engine: string; params: Record<string, unknown>;
  requires: { isolation?: boolean; network?: boolean; targetUrl?: boolean }; support: "SUPPORTED" | "UNSUPPORTED"; unsupportedReason: string | null;
  enabled: boolean; status: TestStatus;
}
export interface PlanDTO { id: string; projectId: string; versionId: string; status: "DRAFT" | "APPROVED"; createdAt: string; approvedAt: string | null; cases?: CaseDTO[] }
const caseRow = (r: Row): CaseDTO => ({
  id: r.id as string, planId: r.plan_id as string, key: r.key as string, category: r.category as string, name: r.name as string, description: r.description as string,
  preconditions: p(r.preconditions, []), steps: p(r.steps, []), expected: r.expected as string, requiredTools: p(r.required_tools, []), risk: r.risk as CaseDTO["risk"],
  engine: r.engine as string, params: p(r.params, {}), requires: p(r.requires, {}), support: r.support as CaseDTO["support"], unsupportedReason: (r.unsupported_reason as string) ?? null,
  enabled: !!r.enabled, status: r.status as TestStatus,
});
const planRow = (r: Row): PlanDTO => ({ id: r.id as string, projectId: r.project_id as string, versionId: r.version_id as string, status: r.status as PlanDTO["status"], createdAt: r.created_at as string, approvedAt: (r.approved_at as string) ?? null });

export function createPlan(db: Db, projectId: string, versionId: string, cases: Omit<CaseDTO, "id" | "planId" | "status">[]): PlanDTO {
  return tx(db, () => {
    const id = randomUUID(); const t = now();
    db.raw.prepare("INSERT INTO test_plans (id, project_id, version_id, status, created_at) VALUES (?,?,?,?,?)").run(id, projectId, versionId, "DRAFT", t);
    const ins = db.raw.prepare("INSERT INTO test_cases (id, plan_id, key, category, name, description, preconditions, steps, expected, required_tools, risk, engine, params, requires, support, unsupported_reason, enabled) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
    for (const c of cases) ins.run(randomUUID(), id, c.key, c.category, c.name, c.description, j(c.preconditions), j(c.steps), c.expected, j(c.requiredTools), c.risk, c.engine, j(c.params), j(c.requires), c.support, c.unsupportedReason, c.enabled ? 1 : 0);
    return { id, projectId, versionId, status: "DRAFT", createdAt: t, approvedAt: null };
  });
}
export const listPlans = (db: Db, projectId: string): PlanDTO[] =>
  (db.raw.prepare("SELECT * FROM test_plans WHERE project_id = ? ORDER BY created_at DESC, rowid DESC").all(projectId) as Row[]).map(planRow);
export function getPlan(db: Db, projectId: string, id: string): PlanDTO | null {
  const r = db.raw.prepare("SELECT * FROM test_plans WHERE id = ? AND project_id = ?").get(id, projectId) as Row | undefined;
  if (!r) return null;
  return { ...planRow(r), cases: (db.raw.prepare("SELECT * FROM test_cases WHERE plan_id = ? ORDER BY category, key").all(id) as Row[]).map(caseRow) };
}
export function updatePlanCases(db: Db, planId: string, changes: { key: string; enabled: boolean }[]): void {
  tx(db, () => { const u = db.raw.prepare("UPDATE test_cases SET enabled = ? WHERE plan_id = ? AND key = ?"); for (const c of changes) u.run(c.enabled ? 1 : 0, planId, c.key); });
}
export const approvePlan = (db: Db, id: string) => { db.raw.prepare("UPDATE test_plans SET status = 'APPROVED', approved_at = ? WHERE id = ?").run(now(), id); };
export const setCaseStatus = (db: Db, caseId: string, status: TestStatus) => { db.raw.prepare("UPDATE test_cases SET status = ? WHERE id = ?").run(status, caseId); };

// ---------------- runs ----------------
export interface RunDTO {
  id: string; projectId: string; versionId: string; planId: string; status: "QUEUED" | "RUNNING" | "COMPLETED" | "CANCELLED" | "FAILED";
  options: Record<string, unknown>; environment: Record<string, unknown>; currentTest: string | null; totalCases: number; finishedCases: number;
  error: string | null; createdAt: string; startedAt: string | null; finishedAt: string | null;
}
const runRow = (r: Row): RunDTO => ({
  id: r.id as string, projectId: r.project_id as string, versionId: r.version_id as string, planId: r.plan_id as string, status: r.status as RunDTO["status"],
  options: p(r.options, {}), environment: p(r.environment, {}), currentTest: (r.current_test as string) ?? null, totalCases: r.total_cases as number,
  finishedCases: r.finished_cases as number, error: (r.error as string) ?? null, createdAt: r.created_at as string, startedAt: (r.started_at as string) ?? null, finishedAt: (r.finished_at as string) ?? null,
});
export function createRun(db: Db, r: { projectId: string; versionId: string; planId: string; options: unknown; totalCases: number }): RunDTO {
  const id = randomUUID(); const t = now();
  db.raw.prepare("INSERT INTO test_runs (id, project_id, version_id, plan_id, status, options, total_cases, created_at) VALUES (?,?,?,?,?,?,?,?)").run(id, r.projectId, r.versionId, r.planId, "QUEUED", j(r.options), r.totalCases, t);
  return getRun(db, id)!;
}
export const getRun = (db: Db, id: string): RunDTO | null => { const r = db.raw.prepare("SELECT * FROM test_runs WHERE id = ?").get(id) as Row | undefined; return r ? runRow(r) : null; };
export function listRuns(db: Db, ownerId: string, o: { projectId?: string; page: number; pageSize: number }): { items: RunDTO[]; total: number } {
  const where = "p.owner_id = ?" + (o.projectId ? " AND r.project_id = ?" : "");
  const args: (string | number)[] = o.projectId ? [ownerId, o.projectId] : [ownerId];
  const total = Number((db.raw.prepare(`SELECT COUNT(*) c FROM test_runs r JOIN projects p ON p.id = r.project_id WHERE ${where}`).get(...args) as Row).c);
  const rows = db.raw.prepare(`SELECT r.* FROM test_runs r JOIN projects p ON p.id = r.project_id WHERE ${where} ORDER BY r.created_at DESC, r.rowid DESC LIMIT ? OFFSET ?`).all(...args, o.pageSize, (o.page - 1) * o.pageSize) as Row[];
  return { items: rows.map(runRow), total };
}
export function updateRun(db: Db, id: string, patch: Partial<{ status: RunDTO["status"]; currentTest: string | null; finishedCases: number; error: string | null; environment: unknown; startedAt: string; finishedAt: string }>): void {
  const sets: string[] = []; const args: (string | number | null)[] = [];
  const map: Record<string, string> = { status: "status", currentTest: "current_test", finishedCases: "finished_cases", error: "error", startedAt: "started_at", finishedAt: "finished_at" };
  for (const [k, col] of Object.entries(map)) if (k in patch) { sets.push(`${col} = ?`); args.push((patch as Record<string, string | number | null>)[k] ?? null); }
  if ("environment" in patch) { sets.push("environment = ?"); args.push(j(patch.environment)); }
  if (sets.length) db.raw.prepare(`UPDATE test_runs SET ${sets.join(", ")} WHERE id = ?`).run(...args, id);
}
export interface ExecutionDTO { id: string; runId: string; caseId: string; caseKey: string; category: string; name: string; status: TestStatus; message: string; details: Record<string, unknown>; durationMs: number | null; startedAt: string | null; finishedAt: string | null }
const execRow = (r: Row): ExecutionDTO => ({
  id: r.id as string, runId: r.run_id as string, caseId: r.case_id as string, caseKey: r.case_key as string, category: r.category as string, name: r.name as string, status: r.status as TestStatus,
  message: r.message as string, details: p(r.details, {}), durationMs: (r.duration_ms as number) ?? null, startedAt: (r.started_at as string) ?? null, finishedAt: (r.finished_at as string) ?? null,
});
export function saveExecution(db: Db, e: { runId: string; caseId: string; caseKey: string; category: string; name: string; status: TestStatus; message: string; details: unknown; durationMs: number | null; startedAt: string; finishedAt: string }): ExecutionDTO {
  const id = randomUUID();
  db.raw.prepare("INSERT OR REPLACE INTO test_executions (id, run_id, case_id, case_key, category, name, status, message, details, duration_ms, started_at, finished_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, e.runId, e.caseId, e.caseKey, e.category, e.name, e.status, e.message, j(e.details), e.durationMs, e.startedAt, e.finishedAt);
  return execRow(db.raw.prepare("SELECT * FROM test_executions WHERE id = ?").get(id) as Row);
}
export const listExecutions = (db: Db, runId: string): ExecutionDTO[] =>
  (db.raw.prepare("SELECT * FROM test_executions WHERE run_id = ? ORDER BY category, case_key").all(runId) as Row[]).map(execRow);
export interface ArtifactDTO { id: string; runId: string; executionId: string | null; kind: string; name: string; relPath: string; size: number; sha256: string; mime: string; createdAt: string }
const artRow = (r: Row): ArtifactDTO => ({ id: r.id as string, runId: r.run_id as string, executionId: (r.execution_id as string) ?? null, kind: r.kind as string, name: r.name as string, relPath: r.rel_path as string, size: r.size as number, sha256: r.sha256 as string, mime: r.mime as string, createdAt: r.created_at as string });
export function addArtifact(db: Db, a: Omit<ArtifactDTO, "id" | "createdAt">): ArtifactDTO {
  const id = randomUUID(); const t = now();
  db.raw.prepare("INSERT INTO test_artifacts (id, run_id, execution_id, kind, name, rel_path, size, sha256, mime, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id, a.runId, a.executionId, a.kind, a.name, a.relPath, a.size, a.sha256, a.mime, t);
  return { ...a, id, createdAt: t };
}
export const listArtifacts = (db: Db, runId: string): ArtifactDTO[] => (db.raw.prepare("SELECT * FROM test_artifacts WHERE run_id = ? ORDER BY created_at, rowid").all(runId) as Row[]).map(artRow);
export const getArtifact = (db: Db, id: string): ArtifactDTO | null => { const r = db.raw.prepare("SELECT * FROM test_artifacts WHERE id = ?").get(id) as Row | undefined; return r ? artRow(r) : null; };
export const addLog = (db: Db, runId: string, stream: string, line: string) => { db.raw.prepare("INSERT INTO run_logs (run_id, stream, line, created_at) VALUES (?,?,?,?)").run(runId, stream, line.slice(0, 2000), now()); };
export const listLogs = (db: Db, runId: string, afterId = 0, limit = 500): { id: number; stream: string; line: string; createdAt: string }[] =>
  (db.raw.prepare("SELECT * FROM run_logs WHERE run_id = ? AND id > ? ORDER BY id LIMIT ?").all(runId, afterId, limit) as Row[]).map((r) => ({ id: r.id as number, stream: r.stream as string, line: r.line as string, createdAt: r.created_at as string }));
export function runCounts(db: Db, ownerId: string): { runs: number; passed: number; failed: number } {
  const runs = Number((db.raw.prepare("SELECT COUNT(*) c FROM test_runs r JOIN projects p ON p.id = r.project_id WHERE p.owner_id = ?").get(ownerId) as Row).c);
  const q = (s: string) => Number((db.raw.prepare(`SELECT COUNT(*) c FROM test_executions e JOIN test_runs r ON r.id = e.run_id JOIN projects p ON p.id = r.project_id WHERE p.owner_id = ? AND e.status = ?`).get(ownerId, s) as Row).c);
  return { runs, passed: q("PASSED"), failed: q("FAILED") };
}
export function recentRunStats(db: Db, ownerId: string, limit: number): { runId: string; projectName: string; createdAt: string; counts: Record<string, number> }[] {
  const runs = db.raw.prepare("SELECT r.id, r.created_at, p.name FROM test_runs r JOIN projects p ON p.id = r.project_id WHERE p.owner_id = ? AND r.status = 'COMPLETED' ORDER BY r.created_at DESC LIMIT ?").all(ownerId, limit) as Row[];
  return runs.reverse().map((r) => {
    const counts: Record<string, number> = {};
    for (const c of db.raw.prepare("SELECT status, COUNT(*) c FROM test_executions WHERE run_id = ? GROUP BY status").all(r.id as string) as Row[]) counts[c.status as string] = Number(c.c);
    return { runId: r.id as string, projectName: r.name as string, createdAt: r.created_at as string, counts };
  });
}

// ---------------- defects ----------------
export interface DefectDTO {
  id: string; projectId: string; fingerprint: string; title: string; description: string; category: string; severity: Severity; affected: string; caseKey: string;
  status: DefectStatus; suggestedFix: string; rootCauseHint: string; analysisSource: string; firstRunId: string | null; latestRunId: string | null;
  firstDetectedAt: string; latestDetectedAt: string; occurrences: number; retestResult: string | null; retestRunId: string | null;
}
const defRow = (r: Row): DefectDTO => ({
  id: r.id as string, projectId: r.project_id as string, fingerprint: r.fingerprint as string, title: r.title as string, description: r.description as string, category: r.category as string,
  severity: r.severity as Severity, affected: r.affected as string, caseKey: r.case_key as string, status: r.status as DefectStatus, suggestedFix: r.suggested_fix as string,
  rootCauseHint: r.root_cause_hint as string, analysisSource: r.analysis_source as string, firstRunId: (r.first_run_id as string) ?? null, latestRunId: (r.latest_run_id as string) ?? null,
  firstDetectedAt: r.first_detected_at as string, latestDetectedAt: r.latest_detected_at as string, occurrences: r.occurrences as number, retestResult: (r.retest_result as string) ?? null, retestRunId: (r.retest_run_id as string) ?? null,
});
export const getDefectByFingerprint = (db: Db, projectId: string, fp: string): DefectDTO | null => { const r = db.raw.prepare("SELECT * FROM defects WHERE project_id = ? AND fingerprint = ?").get(projectId, fp) as Row | undefined; return r ? defRow(r) : null; };
export function insertDefect(db: Db, d: Omit<DefectDTO, "id" | "occurrences" | "retestResult" | "retestRunId" | "firstDetectedAt" | "latestDetectedAt" | "status">): DefectDTO {
  const id = randomUUID(); const t = now();
  db.raw.prepare("INSERT INTO defects (id, project_id, fingerprint, title, description, category, severity, affected, case_key, status, suggested_fix, root_cause_hint, analysis_source, first_run_id, latest_run_id, first_detected_at, latest_detected_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(id, d.projectId, d.fingerprint, d.title, d.description, d.category, d.severity, d.affected, d.caseKey, "OPEN", d.suggestedFix, d.rootCauseHint, d.analysisSource, d.firstRunId, d.latestRunId, t, t);
  return defRow(db.raw.prepare("SELECT * FROM defects WHERE id = ?").get(id) as Row);
}
export function touchDefect(db: Db, id: string, runId: string): void {
  // A defect seen again after being resolved is reopened: the fix did not hold.
  db.raw.prepare("UPDATE defects SET latest_run_id = ?, latest_detected_at = ?, occurrences = occurrences + 1, status = CASE WHEN status = 'RESOLVED' THEN 'OPEN' ELSE status END WHERE id = ?").run(runId, now(), id);
}
export function listDefects(db: Db, ownerId: string, f: { projectId?: string; severity?: string; status?: string; category?: string; q?: string; page: number; pageSize: number }): { items: DefectDTO[]; total: number } {
  const w = ["p.owner_id = ?"]; const a: (string | number)[] = [ownerId];
  if (f.projectId) { w.push("d.project_id = ?"); a.push(f.projectId); }
  if (f.severity) { w.push("d.severity = ?"); a.push(f.severity); }
  if (f.status) { w.push("d.status = ?"); a.push(f.status); }
  if (f.category) { w.push("d.category = ?"); a.push(f.category); }
  if (f.q) { w.push("(d.title LIKE ? ESCAPE '\\' OR d.affected LIKE ? ESCAPE '\\' OR d.description LIKE ? ESCAPE '\\')"); const l = `%${f.q.replace(/[\\%_]/g, (c) => "\\" + c)}%`; a.push(l, l, l); }
  const where = w.join(" AND ");
  const total = Number((db.raw.prepare(`SELECT COUNT(*) c FROM defects d JOIN projects p ON p.id = d.project_id WHERE ${where}`).get(...a) as Row).c);
  const rows = db.raw.prepare(`SELECT d.* FROM defects d JOIN projects p ON p.id = d.project_id WHERE ${where} ORDER BY CASE d.severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 WHEN 'LOW' THEN 3 ELSE 4 END, d.latest_detected_at DESC LIMIT ? OFFSET ?`).all(...a, f.pageSize, (f.page - 1) * f.pageSize) as Row[];
  return { items: rows.map(defRow), total };
}
export function getDefectOwned(db: Db, ownerId: string, id: string): DefectDTO | null {
  const r = db.raw.prepare("SELECT d.* FROM defects d JOIN projects p ON p.id = d.project_id WHERE d.id = ? AND p.owner_id = ?").get(id, ownerId) as Row | undefined;
  return r ? defRow(r) : null;
}
export const setDefectStatus = (db: Db, id: string, status: DefectStatus) => { db.raw.prepare("UPDATE defects SET status = ? WHERE id = ?").run(status, id); };
export const setRetest = (db: Db, id: string, result: string, runId: string) => { db.raw.prepare("UPDATE defects SET retest_result = ?, retest_run_id = ? WHERE id = ?").run(result, runId, id); };
export function addEvidence(db: Db, e: { defectId: string; runId: string; kind: string; content: string; artifactId?: string | null }): void {
  db.raw.prepare("INSERT INTO defect_evidence (id, defect_id, run_id, kind, content, artifact_id, created_at) VALUES (?,?,?,?,?,?,?)").run(randomUUID(), e.defectId, e.runId, e.kind, e.content.slice(0, 4000), e.artifactId ?? null, now());
}
export const listEvidence = (db: Db, defectId: string): { id: string; runId: string; kind: string; content: string; artifactId: string | null; createdAt: string }[] =>
  (db.raw.prepare("SELECT * FROM defect_evidence WHERE defect_id = ? ORDER BY created_at, rowid").all(defectId) as Row[]).map((r) => ({ id: r.id as string, runId: r.run_id as string, kind: r.kind as string, content: r.content as string, artifactId: (r.artifact_id as string) ?? null, createdAt: r.created_at as string }));
export const defectsSeenInRun = (db: Db, runId: string): DefectDTO[] =>
  (db.raw.prepare("SELECT DISTINCT d.* FROM defects d JOIN defect_evidence e ON e.defect_id = d.id WHERE e.run_id = ?").all(runId) as Row[]).map(defRow);
export const countCritical = (db: Db, ownerId: string): number => Number((db.raw.prepare("SELECT COUNT(*) c FROM defects d JOIN projects p ON p.id = d.project_id WHERE p.owner_id = ? AND d.severity = 'CRITICAL' AND d.status IN ('OPEN','IN_PROGRESS')").get(ownerId) as Row).c);

// ---------------- reports ----------------
export interface ReportDTO { id: string; projectId: string; runId: string; format: "html" | "pdf" | "json"; relPath: string; size: number; sha256: string; createdAt: string }
const repRow = (r: Row): ReportDTO => ({ id: r.id as string, projectId: r.project_id as string, runId: r.run_id as string, format: r.format as ReportDTO["format"], relPath: r.rel_path as string, size: r.size as number, sha256: r.sha256 as string, createdAt: r.created_at as string });
export function saveReport(db: Db, r: Omit<ReportDTO, "id" | "createdAt">): ReportDTO {
  const id = randomUUID(); const t = now();
  db.raw.prepare("INSERT OR REPLACE INTO reports (id, project_id, run_id, format, rel_path, size, sha256, created_at) VALUES (?,?,?,?,?,?,?,?)").run(id, r.projectId, r.runId, r.format, r.relPath, r.size, r.sha256, t);
  return { ...r, id, createdAt: t };
}
export const listReports = (db: Db, ownerId: string, projectId?: string): ReportDTO[] =>
  (db.raw.prepare(`SELECT r.* FROM reports r JOIN projects p ON p.id = r.project_id WHERE p.owner_id = ? ${projectId ? "AND r.project_id = ?" : ""} ORDER BY r.created_at DESC`).all(...(projectId ? [ownerId, projectId] : [ownerId])) as Row[]).map(repRow);
export const getReportOwned = (db: Db, ownerId: string, id: string): ReportDTO | null => {
  const r = db.raw.prepare("SELECT r.* FROM reports r JOIN projects p ON p.id = r.project_id WHERE r.id = ? AND p.owner_id = ?").get(id, ownerId) as Row | undefined;
  return r ? repRow(r) : null;
};
