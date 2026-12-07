import { createHash } from "node:crypto";
import type { Severity, TestStatus } from "@testpilot/shared";

export interface RawFinding { title: string; description: string; severity: Severity; affected?: string; ruleId?: string; evidence?: string }
export interface FindingContext { caseKey: string; category: string }
/** `source` is always truthful: "rules" means deterministic rules produced this, never a generative model. */
export interface Analysis { errorClass: string; severity: Severity; rootCauseHint: string; suggestedFix: string; source: "rules" | `ai:${string}`; isSuggestion: true }

// ---------- stack trace parsing ----------
export interface StackFrame { file: string; line: number; fn?: string }
export interface ParsedTrace { errorType?: string; message?: string; frames: StackFrame[]; language: "python" | "javascript" | "unknown" }
export function parseStackTrace(text: string): ParsedTrace {
  const frames: StackFrame[] = [];
  for (const m of text.matchAll(/File "([^"]+)", line (\d+)(?:, in (\S+))?/g)) frames.push({ file: m[1]!, line: Number(m[2]), fn: m[3] });
  if (frames.length) {
    const last = text.trim().split("\n").reverse().find((l) => /^[A-Za-z_][\w.]*(Error|Exception|Warning|Exit|Interrupt)\b/.test(l.trim()));
    const mm = last ? /^([\w.]+):?\s*(.*)$/.exec(last.trim()) : null;
    return { language: "python", frames, errorType: mm?.[1], message: mm?.[2] };
  }
  for (const m of text.matchAll(/at (?:(\S+) )?\(?([^\s()]+):(\d+):\d+\)?/g)) frames.push({ file: m[2]!, line: Number(m[3]), fn: m[1] });
  if (frames.length) { const m = /^(\w*Error|\w*Exception):?\s*(.*)$/m.exec(text); return { language: "javascript", frames, errorType: m?.[1], message: m?.[2] }; }
  const m = /^E\s+(\w+(?:Error|Exception)):?\s*(.*)$/m.exec(text) ?? /(\w+(?:Error|Exception)):\s*(.*)/.exec(text);
  return { language: "unknown", frames, errorType: m?.[1], message: m?.[2] };
}

