import { readFileSync, existsSync, statSync } from "node:fs";
import { join, posix } from "node:path";
import { parse as parseYaml } from "yaml";

export type Confidence = "high" | "medium" | "low";
export interface Detection { kind: string; name: string; confidence: Confidence; evidence: string[]; details?: Record<string, unknown> }

export interface AnalysisResult {
  detections: Detection[];
  languages: { name: string; files: number }[];
  manifests: string[];
  entryPoints: string[];
  existingTests: string[];
  apiSpecs: string[];
  staticWebRoots: string[];
  fileCount: number;
}

/** Read-only view of an extracted project, shared by the analyzer and adapters. */
export interface ProjectContext {
  root: string;
  files: string[];
  has(path: string): boolean;
  hasMatching(re: RegExp): string[];
  read(path: string, maxBytes?: number): string | null;
  json<T = Record<string, unknown>>(path: string): T | null;
}

export function makeContext(root: string, files: string[]): ProjectContext {
  const set = new Set(files);
  return {
    root, files,
    has: (p) => set.has(p),
    hasMatching: (re) => files.filter((f) => re.test(f)),
    read(p, max = 512 * 1024) {
      if (!set.has(p)) return null;
      try { const abs = join(root, p); if (statSync(abs).size > max) return null; return readFileSync(abs, "utf8"); } catch { return null; }
    },
    json<T>(p: string) { const s = this.read(p); if (s === null) return null; try { return JSON.parse(s) as T; } catch { return null; } },
  };
}

const LANG_BY_EXT: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", py: "Python", dart: "Dart",
  kt: "Kotlin", java: "Java", swift: "Swift", html: "HTML", css: "CSS", scss: "CSS", sql: "SQL", vue: "Vue SFC", go: "Go", rb: "Ruby", php: "PHP", cs: "C#", rs: "Rust",
};
const dirOf = (p: string) => posix.dirname(p) === "." ? "" : posix.dirname(p);

