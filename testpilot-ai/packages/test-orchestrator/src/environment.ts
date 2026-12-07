import { execFile, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { promisify } from "node:util";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { PlanEnv } from "@testpilot/adapters";

const exec = promisify(execFile);
const require_ = createRequire(import.meta.url);
const which = (b: string) => spawnSync("sh", ["-c", `command -v ${b}`], { encoding: "utf8" }).status === 0;

export interface IsolationInfo {
  available: boolean; reason: string;
  features: { networkNamespace: boolean; pidNamespace: boolean; mountNamespace: boolean; rlimits: boolean; memoryWatchdog: boolean; diskWatchdog: boolean };
}
export interface EnvironmentInfo extends PlanEnv {
  isolation: IsolationInfo;
  limits: Limits; node: string; platform: string;
}
export interface Limits { runTimeoutMs: number; caseTimeoutMs: number; memoryBytes: number; diskBytes: number; cpuSeconds: number; maxProcesses: number; maxFileBytes: number }
export const DEFAULT_RUN_LIMITS: Limits = { runTimeoutMs: 20 * 60_000, caseTimeoutMs: 3 * 60_000, memoryBytes: 3 * 1024 ** 3, diskBytes: 1024 ** 3, cpuSeconds: 1200, maxProcesses: 2048, maxFileBytes: 256 * 1024 ** 2 };

export function chromiumAvailable(): boolean {
  const p = process.env.PLAYWRIGHT_CHROMIUM_PATH;
  if (p) return existsSync(p);
  try { const { chromium } = require_("playwright-core") as typeof import("playwright-core"); return existsSync(chromium.executablePath()); } catch { return false; }
}
export function lighthouseAvailable(): boolean { try { require_.resolve("lighthouse"); return true; } catch { return false; } }

/** Probes what this machine can really provide. Isolation is only reported available if a probe actually worked. */
export async function detectEnvironment(): Promise<EnvironmentInfo> {
  const tools: Record<string, boolean> = { node: true, python3: which("python3"), ruff: which("ruff"), pytest: which("pytest") || spawnSync("python3", ["-m", "pytest", "--version"]).status === 0, semgrep: which("semgrep"), flutter: which("flutter"), npm: which("npm"), chromium: chromiumAvailable(), lighthouse: lighthouseAvailable() };
  const features = { networkNamespace: false, pidNamespace: false, mountNamespace: false, rlimits: false, memoryWatchdog: existsSync("/proc/self/statm"), diskWatchdog: true };
  let reason = "";
  if (process.platform !== "linux") reason = "Namespaces are Linux-only.";
  else if (!which("unshare")) reason = "`unshare` is not installed.";
  else if (!which("prlimit")) reason = "`prlimit` is not installed.";
  else if (!tools.python3) reason = "python3 is needed to bring up the loopback interface in the sandbox.";
  else {
    try {
      await exec("unshare", ["-rnmpf", "--mount-proc", "sh", "-c", `python3 ${LO_UP} && prlimit --nproc=512 true`], { timeout: 15000 });
      Object.assign(features, { networkNamespace: true, pidNamespace: true, mountNamespace: true, rlimits: true });
    } catch (e) { reason = `Namespace probe failed (${String((e as Error).message).split("\n")[0]?.slice(0, 120)}). Unprivileged user namespaces may be disabled.`; }
  }
  const available = features.networkNamespace && features.pidNamespace && features.mountNamespace && features.rlimits && features.memoryWatchdog;
  return { tools, isolation: { available, reason: available ? "network, pid and mount namespaces plus resource limits verified" : reason || "memory watchdog needs /proc", features }, limits: DEFAULT_RUN_LIMITS, node: process.version, platform: process.platform };
}

export const WORKER_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "workers", "test-worker");
export const LO_UP = join(WORKER_DIR, "lo-up.py");
export const WORKER_ENTRY = join(WORKER_DIR, "main.ts");
export const tsxLoader = (): string => { try { return require_.resolve("tsx/esm"); } catch { return ""; } };
