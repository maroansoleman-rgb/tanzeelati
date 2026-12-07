import { describe, expect, it } from "vitest";
import http from "node:http";
import { OllamaProvider, analyzeFinding, createProvider, fingerprint, groupSimilar, loadAiConfig, parseStackTrace, summarizeRun } from "@testpilot/ai-analyzer";

describe("stack traces", () => {
  it("parses Python tracebacks", () => {
    const t = parseStackTrace(`Traceback (most recent call last):\n  File "/app/calc.py", line 12, in divide\n    return a / b\nZeroDivisionError: division by zero`);
    expect(t.language).toBe("python"); expect(t.errorType).toBe("ZeroDivisionError"); expect(t.message).toBe("division by zero"); expect(t.frames[0]).toEqual({ file: "/app/calc.py", line: 12, fn: "divide" });
  });
  it("parses JavaScript stacks", () => {
    const t = parseStackTrace(`ReferenceError: undefinedFunction is not defined\n    at HTMLButtonElement.<anonymous> (http://127.0.0.1:3000/app.js:4:61)`);
    expect(t.language).toBe("javascript"); expect(t.errorType).toBe("ReferenceError"); expect(t.frames[0]!.line).toBe(4);
  });
});

describe("rule-based analysis is honest about its source", () => {
  it("never claims AI and always marks output as a suggestion", () => {
    const a = analyzeFinding({ title: "Hard-coded credential committed to source", description: "x", severity: "HIGH", ruleId: "secret.generic-credential" }, { caseKey: "security.secrets", category: "security" });
    expect(a.source).toBe("rules"); expect(a.isSuggestion).toBe(true); expect(a.errorClass).toBe("exposed-secret"); expect(a.severity).toBe("CRITICAL"); expect(a.suggestedFix).toMatch(/rotate/i);
  });
  it("classifies pytest failures from their trace", () => {
    const a = analyzeFinding({ title: "Test failed: test_div", description: "x", severity: "MEDIUM", ruleId: "pytest.failure", evidence: `File "/w/calc.py", line 9, in divide\nZeroDivisionError: division by zero` }, { caseKey: "quality.pytest", category: "code-quality" });
    expect(a.errorClass).toBe("test-ZeroDivisionError"); expect(a.rootCauseHint).toMatch(/divisor|Division by zero/); expect(a.rootCauseHint).toMatch(/calc.py:9 in divide/);
  });
  it("falls back to a neutral message for unknown rules instead of inventing advice", () => {
    const a = analyzeFinding({ title: "Something odd", description: "d", severity: "LOW", ruleId: "unknown.rule" }, { caseKey: "k", category: "c" });
    expect(a.errorClass).toBe("uncategorised"); expect(a.suggestedFix).toMatch(/no automatic recommendation/i);
  });
});

describe("fingerprints and grouping", () => {
  const f = { title: "Broken internal link", description: "d", severity: "MEDIUM" as const, ruleId: "ui.broken-link", affected: "/nope.html" };
  it("is stable across line-number and index.html noise but distinct across problems", () => {
    const c = { caseKey: "ui.links", category: "ui" };
    expect(fingerprint({ ...f, affected: "src/a.py:12" }, c)).toBe(fingerprint({ ...f, affected: "src/a.py:99" }, c));
    expect(fingerprint({ ...f, affected: "/index.html @320px" }, c)).toBe(fingerprint({ ...f, affected: "/ @390px" }, c));
    expect(fingerprint(f, c)).not.toBe(fingerprint({ ...f, affected: "/other.html" }, c));
    expect(fingerprint(f, c)).not.toBe(fingerprint({ ...f, ruleId: "ui.other" }, c));
  });
  it("groups similar findings and orders by severity", () => {
    const g = groupSimilar([{ ruleId: "a", title: "A1", severity: "LOW" }, { ruleId: "a", title: "A2", severity: "HIGH" }, { ruleId: "b", title: "B", severity: "MEDIUM" }]);
    expect(g[0]).toMatchObject({ ruleId: "a", count: 2, severity: "HIGH" }); expect(g[1]!.ruleId).toBe("b");
  });
  it("summaries use real counts and mention unverified areas", () => {
    const s = summarizeRun({ executions: [{ caseKey: "a", category: "ui", status: "FAILED", message: "", findingCount: 2 }, { caseKey: "b", category: "ui", status: "PASSED", message: "", findingCount: 0 }, { caseKey: "c", category: "api", status: "NOT_RUN", message: "", findingCount: 0 }], defects: [{ severity: "HIGH", title: "x", category: "ui" }] });
    expect(s).toContain("3 test(s)"); expect(s).toContain("1 PASSED, 1 FAILED, 1 NOT_RUN"); expect(s).toContain("1 HIGH"); expect(s).toContain("did not run");
  });
});

describe("AI providers are disabled by default", () => {
  it("default config has no provider", () => { expect(loadAiConfig({})).toEqual({ provider: "none" }); expect(createProvider(loadAiConfig({}))).toBeNull(); });
  it("the Ollama adapter sends only finding text to the configured URL", async () => {
    let body = ""; const srv = http.createServer((req, res) => { req.on("data", (d) => (body += d)); req.on("end", () => res.end(JSON.stringify({ response: "Try X." }))); });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const p = new OllamaProvider(`http://127.0.0.1:${(srv.address() as { port: number }).port}`, "m");
    expect(await p.suggest({ finding: { title: "T", description: "D", severity: "LOW" } })).toBe("Try X.");
    expect(JSON.parse(body).prompt).toContain("Title: T"); srv.close();
  });
});
