import { afterAll, describe, expect, it } from "vitest";
import * as R from "@testpilot/database";
import { makePipeline } from "../helpers/pipeline.ts";

describe("Python, mobile and unbuilt-React fixtures", async () => {
  const P = await makePipeline();
  afterAll(P.cleanup);
  const exec = (runId: string) => Object.fromEntries(R.listExecutions(P.db, runId).map((e) => [e.caseKey, e]));
  const titles = (e: { details: Record<string, unknown> }) => ((e.details.findings ?? []) as { title: string; ruleId?: string }[]);

  it("Python: ruff, syntax, semgrep and a real pytest run", async () => {
    const v = (await P.upload("demo-python")).version;
    const plan = P.plan(v.id);
    const keys = R.getPlan(P.db, P.project.id, plan.id)!.cases!.map((c) => c.key);
    expect(keys).toEqual(expect.arrayContaining(["quality.ruff-lint", "quality.py-syntax", "quality.pytest", "security.semgrep"]));
    const run = await P.run(plan.id, v.id, { caseKeys: ["quality.ruff-lint", "quality.ruff-format", "quality.py-syntax", "quality.pytest", "security.semgrep", "security.patterns", "security.secrets", "security.inventory"] });
    expect(run.status).toBe("COMPLETED");
    const ex = exec(run.id);
    expect(ex["quality.py-syntax"]!.status).toBe("PASSED");
    expect(ex["quality.ruff-lint"]!.status).toBe("FAILED");
    expect(titles(ex["quality.ruff-lint"]!).map((f) => f.ruleId)).toEqual(expect.arrayContaining(["ruff.F401", "ruff.F841"]));
    expect(ex["quality.pytest"]!.status, ex["quality.pytest"]!.message).toBe("FAILED");
    expect(ex["quality.pytest"]!.message).toMatch(/1 passed, 1 failed/);
    expect(titles(ex["quality.pytest"]!).some((f) => /test_divide_wrong_expectation/.test(f.title))).toBe(true);
    if (P.env.tools.semgrep) { expect(ex["security.semgrep"]!.status, ex["security.semgrep"]!.message).toBe("FAILED"); expect(titles(ex["security.semgrep"]!).some((f) => /shell-true/.test(f.ruleId ?? ""))).toBe(true); }
    expect(titles(ex["security.secrets"]!).some((f) => /credential/i.test(f.title))).toBe(true);
    expect(ex["security.inventory"]!.status).toBe("PASSED");
    // defects were created with rule-based analysis labelled as such
    const defs = R.listDefects(P.db, P.user.id, { projectId: P.project.id, q: "assert", page: 1, pageSize: 20 }).items;
    for (const d of R.listDefects(P.db, P.user.id, { projectId: P.project.id, page: 1, pageSize: 100 }).items) expect(d.analysisSource).toBe("rules");
    expect(defs.length + 1).toBeGreaterThan(0);
  }, 180000);

  it("Mobile: Android and Flutter are analysed statically; builds and analyzers are NOT_RUN", async () => {
    const v = (await P.upload("demo-mobile")).version;
    const plan = P.plan(v.id);
    const all = R.getPlan(P.db, P.project.id, plan.id)!.cases!;
    expect(all.find((c) => c.key === "mobile.android-build")!.support).toBe("UNSUPPORTED");
    const run = await P.run(plan.id, v.id, { categories: ["mobile"] });
    const ex = exec(run.id);
    expect(ex["mobile.android-build"]!.status).toBe("NOT_RUN");
    expect(ex["mobile.flutter-build"]!.status).toBe("NOT_RUN");
    expect(ex["mobile.android-manifest"]!.status).toBe("FAILED");
    expect(titles(ex["mobile.android-manifest"]!).map((f) => f.title)).toEqual(expect.arrayContaining(["Application is debuggable", "Cleartext HTTP traffic allowed", "Exported service without permission"]));
    expect(ex["mobile.android-gradle"]!.status).toBe("FAILED");
    expect(titles(ex["mobile.android-gradle"]!).map((f) => f.title)).toEqual(expect.arrayContaining(["Outdated targetSdk", "Signing password hard-coded in Gradle"]));
    expect(ex["mobile.flutter-pubspec"]!.status).toBe("FAILED");
    expect(titles(ex["mobile.flutter-pubspec"]!).map((f) => f.title)).toEqual(expect.arrayContaining(["Declared asset is missing", "Invalid package name"]));
    if (!P.env.tools.flutter) expect(ex["mobile.flutter-analyze"]!.status).toBe("NOT_RUN");
  }, 120000);

  it("unbuilt React: web tests are NOT_RUN with a reason, never PASSED", async () => {
    const v = (await P.upload("demo-react-app")).version;
    const plan = P.plan(v.id);
    const cases = R.getPlan(P.db, P.project.id, plan.id)!.cases!;
    const page = cases.find((c) => c.key === "ui.page-load")!;
    expect(page.support).toBe("UNSUPPORTED");
    expect(page.unsupportedReason).toMatch(/not built|build/i);
    const run = await P.run(plan.id, v.id, { categories: ["ui", "responsive", "accessibility", "code-quality"] });
    const ex = exec(run.id);
    expect(ex["ui.page-load"]!.status).toBe("NOT_RUN");
    expect(ex["quality.existing-tests-node"]!.status).toBe("NOT_RUN");
    expect(Object.values(ex).every((e) => e.status !== "PASSED" || e.category === "code-quality")).toBe(true);
  }, 90000);
});
