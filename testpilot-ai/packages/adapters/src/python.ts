import type { Adapter } from "./index.ts";
import { mkCase } from "./index.ts";

function py(id: string, name: string, frameworks: string[]): Adapter {
  return {
    id, name,
    detect: (_c, a) => {
      if (frameworks.length === 0) { const d = a.detections.find((x) => x.name === "Python"); return d ? { kind: "adapter", name: id, confidence: d.confidence, evidence: d.evidence } : null; }
      const d = a.detections.find((x) => x.kind === "framework" && frameworks.includes(x.name)); return d ? { kind: "adapter", name: id, confidence: d.confidence, evidence: d.evidence } : null;
    },
    capabilities: ["syntax check (ast.parse)", "Ruff lint and format", "dead-code indicators (Ruff F401/F841)", "pytest execution in the isolated worker (dependencies are not installed)"],
    requiredTools: [{ name: "ruff", purpose: "lint and format" }, { name: "pytest", purpose: "run existing tests" }, { name: "python3", purpose: "syntax check" }],
    environmentNotes: "pytest runs uploaded test code only inside the isolated worker. Project dependencies are not installed, so tests importing missing packages are reported BLOCKED, not FAILED.",
    engines: ["quality.py-syntax", "quality.ruff", "quality.pytest"],
    plan(ctx, a) {
      const c = [
        mkCase("quality.py-syntax", "code-quality", "Python syntax check", "Parses every .py file with ast.parse (no execution).", "All files parse.", "quality.py-syntax", { requiredTools: ["python3"] }),
        mkCase("quality.ruff-lint", "code-quality", "Ruff lint", "Runs Ruff with default rules plus unused imports/variables.", "No lint findings.", "quality.ruff", { requiredTools: ["ruff"], params: { mode: "lint" } }),
        mkCase("quality.ruff-format", "code-quality", "Ruff format check", "Checks formatting without modifying files.", "Files are formatted.", "quality.ruff", { requiredTools: ["ruff"], params: { mode: "format" }, risk: "LOW" }),
      ];
      if (a.detections.some((d) => d.kind === "test_suite" && d.name === "pytest")) {
        c.push(mkCase("quality.pytest", "code-quality", "Existing pytest suite", "Runs the project's pytest tests inside the isolated worker (no network, resource limits).", "All tests pass.", "quality.pytest", { requiredTools: ["pytest"], requires: { isolation: true }, risk: "HIGH", preconditions: ["Dependencies the tests import must be available in the worker; they are not installed automatically."] }));
      }
      return c;
    },
  };
}
export const pythonAdapters: Adapter[] = [py("python", "Python", []), py("django", "Django", ["Django"]), py("flask", "Flask", ["Flask"]), py("fastapi", "FastAPI", ["FastAPI"])];