// ---------- rule table ----------
interface Rule { match: RegExp; errorClass: string; cause: string; fix: string; severity?: Severity }
const RULES: Rule[] = [
  { match: /^secret\./, errorClass: "exposed-secret", cause: "A credential is committed in source, so anyone with repository or archive access can read it.", fix: "Revoke and rotate the credential, remove it from the code and history, and read it from an environment variable or secret manager. Add the file to .gitignore.", severity: "CRITICAL" },
  { match: /^pattern\.(py|js)-eval/, errorClass: "code-injection-risk", cause: "Dynamic evaluation runs strings as code; any attacker-controlled input becomes code execution.", fix: "Remove eval/exec. Parse data with JSON.parse / ast.literal_eval, or dispatch through an explicit allow-list of functions." },
  { match: /shell-true|js-exec|os-system|subprocess/, errorClass: "command-injection-risk", cause: "A shell is spawned with a command that may include untrusted input.", fix: "Pass an argument array without a shell (subprocess.run([...]) / child_process.execFile) and validate inputs." },
  { match: /tls|verify-false|rejectUnauthorized/i, errorClass: "insecure-transport", cause: "Certificate verification is switched off, which allows man-in-the-middle attacks.", fix: "Remove the override and install the proper CA certificate instead." },
  { match: /cors/i, errorClass: "overly-permissive-cors", cause: "Any website can call the API from a user's browser.", fix: "Restrict allowed origins to the sites that need access." },
  { match: /innerhtml|document-write/i, errorClass: "xss-risk", cause: "Untrusted text may be parsed as HTML.", fix: "Use textContent or a sanitizer such as DOMPurify before inserting HTML." },
  { match: /^pattern\.py-debug|debuggable/i, errorClass: "debug-in-production", cause: "Debug features expose internals and sometimes allow code execution.", fix: "Disable debug mode through environment-specific configuration." },
  { match: /^dep\./, errorClass: "vulnerable-dependency", cause: "A declared dependency version has a published vulnerability.", fix: "Upgrade to the fixed version suggested by `npm audit fix` or the advisory, then re-run the audit." },
  { match: /deps\.unpinned/, errorClass: "unpinned-dependency", cause: "Builds can silently pull different versions.", fix: "Pin an explicit semver range and commit a lockfile." },
  { match: /deps\.no-lockfile/, errorClass: "missing-lockfile", cause: "Installs are not reproducible.", fix: "Run the package manager's install and commit the generated lockfile." },
  { match: /^ui\.broken-link|^ui\.nav/, errorClass: "broken-navigation", cause: "A link points to a page or file that does not exist.", fix: "Fix the href, create the missing page, or remove the link." },
  { match: /^ui\.asset-error|^ui\.request-failed/, errorClass: "missing-asset", cause: "A referenced file (image, script, stylesheet) is absent or the path is wrong.", fix: "Check the file exists in the build output and that its path is correct (case-sensitive, relative to the page)." },
  { match: /^ui\.js-exception|^ui\.interaction-error/, errorClass: "javascript-exception", cause: "Script code throws at runtime, usually from an undefined variable or a null reference.", fix: "Open the browser console, follow the stack trace to the first frame in your code, and guard or define the failing reference." },
  { match: /^ui\.console-error/, errorClass: "console-error", cause: "Application code logged an error with console.error.", fix: "Fix the underlying error the message describes; remove debugging output." },
  { match: /^ui\.(load-failed|http-error|blank-page)/, errorClass: "page-not-loading", cause: "The page failed to load or rendered nothing.", fix: "Verify the build output contains this page and that its scripts load without errors." },
  { match: /^resp\.overflow/, errorClass: "responsive-overflow", cause: "An element has a fixed width wider than the viewport.", fix: "Replace fixed widths with max-width: 100% / flexible units, and let wide content wrap or scroll inside its own container." },
  { match: /^resp\.clipped|^resp\.small-targets|^resp\.broken-image|^resp\.cls|^resp\.empty/, errorClass: "responsive-layout", cause: "The layout does not adapt cleanly at this viewport.", fix: "Use responsive units, set explicit image dimensions to avoid shifts, and make touch targets at least 24x24 px (44 px recommended)." },
  { match: /^axe\./, errorClass: "accessibility", cause: "The markup does not meet a WCAG success criterion checked by axe-core.", fix: "Follow the linked axe rule help: add alt text, form labels, sufficient colour contrast, a lang attribute and landmark regions as indicated." },
  { match: /^a11y\./, errorClass: "keyboard-accessibility", cause: "Some controls cannot be reached or seen when using the keyboard.", fix: "Use native interactive elements or add tabindex=0 and keyboard handlers; keep a visible focus style." },
  { match: /^perf\.|^lighthouse\./, errorClass: "performance", cause: "Resources are large, numerous or slow to load.", fix: "Compress and lazy-load images, minify and split scripts, and remove unused assets." },
  { match: /^openapi\./, errorClass: "api-contract", cause: "The OpenAPI document is incomplete or inconsistent, so clients and tests cannot rely on it.", fix: "Fix the reported structure issue; keep operationIds unique, declare every path parameter, and define at least one success response." },
  { match: /^api\./, errorClass: "api-behaviour", cause: "The running API disagrees with its documented contract.", fix: "Align the implementation or the specification so status codes, content types and fields match." },
  { match: /^headers\./, errorClass: "missing-security-header", cause: "The server does not send a recommended protective HTTP header.", fix: "Add the header in the web server or framework (for example via helmet for Express)." },
  { match: /^db\.no-pk/, errorClass: "schema-design", cause: "Rows cannot be uniquely identified.", fix: "Add a primary key column." },
  { match: /^db\./, errorClass: "database-schema", cause: "The SQL schema does not apply cleanly or breaks relational integrity.", fix: "Fix the failing statement or the referenced table; make seed data respect foreign keys." },
  { match: /^ruff\.F401|^ruff\.F841/, errorClass: "dead-code", cause: "An import or variable is never used.", fix: "Remove it or use it." },
  { match: /^ruff\.F821|^ruff\.E9/, errorClass: "python-error", cause: "The code references an undefined name or has a syntax error and will crash.", fix: "Define or import the name, or fix the syntax at the reported line." },
  { match: /^ruff\./, errorClass: "lint", cause: "Code violates a lint rule.", fix: "Apply the rule's recommendation or run `ruff check --fix`." },
  { match: /^ruff\.format/, errorClass: "formatting", cause: "Code is not formatted consistently.", fix: "Run `ruff format`." },
  { match: /syntax/i, errorClass: "syntax-error", cause: "The file cannot be parsed.", fix: "Fix the syntax at the reported location.", severity: "HIGH" },
  { match: /^android\.|^gradle\./, errorClass: "android-configuration", cause: "The Android configuration weakens security or targets outdated platform levels.", fix: "Apply the recommendation in the finding: disable debuggable/cleartext/backup, protect exported components with permissions and raise targetSdk." },
  { match: /^flutter\./, errorClass: "flutter-configuration", cause: "pubspec.yaml is invalid or references missing files.", fix: "Correct the field named in the finding and make sure declared assets exist." },
];

