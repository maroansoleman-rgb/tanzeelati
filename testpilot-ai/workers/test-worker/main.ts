/**
 * Test worker. Runs as a separate process, normally inside a network/pid/mount namespace with rlimits (see test-orchestrator).
 * It receives a job file, runs engines sequentially and reports progress as protocol lines on stdout ("@@TP@@ {json}").
 * It never talks to the database and has no access to platform secrets.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { ENGINES, closeSessions, type EngineContext, type EngineResult } from "@testpilot/engines";

interface Job { root: string; outDir: string; files: string[]; options: EngineContext["options"]; caseTimeoutMs: number; cases: { key: string; name: string; engine: string; params: Record<string, unknown> }[] }
const job = JSON.parse(readFileSync(process.argv[2]!, "utf8")) as Job;
const emit = (o: unknown) => process.stdout.write("@@TP@@ " + JSON.stringify(o) + "\n");
const used = new Set<string>();

async function main() {
  mkdirSync(join(job.outDir, "artifacts"), { recursive: true });
  for (const c of job.cases) {
    emit({ t: "start", key: c.key });
    const started = Date.now();
    const ctx: EngineContext = {
      root: job.root, files: job.files, outDir: job.outDir, caseKey: c.key, params: c.params, options: job.options,
      saveArtifact(kind, name, data, mime) {
        let n = name; let i = 1; while (used.has(n)) n = name.replace(/(\.[^.]+)?$/, `-${++i}$1`);
        used.add(n);
        const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
        writeFileSync(join(job.outDir, "artifacts", n), buf);
        emit({ t: "artifact", key: c.key, kind, name: n, mime, size: buf.length, sha256: createHash("sha256").update(buf).digest("hex") });
        return n;
      },
      log: (line) => emit({ t: "log", key: c.key, line }),
    };
    let result: EngineResult;
    const engine = ENGINES[c.engine];
    if (!engine) result = { status: "ERROR", message: `Unknown engine "${c.engine}".` };
    else {
      try {
        result = await Promise.race([
          engine(ctx),
          new Promise<EngineResult>((r) => setTimeout(() => r({ status: "ERROR", message: `Timed out after ${Math.round(job.caseTimeoutMs / 1000)} s.` }), job.caseTimeoutMs).unref()),
        ]);
      } catch (e) { result = { status: "ERROR", message: `Engine crashed: ${(e as Error).message.split("\n")[0]}` }; }
    }
    emit({ t: "result", key: c.key, result, durationMs: Date.now() - started });
  }
  await closeSessions();
  emit({ t: "done" });
}
main().then(() => process.exit(0), (e) => { process.stderr.write(String(e?.stack ?? e) + "\n"); process.exit(1); });
