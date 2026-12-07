import type { Adapter } from "./index.ts";
import { mkCase, unsupported } from "./index.ts";

export const nodeAdapter: Adapter = {
  id: "nodejs", name: "Node.js (incl. Express/Fastify)",
  detect: (_c, a) => { const d = a.detections.find((x) => x.name === "Node.js"); return d ? { kind: "adapter", name: "nodejs", confidence: "high", evidence: d.evidence } : null; },
  capabilities: ["JavaScript syntax check (parse only)", "dependency consistency", "package inventory"],
  requiredTools: [{ name: "node", purpose: "syntax check with node --check" }],
  environmentNotes: "Existing JavaScript/TypeScript test suites need installed dependencies, which are never installed automatically, so they are NOT_RUN. Server code is not started.",
  engines: ["quality.js-syntax", "quality.deps"],
  plan(ctx, a) {
    const c = [
      mkCase("quality.js-syntax", "code-quality", "JavaScript syntax check", "Parses every .js/.mjs/.cjs file with `node --check` (parse only, no execution).", "All files parse.", "quality.js-syntax", { requiredTools: ["node"] }),
      mkCase("quality.deps", "code-quality", "Dependency manifest consistency", "Checks lockfile presence, duplicate/conflicting declarations and unpinned `*`/`latest` versions.", "Manifests are consistent.", "quality.deps"),
    ];
    if (a.existingTests.some((t) => t.includes("package.json") || /\.(test|spec)\.[jt]sx?$/.test(t))) {
      c.push(unsupported(mkCase("quality.existing-tests-node", "code-quality", "Existing JavaScript test suite", "Would run the project's own tests.", "Tests pass.", "none"), "Running the project's tests needs its dependencies installed. TestPilot never installs dependencies automatically; this test is NOT_RUN."));
    }
    return c;
  },
};
