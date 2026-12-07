import { afterAll, describe, expect, it } from "vitest";
import * as R from "@testpilot/database";
import { makePipeline } from "../helpers/pipeline.ts";

describe("static web site fixture through the isolated worker", async () => {
  const P = await makePipeline();
  afterAll(P.cleanup);

  it("runs real browser, accessibility, responsive and performance tests", async () => {
    expect(P.env.isolation.available, "this machine must provide namespaces for the isolated run").toBe(true);
    expect(P.env.tools.chromium).toBe(true);
    const v = (await P.upload("demo-static-site")).version;
    const plan = P.plan(v.id);
    const cases = R.getPlan(P.db, P.project.id, plan.id)!.cases!;
    expect(cases.filter((c) => c.category === "responsive").length).toBe(4);
    const run = await P.run(plan.id, v.id, { categories: ["ui", "functional", "responsive", "accessibility", "performance"] });
    const logs = R.listLogs(P.db, run.id).map((l) => `${l.stream}: ${l.line}`).join("\n");
    expect(run.status, logs).toBe("COMPLETED");
    const ex = Object.fromEntries(R.listExecutions(P.db, run.id).map((e) => [e.caseKey, e]));
    const titles = (k: string) => ((ex[k]!.details.findings ?? []) as { title: string }[]).map((f) => f.title);
    const dump = Object.values(ex).map((e) => `${e.caseKey}=${e.status} ${e.message} :: ${((e.details.findings ?? []) as { title: string; affected?: string }[]).map((f) => f.title + "@" + f.affected).join(" | ").slice(0, 400)}`).join("\n");
    expect(ex["ui.page-load"]!.status, dump).toBe("PASSED");
    expect(ex["ui.console-errors"]!.status, dump).toBe("FAILED");
    expect(titles("ui.console-errors")).toContain("Console error");
    expect(ex["ui.network"]!.status, dump).toBe("FAILED");
    expect(titles("ui.network")).toEqual(expect.arrayContaining([expect.stringMatching(/Missing or failing asset/), "External resource not verified"]));
    expect(ex["ui.links"]!.status, dump).toBe("FAILED");
    expect(titles("ui.links")).toContain("Broken internal link");
    expect(ex["ui.forms"]!.status, dump).toBe("FAILED");
    expect(titles("ui.forms")).toContain("JavaScript error during interaction");
    expect(ex["func.form-validation"]!.status, dump).toBe("PASSED");
    expect(ex["resp.small-mobile"]!.status, dump).toBe("FAILED");
    expect(titles("resp.small-mobile")).toContain("Horizontal overflow on small-mobile");
    expect(titles("resp.desktop")).not.toContain("Horizontal overflow on desktop"); // the 600px box fits a desktop viewport
    expect(titles("resp.desktop")).toContain("Broken images"); // deliberate defect in the fixture
    expect(ex["a11y.axe"]!.status, dump).toBe("FAILED");
    expect(titles("a11y.axe").join("|")).toMatch(/alt|contrast|lang/i);
    expect(ex["perf.resources"]!.status, dump).toBe("PASSED");
    expect(Object.keys(ex["perf.resources"]!.details.metrics as object)).toContain("home.loadMs");
    expect(["PASSED", "FAILED"], dump).toContain(ex["perf.lighthouse"]!.status);
    const arts = R.listArtifacts(P.db, run.id);
    expect(arts.filter((a) => a.kind === "screenshot").length).toBeGreaterThanOrEqual(3);
    expect(arts.some((a) => a.kind === "trace")).toBe(true);
    for (const a of arts) expect(a.sha256).toMatch(/^[0-9a-f]{64}$/);
    // isolation facts are recorded with the run
    expect((run.environment as { isolation: { available: boolean } }).isolation.available).toBe(true);
    console.log(dump);
  }, 240000);
});
