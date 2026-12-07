import type { Db, DefectDTO } from "@testpilot/database";
import * as R from "@testpilot/database";
import { analyzeFinding, fingerprint, type RawFinding } from "@testpilot/ai-analyzer";
import type { Severity } from "@testpilot/shared";
export * from "./regression.ts";

interface StoredFinding extends RawFinding { artifact?: string }

/** Turns the findings of a finished run into stored defects (deduplicated by fingerprint) and updates retest state. */
export function ingestRun(db: Db, runId: string): { created: number; seen: number; resolved: number } {
  const run = R.getRun(db, runId); if (!run) throw new Error("run not found");
  const execs = R.listExecutions(db, runId); const arts = R.listArtifacts(db, runId);
  let created = 0; let seen = 0; const seenIds = new Set<string>();
  R.tx(db, () => {
    for (const e of execs) {
      for (const f of ((e.details.findings ?? []) as StoredFinding[])) {
        const ctx = { caseKey: e.caseKey, category: e.category };
        const fp = fingerprint(f, ctx); const a = analyzeFinding(f, ctx);
        let d = R.getDefectByFingerprint(db, run.projectId, fp);
        if (!d) { d = R.insertDefect(db, { projectId: run.projectId, fingerprint: fp, title: f.title.slice(0, 200), description: f.description.slice(0, 2000), category: e.category, severity: a.severity, affected: (f.affected ?? "").slice(0, 300), caseKey: e.caseKey, suggestedFix: a.suggestedFix, rootCauseHint: a.rootCauseHint, analysisSource: a.source, firstRunId: runId, latestRunId: runId }); created++; }
        else if (!seenIds.has(d.id)) R.touchDefect(db, d.id, runId);
        if (seenIds.has(d.id)) continue; seenIds.add(d.id); seen++;
        const art = f.artifact ? arts.find((x) => x.name === f.artifact) : undefined;
        const content = [f.evidence, `Test: ${e.caseKey} (${e.status})`].filter(Boolean).join("\n");
        if (!R.listEvidence(db, d.id).some((x) => x.runId === runId && x.kind === "finding" && x.content === content.slice(0, 4000))) R.addEvidence(db, { defectId: d.id, runId, kind: "finding", content, artifactId: art?.id });
        const log = R.listArtifacts(db, runId).find((x) => x.kind === "log" && x.executionId === e.id);
        if (log) R.addEvidence(db, { defectId: d.id, runId, kind: "log", content: log.name, artifactId: log.id });
      }
    }
  });
  const resolved = applyRetests(db, runId, seenIds);
  return { created, seen, resolved };
}

const TESTED = new Set(["PASSED", "FAILED"]);
/** Defects of tests that really ran in this run but were not observed again are marked "not reproduced" and resolved. */
function applyRetests(db: Db, runId: string, seenIds: Set<string>): number {
  const run = R.getRun(db, runId)!; const execs = R.listExecutions(db, runId);
  const testedKeys = new Set(execs.filter((e) => TESTED.has(e.status)).map((e) => e.caseKey)); let n = 0;
  const open = db.raw.prepare("SELECT id, case_key, status FROM defects WHERE project_id = ? AND status IN ('OPEN','IN_PROGRESS')").all(run.projectId) as { id: string; case_key: string; status: string }[];
  for (const d of open) {
    if (seenIds.has(d.id) || !testedKeys.has(d.case_key)) continue;
    R.setRetest(db, d.id, "NOT_REPRODUCED", runId); R.setDefectStatus(db, d.id, "RESOLVED"); n++;
  }
  for (const id of seenIds) { const d = db.raw.prepare("SELECT retest_result r FROM defects WHERE id = ?").get(id) as { r: string | null }; if (d.r) R.setRetest(db, id, "REPRODUCED", runId); }
  return n;
}

export const SEVERITY_ORDER: Severity[] = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"];
export function severityDistribution(defects: Pick<DefectDTO, "severity">[]): Record<Severity, number> {
  const out = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0, INFORMATIONAL: 0 } as Record<Severity, number>;
  for (const d of defects) out[d.severity]++; return out;
}