export function analyze(ctx: ProjectContext): AnalysisResult {
  const out: Detection[] = [];
  const add = (kind: string, name: string, confidence: Confidence, evidence: string[], details?: Record<string, unknown>) => {
    const ex = out.find((d) => d.kind === kind && d.name === name);
    if (ex) { for (const e of evidence) if (!ex.evidence.includes(e)) ex.evidence.push(e); if (rank(confidence) > rank(ex.confidence)) ex.confidence = confidence; return; }
    out.push({ kind, name, confidence, evidence: evidence.slice(0, 8), details });
  };
  const rank = (c: Confidence) => ({ low: 0, medium: 1, high: 2 })[c];

  // languages
  const counts = new Map<string, number>();
  for (const f of ctx.files) {
    const ext = f.split(".").pop()?.toLowerCase() ?? "";
    const l = LANG_BY_EXT[ext]; if (l) counts.set(l, (counts.get(l) ?? 0) + 1);
  }
  const languages = [...counts].map(([name, files]) => ({ name, files })).sort((a, b) => b.files - a.files);
  for (const l of languages) add("language", l.name, l.files >= 3 ? "high" : "medium", [`${l.files} file(s)`]);

  // ---- Node ecosystem (every package.json, up to 20) ----
  const manifests: string[] = [];
  const existingTests: string[] = [];
  const entryPoints: string[] = [];
  const pkgFiles = ctx.hasMatching(/(^|\/)package\.json$/).slice(0, 20);
  for (const pf of pkgFiles) {
    const pkg = ctx.json<{ dependencies?: Record<string, string>; devDependencies?: Record<string, string>; scripts?: Record<string, string>; main?: string }>(pf);
    if (!pkg) continue;
    manifests.push(pf);
    const deps = { ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) };
    const has = (n: string) => n in deps;
    const dir = dirOf(pf); const j = (f: string) => (dir ? `${dir}/${f}` : f);
    add("runtime", "Node.js", "high", [pf]);
    if (ctx.has(j("package-lock.json"))) add("package_manager", "npm", "high", [j("package-lock.json")]);
    else if (ctx.has(j("yarn.lock"))) add("package_manager", "yarn", "high", [j("yarn.lock")]);
    else if (ctx.has(j("pnpm-lock.yaml"))) add("package_manager", "pnpm", "high", [j("pnpm-lock.yaml")]);
    else add("package_manager", "npm", "medium", [pf], { lockfile: false });
    if (has("next")) add("framework", "Next.js", "high", [pf], { version: deps.next });
    if (has("react") || has("react-dom")) add("framework", "React", "high", [pf], { version: deps.react });
    if (has("vue")) add("framework", "Vue", "high", [pf], { version: deps.vue });
    if (has("@angular/core")) add("framework", "Angular", "high", [pf], { version: deps["@angular/core"] });
    if (has("react-native") || has("expo")) add("framework", "React Native", "high", [pf]);
    if (has("express")) add("framework", "Express", "high", [pf], { version: deps.express });
    if (has("fastify")) add("framework", "Fastify", "high", [pf]);
    if (has("koa")) add("framework", "Koa", "high", [pf]);
    for (const [dep, name] of [["vite", "Vite"], ["webpack", "webpack"], ["parcel", "Parcel"], ["esbuild", "esbuild"], ["typescript", "TypeScript compiler"]] as const) if (has(dep)) add("build_system", name, "high", [pf]);
    for (const [dep, name] of [["jest", "Jest"], ["vitest", "Vitest"], ["mocha", "Mocha"], ["@playwright/test", "Playwright"], ["cypress", "Cypress"], ["jasmine", "Jasmine"]] as const) if (has(dep)) add("test_suite", name, "high", [pf]);
    for (const [dep, name] of [["pg", "PostgreSQL"], ["mysql2", "MySQL"], ["mysql", "MySQL"], ["sqlite3", "SQLite"], ["better-sqlite3", "SQLite"], ["mongoose", "MongoDB"], ["mongodb", "MongoDB"], ["prisma", "Prisma ORM"], ["@prisma/client", "Prisma ORM"], ["sequelize", "Sequelize ORM"], ["typeorm", "TypeORM"]] as const) if (has(dep)) add("database", name, "medium", [pf]);
    if (pkg.main) entryPoints.push(dir ? `${dir}/${pkg.main}` : pkg.main);
    if (pkg.scripts?.start) entryPoints.push(`${pf}#scripts.start`);
    if (pkg.scripts?.test && !/no test specified/i.test(pkg.scripts.test)) existingTests.push(`${pf}#scripts.test`);
    if (pkg.scripts?.build) add("build_system", "npm build script", "medium", [pf]);
  }

  // ---- Python ----
  const reqFiles = ctx.hasMatching(/(^|\/)(requirements[^/]*\.txt|Pipfile|pyproject\.toml|setup\.py|setup\.cfg)$/).slice(0, 20);
  const pyText = reqFiles.map((f) => (ctx.read(f) ?? "").toLowerCase()).join("\n");
  const pyFiles = ctx.hasMatching(/\.py$/);
  if (reqFiles.length || pyFiles.length) {
    add("runtime", "Python", reqFiles.length ? "high" : "medium", reqFiles.length ? reqFiles : pyFiles.slice(0, 3));
    manifests.push(...reqFiles);
    const mpkg = (n: string) => new RegExp(`(^|[^a-z0-9_-])${n}([^a-z0-9_-]|$)`, "m").test(pyText);
    if (ctx.hasMatching(/(^|\/)manage\.py$/).length || mpkg("django")) add("framework", "Django", ctx.hasMatching(/(^|\/)manage\.py$/).length ? "high" : "medium", reqFiles.concat(ctx.hasMatching(/(^|\/)manage\.py$/)));
    if (mpkg("flask")) add("framework", "Flask", "high", reqFiles);
    if (mpkg("fastapi")) add("framework", "FastAPI", "high", reqFiles);
    if (reqFiles.some((f) => /requirements/.test(f))) add("package_manager", "pip", "high", reqFiles);
    if (reqFiles.some((f) => /Pipfile$/.test(f))) add("package_manager", "pipenv", "high", reqFiles);
    if (/\[tool\.poetry/.test(pyText)) add("package_manager", "poetry", "high", reqFiles);
    const pt = pyFiles.filter((f) => /(^|\/)(test_[^/]*|[^/]*_test)\.py$/.test(f) || /(^|\/)tests?\//.test(f));
    if (pt.length || mpkg("pytest")) { add("test_suite", "pytest", pt.length ? "high" : "medium", pt.length ? pt.slice(0, 5) : reqFiles); existingTests.push(...pt.slice(0, 20)); }
    for (const f of pyFiles) if (/(^|\/)(app|main|manage|wsgi|asgi)\.py$/.test(f)) entryPoints.push(f);
    for (const [k, n] of [["sqlalchemy", "SQLAlchemy ORM"], ["psycopg2", "PostgreSQL"], ["pymysql", "MySQL"], ["pymongo", "MongoDB"]] as const) if (mpkg(k)) add("database", n, "medium", reqFiles);
  }

  // ---- Flutter / Android / React Native ----
  for (const pf of ctx.hasMatching(/(^|\/)pubspec\.yaml$/).slice(0, 5)) {
    const y = safeYaml(ctx.read(pf));
    manifests.push(pf);
    add("language", "Dart", "high", [pf]);
    const isFlutter = !!y && typeof y === "object" && (("flutter" in (y as object)) || JSON.stringify((y as Record<string, unknown>).dependencies ?? {}).includes("flutter"));
    if (isFlutter) { add("framework", "Flutter", "high", [pf]); add("mobile", "Flutter app", "high", [pf]); }
    else add("framework", "Dart package", "medium", [pf]);
    if (ctx.hasMatching(/(^|\/)test\/.*_test\.dart$/).length) { add("test_suite", "Flutter/Dart test", "high", ctx.hasMatching(/_test\.dart$/).slice(0, 3)); existingTests.push(...ctx.hasMatching(/_test\.dart$/).slice(0, 20)); }
    for (const f of ctx.hasMatching(/(^|\/)lib\/main\.dart$/)) entryPoints.push(f);
  }
  const manifestsXml = ctx.hasMatching(/(^|\/)AndroidManifest\.xml$/);
  const gradles = ctx.hasMatching(/(^|\/)(build|settings)\.gradle(\.kts)?$/);
  if (manifestsXml.length && gradles.length) { add("mobile", "Android (Gradle)", "high", [...manifestsXml.slice(0, 2), ...gradles.slice(0, 2)]); add("build_system", "Gradle", "high", gradles.slice(0, 3)); manifests.push(...manifestsXml, ...gradles.slice(0, 5)); }
  else if (manifestsXml.length) add("mobile", "Android manifest", "medium", manifestsXml.slice(0, 2));
  for (const f of ctx.hasMatching(/(^|\/)Main(Activity)?\.(kt|java)$/).slice(0, 3)) entryPoints.push(f);

  // ---- API specs ----
  const apiSpecs: string[] = [];
  for (const f of ctx.hasMatching(/(^|\/)(openapi|swagger)[^/]*\.(json|ya?ml)$/i).slice(0, 10)) {
    const t = ctx.read(f); if (!t) continue;
    const doc = f.endsWith(".json") ? safeJson(t) : safeYaml(t);
    if (doc && typeof doc === "object" && ("openapi" in doc || "swagger" in doc)) {
      apiSpecs.push(f);
      const d = doc as Record<string, unknown>;
      add("api_spec", d.openapi ? `OpenAPI ${String(d.openapi)}` : `Swagger ${String(d.swagger)}`, "high", [f], { paths: Object.keys((d.paths as object) ?? {}).length });
    }
  }
  if (apiSpecs.length || out.some((d) => d.kind === "framework" && ["Express", "Fastify", "Koa", "Flask", "FastAPI"].includes(d.name))) add("project_type", "REST API", apiSpecs.length ? "high" : "medium", apiSpecs.length ? apiSpecs : [out.find((d) => d.kind === "framework" && ["Express", "Fastify", "Koa", "Flask", "FastAPI"].includes(d.name))!.name]);

  // ---- static web roots (a built site that can be served and tested) ----
  const htmlIndexes = ctx.hasMatching(/(^|\/)index\.html$/).filter((f) => !/(^|\/)(node_modules|android|ios|windows|linux|macos|test|tests)\//.test(f));
  const staticWebRoots: string[] = [];
  for (const f of htmlIndexes) {
    const d = dirOf(f);
    const txt = ctx.read(f) ?? "";
    // Unbuilt dev templates (CRA/Vite/Angular) reference sources that only exist after a build.
    const unbuilt = /%PUBLIC_URL%/.test(txt) || /<script[^>]+src=["'][^"']*\/src\/[^"']+\.(tsx?|jsx)["']/i.test(txt) || /<app-root/.test(txt);
    if (!unbuilt) staticWebRoots.push(d);
    else add("web", "Unbuilt web entry (needs a build)", "medium", [f]);
  }
  const roots = [...new Set(staticWebRoots)].sort((a, b) => a.length - b.length);
  if (roots.length) add("web", "Static web site", "high", roots.map((r) => (r ? `${r}/index.html` : "index.html")));

  // ---- database artifacts ----
  const sql = ctx.hasMatching(/\.sql$/);
  if (sql.length) add("database", "SQL files", "high", sql.slice(0, 5));
  for (const f of ctx.hasMatching(/\.(sqlite3?|db)$/).slice(0, 3)) add("database", "SQLite file", "medium", [f]);
  if (ctx.hasMatching(/(^|\/)prisma\/schema\.prisma$/).length) add("database", "Prisma ORM", "high", ctx.hasMatching(/schema\.prisma$/));

  // ---- generic tests / configs ----
  for (const f of ctx.files) if (/(^|\/)(__tests__|tests?|spec)\//.test(f) || /\.(test|spec)\.[jt]sx?$/.test(f)) { if (existingTests.length < 50 && !existingTests.includes(f)) existingTests.push(f); }
  for (const [re, name] of [[/(^|\/)tsconfig\.json$/, "tsconfig.json"], [/(^|\/)\.eslintrc[^/]*$|(^|\/)eslint\.config\.[cm]?js$/, "ESLint config"], [/(^|\/)(ruff\.toml|\.ruff\.toml)$/, "Ruff config"], [/(^|\/)Dockerfile$/, "Dockerfile"], [/(^|\/)docker-compose[^/]*\.ya?ml$/, "Docker Compose"], [/(^|\/)\.github\/workflows\//, "GitHub Actions"]] as const) {
    const m = ctx.hasMatching(re); if (m.length) add("config", name, "high", m.slice(0, 3));
  }

  // synthesised project types
  const has = (kind: string, name: string) => out.some((d) => d.kind === kind && d.name === name);
  if (has("framework", "Next.js") || has("framework", "React") || has("framework", "Vue") || has("framework", "Angular")) add("project_type", "Web application", "high", [out.find((d) => d.kind === "framework" && ["Next.js", "React", "Vue", "Angular"].includes(d.name))!.name]);
  else if (roots.length) add("project_type", "Web application", "medium", ["static site"]);
  if (has("mobile", "Flutter app") || has("mobile", "Android (Gradle)") || has("framework", "React Native")) add("project_type", "Mobile application", "high", ["mobile markers"]);

  return { detections: out, languages, manifests: [...new Set(manifests)], entryPoints: [...new Set(entryPoints)].slice(0, 20), existingTests: existingTests.slice(0, 50), apiSpecs, staticWebRoots: roots, fileCount: ctx.files.length };
}

export const analyzeDirectory = (root: string, files: string[]): AnalysisResult => analyze(makeContext(root, files));
export function exists(root: string, rel: string): boolean { return existsSync(join(root, rel)); }

function safeJson(t: string): unknown { try { return JSON.parse(t); } catch { return null; } }
function safeYaml(t: string | null): unknown { if (!t) return null; try { return parseYaml(t); } catch { return null; } }
export { safeJson, safeYaml };
