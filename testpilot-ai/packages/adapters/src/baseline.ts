import type { Adapter } from "./index.ts";
import { mkCase, unsupported } from "./index.ts";

/** Applies to every project: source-level checks that never execute project code. */
export const baselineAdapter: Adapter = {
  id: "baseline", name: "Baseline static checks",
  detect: (_c, a) => (a.fileCount > 0 ? { kind: "adapter", name: "baseline", confidence: "high", evidence: [`${a.fileCount} files`] } : null),
  capabilities: ["secret detection", "static patterns", "Semgrep rules (if installed)", "dependency inventory", "JSON validity", "optional npm audit"],
  requiredTools: [{ name: "semgrep", purpose: "Semgrep Community Edition static analysis (optional)" }],
  environmentNotes: "Reads source files only. Never installs dependencies or executes project code.",
  engines: ["security.secrets", "security.patterns", "security.semgrep", "security.inventory", "security.dep-audit", "quality.json"],
  plan(ctx, a) {
    const c = [
      mkCase("security.secrets", "security", "Exposed secrets scan", "Searches source files for committed credentials, tokens and private keys. Matching values are never stored or displayed.", "No hard-coded secrets found.", "security.secrets", { steps: ["Scan every text file with credential patterns", "Mask any match before recording it"], risk: "HIGH" }),
      mkCase("security.patterns", "security", "Unsafe code and configuration patterns", "Reviews source for risky constructs (eval, shell=True, disabled TLS verification, debug mode, wildcard CORS, weak hashes).", "No unsafe patterns found.", "security.patterns", { risk: "MEDIUM" }),
      mkCase("security.semgrep", "security", "Semgrep static analysis", "Runs Semgrep Community Edition with the bundled offline ruleset (no registry access, no telemetry).", "No Semgrep findings.", "security.semgrep", { requiredTools: ["semgrep"], risk: "MEDIUM" }),
      mkCase("quality.json", "code-quality", "JSON files are valid", "Parses every .json file.", "All JSON files parse.", "quality.json"),
    ];
    if (a.manifests.length) c.push(mkCase("security.inventory", "security", "Dependency inventory", "Lists declared dependencies from manifests (no vulnerability lookup).", "Inventory produced.", "security.inventory", { risk: "LOW" }));
    const lock = ctx.hasMatching(/(^|\/)package-lock\.json$/);
    const audit = mkCase("security.dep-audit", "security", "npm dependency vulnerability audit", "Runs `npm audit --package-lock-only`. Sends package names and versions from the lockfile to the npm registry; source code is not sent. Network check: off unless enabled for the run.", "No known vulnerable dependencies.", "security.dep-audit", { requires: { network: true }, params: { lockfile: lock[0] }, risk: "MEDIUM" });
    if (lock.length) c.push(audit); else if (a.detections.some((d) => d.name === "Node.js")) c.push(unsupported(audit, "No package-lock.json found; npm audit needs a lockfile."));
    return c;
  },
};
