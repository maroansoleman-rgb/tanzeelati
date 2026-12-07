import { afterAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as R from "@testpilot/database";
import { buildZip } from "../helpers/zip-builder.ts";
import { getEnv, makePipeline } from "../helpers/pipeline.ts";

const env = await getEnv();
const suite = env.isolation.available ? describe : describe.skip; // honest: skipped (not passed) where namespaces are unavailable

const HOSTILE = (name: string, body: string) => buildZip([
  { name: "requirements.txt", data: "pytest\n" },
  { name: `tests/test_${name}.py`, data: body, deflate: true },
]);
const secretDir = mkdtempSync(join(tmpdir(), "tp-hidden-"));
writeFileSync(join(secretDir, "platform.db"), "TOP-SECRET-PLATFORM-DATA");

suite("worker isolation against hostile uploaded tests (executed in the real worker)", async () => {
  const P = await makePipeline({ hideDirs: [secretDir] });
  afterAll(() => { P.cleanup(); rmSync(secretDir, { recursive: true, force: true }); });
  process.env.SUPER_SECRET_FOR_ISOLATION_TEST = "do-not-leak";

  async function runHostile(name: string, body: string, limits?: Record<string, number>) {
    const Q = limits ? await makePipeline({ hideDirs: [secretDir], limits }) : P;
    const v = (await Q.uploadBuf(HOSTILE(name, body), name)).version;
    const plan = Q.plan(v.id);
    const run = await Q.run(plan.id, v.id, { caseKeys: ["quality.pytest"] });
    const ex = R.listExecutions(Q.db, run.id)[0]!;
    const logs = R.listLogs(Q.db, run.id).map((l) => l.line).join("\n");
    const out = R.listArtifacts(Q.db, run.id).filter((a) => a.name === "pytest-output.txt").map((a) => { try { return require("node:fs").readFileSync(join(Q.storage, a.relPath), "utf8"); } catch { return ""; } }).join("");
    return { run, ex, logs, out, Q };
  }

  it("has no network: external connections fail (a PASSED test proves the property)", async () => {
    const { ex } = await runHostile("network", `import socket\n\ndef test_no_network():\n    s = socket.socket()\n    s.settimeout(3)\n    try:\n        s.connect(("1.1.1.1", 443))\n    except OSError:\n        return\n    raise AssertionError("network reachable from sandbox")\n`);
    expect(ex.status, ex.message).toBe("PASSED");
  }, 60000);

  it("cannot read the platform data directory (hidden by a private mount)", async () => {
    const { ex } = await runHostile("hidden", `import os\n\ndef test_hidden():\n    p = ${JSON.stringify(secretDir)}\n    assert not os.path.exists(os.path.join(p, "platform.db")), "platform data visible"\n`);
    expect(ex.status, ex.message).toBe("PASSED");
    expect(existsSync(join(secretDir, "platform.db"))).toBe(true); // still intact on the host
  }, 60000);

  it("does not inherit platform environment variables", async () => {
    const { ex } = await runHostile("env", `import os\n\ndef test_env():\n    assert "SUPER_SECRET_FOR_ISOLATION_TEST" not in os.environ\n    assert not any(k.startswith("TESTPILOT_") for k in os.environ)\n`);
    expect(ex.status, ex.message).toBe("PASSED");
  }, 60000);

  it("sees only its own processes (private pid namespace)", async () => {
    const { ex } = await runHostile("pid", `import os\n\ndef test_pids():\n    pids = [p for p in os.listdir("/proc") if p.isdigit()]\n    assert len(pids) < 15, pids\n`);
    expect(ex.status, ex.message).toBe("PASSED");
  }, 60000);

  it("is stopped when it exceeds the run time limit", async () => {
    const t0 = Date.now();
    const { run, ex, logs } = await runHostile("loop", `def test_forever():\n    while True:\n        pass\n`, { runTimeoutMs: 6000 });
    expect(Date.now() - t0).toBeLessThan(40000);
    expect(run.error ?? logs).toMatch(/run limit/);
    expect(["ERROR"]).toContain(ex.status);
  }, 90000);

  it("is stopped when it exceeds the memory limit", async () => {
    const { run, ex } = await runHostile("mem", `def test_mem():\n    x = bytearray(1500 * 1024 * 1024)\n    for i in range(0, len(x), 4096):\n        x[i] = 1\n    import time; time.sleep(30)\n`, { memoryBytes: 300 * 1024 * 1024 });
    expect(run.error).toMatch(/memory limit/);
    expect(ex.status).toBe("ERROR");
  }, 90000);

  it("cleans up its temporary workspace and can be cancelled", async () => {
    const before = readdirSync(tmpdir()).filter((n) => n.startsWith("tp-run-")).length;
    const v = (await P.uploadBuf(HOSTILE("sleep", `import time\n\ndef test_sleep():\n    time.sleep(60)\n`), "sleep")).version;
    const plan = P.plan(v.id);
    const r = R.createRun(P.db, { projectId: P.project.id, versionId: v.id, planId: plan.id, options: { caseKeys: ["quality.pytest"] }, totalCases: 1 });
    P.mgr.enqueue(r.id);
    await new Promise((res) => setTimeout(res, 4000));
    expect(R.getRun(P.db, r.id)!.status).toBe("RUNNING");
    expect(P.mgr.cancel(r.id)).toBe(true);
    await P.mgr.whenIdle();
    const run = R.getRun(P.db, r.id)!;
    expect(run.status).toBe("CANCELLED");
    expect(R.listExecutions(P.db, r.id)[0]!.status).toBe("SKIPPED");
    expect(readdirSync(tmpdir()).filter((n) => n.startsWith("tp-run-")).length).toBeLessThanOrEqual(before);
    const alive = require("node:child_process").spawnSync("pgrep", ["-f", "test_sleep"]).stdout.toString().trim();
    expect(alive).toBe("");
  }, 90000);
});

describe("without isolation, code-executing tests are BLOCKED (never run)", async () => {
  it("blocks pytest when the environment reports no isolation", async () => {
    const P = await makePipeline();
    const noIso = { ...P.env, isolation: { ...P.env.isolation, available: false, reason: "simulated: namespaces disabled" } };
    const { RunManager, createPlanForVersion } = await import("@testpilot/test-orchestrator");
    const mgr = new RunManager({ db: P.db, storageDir: P.storage, hideDirs: [], env: noIso });
    const v = (await P.upload("demo-python")).version;
    const plan = createPlanForVersion(P.db, P.storage, P.project.id, v.id, noIso);
    const pytestCase = R.getPlan(P.db, P.project.id, plan.id)!.cases!.find((c) => c.key === "quality.pytest")!;
    expect(pytestCase.support).toBe("UNSUPPORTED");
    expect(pytestCase.unsupportedReason).toMatch(/isolated worker.*unavailable/i);
    // even if someone forces it enabled, the runner refuses to execute it
    P.db.raw.prepare("UPDATE test_cases SET support = 'SUPPORTED', enabled = 1 WHERE id = ?").run(pytestCase.id);
    const r = R.createRun(P.db, { projectId: P.project.id, versionId: v.id, planId: plan.id, options: { caseKeys: ["quality.pytest"] }, totalCases: 1 });
    mgr.enqueue(r.id); await mgr.whenIdle();
    const ex = R.listExecutions(P.db, r.id)[0]!;
    expect(ex.status).toBe("BLOCKED");
    expect(R.listArtifacts(P.db, r.id).some((a) => a.name === "pytest-output.txt")).toBe(false);
    P.cleanup();
  }, 60000);
});
