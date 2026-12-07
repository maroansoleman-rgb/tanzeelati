import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, type Db } from "@testpilot/database";
import * as R from "@testpilot/database";
import { RunManager, createPlanForVersion, detectEnvironment, type EnvironmentInfo, type RunOptions } from "@testpilot/test-orchestrator";
import { ingestRun } from "@testpilot/defect-manager";
import { ingestArchive } from "../../apps/api/src/services.ts";
import { zipFixture } from "./fixtures.ts";

export const CHROMIUM = process.env.PLAYWRIGHT_CHROMIUM_PATH ?? (process.env.CI ? undefined : "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome");
if (CHROMIUM) process.env.PLAYWRIGHT_CHROMIUM_PATH = CHROMIUM;

let envPromise: Promise<EnvironmentInfo> | null = null;
export const getEnv = () => (envPromise ??= detectEnvironment());

export async function makePipeline(o: { limits?: Partial<import("@testpilot/test-orchestrator").Limits>; hideDirs?: string[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "tp-pipe-")); const storage = join(dir, "storage");
  const db: Db = openDatabase(":memory:");
  const user = db.createUser("tester", "x", "admin");
  const project = db.createProject(user.id, "fixture-project", "");
  const base = await getEnv();
  const env = { ...base, limits: { ...base.limits, ...o.limits } };
  const mgr = new RunManager({ db, storageDir: storage, hideDirs: o.hideDirs ?? [], env, onFinished: (id) => { ingestRun(db, id); } });
  async function uploadBuf(buf: Buffer, fixture: string, label = fixture) {
    const zip = join(dir, `${fixture}-${Date.now()}-${Math.random().toString(36).slice(2)}.zip`); writeFileSync(zip, buf);
    return ingestArchive(db, storage, { ownerId: user.id, projectId: project.id, zipPath: zip, archiveName: `${fixture}.zip`, archiveSize: buf.length, label });
  }
  const upload = (fixture: string, label = fixture, overrides: Record<string, string | null> = {}) => uploadBuf(zipFixture(fixture, overrides), fixture, label);
  function plan(versionId: string) { return createPlanForVersion(db, storage, project.id, versionId, env); }
  async function run(planId: string, versionId: string, options: RunOptions = {}) {
    const p = R.getPlan(db, project.id, planId)!;
    const total = p.cases!.filter((c) => (c.enabled || c.support === "UNSUPPORTED") && (!options.caseKeys || options.caseKeys.includes(c.key))).length;
    const r = R.createRun(db, { projectId: project.id, versionId, planId, options, totalCases: total });
    mgr.enqueue(r.id); await mgr.whenIdle();
    return R.getRun(db, r.id)!;
  }
  const cleanup = () => { db.close(); rmSync(dir, { recursive: true, force: true }); };
  return { dir, storage, db, user, project, env, mgr, upload, uploadBuf, plan, run, cleanup };
}
