import { describe, expect, it } from "vitest";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { analyzeDirectory } from "@testpilot/project-analyzer";
import { generatePlan, normalizeResult, ADAPTERS, type PlanEnv } from "@testpilot/adapters";
import { makeContext } from "@testpilot/project-analyzer";
import { FIXTURES } from "../helpers/fixtures.ts";

const list = (root: string): string[] => { const out: string[] = []; const w = (d: string) => { for (const e of readdirSync(d)) { const p = join(d, e); statSync(p).isDirectory() ? w(p) : out.push(relative(root, p)); } }; w(root); return out; };
const analyze = (name: string) => { const root = join(FIXTURES, name); const files = list(root).filter((f) => f !== ".env"); return { root, files, a: analyzeDirectory(root, files) }; };
const has = (a: ReturnType<typeof analyzeDirectory>, kind: string, name: string) => a.detections.some((d) => d.kind === kind && d.name === name);
const ENV: PlanEnv = { tools: { node: true, python3: true, ruff: true, pytest: true, semgrep: true, chromium: true, lighthouse: true, flutter: false }, isolation: { available: true, reason: "ok" } };
const NOISO: PlanEnv = { ...ENV, isolation: { available: false, reason: "no namespaces" } };
const plan = (name: string, env = ENV) => { const { root, files, a } = analyze(name); return generatePlan(makeContext(root, files), a, env); };

describe("project detection on the demo fixtures", () => {
  it("static site", () => { const { a } = analyze("demo-static-site"); expect(has(a, "web", "Static web site")).toBe(true); expect(a.staticWebRoots).toEqual([""]); });
  it("React (unbuilt) is detected as React but not as a testable site", () => {
    const { a } = analyze("demo-react-app");
    expect(has(a, "framework", "React")).toBe(true); expect(has(a, "build_system", "Vite")).toBe(true); expect(has(a, "test_suite", "Vitest")).toBe(true);
    expect(a.staticWebRoots).toEqual([]); expect(has(a, "web", "Unbuilt web entry (needs a build)")).toBe(true);
  });
  it("Node API", () => { const { a } = analyze("demo-node-api"); expect(has(a, "framework", "Express")).toBe(true); expect(has(a, "api_spec", "OpenAPI 3.0.3")).toBe(true); expect(has(a, "project_type", "REST API")).toBe(true); });
  it("Python", () => { const { a } = analyze("demo-python"); expect(has(a, "framework", "Flask")).toBe(true); expect(has(a, "test_suite", "pytest")).toBe(true); expect(has(a, "package_manager", "pip")).toBe(true); expect(a.languages[0]!.name).toBe("Python"); });
  it("Flutter + Android", () => { const { a } = analyze("demo-mobile"); expect(has(a, "mobile", "Flutter app")).toBe(true); expect(has(a, "mobile", "Android (Gradle)")).toBe(true); expect(has(a, "project_type", "Mobile application")).toBe(true); });
});

describe("plans come from evidence only", () => {
  const keys = (n: string, e = ENV) => plan(n, e).cases.map((c) => c.key);
  it("static site gets web, responsive, a11y and perf tests but no API/mobile/python tests", () => {
    const k = keys("demo-static-site");
    expect(k).toEqual(expect.arrayContaining(["ui.page-load", "resp.small-mobile", "resp.desktop", "a11y.axe", "perf.lighthouse", "security.secrets"]));
    expect(k.some((x) => x.startsWith("api.") || x.startsWith("mobile.") || x.includes("pytest"))).toBe(false);
  });
  it("API fixture has no browser tests; live tests require a target and network", () => {
    const p = plan("demo-node-api"); const k = p.cases.map((c) => c.key);
    expect(k.some((x) => x.startsWith("ui.") || x.startsWith("resp."))).toBe(false);
    const live = p.cases.find((c) => c.key === "api.live-contract")!; expect(live.requires).toEqual({ network: true, targetUrl: true });
  });
  it("code-executing tests are UNSUPPORTED when isolation is missing, with a reason", () => {
    const c = plan("demo-python", NOISO).cases.find((x) => x.key === "quality.pytest")!;
    expect(c.support).toBe("UNSUPPORTED"); expect(c.enabled).toBe(false); expect(c.unsupportedReason).toMatch(/isolated worker/);
    const web = plan("demo-static-site", NOISO).cases.filter((x) => x.category === "ui");
    expect(web.length).toBeGreaterThan(0); expect(web.every((x) => x.support === "UNSUPPORTED")).toBe(true);
    // static checks still available
    expect(plan("demo-python", NOISO).cases.find((x) => x.key === "quality.ruff-lint")!.support).toBe("SUPPORTED");
  });
  it("missing tools mark tests unsupported", () => {
    const c = plan("demo-python", { ...ENV, tools: { ...ENV.tools, semgrep: false } }).cases.find((x) => x.key === "security.semgrep")!;
    expect(c.support).toBe("UNSUPPORTED"); expect(c.unsupportedReason).toMatch(/semgrep/);
  });
  it("mobile builds and emulator tests are always UNSUPPORTED", () => {
    const m = plan("demo-mobile").cases.filter((c) => /build$/.test(c.key));
    expect(m.map((c) => c.key).sort()).toEqual(["mobile.android-build", "mobile.flutter-build"]);
    expect(m.every((c) => c.support === "UNSUPPORTED" && /emulator/i.test(c.unsupportedReason!))).toBe(true);
  });
  it("every case has the fields the spec requires", () => {
    for (const n of ["demo-static-site", "demo-node-api", "demo-python", "demo-mobile", "demo-react-app"]) for (const c of plan(n).cases) {
      expect(c.key && c.category && c.name && c.description && c.expected && c.engine !== undefined && c.risk).toBeTruthy();
      expect(Array.isArray(c.steps) && Array.isArray(c.preconditions) && Array.isArray(c.requiredTools)).toBe(true);
    }
  });
  it("every adapter declares capabilities, tools and environment notes", () => {
    for (const a of ADAPTERS) { expect(a.capabilities.length).toBeGreaterThan(0); expect(a.environmentNotes.length).toBeGreaterThan(10); expect(Array.isArray(a.requiredTools)).toBe(true); expect(Array.isArray(a.engines)).toBe(true); }
  });
});

describe("result normalisation never invents a pass", () => {
  it("maps unknown statuses to ERROR", () => { expect(normalizeResult({ status: "SUCCESS" }).status).toBe("ERROR"); expect(normalizeResult({ status: "" }).status).toBe("ERROR"); expect(normalizeResult({ status: "PASSED" }).status).toBe("PASSED"); expect(normalizeResult({ status: "NOT_RUN", message: "x" }).message).toBe("x"); });
});
