import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join, dirname } from "node:path";
import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";
import type { Db } from "@testpilot/database";
import * as R from "@testpilot/database";

export interface ScreenshotDiff { name: string; status: "identical" | "changed" | "size-changed" | "new" | "missing"; diffRatio: number; diffArtifactId?: string }
export interface MetricChange { metric: string; before: number; after: number; changePct: number; regression: boolean }
export interface Comparison {
  baseRunId: string; newRunId: string;
  defects: { new: { id: string; title: string; severity: string }[]; resolved: { id: string; title: string; severity: string }[]; persistent: number };
  tests: { regressed: { key: string; from: string; to: string }[]; improved: { key: string; from: string; to: string }[]; unchanged: number; notComparable: number };
  metrics: MetricChange[]; screenshots: ScreenshotDiff[];
  trend: { runId: string; createdAt: string; passed: number; failed: number }[];
}

const COMPARABLE = new Set(["PASSED", "FAILED"]);
/** Compares two runs of the same project. Only tests that actually ran in both (PASSED/FAILED) are compared. */
export function compareRuns(db: Db, storageDir: string, projectId: string, baseRunId: string, newRunId: string, opts: { writeDiffs?: boolean } = {}): Comparison {
  const base = R.getRun(db, baseRunId), next = R.getRun(db, newRunId);
  if (!base || !next || base.projectId !== projectId || next.projectId !== projectId) throw new Error("runs must belong to the project");
  const be = new Map(R.listExecutions(db, baseRunId).map((e) => [e.caseKey, e])); const ne = new Map(R.listExecutions(db, newRunId).map((e) => [e.caseKey, e]));
  const tests: Comparison["tests"] = { regressed: [], improved: [], unchanged: 0, notComparable: 0 };
  for (const [k, n] of ne) { const b = be.get(k); if (!b || !COMPARABLE.has(b.status) || !COMPARABLE.has(n.status)) { tests.notComparable++; continue; } if (b.status === n.status) tests.unchanged++; else if (b.status === "PASSED") tests.regressed.push({ key: k, from: b.status, to: n.status }); else tests.improved.push({ key: k, from: b.status, to: n.status }); }
  const bd = new Map(R.defectsSeenInRun(db, baseRunId).map((d) => [d.id, d])); const nd = new Map(R.defectsSeenInRun(db, newRunId).map((d) => [d.id, d]));
  const testedNew = new Set([...ne.values()].filter((e) => COMPARABLE.has(e.status)).map((e) => e.caseKey));
  const defects: Comparison["defects"] = { new: [], resolved: [], persistent: 0 };
  for (const [id, d] of nd) { if (bd.has(id)) defects.persistent++; else defects.new.push({ id, title: d.title, severity: d.severity }); }
  for (const [id, d] of bd) if (!nd.has(id) && testedNew.has(d.caseKey)) defects.resolved.push({ id, title: d.title, severity: d.severity });
  // metric regression: >20% and a meaningful absolute change
  const metrics: MetricChange[] = [];
  for (const [k, n] of ne) { const b = be.get(k); if (!b) continue; const bm = (b.details.metrics ?? {}) as Record<string, number>; const nm = (n.details.metrics ?? {}) as Record<string, number>;
    for (const [m, after] of Object.entries(nm)) { const before = bm[m]; if (typeof before !== "number" || typeof after !== "number" || before === 0) continue; const pct = ((after - before) / before) * 100;
      const lowerIsBetter = /Ms$|bytes|requests/.test(m); const regression = lowerIsBetter ? pct > 20 && after - before > (m.endsWith("Ms") ? 50 : m.endsWith("bytes") ? 20480 : 3) : /^lighthouse\./.test(m) ? pct < -10 : false;
      if (Math.abs(pct) >= 5) metrics.push({ metric: m, before, after, changePct: Math.round(pct * 10) / 10, regression }); } }
  const screenshots = compareScreenshots(db, storageDir, baseRunId, newRunId, !!opts.writeDiffs);
  const runs = R.listRuns(db, (db.raw.prepare("SELECT owner_id o FROM projects WHERE id = ?").get(projectId) as { o: string }).o, { projectId, page: 1, pageSize: 10 }).items.filter((r) => r.status === "COMPLETED").reverse();
  const trend = runs.map((r) => { const ex = R.listExecutions(db, r.id); return { runId: r.id, createdAt: r.createdAt, passed: ex.filter((e) => e.status === "PASSED").length, failed: ex.filter((e) => e.status === "FAILED").length }; });
  return { baseRunId, newRunId, defects, tests, metrics, screenshots, trend };
}

function compareScreenshots(db: Db, storageDir: string, baseRunId: string, newRunId: string, write: boolean): ScreenshotDiff[] {
  const bs = new Map(R.listArtifacts(db, baseRunId).filter((a) => a.kind === "screenshot").map((a) => [a.name, a]));
  const ns = R.listArtifacts(db, newRunId).filter((a) => a.kind === "screenshot"); const out: ScreenshotDiff[] = [];
  for (const n of ns) {
    const b = bs.get(n.name); if (!b) { out.push({ name: n.name, status: "new", diffRatio: 0 }); continue; } bs.delete(n.name);
    try {
      const A = PNG.sync.read(readFileSync(join(storageDir, b.relPath))); const B = PNG.sync.read(readFileSync(join(storageDir, n.relPath)));
      if (A.width !== B.width || A.height !== B.height) { out.push({ name: n.name, status: "size-changed", diffRatio: 1 }); continue; }
      const diff = new PNG({ width: A.width, height: A.height });
      const px = pixelmatch(A.data, B.data, diff.data, A.width, A.height, { threshold: 0.1 });
      const ratio = px / (A.width * A.height); let artId: string | undefined;
      if (write && px > 0) { const buf = PNG.sync.write(diff); const rel = join("artifacts", newRunId, `diff-${n.name}`); const dest = join(storageDir, rel); mkdirSync(dirname(dest), { recursive: true }); writeFileSync(dest, buf); artId = R.addArtifact(db, { runId: newRunId, executionId: null, kind: "screenshot-diff", name: `diff-${n.name}`, relPath: rel, size: buf.length, sha256: createHash("sha256").update(buf).digest("hex"), mime: "image/png" }).id; }
      out.push({ name: n.name, status: px === 0 ? "identical" : "changed", diffRatio: Math.round(ratio * 10000) / 10000, diffArtifactId: artId });
    } catch { out.push({ name: n.name, status: "changed", diffRatio: 1 }); }
  }
  for (const name of bs.keys()) out.push({ name, status: "missing", diffRatio: 0 });
  return out;
}
