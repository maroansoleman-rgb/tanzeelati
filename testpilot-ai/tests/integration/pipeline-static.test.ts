import { afterAll, describe, expect, it } from "vitest";
import * as R from "@testpilot/database";
import { makePipeline } from "../helpers/pipeline.ts";

describe("upload -> analyze -> plan -> run (static, no browser)", async () => {
  const P = await makePipeline();
  afterAll(P.cleanup);

  it("excludes secrets at upload and detects the Node API fixture", async () => {
    const { version, analysis, skipped } = await P.upload("demo-node-api");
    expect(skipped.some((s) => s.path === ".env" && s.reason === "secret")).toBe(true);
    expect(R.listVersionFiles(P.db, version.id).map((f) => f.path)).not.toContain(".env");
    expect(version.skippedSecretCount).toBe(1);
    const names = analysis.detections.map((d) => `${d.kind}:${d.name}`);
    expect(names).toEqual(expect.arrayContaining(["framework:Express", "runtime:Node.js", "project_type:REST API", "database:SQL files"]));
    expect(analysis.apiSpecs).toEqual(["openapi.yaml"]);
  });

  it("generates a plan from evidence and really executes the static tests", async () => {
    const v = (await P.upload("demo-node-api")).version;
    const plan = P.plan(v.id);
    const keys = R.getPlan(P.db, P.project.id, plan.id)!.cases!.map((c) => c.key);
    expect(keys).toEqual(expect.arrayContaining(["security.secrets", "api.openapi", "db.sql-schema", "quality.js-syntax", "api.live-contract"]));
    expect(keys).not.toContain("ui.page-load"); // no web evidence -> no web tests invented
    const run = await P.run(plan.id, v.id, { caseKeys: ["security.secrets", "security.patterns", "api.openapi", "db.sql-schema", "quality.js-syntax", "quality.deps", "quality.json", "security.inventory", "api.live-contract"] });
    expect(run.status).toBe("COMPLETED");
    const ex = Object.fromEntries(R.listExecutions(P.db, run.id).map((e) => [e.caseKey, e]));
    expect(ex["security.secrets"]!.status).toBe("FAILED");
    const findings = (ex["security.secrets"]!.details.findings as { evidence: string }[]);
    expect(findings.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(ex)).not.toContain("wJalrXUtnFEMI"); // no secret material
    expect(JSON.stringify(ex)).not.toContain("demo-hardcoded-secret-value-1234");
    expect(JSON.stringify(ex)).not.toContain("supersecret-demo");
    expect(ex["api.openapi"]!.status).toBe("FAILED");
    const apiTitles = (ex["api.openapi"]!.details.findings as { title: string }[]).map((f) => f.title);
    expect(apiTitles).toEqual(expect.arrayContaining(["Duplicate operationId", "Path parameter not declared"]));
    expect(ex["db.sql-schema"]!.status).toBe("FAILED");
    expect((ex["db.sql-schema"]!.details.findings as { title: string }[]).map((f) => f.title)).toContain("Table without primary key");
    expect(ex["security.patterns"]!.status).toBe("FAILED");
    expect(ex["quality.js-syntax"]!.status).toBe("PASSED");
    expect(ex["quality.deps"]!.status).toBe("FAILED");
    // honest: live test with no target is NOT_RUN, never PASSED
    expect(ex["api.live-contract"]!.status).toBe("NOT_RUN");
    expect(ex["api.live-contract"]!.message).toMatch(/target URL/i);
    expect(R.listLogs(P.db, run.id).length).toBeGreaterThan(3);
  }, 90000);
});
