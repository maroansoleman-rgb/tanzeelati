import type { Severity, TestStatus } from "@testpilot/shared";

export interface Finding {
  title: string; description: string; severity: Severity;
  affected?: string; ruleId?: string;
  /** Short, already-masked evidence text. Never contains secret values. */
  evidence?: string;
  /** Optional name of an artifact (screenshot) saved by the same execution. */
  artifact?: string;
}
export interface EngineResult { status: TestStatus; message: string; findings?: Finding[]; metrics?: Record<string, number>; details?: Record<string, unknown> }

export interface EngineContext {
  /** Extracted project (read-only by convention; the workspace is a throw-away copy). */
  root: string;
  files: string[];
  outDir: string;
  caseKey: string;
  params: Record<string, unknown>;
  options: { targetUrl?: string; allowUnsafeMethods?: boolean; allowNetworkChecks?: boolean };
  saveArtifact(kind: string, name: string, data: Buffer | string, mime: string): string;
  log(line: string): void;
}
export type Engine = (ctx: EngineContext) => Promise<EngineResult>;

export const sev = (s: string): Severity => s as Severity;