const PYTEST_CAUSES: [RegExp, string, string][] = [
  [/ModuleNotFoundError|ImportError/, "A module imported by the test is not installed or not importable.", "Install the dependency (declare it in requirements.txt) or fix the import path."],
  [/AssertionError/, "An assertion compared a value that differs from the expected one.", "Compare 'expected' and 'actual' in the output; either the code under test or the expected value is wrong."],
  [/ZeroDivisionError/, "Division by zero.", "Validate the divisor before dividing."],
  [/TypeError/, "An operation received a value of the wrong type.", "Check argument types at the failing line."],
  [/KeyError|IndexError|AttributeError/, "A missing key, index or attribute was accessed.", "Guard the access or ensure the value is initialised."],
  [/NameError/, "A name is used before it is defined.", "Define or import the name."],
];

export function analyzeFinding(f: RawFinding, _c: FindingContext): Analysis {
  const id = f.ruleId ?? ""; let rule = RULES.find((r) => r.match.test(id)) ?? RULES.find((r) => r.match.test(f.title));
  if (/^ruff\.format$/.test(id)) rule = RULES.find((r) => r.errorClass === "formatting");
  let cause = rule?.cause ?? "No specific rule matched this finding."; let fix = rule?.fix ?? "Review the evidence and the affected location; no automatic recommendation is available for this finding.";
  let errorClass = rule?.errorClass ?? "uncategorised";
  if (id.startsWith("pytest.")) {
    const t = parseStackTrace(`${f.description}\n${f.evidence ?? ""}`);
    const hit = PYTEST_CAUSES.find(([re]) => re.test(`${t.errorType ?? ""} ${f.evidence ?? ""}`));
    errorClass = t.errorType ? `test-${t.errorType}` : "test-failure";
    cause = hit?.[1] ?? "The test raised an error or an assertion failed."; fix = hit?.[2] ?? "Read the failure output, reproduce locally and fix the code or the test.";
    const top = t.frames[t.frames.length - 1]; if (top) cause += ` Failure location: ${top.file.split("/").slice(-2).join("/")}:${top.line}${top.fn ? ` in ${top.fn}` : ""}.`;
  }
  return { errorClass, severity: rule?.severity && order(rule.severity) < order(f.severity) ? rule.severity : f.severity, rootCauseHint: cause, suggestedFix: fix, source: "rules", isSuggestion: true };
}
const order = (s: Severity) => ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"].indexOf(s);

/** Stable identity of a defect across runs: ignores line numbers and volatile text so the same problem matches itself. */
export function fingerprint(f: RawFinding, c: FindingContext): string {
  const affected = (f.affected ?? "").replace(/:\d+(:\d+)?$/, "").replace(/\s+@\d+px$/, "").replace(/(^|\/)index\.html$/, "$1").replace(/\/+$/, "/");
  const title = f.title.replace(/\d+/g, "#").toLowerCase();
  return createHash("sha1").update([c.category, f.ruleId ?? "", title, affected].join("|")).digest("hex").slice(0, 20);
}

