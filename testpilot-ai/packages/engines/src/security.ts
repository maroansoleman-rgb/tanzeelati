import { execFile } from "node:child_process";
import { readFileSync, statSync, mkdtempSync, copyFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml } from "yaml";
import type { Engine, Finding } from "./types.ts";
import type { Severity } from "@testpilot/shared";

const TEXT_EXT = /\.(js|jsx|mjs|cjs|ts|tsx|py|java|kt|kts|dart|swift|go|rb|php|cs|rs|json|ya?ml|toml|ini|cfg|conf|env|properties|gradle|xml|html?|css|scss|sh|bash|sql|md|txt|gitignore|dockerfile)$/i;
const SKIP = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|pubspec\.lock|Pipfile\.lock|.*\.min\.(js|css))$/i;
function readText(root: string, f: string, max = 1024 * 1024): string | null {
  if (SKIP.test(f) || (!TEXT_EXT.test(f) && !/(^|\/)(Dockerfile|Makefile)$/.test(f))) return null;
  try { if (statSync(join(root, f)).size > max) return null; const t = readFileSync(join(root, f), "utf8"); return t.includes("\0") ? null : t; } catch { return null; }
}
/** Never let a secret value reach evidence: keep only the first 2 characters and the length. */
export const mask = (v: string) => `${v.slice(0, 2)}${"*".repeat(6)} (${v.length} chars)`;
const PLACEHOLDER = /(changeme|change_me|example|your[_-]?|xxxx|<[^>]+>|\$\{|process\.env|os\.environ|getenv|placeholder|dummy|sample|\*{4,}|todo|test(ing)?[_-]?(key|token|pass))/i;

const SECRET_RULES: { id: string; re: RegExp; sev: Severity; label: string; group?: number }[] = [
  { id: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/, sev: "CRITICAL", label: "AWS access key ID" },
  { id: "private-key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/, sev: "CRITICAL", label: "Private key" },
  { id: "github-token", re: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/, sev: "CRITICAL", label: "GitHub token" },
  { id: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, sev: "HIGH", label: "Slack token" },
  { id: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/, sev: "HIGH", label: "Google API key" },
  { id: "stripe-live-key", re: /\b(?:sk|rk)_live_[0-9a-zA-Z]{20,}\b/, sev: "CRITICAL", label: "Stripe live secret key" },
  { id: "generic-credential", re: /[A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)[A-Za-z0-9_.-]*["']?\s*[:=]\s*["']([^"'\s]{8,})["']/i, sev: "HIGH", label: "Hard-coded credential", group: 1 },
];
export const secrets: Engine = async (ctx) => {
  const f: Finding[] = []; let scanned = 0;
  for (const file of ctx.files) {
    const t = readText(ctx.root, file); if (t === null) continue; scanned++;
    const lines = t.split("\n");
    for (let i = 0; i < lines.length && i < 20000; i++) {
      const line = lines[i]!; if (line.length > 2000) continue;
      for (const r of SECRET_RULES) {
        const m = r.re.exec(line); if (!m) continue;
        const value = m[r.group ?? 0] ?? m[0];
        if (r.id === "generic-credential" && PLACEHOLDER.test(value)) continue;
        f.push({ title: `${r.label} committed to source`, description: `A possible ${r.label.toLowerCase()} appears in ${file}:${i + 1}. The value is not shown. Rotate it if it is real and load secrets from the environment instead.`, severity: r.sev, affected: `${file}:${i + 1}`, ruleId: `secret.${r.id}`, evidence: `${file}:${i + 1} matched "${r.id}" ${mask(value)}` });
      }
    }
  }
  return { status: f.length ? "FAILED" : "PASSED", message: `${scanned} text file(s) scanned; ${f.length} possible secret(s). Secret files such as .env were excluded at upload.`, findings: f };
};

const PATTERNS: { id: string; re: RegExp; ext: RegExp; sev: Severity; title: string; fix: string }[] = [
  { id: "py-eval", re: /(?<![\w.])(eval|exec)\s*\(/, ext: /\.py$/, sev: "HIGH", title: "Use of eval()/exec()", fix: "Avoid evaluating strings; use ast.literal_eval or explicit dispatch." },
  { id: "py-shell-true", re: /shell\s*=\s*True/, ext: /\.py$/, sev: "HIGH", title: "subprocess with shell=True", fix: "Pass an argument list with shell=False." },
  { id: "py-os-system", re: /\bos\.system\s*\(/, ext: /\.py$/, sev: "MEDIUM", title: "os.system call", fix: "Use subprocess.run with an argument list." },
  { id: "py-verify-false", re: /verify\s*=\s*False/, ext: /\.py$/, sev: "MEDIUM", title: "TLS verification disabled", fix: "Remove verify=False and fix the certificate chain." },
  { id: "py-debug-true", re: /^\s*DEBUG\s*=\s*True\b|\.run\([^)]*debug\s*=\s*True/, ext: /\.py$/, sev: "MEDIUM", title: "Debug mode enabled", fix: "Disable debug in production via environment configuration." },
  { id: "py-allowed-hosts", re: /ALLOWED_HOSTS\s*=\s*\[\s*['"]\*['"]\s*\]/, ext: /\.py$/, sev: "MEDIUM", title: "Django ALLOWED_HOSTS allows any host", fix: "List the real hostnames." },
  { id: "py-pickle", re: /\bpickle\.loads?\s*\(/, ext: /\.py$/, sev: "MEDIUM", title: "pickle deserialization", fix: "Never unpickle untrusted data; use JSON." },
  { id: "py-weak-hash", re: /hashlib\.(md5|sha1)\s*\(/, ext: /\.py$/, sev: "LOW", title: "Weak hash function", fix: "Use SHA-256, or bcrypt/argon2 for passwords." },
  { id: "js-eval", re: /(?<![\w.])eval\s*\(|new Function\s*\(/, ext: /\.(m?js|jsx|ts|tsx|cjs)$/, sev: "HIGH", title: "Use of eval()/new Function()", fix: "Avoid dynamic code execution." },
  { id: "js-innerhtml", re: /\.innerHTML\s*=(?!=)/, ext: /\.(m?js|jsx|ts|tsx|html?)$/, sev: "MEDIUM", title: "Assignment to innerHTML", fix: "Use textContent, or sanitize HTML before inserting it." },
  { id: "js-document-write", re: /document\.write\s*\(/, ext: /\.(m?js|jsx|ts|tsx|html?)$/, sev: "LOW", title: "document.write", fix: "Use DOM APIs instead." },
  { id: "js-tls-off", re: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/, ext: /\.(m?js|jsx|ts|tsx|cjs)$/, sev: "HIGH", title: "TLS verification disabled", fix: "Remove the override and fix certificates." },
  { id: "js-cors-any", re: /origin\s*:\s*['"]\*['"]|Access-Control-Allow-Origin['"]?\s*[:,]\s*['"]\*['"]|cors\(\s*\)/, ext: /\.(m?js|jsx|ts|tsx|cjs|py)$/, sev: "MEDIUM", title: "CORS allows any origin", fix: "Restrict allowed origins to trusted sites." },
  { id: "js-exec", re: /\b(child_process|cp)\.exec\s*\(|require\(['"]child_process['"]\)\.exec\(/, ext: /\.(m?js|ts|cjs)$/, sev: "MEDIUM", title: "child_process.exec", fix: "Use execFile with an argument array." },
  { id: "html-http-form", re: /<form[^>]+action=["']http:\/\//i, ext: /\.html?$/, sev: "MEDIUM", title: "Form posts over plain HTTP", fix: "Use HTTPS endpoints." },
  { id: "html-target-blank", re: /<a[^>]+target=["']_blank["'](?![^>]*rel=["'][^"']*noopener)/i, ext: /\.html?$/, sev: "LOW", title: "target=_blank without rel=noopener", fix: "Add rel=\"noopener noreferrer\"." },
];
export const patterns: Engine = async (ctx) => {
  const f: Finding[] = []; let n = 0;
  for (const file of ctx.files) {
    const t = readText(ctx.root, file); if (t === null) continue;
    const lines = t.split("\n"); n++;
    for (let i = 0; i < lines.length && i < 20000; i++) {
      const line = lines[i]!; if (line.length > 1000) continue;
      for (const p of PATTERNS) if (p.ext.test(file) && p.re.test(line) && !/^\s*(#|\/\/)/.test(line)) {
        f.push({ title: p.title, description: `${p.title} in ${file}:${i + 1}. ${p.fix}`, severity: p.sev, affected: `${file}:${i + 1}`, ruleId: `pattern.${p.id}`, evidence: line.trim().replace(/(["'])[^"']{12,}\1/g, (m) => m[0] + mask(m.slice(1, -1)) + m[0]).slice(0, 140) });
      }
    }
  }
  return { status: f.some((x) => x.severity !== "LOW") ? "FAILED" : "PASSED", message: `${n} file(s) reviewed against ${PATTERNS.length} patterns; ${f.length} finding(s). This is pattern matching, not data-flow analysis.`, findings: f };
};

const RULES = join(dirname(fileURLToPath(import.meta.url)), "..", "rules", "semgrep.yml");
export const semgrep: Engine = async (ctx) => {
  const home = mkdtempSync(join(tmpdir(), "tp-semgrep-"));
  try {
    const out = await new Promise<string>((res, rej) => execFile("semgrep", ["--config", RULES, "--json", "--metrics=off", "--disable-version-check", "--quiet", "--no-git-ignore", "--timeout", "20", ctx.root], { env: { PATH: process.env.PATH, HOME: home, SEMGREP_SEND_METRICS: "off", SEMGREP_ENABLE_VERSION_CHECK: "0", LANG: "C.UTF-8" }, maxBuffer: 20 * 1024 * 1024, timeout: 240000 }, (e, so, se) => (so ? res(so) : rej(new Error((se || String(e)).split("\n").slice(-3).join(" ").slice(0, 300))))));
    const j = JSON.parse(out) as { results: { check_id: string; path: string; start: { line: number }; extra: { severity: string; message: string; lines: string } }[]; errors: unknown[] };
    const SEV: Record<string, Severity> = { ERROR: "HIGH", WARNING: "MEDIUM", INFO: "LOW" };
    const f: Finding[] = j.results.map((r) => { const rel = r.path.startsWith(ctx.root) ? r.path.slice(ctx.root.length).replace(/^\//, "") : r.path; return { title: `Semgrep: ${r.check_id.replace(/^.*tp\./, "")}`, description: r.extra.message, severity: SEV[r.extra.severity] ?? "LOW", affected: `${rel}:${r.start.line}`, ruleId: r.check_id, evidence: (r.extra.lines || "").trim().slice(0, 140) }; });
    return { status: f.length ? "FAILED" : "PASSED", message: `Semgrep CE with the bundled offline ruleset: ${f.length} finding(s). The ruleset is small; it does not replace a full review.`, findings: f };
  } catch (e) { return { status: "ERROR", message: `Semgrep failed: ${(e as Error).message}` }; }
  finally { rmSync(home, { recursive: true, force: true }); }
};

export const inventory: Engine = async (ctx) => {
  const items: { ecosystem: string; name: string; version: string; dev: boolean; source: string }[] = [];
  for (const f of ctx.files) {
    const base = f.split("/").pop()!;
    const t = base === "package.json" || /^requirements[^/]*\.txt$/.test(base) || base === "pubspec.yaml" || /build\.gradle(\.kts)?$/.test(base) ? readText(ctx.root, f) : null; if (t === null) continue;
    if (base === "package.json") { try { const p = JSON.parse(t) as Record<string, Record<string, string>>; for (const [k, dev] of [["dependencies", false], ["devDependencies", true]] as const) for (const [n, v] of Object.entries(p[k] ?? {})) items.push({ ecosystem: "npm", name: n, version: String(v), dev, source: f }); } catch { /* reported by quality.json */ } }
    else if (base === "pubspec.yaml") { try { const y = parseYaml(t) as Record<string, Record<string, unknown>>; for (const [k, dev] of [["dependencies", false], ["dev_dependencies", true]] as const) for (const [n, v] of Object.entries(y?.[k] ?? {})) items.push({ ecosystem: "pub", name: n, version: typeof v === "string" ? v : "sdk/path", dev, source: f }); } catch { /* ignore */ } }
    else if (/^requirements/.test(base)) { for (const l of t.split("\n")) { const m = /^\s*([A-Za-z0-9_.-]+)\s*(?:\[[^\]]*\])?\s*((?:==|>=|<=|~=|!=|<|>).+?)?\s*(?:#.*)?$/.exec(l); if (m && !l.trim().startsWith("-") && !l.trim().startsWith("#") && l.trim()) items.push({ ecosystem: "pypi", name: m[1]!, version: m[2]?.trim() ?? "unpinned", dev: false, source: f }); } }
    else { for (const m of t.matchAll(/(implementation|api|testImplementation|kapt|ksp)\s*\(?\s*["']([^"':]+):([^"':]+):?([^"']*)["']/g)) items.push({ ecosystem: "maven", name: `${m[2]}:${m[3]}`, version: m[4] || "unspecified", dev: m[1] === "testImplementation", source: f }); }
  }
  ctx.saveArtifact("inventory", "dependency-inventory.json", JSON.stringify({ note: "Declared dependencies only; no vulnerability lookup was performed by this test.", items }, null, 2), "application/json");
  return { status: items.length ? "PASSED" : "SKIPPED", message: items.length ? `${items.length} declared dependenc${items.length === 1 ? "y" : "ies"} listed (no vulnerability data).` : "No parsable dependency manifests.", metrics: { dependencies: items.length }, details: { items: items.slice(0, 200) } };
};

export const depAudit: Engine = async (ctx) => {
  if (!ctx.options.allowNetworkChecks) return { status: "NOT_RUN", message: "Network checks are disabled for this run. Enable \"allow network checks\" to run npm audit; only package names/versions from the lockfile are sent to the npm registry." };
  const lock = String(ctx.params.lockfile ?? ""); if (!lock) return { status: "NOT_RUN", message: "No package-lock.json." };
  const dir = mkdtempSync(join(tmpdir(), "tp-audit-"));
  try {
    const base = dirname(lock);
    copyFileSync(join(ctx.root, lock), join(dir, "package-lock.json"));
    copyFileSync(join(ctx.root, base === "." ? "" : base, "package.json"), join(dir, "package.json"));
    const out = await new Promise<string>((res, rej) => execFile("npm", ["audit", "--package-lock-only", "--json", "--ignore-scripts"], { cwd: dir, env: { PATH: process.env.PATH, HOME: dir }, timeout: 90000, maxBuffer: 10 * 1024 * 1024 }, (e, so) => (so ? res(so) : rej(e))));
    const j = JSON.parse(out) as { error?: { summary?: string }; vulnerabilities?: Record<string, { severity: string; via: unknown[]; fixAvailable: unknown; range: string }> };
    if (j.error) return { status: "ERROR", message: `npm audit could not complete: ${(j.error.summary ?? "unknown").slice(0, 200)}` };
    const SEV: Record<string, Severity> = { critical: "CRITICAL", high: "HIGH", moderate: "MEDIUM", low: "LOW", info: "INFORMATIONAL" };
    const f: Finding[] = Object.entries(j.vulnerabilities ?? {}).map(([name, v]) => ({ title: `Vulnerable dependency: ${name}`, description: `${name} (${v.range}) has a known ${v.severity} vulnerability. ${v.fixAvailable ? "A fix is available via an upgrade." : "No automatic fix is available."}`, severity: SEV[v.severity] ?? "LOW", affected: `${lock} > ${name}`, ruleId: "dep.vulnerable", evidence: v.via.filter((x) => typeof x === "object").slice(0, 2).map((x) => (x as { title?: string }).title).filter(Boolean).join("; ") }));
    return { status: f.length ? "FAILED" : "PASSED", message: `npm audit: ${f.length} vulnerable package(s).`, findings: f };
  } catch (e) { return { status: "ERROR", message: `npm audit failed (network or registry unavailable): ${(e as Error).message.split("\n")[0]?.slice(0, 160)}` }; }
  finally { rmSync(dir, { recursive: true, force: true }); }
};
