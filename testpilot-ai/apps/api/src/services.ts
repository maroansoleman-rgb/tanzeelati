import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Db, VersionDTO } from "@testpilot/database";
import * as R from "@testpilot/database";
import { importZip, ImportError } from "@testpilot/project-importer";
import { analyze, makeContext, type AnalysisResult } from "@testpilot/project-analyzer";

export const DEFAULT_QUOTA_BYTES = 1024 * 1024 * 1024;

export class QuotaError extends Error {}

/** Extracts a validated ZIP into private storage, analyzes it (static only) and records the version. */
export async function ingestArchive(db: Db, storageDir: string, p: { ownerId: string; projectId: string; zipPath: string; archiveName: string; archiveSize: number; label: string; signal?: AbortSignal; quotaBytes?: number }): Promise<{ version: VersionDTO; analysis: AnalysisResult; skipped: { path: string; reason: string }[] }> {
  const versionId = randomUUID();
  const dest = join(storageDir, "projects", p.projectId, versionId, "src");
  mkdirSync(join(storageDir, "projects", p.projectId), { recursive: true });
  const res = await importZip(p.zipPath, dest, { signal: p.signal });
  try {
    if (R.storageUsed(db, p.ownerId) + res.totalBytes > (p.quotaBytes ?? DEFAULT_QUOTA_BYTES)) throw new QuotaError("Storage quota exceeded.");
    const files = res.files.map((f) => f.path);
    const analysis = analyze(makeContext(dest, files));
    const version = R.addVersion(db, {
      id: versionId, projectId: p.projectId, label: p.label, archiveName: p.archiveName, archiveSize: p.archiveSize, archiveSha256: res.archiveSha256,
      fileCount: res.files.length, totalBytes: res.totalBytes, skippedSecretCount: res.skipped.filter((s) => s.reason === "secret").length, skippedOtherCount: res.skipped.filter((s) => s.reason !== "secret").length,
      files: res.files, techs: analysis.detections.map((d) => ({ kind: d.kind, name: d.name, confidence: d.confidence, evidence: d.evidence, details: d.details ?? {} })), analysis,
    });
    return { version, analysis, skipped: res.skipped };
  } catch (e) { rmSync(join(storageDir, "projects", p.projectId, versionId), { recursive: true, force: true }); throw e; }
}
export { ImportError };
