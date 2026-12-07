import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, copyFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import type { Db, CaseDTO, RunDTO } from "@testpilot/database";
import * as R from "@testpilot/database";
import type { TestStatus } from "@testpilot/shared";
import { normalizeResult } from "@testpilot/adapters";
import { DEFAULT_RUN_LIMITS, LO_UP, WORKER_ENTRY, tsxLoader, type EnvironmentInfo, type Limits } from "./environment.ts";

export interface RunOptions { targetUrl?: string; allowNetworkChecks?: boolean; allowUnsafeMethods?: boolean; caseKeys?: string[]; categories?: string[] }
export interface ManagerConfig { db: Db; storageDir: string; hideDirs: string[]; env: EnvironmentInfo; onFinished?: (runId: string) => void | Promise<void> }

interface Active { child: ChildProcess | null; cancelled: boolean; timedOut: string | null }
const PROTO = "@@TP@@ ";
const now = () => new Date().toISOString();

export class RunManager {
  private queue: string[] = []; private active = new Map<string, Active>(); private busy = false;
  private idle: (() => void)[] = [];
  constructor(private cfg: ManagerConfig) {}
  get limits(): Limits { return this.cfg.env.limits ?? DEFAULT_RUN_LIMITS; }

  enqueue(runId: string): void { this.queue.push(runId); void this.pump(); }
  /** Cancels a queued or running run. Returns false if the run is neither. */
  cancel(runId: string): boolean {
    const qi = this.queue.indexOf(runId);
    if (qi >= 0) { this.queue.splice(qi, 1); R.updateRun(this.cfg.db, runId, { status: "CANCELLED", finishedAt: now(), currentTest: null }); return true; }
    const a = this.active.get(runId); if (!a) return false;
    a.cancelled = true; killGroup(a.child); return true;
  }
  whenIdle(): Promise<void> { return !this.busy && !this.queue.length ? Promise.resolve() : new Promise((r) => this.idle.push(r)); }

  private async pump() {
    if (this.busy) return; this.busy = true;
    try { while (this.queue.length) { const id = this.queue.shift()!; await this.execute(id).catch((e) => { R.updateRun(this.cfg.db, id, { status: "FAILED", error: String(e?.message ?? e).slice(0, 300), finishedAt: now(), currentTest: null }); }); } }
    finally { this.busy = false; for (const r of this.idle.splice(0)) r(); }
  }

