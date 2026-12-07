import type { AnalysisResult, ProjectContext, Detection } from "@testpilot/project-analyzer";
import type { TestStatus } from "@testpilot/shared";

export interface ToolReq { name: string; purpose: string }
export interface PlanEnv { tools: Record<string, boolean>; isolation: { available: boolean; reason: string } }
export interface CaseDraft {
  key: string; category: string; name: string; description: string; preconditions: string[]; steps: string[]; expected: string;
  requiredTools: string[]; risk: "LOW" | "MEDIUM" | "HIGH"; engine: string; params: Record<string, unknown>;
  requires: { isolation?: boolean; network?: boolean; targetUrl?: boolean }; support: "SUPPORTED" | "UNSUPPORTED"; unsupportedReason: string | null; enabled: boolean;
}
export interface RawResult { status: string; message?: string; details?: Record<string, unknown> }
export interface NormalizedResult { status: TestStatus; message: string; details: Record<string, unknown> }

export interface Adapter {
  id: string; name: string;
  /** Returns a detection when this adapter applies to the project. */
  detect(ctx: ProjectContext, a: AnalysisResult): Detection | null;
  /** What this adapter can really verify (not what the technology could theoretically support). */
  capabilities: string[];
  requiredTools: ToolReq[];
  environmentNotes: string;
  /** Test planning rules: evidence in, case drafts out. */
  plan(ctx: ProjectContext, a: AnalysisResult, env: PlanEnv): CaseDraft[];
  /** Execution is implemented by these engines (packages/engines), run inside the isolated worker. */
  engines: string[];
}

const VALID: TestStatus[] = ["PASSED", "FAILED", "BLOCKED", "SKIPPED", "NOT_RUN", "ERROR"];
/** Result normalisation: anything unrecognised becomes ERROR, never PASSED. */
export function normalizeResult(raw: RawResult): NormalizedResult {
  const status = VALID.includes(raw.status as TestStatus) ? (raw.status as TestStatus) : "ERROR";
  const message = (raw.message ?? "").toString().slice(0, 2000) || (status === "PASSED" ? "Passed." : "");
  return { status, message, details: raw.details ?? {} };
}

type Opts = Partial<Pick<CaseDraft, "preconditions" | "steps" | "requiredTools" | "risk" | "params" | "requires">>;
export function mkCase(key: string, category: string, name: string, description: string, expected: string, engine: string, o: Opts = {}): CaseDraft {
  return { key, category, name, description, preconditions: o.preconditions ?? [], steps: o.steps ?? [], expected, requiredTools: o.requiredTools ?? [], risk: o.risk ?? "LOW", engine, params: o.params ?? {}, requires: o.requires ?? {}, support: "SUPPORTED", unsupportedReason: null, enabled: true };
}
export function unsupported(c: CaseDraft, reason: string): CaseDraft { return { ...c, support: "UNSUPPORTED", unsupportedReason: reason, enabled: false }; }
/** Applies environment gates (tools, isolation) to a draft. */
export function gate(c: CaseDraft, env: PlanEnv): CaseDraft {
  if (c.support === "UNSUPPORTED") return c;
  for (const t of c.requiredTools) if (!env.tools[t]) return unsupported(c, `Required tool "${t}" is not installed in this environment.`);
  if (c.requires.isolation && !env.isolation.available) return unsupported(c, `This test executes uploaded code and needs an isolated worker, which is unavailable: ${env.isolation.reason}. Static analysis only.`);
  return c;
}

import { baselineAdapter } from "./baseline.ts";
import { staticWebAdapter, webFrameworkAdapters } from "./web.ts";
import { nodeAdapter } from "./node.ts";
import { pythonAdapters } from "./python.ts";
import { openapiAdapter } from "./openapi.ts";
import { mobileAdapters } from "./mobile.ts";
import { sqlAdapter } from "./db.ts";

export const ADAPTERS: Adapter[] = [baselineAdapter, staticWebAdapter, ...webFrameworkAdapters, nodeAdapter, ...pythonAdapters, openapiAdapter, sqlAdapter, ...mobileAdapters];
export const getAdapter = (id: string) => ADAPTERS.find((a) => a.id === id) ?? null;

export interface PlanResult { adapters: { id: string; name: string; evidence: string[] }[]; cases: CaseDraft[] }

/** Builds a plan only from evidence found in the project; duplicate keys keep the supported variant. */
export function generatePlan(ctx: ProjectContext, a: AnalysisResult, env: PlanEnv): PlanResult {
  const applied: PlanResult["adapters"] = [];
  const byKey = new Map<string, CaseDraft>();
  for (const ad of ADAPTERS) {
    const d = ad.detect(ctx, a);
    if (!d) continue;
    applied.push({ id: ad.id, name: ad.name, evidence: d.evidence });
    for (const raw of ad.plan(ctx, a, env)) {
      const c = gate(raw, env);
      const prev = byKey.get(c.key);
      if (!prev || (prev.support === "UNSUPPORTED" && c.support === "SUPPORTED")) byKey.set(c.key, c);
    }
  }
  return { adapters: applied, cases: [...byKey.values()].sort((x, y) => x.category.localeCompare(y.category) || x.key.localeCompare(y.key)) };
}
