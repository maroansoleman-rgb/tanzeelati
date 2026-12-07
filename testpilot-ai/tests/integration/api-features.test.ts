import { describe, it, expect, afterAll } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeApp } from "../helpers/app.ts";
import { zipFixture } from "../helpers/fixtures.ts";
import { buildZip } from "../helpers/zip-builder.ts";
import { getEnv } from "../helpers/pipeline.ts";
import { RunManager } from "@testpilot/test-orchestrator";
import { ingestRun } from "@testpilot/defect-manager";

const dataDir = mkdtempSync(join(tmpdir(), "tp-apif-"));
afterAll(() => rmSync(dataDir, { recursive: true, force: true }));

function multipart(file: Buffer, filename = "p.zip", label?: string) {
  const b = "----tpboundary";
  const parts = [Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\nContent-Type: application/zip\r\n\r\n`), file, Buffer.from("\r\n")];
  if (label) parts.push(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="label"\r\n\r\n${label}\r\n`));
  parts.push(Buffer.from(`--${b}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { "content-type": `multipart/form-data; boundary=${b}` } };
}

describe("API: upload, plan, run, defects, reports", () => {
  it("runs the whole flow on the static fixture and enforces ownership", async () => {
    const env = await getEnv();
    const t = makeApp({ dataDir, storageDir: join(dataDir, "storage"), maxUploadBytes: 5 * 1024 * 1024, allowRegistration: true });
    // rebuild the app with a manager that finishes ingestion
    const { buildServer } = await import("../../apps/api/src/server.ts");
    const mgr = new RunManager({ db: t.db, storageDir: t.config.storageDir, hideDirs: [dataDir], env, onFinished: (id) => { ingestRun(t.db, id); } });
    const app = buildServer(t.config, t.db, { env, manager: mgr });
    const H = await (async () => { await t.register("alice"); const { cookie } = await t.login("alice"); return { ...t.H, cookie }; })();
    const call = (method: string, url: string, extra: Record<string, unknown> = {}, headers = H) => app.inject({ method: method as "GET", url, headers, ...extra } as never);

    const proj = (await call("POST", "/api/projects", { payload: { name: "demo" } })).json().project;
    // wrong type / non-zip content rejected
    const bad = multipart(Buffer.from("not a zip"));
    expect((await call("POST", `/api/projects/${proj.id}/upload`, { payload: bad.payload, headers: { ...H, ...bad.headers } })).statusCode).toBe(422);
    const txt = multipart(zipFixture("demo-static-site"), "a.txt");
    expect((await call("POST", `/api/projects/${proj.id}/upload`, { payload: txt.payload, headers: { ...H, ...txt.headers } })).statusCode).toBe(400);
    const evil = multipart(buildZip([{ name: "../evil.txt", data: "x" }]));
    expect((await call("POST", `/api/projects/${proj.id}/upload`, { payload: evil.payload, headers: { ...H, ...evil.headers } })).statusCode).toBe(422);

    const up = multipart(zipFixture("demo-static-site"), "site.zip", "v1");
    const r = await call("POST", `/api/projects/${proj.id}/upload`, { payload: up.payload, headers: { ...H, ...up.headers } });
    expect(r.statusCode).toBe(201);
    const { version } = r.json();
    expect(JSON.stringify(r.json())).not.toContain(dataDir);
    expect((await call("GET", `/api/projects/${proj.id}/versions`)).json().items).toHaveLength(1);

    // plan must be approved before a run
    const plan = (await call("POST", `/api/projects/${proj.id}/versions/${version.id}/test-plan`)).json().plan;
    expect(plan.status).toBe("DRAFT");
    expect((await call("POST", `/api/projects/${proj.id}/runs`, { payload: { planId: plan.id } })).statusCode).toBe(409);
    expect((await call("PATCH", `/api/projects/${proj.id}/test-plans/${plan.id}`, { payload: { cases: [{ key: "nope", enabled: true }] } })).statusCode).toBe(400);
    // selection and approval in one request (nested transaction regression)
    const both = await call("PATCH", `/api/projects/${proj.id}/test-plans/${plan.id}`, { payload: { cases: [], approve: true } });
    expect(both.statusCode).toBe(200);
    expect(both.json().plan.status).toBe("APPROVED");
    // target without authorization is refused
    expect((await call("POST", `/api/projects/${proj.id}/runs`, { payload: { planId: plan.id, targetUrl: "http://example.test" } })).statusCode).toBe(400);

    const started = await call("POST", `/api/projects/${proj.id}/runs`, { payload: { planId: plan.id } });
    expect(started.statusCode).toBe(202);
    const runId = started.json().run.id;
    await mgr.whenIdle();
    const detail = (await call("GET", `/api/test-runs/${runId}`)).json();
    expect(detail.run.status).toBe("COMPLETED");
    expect(detail.executions.length).toBeGreaterThan(0);
    expect(JSON.stringify(detail)).not.toContain("relPath");
    expect((await call("GET", `/api/test-runs/${runId}/logs`)).json().items.length).toBeGreaterThan(0);

    const defects = (await call("GET", "/api/defects")).json();
    expect(defects.total).toBeGreaterThan(0);
    const d = defects.items[0];
    expect((await call("PATCH", `/api/defects/${d.id}`, { payload: { status: "IN_PROGRESS" } })).json().defect.status).toBe("IN_PROGRESS");
    expect((await call("PATCH", `/api/defects/${d.id}`, { payload: { status: "BOGUS" } })).statusCode).toBe(400);
    expect((await call("POST", `/api/defects/${d.id}/ai-suggestion`, { payload: { consent: true } })).statusCode).toBe(409); // disabled by default

    for (const format of ["html", "json"] as const) {
      const g = await call("POST", `/api/test-runs/${runId}/reports`, { payload: { format } });
      expect(g.statusCode).toBe(201);
      const dl = await call("GET", `/api/reports/${g.json().report.id}/download`);
      expect(dl.statusCode).toBe(200);
      expect(dl.headers["content-disposition"]).toContain("attachment");
      if (format === "html") expect(dl.body).toContain("does not guarantee");
    }

    // another user sees nothing and cannot touch anything
    await t.register("bob"); const { cookie } = await t.login("bob"); const B = { ...t.H, cookie };
    for (const url of [`/api/test-runs/${runId}`, `/api/test-runs/${runId}/logs`, `/api/defects/${d.id}`, `/api/projects/${proj.id}/versions`, `/api/projects/${proj.id}/test-plans/${plan.id}`]) {
      expect((await call("GET", url, {}, B)).statusCode).toBe(404);
    }
    expect((await call("POST", `/api/test-runs/${runId}/cancel`, {}, B)).statusCode).toBe(404);
    expect((await call("POST", `/api/test-runs/${runId}/reports`, { payload: { format: "json" } }, B)).statusCode).toBe(404);
    expect((await call("GET", "/api/test-runs", {}, B)).json().total).toBe(0);
    expect((await call("GET", "/api/defects", {}, B)).json().total).toBe(0);
    expect((await call("GET", "/api/reports", {}, B)).json().items).toHaveLength(0);
    // unauthenticated
    expect((await app.inject({ method: "GET", url: "/api/test-runs" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/environment" })).statusCode).toBe(401);

    const s = (await call("GET", "/api/dashboard/summary")).json();
    expect(s.totalTestRuns).toBe(1);
    expect((await call("GET", "/api/environment")).json().isolation).toHaveProperty("available");
    await app.close();
  }, 120_000);
});
