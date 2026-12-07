import { afterAll, describe, expect, it } from "vitest";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { PNG } from "pngjs";
import * as R from "@testpilot/database";
import { compareRuns, ingestRun, severityDistribution } from "@testpilot/defect-manager";
import { buildReportData, generateReport, renderHtml, esc } from "@testpilot/report-generator";
import { makePipeline } from "../helpers/pipeline.ts";

const STATIC = ["security.secrets", "security.patterns", "api.openapi", "db.sql-schema", "quality.js-syntax", "quality.deps", "quality.json", "security.inventory"];
const FIXED = { "config.js": "module.exports = { port: Number(process.env.PORT) };\n", "server.js": "const express = require('express');\nconst app = express();\napp.get('/health', (_q, r) => r.json({ status: 'ok' }));\napp.listen(3000);\n",
  "package.json": JSON.stringify({ name: "demo-node-api", version: "1.1.0", main: "server.js", dependencies: { express: "^4.19.0" } }), "package-lock.json": "{}\n",
  "openapi.yaml": "openapi: 3.0.3\ninfo: { title: Demo, version: '1.1' }\npaths:\n  /health:\n    get:\n      operationId: health\n      responses:\n        '200': { description: ok }\n", "db/schema.sql": "CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL);\n" };

describe("defects, regression and reports", async () => {
  const P = await makePipeline();
  afterAll(P.cleanup);
  let run1: string, run2: string, run3: string;

  it("stores deduplicated defects with evidence, analysis and search/filter", async () => {
    const v1 = (await P.upload("demo-node-api", "v1")).version; const plan = P.plan(v1.id);
    run1 = (await P.run(plan.id, v1.id, { caseKeys: STATIC })).id;
    const all = R.listDefects(P.db, P.user.id, { projectId: P.project.id, page: 1, pageSize: 100 });
    expect(all.total).toBeGreaterThan(5);
    const crit = R.listDefects(P.db, P.user.id, { severity: "CRITICAL", page: 1, pageSize: 20 }).items;
    expect(crit.some((d) => /AWS/.test(d.title))).toBe(true);
    const aws = crit.find((d) => /AWS/.test(d.title))!;
    expect(aws).toMatchObject({ status: "OPEN", category: "security", analysisSource: "rules", caseKey: "security.secrets" });
    expect(aws.suggestedFix).toMatch(/rotate/i); expect(aws.affected).toMatch(/config\.js:\d+/);
    const ev = R.listEvidence(P.db, aws.id); expect(ev.length).toBeGreaterThan(0); expect(JSON.stringify(ev)).not.toContain("AKIAIOSFODNN7EXAMPLE");
    expect(R.listDefects(P.db, P.user.id, { q: "operationId", page: 1, pageSize: 20 }).total).toBeGreaterThan(0);
    expect(R.listDefects(P.db, P.user.id, { status: "RESOLVED", page: 1, pageSize: 20 }).total).toBe(0);
    expect(R.getDefectOwned(P.db, "someone-else", aws.id)).toBeNull();
    // re-ingesting the same run is idempotent for counts of distinct defects
    const before = all.total; ingestRun(P.db, run1); expect(R.listDefects(P.db, P.user.id, { projectId: P.project.id, page: 1, pageSize: 100 }).total).toBe(before);
    expect(severityDistribution(all.items).CRITICAL).toBeGreaterThan(0);
  }, 90000);

  it("retest after a fix: resolved defects are detected, new run is preserved next to the old one", async () => {
    const v2 = (await P.upload("demo-node-api", "v2-fixed", FIXED)).version; const plan = P.plan(v2.id);
    run2 = (await P.run(plan.id, v2.id, { caseKeys: STATIC })).id;
    expect(R.getRun(P.db, run1)!.status).toBe("COMPLETED"); expect(R.getRun(P.db, run2)!.versionId).toBe(v2.id); expect(R.getRun(P.db, run1)!.versionId).not.toBe(v2.id);
    const cmp = compareRuns(P.db, P.storage, P.project.id, run1, run2);
    expect(cmp.defects.resolved.length).toBeGreaterThan(5);
    expect(cmp.defects.resolved.some((d) => /AWS/.test(d.title))).toBe(true);
    expect(cmp.tests.improved.map((t) => t.key)).toEqual(expect.arrayContaining(["security.secrets", "api.openapi", "db.sql-schema"]));
    expect(cmp.tests.regressed).toEqual([]);
    const resolved = R.listDefects(P.db, P.user.id, { status: "RESOLVED", page: 1, pageSize: 100 }).items;
    expect(resolved.length).toBeGreaterThan(5);
    expect(resolved.every((d) => d.retestResult === "NOT_REPRODUCED" && d.retestRunId === run2)).toBe(true);
  }, 90000);

  it("regression: a re-introduced problem reopens the old defect and is reported as new/regressed", async () => {
    const v3 = (await P.upload("demo-node-api", "v3-regressed", { ...FIXED, "config.js": 'module.exports = { awsAccessKey: "AKIAIOSFODNN7EXAMPLE" };\n' })).version; const plan = P.plan(v3.id);
    run3 = (await P.run(plan.id, v3.id, { caseKeys: STATIC })).id;
    const cmp = compareRuns(P.db, P.storage, P.project.id, run2, run3);
    expect(cmp.tests.regressed.map((t) => t.key)).toContain("security.secrets");
    expect(cmp.defects.new.some((d) => /AWS/.test(d.title))).toBe(true);
    const aws = R.listDefects(P.db, P.user.id, { q: "AWS", page: 1, pageSize: 5 }).items[0]!;
    expect(aws.status).toBe("OPEN"); expect(aws.occurrences).toBeGreaterThanOrEqual(2); expect(aws.retestResult).toBe("REPRODUCED");
    expect(cmp.trend.length).toBe(3);
    const status = R.getDefectOwned(P.db, P.user.id, aws.id)!; R.setDefectStatus(P.db, status.id, "IN_PROGRESS"); expect(R.getDefectOwned(P.db, P.user.id, aws.id)!.status).toBe("IN_PROGRESS");
  }, 90000);

  it("compares screenshots pixel-wise and writes a diff artifact", () => {
    const mk = (runId: string, name: string, color: [number, number, number], w = 40, h = 30) => {
      const png = new PNG({ width: w, height: h }); for (let i = 0; i < w * h; i++) { png.data[i * 4] = color[0]; png.data[i * 4 + 1] = color[1]; png.data[i * 4 + 2] = color[2]; png.data[i * 4 + 3] = 255; }
      const buf = PNG.sync.write(png); const rel = join("artifacts", runId, name); mkdirSync(join(P.storage, "artifacts", runId), { recursive: true }); writeFileSync(join(P.storage, rel), buf);
      R.addArtifact(P.db, { runId, executionId: null, kind: "screenshot", name, relPath: rel, size: buf.length, sha256: createHash("sha256").update(buf).digest("hex"), mime: "image/png" });
    };
    mk(run1, "same.png", [10, 20, 30]); mk(run3, "same.png", [10, 20, 30]); mk(run1, "diff.png", [0, 0, 0]); mk(run3, "diff.png", [255, 255, 255]);
    mk(run1, "size.png", [1, 1, 1], 40, 30); mk(run3, "size.png", [1, 1, 1], 50, 30); mk(run3, "added.png", [5, 5, 5]); mk(run1, "gone.png", [5, 5, 5]);
    const s = Object.fromEntries(compareRuns(P.db, P.storage, P.project.id, run1, run3, { writeDiffs: true }).screenshots.map((x) => [x.name, x]));
    expect(s["same.png"]!.status).toBe("identical"); expect(s["diff.png"]!.status).toBe("changed"); expect(s["diff.png"]!.diffRatio).toBe(1); expect(s["size.png"]!.status).toBe("size-changed"); expect(s["added.png"]!.status).toBe("new"); expect(s["gone.png"]!.status).toBe("missing");
    expect(R.getArtifact(P.db, s["diff.png"]!.diffArtifactId!)!.kind).toBe("screenshot-diff");
  });

  it("generates HTML, JSON and PDF reports with the required sections, escaping and disclaimer", async () => {
    // a hostile finding title must not become markup
    const e = R.listExecutions(P.db, run1).find((x) => x.caseKey === "security.patterns")!;
    const details = { ...e.details, findings: [...((e.details.findings as unknown[]) ?? []), { title: "<script>alert(1)</script>", description: "<img src=x onerror=alert(2)>", severity: "LOW", ruleId: "x.y", affected: "a.js:1" }] };
    P.db.raw.prepare("UPDATE test_executions SET details = ? WHERE id = ?").run(JSON.stringify(details), e.id); ingestRun(P.db, run1);
    const data = buildReportData(P.db, P.storage, P.user.id, run1, "en");
    expect(data.counts.FAILED).toBeGreaterThan(3); expect(data.counts.PASSED).toBeGreaterThan(0); expect(data.defects.length).toBeGreaterThan(5);
    expect(data.version!.skippedSecrets).toBe(1); expect(data.disclaimer).toMatch(/does not guarantee/); expect(data.summary).toMatch(/test\(s\) in scope/);
    const html = renderHtml(data);
    for (const needle of ["Test results", "Severity distribution", "Known limitations", "Disclaimer", "Recommendations", "deterministic rules (no AI model)", "does not guarantee"]) expect(html).toContain(needle);
    expect(html).not.toContain("<script>alert(1)</script>"); expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;"); expect(html).not.toMatch(/<img src=x onerror/);
    expect(html).not.toContain("AKIAIOSFODNN7EXAMPLE"); expect(html).not.toContain("supersecret-demo");
    expect(esc(`"'<>&`)).toBe("&quot;&#39;&lt;&gt;&amp;");
    expect(renderHtml(buildReportData(P.db, P.storage, P.user.id, run2, "ar"))).toMatch(/dir="rtl"[\s\S]*تقرير ضمان الجودة/);
    const rh = await generateReport(P.db, P.storage, P.user.id, run1, "html"); const rj = await generateReport(P.db, P.storage, P.user.id, run1, "json");
    expect(JSON.parse(readFileSync(join(P.storage, rj.relPath), "utf8")).run.id).toBe(run1); expect(rh.size).toBeGreaterThan(2000);
    if (P.env.tools.chromium) { const rp = await generateReport(P.db, P.storage, P.user.id, run1, "pdf"); expect(readFileSync(join(P.storage, rp.relPath)).subarray(0, 5).toString()).toBe("%PDF-"); expect(rp.size).toBeGreaterThan(5000); }
    expect(R.listReports(P.db, P.user.id, P.project.id).length).toBeGreaterThanOrEqual(2);
    expect(buildReportData(P.db, P.storage, P.user.id, run3, "en").comparison!.tests.regressed.map((t) => t.key)).toContain("security.secrets");
  }, 120000);

  it("a run cannot be reported by another user", () => {
    expect(() => buildReportData(P.db, P.storage, "other-user", run1, "en")).toThrow();
  });
});
