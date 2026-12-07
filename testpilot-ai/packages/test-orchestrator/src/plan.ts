import { join } from "node:path";
import type { Db, PlanDTO } from "@testpilot/database";
import * as R from "@testpilot/database";
import { generatePlan, type PlanEnv } from "@testpilot/adapters";
import { makeContext, analyze } from "@testpilot/project-analyzer";

/** Creates a DRAFT plan from the extracted files of a version. The plan reflects actual evidence only. */
export function createPlanForVersion(db: Db, storageDir: string, projectId: string, versionId: string, env: PlanEnv): PlanDTO & { adapters: { id: string; name: string; evidence: string[] }[] } {
  const root = join(storageDir, "projects", projectId, versionId, "src");
  const files = R.listVersionFiles(db, versionId).map((f) => f.path);
  const ctx = makeContext(root, files);
  const analysis = analyze(ctx);
  const plan = generatePlan(ctx, analysis, env);
  const created = R.createPlan(db, projectId, versionId, plan.cases);
  return { ...created, adapters: plan.adapters };
}