  private async execute(runId: string) {
    const { db, storageDir } = this.cfg; const L = this.limits;
    const run = R.getRun(db, runId); if (!run || run.status !== "QUEUED") return;
    const act: Active = { child: null, cancelled: false, timedOut: null }; this.active.set(runId, act);
    const opts = run.options as RunOptions;
    const log = (stream: string, line: string) => R.addLog(db, runId, stream, line);
    R.updateRun(db, runId, { status: "RUNNING", startedAt: now(), environment: { isolation: this.cfg.env.isolation, tools: this.cfg.env.tools, limits: L, node: this.cfg.env.node } });
    log("system", this.cfg.env.isolation.available ? `Isolation: ${this.cfg.env.isolation.reason}.` : `Isolation unavailable: ${this.cfg.env.isolation.reason}. Tests that execute uploaded code are BLOCKED.`);
    const tmp = mkdtempSync(join(tmpdir(), `tp-run-${runId.slice(0, 8)}-`));
    try {
      const planFull = R.getPlan(db, run.projectId, run.planId);
      if (!planFull?.cases) throw new Error("Test plan not found.");
      const selected = planFull.cases.filter((c) => (c.enabled || c.support === "UNSUPPORTED") && (!opts.caseKeys || opts.caseKeys.includes(c.key)) && (!opts.categories || opts.categories.includes(c.category)));
      const srcStored = join(storageDir, "projects", run.projectId, run.versionId, "src");
      const files = R.listVersionFiles(db, run.versionId).map((f) => f.path);
      let finished = 0;
      const save = (c: CaseDTO, status: TestStatus, message: string, extra: { details?: unknown; durationMs?: number | null; started?: string } = {}) => {
        const n = normalizeResult({ status, message });
        const ex = R.saveExecution(db, { runId, caseId: c.id, caseKey: c.key, category: c.category, name: c.name, status: n.status, message: n.message, details: extra.details ?? {}, durationMs: extra.durationMs ?? null, startedAt: extra.started ?? now(), finishedAt: now() });
        R.setCaseStatus(db, c.id, n.status); finished++; R.updateRun(db, runId, { finishedCases: finished });
        return ex;
      };

      // Decide what can run. Everything else gets an honest status with a reason.
      const isolated: CaseDTO[] = []; const networked: CaseDTO[] = [];
      for (const c of selected) {
        if (c.support === "UNSUPPORTED") { save(c, "NOT_RUN", c.unsupportedReason ?? "Not supported in this environment."); continue; }
        if (c.requires.isolation && !this.cfg.env.isolation.available) { save(c, "BLOCKED", `Needs an isolated worker, which is unavailable: ${this.cfg.env.isolation.reason}`); continue; }
        if (c.requires.targetUrl && !opts.targetUrl) { save(c, "NOT_RUN", "No authorized target URL was provided for this run."); continue; }
        if (c.requires.network) { if (!opts.allowNetworkChecks && !c.requires.targetUrl) { save(c, "NOT_RUN", "Network checks were not enabled for this run."); continue; } networked.push(c); }
        else isolated.push(c);
      }
      const groups: { cases: CaseDTO[]; network: boolean }[] = [{ cases: isolated, network: false }, { cases: networked, network: true }];
      for (const g of groups) {
        if (!g.cases.length || act.cancelled) continue;
        await this.runGroup({ run, g, tmp, srcStored, files, opts, act, log, save, markDone: () => {} });
        if (act.cancelled || act.timedOut) break;
      }
      // Anything not reported (crash, cancel, timeout) is recorded honestly.
      const reported = new Set(R.listExecutions(db, runId).map((e) => e.caseId));
      for (const c of selected) if (!reported.has(c.id)) save(c, act.cancelled ? "SKIPPED" : act.timedOut ? "ERROR" : "ERROR", act.cancelled ? "Run was cancelled before this test executed." : act.timedOut ? `Run stopped: ${act.timedOut}` : "The worker ended before reporting a result.");
      const status = act.cancelled ? "CANCELLED" : "COMPLETED";
      R.updateRun(db, runId, { status, finishedAt: now(), currentTest: null, error: act.timedOut });
      if (!act.cancelled) await this.cfg.onFinished?.(runId);
    } finally {
      this.active.delete(runId);
      rmSync(tmp, { recursive: true, force: true });
    }
  }