export interface FindingGroup { ruleId: string; count: number; severity: Severity; titles: string[] }
export function groupSimilar(items: { ruleId?: string; title: string; severity: Severity }[]): FindingGroup[] {
  const m = new Map<string, FindingGroup>();
  for (const i of items) { const k = i.ruleId ?? i.title; const g = m.get(k) ?? { ruleId: k, count: 0, severity: i.severity, titles: [] }; g.count++; if (order(i.severity) < order(g.severity)) g.severity = i.severity; if (g.titles.length < 3 && !g.titles.includes(i.title)) g.titles.push(i.title); m.set(k, g); }
  return [...m.values()].sort((a, b) => order(a.severity) - order(b.severity) || b.count - a.count);
}

export interface RunSummaryInput { executions: { caseKey: string; category: string; status: TestStatus; message: string; findingCount: number }[]; defects: { severity: Severity; title: string; category: string }[] }
/** Plain-language summary built from counts. It is template text filled with real numbers, not model output. */
export function summarizeRun(i: RunSummaryInput): string {
  const c: Record<string, number> = {}; for (const e of i.executions) c[e.status] = (c[e.status] ?? 0) + 1;
  const parts = [`${i.executions.length} test(s) in scope:`, (["PASSED", "FAILED", "BLOCKED", "ERROR", "SKIPPED", "NOT_RUN"] as const).filter((s) => c[s]).map((s) => `${c[s]} ${s}`).join(", ") + "."];
  const sev: Record<string, number> = {}; for (const d of i.defects) sev[d.severity] = (sev[d.severity] ?? 0) + 1;
  if (i.defects.length) parts.push(`${i.defects.length} finding(s): ${(["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"] as const).filter((s) => sev[s]).map((s) => `${sev[s]} ${s}`).join(", ")}.`);
  const cats = new Map<string, number>(); for (const e of i.executions) if (e.status === "FAILED") cats.set(e.category, (cats.get(e.category) ?? 0) + 1);
  if (cats.size) parts.push(`Most failures are in: ${[...cats].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} (${v})`).join(", ")}.`);
  if (c.NOT_RUN || c.BLOCKED) parts.push(`${(c.NOT_RUN ?? 0) + (c.BLOCKED ?? 0)} test(s) did not run, so their areas are unverified.`);
  return parts.join(" ");
}

// ---------- optional providers (disabled by default) ----------
export interface AiProvider { id: string; kind: "local" | "external"; suggest(input: { finding: RawFinding; context?: string }): Promise<string> }
export interface AiConfig { provider: "none" | "ollama"; baseUrl?: string; model?: string }
export function loadAiConfig(env: Record<string, string | undefined> = process.env): AiConfig {
  return env.TESTPILOT_AI_PROVIDER === "ollama" ? { provider: "ollama", baseUrl: env.TESTPILOT_AI_URL ?? "http://127.0.0.1:11434", model: env.TESTPILOT_AI_MODEL ?? "llama3.2" } : { provider: "none" };
}
/** Local Ollama adapter. Nothing is sent unless the caller passes explicit per-request consent. Source code is never attached; only the finding text. */
export class OllamaProvider implements AiProvider {
  id = "ollama"; kind = "local" as const;
  constructor(private baseUrl: string, private model: string) {}
  async suggest({ finding, context }: { finding: RawFinding; context?: string }): Promise<string> {
    const prompt = `You are reviewing an automated test finding. Suggest a fix in under 120 words.\nTitle: ${finding.title}\nDetails: ${finding.description}\n${context ? `Context: ${context}\n` : ""}`;
    const r = await fetch(new URL("/api/generate", this.baseUrl), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: this.model, prompt, stream: false }), signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`provider returned ${r.status}`);
    return String(((await r.json()) as { response?: string }).response ?? "").slice(0, 2000);
  }
}
export function createProvider(cfg: AiConfig): AiProvider | null { return cfg.provider === "ollama" ? new OllamaProvider(cfg.baseUrl!, cfg.model!) : null; }
