import { execFile, spawn } from "node:child_process";
import { readFileSync, statSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import type { Engine, Finding } from "./types.ts";

const run = (cmd: string, args: string[], opts: { cwd?: string; timeout?: number; input?: string; env?: Record<string, string> } = {}): Promise<{ code: number; out: string; err: string }> =>
  new Promise((res) => {
    const home = mkdtempSync(join(tmpdir(), "tp-q-"));
    const c = spawn(cmd, args, { cwd: opts.cwd, env: { PATH: process.env.PATH, HOME: home, LANG: "C.UTF-8", PYTHONDONTWRITEBYTECODE: "1", ...opts.env } });
    let out = "", err = ""; const t = setTimeout(() => c.kill("SIGKILL"), opts.timeout ?? 120000);
    c.stdout.on("data", (d) => { if (out.length < 5e6) out += d; }); c.stderr.on("data", (d) => { if (err.length < 1e6) err += d; });
    c.on("error", (e) => { clearTimeout(t); rmSync(home, { recursive: true, force: true }); res({ code: 127, out, err: String(e) }); });
    c.on("close", (code) => { clearTimeout(t); rmSync(home, { recursive: true, force: true }); res({ code: code ?? 1, out, err }); });
    if (opts.input) c.stdin.end(opts.input); else c.stdin.end();
  });
export { run };

const JSONC = /(^|\/)(tsconfig[^/]*|jsconfig[^/]*|\.eslintrc[^/]*|\.babelrc)\.json$|\.jsonc$|(^|\/)\.vscode\//;
export const json: Engine = async (ctx) => {
  const f: Finding[] = []; let n = 0;
  for (const file of ctx.files.filter((x) => x.endsWith(".json") && !JSONC.test(x))) {
    try { if (statSync(join(ctx.root, file)).size > 5e6) continue; JSON.parse(readFileSync(join(ctx.root, file), "utf8")); n++; }
    catch (e) { f.push({ title: "Invalid JSON file", description: `${file} does not parse: ${(e as Error).message.slice(0, 120)}`, severity: file.endsWith("package.json") ? "HIGH" : "MEDIUM", affected: file, ruleId: "quality.invalid-json" }); }
  }
  return { status: f.length ? "FAILED" : n ? "PASSED" : "SKIPPED", message: n + f.length ? `${n + f.length} JSON file(s) parsed; ${f.length} invalid.` : "No JSON files.", findings: f };
};

export const deps: Engine = async (ctx) => {
  const f: Finding[] = [];
  const pkgs = ctx.files.filter((x) => /(^|\/)package\.json$/.test(x));
  if (!pkgs.length) return { status: "SKIPPED", message: "No package.json." };
  for (const p of pkgs) {
    let j: Record<string, Record<string, string>>; try { j = JSON.parse(readFileSync(join(ctx.root, p), "utf8")); } catch { continue; }
    const dir = dirname(p) === "." ? "" : dirname(p) + "/";
    if (!ctx.files.some((x) => [`${dir}package-lock.json`, `${dir}yarn.lock`, `${dir}pnpm-lock.yaml`].includes(x))) f.push({ title: "No lockfile", description: `${p} has no lockfile, so installs are not reproducible and audits cannot run.`, severity: "LOW", affected: p, ruleId: "deps.no-lockfile" });
    for (const [sec, d] of Object.entries({ dependencies: j.dependencies ?? {}, devDependencies: j.devDependencies ?? {} })) for (const [n, v] of Object.entries(d)) if (/^(\*|latest|x|)$/.test(String(v).trim())) f.push({ title: "Unpinned dependency version", description: `${n} uses "${v || "(empty)"}" in ${sec} of ${p}.`, severity: "MEDIUM", affected: p, ruleId: "deps.unpinned" });
    for (const n of Object.keys(j.dependencies ?? {})) if (j.devDependencies && n in j.devDependencies) f.push({ title: "Dependency declared twice", description: `${n} is in both dependencies and devDependencies of ${p}.`, severity: "LOW", affected: p, ruleId: "deps.duplicate" });
  }
  return { status: f.some((x) => x.severity !== "LOW") ? "FAILED" : "PASSED", message: `${pkgs.length} manifest(s) checked.`, findings: f };
};

export const jsSyntax: Engine = async (ctx) => {
  const files = ctx.files.filter((x) => /\.(m?js|cjs)$/.test(x) && !/\.min\./.test(x)).slice(0, 300);
  if (!files.length) return { status: "SKIPPED", message: "No .js/.mjs/.cjs files." };
  const f: Finding[] = []; let skipped = 0;
  for (const file of files) {
    const r = await run(process.execPath, ["--check", join(ctx.root, file)], { timeout: 15000 });
    if (r.code === 0) continue;
    const msg = r.err.split("\n").find((l) => /SyntaxError/.test(l)) ?? r.err.split("\n")[0] ?? "";
    if (/Unexpected token '<'|Unexpected token '\.'|JSX/.test(msg) || /Unexpected identifier 'React'/.test(msg)) { skipped++; continue; }
    f.push({ title: "JavaScript syntax error", description: `${file} does not parse: ${msg.slice(0, 160)}`, severity: "HIGH", affected: file, ruleId: "quality.js-syntax" });
  }
  return { status: f.length ? "FAILED" : "PASSED", message: `${files.length} file(s) parsed with node --check (no code executed)${skipped ? `; ${skipped} JSX file(s) skipped` : ""}.`, findings: f };
};

const PY_CHECK = `import ast,sys,json
out=[]
for p in json.load(sys.stdin):
    try: ast.parse(open(p,encoding="utf-8",errors="replace").read(),p)
    except SyntaxError as e: out.append([p,e.lineno or 0,str(e.msg)])
print(json.dumps(out))`;
export const pySyntax: Engine = async (ctx) => {
  const files = ctx.files.filter((x) => x.endsWith(".py")); if (!files.length) return { status: "SKIPPED", message: "No Python files." };
  const r = await run("python3", ["-I", "-c", PY_CHECK], { cwd: ctx.root, input: JSON.stringify(files) });
  if (r.code !== 0) return { status: "ERROR", message: "Python syntax checker failed: " + r.err.slice(0, 200) };
  const bad = JSON.parse(r.out) as [string, number, string][];
  const f = bad.map(([p, l, m]): Finding => ({ title: "Python syntax error", description: `${p}:${l} ${m}`, severity: "HIGH", affected: `${p}:${l}`, ruleId: "quality.py-syntax" }));
  return { status: f.length ? "FAILED" : "PASSED", message: `${files.length} file(s) parsed with ast.parse (no code executed).`, findings: f };
};

const RUFF_SEV = (code: string): "HIGH" | "MEDIUM" | "LOW" => (/^(E9|F821|F822|F823|F63|F7|F82)/.test(code) ? "HIGH" : /^(F4|F5|F6|E7)/.test(code) ? "MEDIUM" : "LOW");
export const ruff: Engine = async (ctx) => {
  if (!ctx.files.some((x) => x.endsWith(".py"))) return { status: "SKIPPED", message: "No Python files." };
  if (ctx.params.mode === "format") {
    const r = await run("ruff", ["format", "--check", "--no-cache", "--isolated", "."], { cwd: ctx.root });
    if (r.code === 127) return { status: "ERROR", message: "ruff is not available." };
    const files = (r.out + r.err).split("\n").map((l) => /^Would reformat: (.+)$/.exec(l)?.[1]).filter(Boolean) as string[];
    const f = files.map((p): Finding => ({ title: "File not formatted", description: `${p} would be changed by \`ruff format\`.`, severity: "LOW", affected: p, ruleId: "ruff.format" }));
    return { status: f.length ? "FAILED" : "PASSED", message: f.length ? `${f.length} file(s) need formatting.` : "All files are formatted.", findings: f };
  }
  const r = await run("ruff", ["check", "--output-format", "json", "--no-cache", "--exit-zero", "."], { cwd: ctx.root });
  if (r.code === 127) return { status: "ERROR", message: "ruff is not available." };
  let items: { code: string; message: string; filename: string; location: { row: number } }[] = [];
  try { items = JSON.parse(r.out); } catch { return { status: "ERROR", message: "Could not read ruff output: " + r.err.slice(0, 200) }; }
  const f = items.map((i): Finding => { const rel = i.filename.startsWith(ctx.root) ? i.filename.slice(ctx.root.length).replace(/^\//, "") : i.filename; return { title: `Ruff ${i.code}: ${i.message}`.slice(0, 120), description: `${rel}:${i.location.row} ${i.message}${/^F(401|841)/.test(i.code) ? " (unused code indicator)" : ""}`, severity: RUFF_SEV(i.code), affected: `${rel}:${i.location.row}`, ruleId: `ruff.${i.code}` }; });
  return { status: f.length ? "FAILED" : "PASSED", message: `Ruff default rules (E4,E7,E9,F): ${f.length} finding(s).`, findings: f };
};

/** Runs the project's own pytest suite. Only ever called inside the isolated worker. */
export const pytest: Engine = async (ctx) => {
  const xml = join(ctx.outDir, "junit.xml");
  const r = await run("python3", ["-s", "-m", "pytest", "-q", "--no-header", "-p", "no:cacheprovider", "--tb=short", "--continue-on-collection-errors", `--junitxml=${xml}`], { cwd: ctx.root, timeout: 150000, env: { PYTHONPATH: ctx.root, PYTEST_DISABLE_PLUGIN_AUTOLOAD: "" } });
  const text = r.out + "\n" + r.err;
  ctx.saveArtifact("log", "pytest-output.txt", text.slice(0, 200000), "text/plain");
  if (r.code === 127) return { status: "ERROR", message: "pytest is not available." };
  const missing = /ModuleNotFoundError: No module named '([^']+)'/.exec(text);
  const counts = /(\d+) passed/.exec(text)?.[1]; const failed = /(\d+) failed/.exec(text)?.[1]; const errors = /(\d+) errors?/.exec(text)?.[1];
  if (r.code === 5) return { status: "SKIPPED", message: "pytest collected no tests." };
  if (missing && !counts && !failed) return { status: "BLOCKED", message: `Tests import "${missing[1]}", which is not installed in the isolated worker. TestPilot never installs dependencies automatically.`, details: { missingModule: missing[1] } };
  const f: Finding[] = [];
  let xmlText = ""; try { xmlText = readFileSync(xml, "utf8"); } catch { /* none */ }
  for (const m of xmlText.matchAll(/<testcase[^>]*classname="([^"]*)"[^>]*name="([^"]*)"[^>]*>\s*<(failure|error)[^>]*message="([^"]*)"[^>]*>([\s\S]*?)<\/\3>/g)) {
    const [, cls, name, kind, msg, body] = m;
    f.push({ title: `Test ${kind === "error" ? "error" : "failed"}: ${name}`, description: `${cls}::${name} ${kind === "error" ? "raised an error" : "failed"}: ${unxml(msg!).slice(0, 200)}`, severity: "MEDIUM", affected: `${String(cls).replace(/\./g, "/")}.py::${name}`, ruleId: `pytest.${kind}`, evidence: unxml(body!).trim().split("\n").slice(-12).join("\n").slice(0, 900) });
  }
  if (missing && (counts || failed)) f.push({ title: "Test module cannot be imported", description: `A test file imports "${missing[1]}", which is not installed in the isolated worker, so it was not collected. TestPilot never installs dependencies automatically.`, severity: "LOW", affected: "pytest collection", ruleId: "pytest.missing-dependency", evidence: missing[0] });
  const bad = r.code !== 0;
  if (bad && !f.length) f.push({ title: "pytest run failed", description: text.split("\n").filter(Boolean).slice(-4).join(" ").slice(0, 300), severity: "MEDIUM", affected: "pytest", ruleId: "pytest.run" });
  return { status: bad ? "FAILED" : "PASSED", message: `pytest: ${counts ?? 0} passed, ${failed ?? 0} failed, ${errors ?? 0} error(s).`, findings: f, metrics: { passed: Number(counts ?? 0), failed: Number(failed ?? 0) } };
};
const unxml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#10;/g, "\n").replace(/&amp;/g, "&");