  private async runGroup(a: { run: RunDTO; g: { cases: CaseDTO[]; network: boolean }; tmp: string; srcStored: string; files: string[]; opts: RunOptions; act: Active; log: (s: string, l: string) => void; save: (c: CaseDTO, s: TestStatus, m: string, e?: { details?: unknown; durationMs?: number | null; started?: string }) => unknown; markDone: () => void }) {
    const { db, storageDir } = this.cfg; const L = this.limits; const { run, g, tmp, act } = a;
    const dir = join(tmp, g.network ? "net" : "iso"); const src = join(dir, "src"); const out = join(dir, "out"); mkdirSync(out, { recursive: true });
    // The worker only sees a throw-away copy of the project.
    cpSync(a.srcStored, src, { recursive: true }); mkdirSync(join(dir, "home"), { recursive: true });
    const jobFile = join(dir, "job.json");
    writeFileSync(jobFile, JSON.stringify({ root: src, outDir: out, files: a.files, options: { targetUrl: a.opts.targetUrl, allowNetworkChecks: a.opts.allowNetworkChecks, allowUnsafeMethods: a.opts.allowUnsafeMethods }, caseTimeoutMs: L.caseTimeoutMs, cases: g.cases.map((c) => ({ key: c.key, name: c.name, engine: c.engine, params: c.params })) }));
    const byKey = new Map(g.cases.map((c) => [c.key, c]));
    const startedAt = new Map<string, string>(); const arts = new Map<string, string[]>(); const results: { key: string; result: Record<string, unknown>; durationMs: number }[] = [];
    const pendingArtifacts: { key: string; kind: string; name: string; mime: string; size: number; sha256: string }[] = [];

    const cmd = this.buildCommand(g.network, jobFile, dir);
    a.log("system", `Starting ${g.network ? "network-enabled" : "isolated"} worker for ${g.cases.length} test(s).`);
    const child = spawn(cmd.bin, cmd.args, { cwd: src, env: cmd.env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    act.child = child;
    let buf = "";
    const handle = (line: string) => {
      if (!line.startsWith(PROTO)) { if (line.trim()) a.log("worker", line); return; }
      let ev: { t: string; key?: string; [k: string]: unknown }; try { ev = JSON.parse(line.slice(PROTO.length)); } catch { return; }
      if (ev.t === "start" && ev.key) { startedAt.set(ev.key, now()); R.updateRun(db, run.id, { currentTest: byKey.get(ev.key)?.name ?? ev.key }); a.log("system", `Running ${ev.key}`); }
      else if (ev.t === "artifact" && ev.key) pendingArtifacts.push({ key: ev.key, kind: String(ev.kind), name: String(ev.name), mime: String(ev.mime), size: Number(ev.size), sha256: String(ev.sha256) });
      else if (ev.t === "log" && ev.key) a.log("worker", `[${ev.key}] ${String(ev.line)}`);
      else if (ev.t === "result" && ev.key) {
        const c = byKey.get(ev.key); if (!c) return;
        const res = ev.result as { status: string; message?: string; findings?: unknown[]; metrics?: Record<string, number>; details?: Record<string, unknown> };
        const n = normalizeResult({ status: res.status, message: res.message, details: res.details });
        const ex = a.save(c, n.status, n.message, { details: { findings: res.findings ?? [], metrics: res.metrics ?? {}, ...n.details }, durationMs: Number(ev.durationMs), started: startedAt.get(ev.key) }) as { id: string };
        a.log("system", `${c.key}: ${n.status}${n.message ? ` - ${n.message.slice(0, 160)}` : ""}`);
        for (const p of pendingArtifacts.filter((x) => x.key === ev.key)) {
          const rel = join("artifacts", run.id, p.name); const dest = join(storageDir, rel); mkdirSync(dirname(dest), { recursive: true });
          try { copyFileSync(join(out, "artifacts", p.name), dest); R.addArtifact(db, { runId: run.id, executionId: ex.id, kind: p.kind, name: p.name, relPath: rel, size: p.size, sha256: p.sha256, mime: p.mime }); } catch { /* artifact vanished */ }
        }
        void arts; void results;
      }
    };
    child.stdout!.on("data", (d: Buffer) => { buf += d.toString("utf8"); let i: number; while ((i = buf.indexOf("\n")) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); } });
    child.stderr!.on("data", (d: Buffer) => { for (const l of d.toString("utf8").split("\n")) if (l.trim() && !/ExperimentalWarning|trace-warnings/.test(l)) a.log("worker-stderr", l); });

    const start = Date.now();
    const watch = setInterval(() => {
      if (!child.pid) return;
      if (Date.now() - start > L.runTimeoutMs) { act.timedOut = `exceeded the ${Math.round(L.runTimeoutMs / 60000)} minute run limit`; killGroup(child); }
      const rss = treeRss(child.pid); if (rss > L.memoryBytes) { act.timedOut = `memory limit of ${Math.round(L.memoryBytes / 1048576)} MB exceeded`; killGroup(child); }
      if (dirSize(dir, L.diskBytes + 1) > L.diskBytes) { act.timedOut = `disk limit of ${Math.round(L.diskBytes / 1048576)} MB exceeded`; killGroup(child); }
    }, 1000);
    await new Promise<void>((res) => { child.on("close", () => res()); child.on("error", (e) => { a.log("system", `Could not start the worker: ${e.message}`); res(); }); });
    clearInterval(watch);
    if (buf.startsWith(PROTO)) handle(buf);
    act.child = null;
    if (act.timedOut) a.log("system", `Worker stopped: ${act.timedOut}.`);
    if (act.cancelled) a.log("system", "Run cancelled by the user; worker process group terminated.");
  }

  private buildCommand(network: boolean, jobFile: string, dir: string): { bin: string; args: string[]; env: Record<string, string> } {
    const L = this.limits;
    const env: Record<string, string> = { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: join(dir, "home"), TMPDIR: join(dir, "home"), LANG: "C.UTF-8" };
    for (const k of ["PLAYWRIGHT_CHROMIUM_PATH", "PLAYWRIGHT_BROWSERS_PATH", "SSL_CERT_FILE", "NODE_EXTRA_CA_CERTS", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY"]) if (process.env[k] && (network || !/PROXY/.test(k))) env[k] = process.env[k]!;
    const loader = tsxLoader();
    const node = [process.execPath, ...(loader ? ["--import", pathToFileURL(loader).href] : []), "--disable-warning=ExperimentalWarning", WORKER_ENTRY, jobFile];
    const rl = ["prlimit", `--cpu=${L.cpuSeconds}`, `--nproc=${L.maxProcesses}`, `--fsize=${L.maxFileBytes}`, "--nofile=4096", "--"];
    const iso = this.cfg.env.isolation;
    if (iso.available && !network) {
      const hide = this.cfg.hideDirs.filter((d) => existsSync(d)).map((d) => `mount -t tmpfs tmpfs "${d}" || exit 97`).join("; ");
      const script = `python3 "$1" || exit 96; ${hide ? hide + "; " : ""}shift; exec "$@"`;
      return { bin: "unshare", args: ["-rnmpf", "--mount-proc", "sh", "-c", script, "sh", LO_UP, ...rl, ...node], env };
    }
    if (iso.features.rlimits) return { bin: rl[0]!, args: [...rl.slice(1), ...node], env };
    return { bin: node[0]!, args: node.slice(1), env };
  }
}

function killGroup(child: ChildProcess | null) { if (!child?.pid) return; try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch { /* gone */ } } }

/** Sum of resident memory of a process and all its descendants (Linux /proc). */
export function treeRss(root: number): number {
  try {
    const parent = new Map<number, number>(); const rss = new Map<number, number>();
    for (const e of readdirSync("/proc")) { if (!/^\d+$/.test(e)) continue; try { const st = readFileSync(`/proc/${e}/stat`, "utf8"); const rp = st.lastIndexOf(")"); const f = st.slice(rp + 2).split(" "); parent.set(Number(e), Number(f[1])); rss.set(Number(e), Number(readFileSync(`/proc/${e}/statm`, "utf8").split(" ")[1]) * 4096); } catch { /* process exited */ } }
    const inTree = new Set<number>([root]); let grew = true;
    while (grew) { grew = false; for (const [p, pp] of parent) if (!inTree.has(p) && inTree.has(pp)) { inTree.add(p); grew = true; } }
    let sum = 0; for (const p of inTree) sum += rss.get(p) ?? 0; return sum;
  } catch { return 0; }
}
function dirSize(d: string, cap: number): number {
  let total = 0; const stack = [d];
  while (stack.length && total <= cap) { const cur = stack.pop()!; let ents; try { ents = readdirSync(cur, { withFileTypes: true }); } catch { continue; } for (const e of ents) { const p = join(cur, e.name); if (e.isDirectory()) stack.push(p); else { try { total += statSync(p).size; } catch { /* gone */ } } } }
  return total;
}
