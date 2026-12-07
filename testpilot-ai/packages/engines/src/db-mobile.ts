import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { parse as parseYaml } from "yaml";
import { run } from "./quality.ts";
import type { Engine, Finding } from "./types.ts";

const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
const NON_SQLITE = /\b(AUTO_INCREMENT|SERIAL|BIGSERIAL|ENGINE\s*=|CREATE\s+EXTENSION|DELIMITER|UNSIGNED|LANGUAGE\s+plpgsql|\$\$|CREATE\s+SEQUENCE|IDENTITY\s*\()/i;

export const sqlSchema: Engine = async (ctx) => {
  const sql = ctx.files.filter((x) => x.endsWith(".sql")).sort(); if (!sql.length) return { status: "SKIPPED", message: "No .sql files." };
  const texts = sql.map((p) => [p, readFileSync(join(ctx.root, p), "utf8")] as const);
  const foreign = texts.find(([, t]) => NON_SQLITE.test(t));
  if (foreign) return { status: "NOT_RUN", message: `${foreign[0]} uses a non-SQLite dialect. Only SQLite schemas can be validated safely in-memory; no external database is contacted.` };
  const db = new DatabaseSync(":memory:"); const f: Finding[] = [];
  try {
    db.exec("PRAGMA foreign_keys = ON");
    for (const [p, t] of texts) { try { db.exec(t); } catch (e) { f.push({ title: "SQL does not apply", description: `${p} failed on a clean in-memory SQLite database: ${(e as Error).message.slice(0, 160)}`, severity: "HIGH", affected: p, ruleId: "db.apply-failed" }); } }
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((r) => r.name);
    for (const t of tables) {
      const cols = db.prepare(`PRAGMA table_info("${t.replace(/"/g, "")}")`).all() as { pk: number }[];
      if (!cols.some((c) => c.pk > 0)) f.push({ title: "Table without primary key", description: `Table ${t} has no primary key.`, severity: "MEDIUM", affected: `table ${t}`, ruleId: "db.no-pk" });
      for (const fk of db.prepare(`PRAGMA foreign_key_list("${t.replace(/"/g, "")}")`).all() as { table: string; from: string }[]) {
        if (!tables.includes(fk.table)) f.push({ title: "Foreign key to a missing table", description: `${t}.${fk.from} references ${fk.table}, which does not exist.`, severity: "HIGH", affected: `table ${t}`, ruleId: "db.fk-missing" });
        const idx = db.prepare(`PRAGMA index_list("${t.replace(/"/g, "")}")`).all() as { name: string }[];
        const indexed = idx.some((i) => (db.prepare(`PRAGMA index_info("${i.name.replace(/"/g, "")}")`).all() as { name: string }[])[0]?.name === fk.from);
        if (!indexed) f.push({ title: "Foreign key column not indexed", description: `${t}.${fk.from} has no index, which slows joins and deletes.`, severity: "LOW", affected: `table ${t}`, ruleId: "db.fk-unindexed" });
      }
    }
    const violations = db.prepare("PRAGMA foreign_key_check").all() as { table: string }[];
    if (violations.length) f.push({ title: "Foreign key violations in seed data", description: `${violations.length} row(s) violate foreign keys (first table: ${violations[0]!.table}).`, severity: "HIGH", affected: "seed data", ruleId: "db.fk-violation" });
    const integrity = (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
    if (integrity !== "ok") f.push({ title: "Integrity check failed", description: integrity, severity: "HIGH", affected: "database", ruleId: "db.integrity" });
    return { status: f.some((x) => x.severity !== "LOW") ? "FAILED" : "PASSED", message: `${sql.length} SQL file(s) applied to a throw-away in-memory SQLite database; ${tables.length} table(s) checked. No real database was touched.`, findings: f, metrics: { tables: tables.length } };
  } finally { db.close(); }
};

export const flutterPubspec: Engine = async (ctx) => {
  const files = ctx.files.filter((x) => /(^|\/)pubspec\.yaml$/.test(x)); if (!files.length) return { status: "SKIPPED", message: "No pubspec.yaml." };
  const f: Finding[] = [];
  for (const p of files.slice(0, 3)) {
    let y: Record<string, any>; try { y = parseYaml(readFileSync(join(ctx.root, p), "utf8")) ?? {}; } catch (e) { f.push({ title: "pubspec.yaml does not parse", description: (e as Error).message.slice(0, 150), severity: "HIGH", affected: p, ruleId: "flutter.unparsable" }); continue; }
    if (!y.name || !/^[a-z][a-z0-9_]*$/.test(String(y.name))) f.push({ title: "Invalid package name", description: "name must be lowercase_with_underscores.", severity: "MEDIUM", affected: p, ruleId: "flutter.name" });
    if (!y.environment?.sdk) f.push({ title: "No Dart SDK constraint", description: "environment.sdk is missing.", severity: "MEDIUM", affected: p, ruleId: "flutter.sdk" });
    const base = dirname(p) === "." ? "" : dirname(p);
    for (const a of (y.flutter?.assets ?? []) as string[]) { const rel = join(base, String(a)); if (!ctx.files.some((x) => x === rel || x.startsWith(rel.endsWith("/") ? rel : rel + "/"))) f.push({ title: "Declared asset is missing", description: `${a} is listed under flutter.assets but does not exist.`, severity: "HIGH", affected: p, ruleId: "flutter.asset-missing" }); }
    if (!ctx.files.includes(join(base, "pubspec.lock"))) f.push({ title: "No pubspec.lock", description: "Applications should commit pubspec.lock for reproducible builds.", severity: "LOW", affected: p, ruleId: "flutter.no-lock" });
  }
  return { status: f.some((x) => x.severity !== "LOW") ? "FAILED" : "PASSED", message: `${files.length} pubspec file(s) validated statically.`, findings: f };
};

export const flutterAnalyze: Engine = async (ctx) => {
  const r = await run("flutter", ["analyze", "--no-pub", "--no-fatal-infos"], { cwd: ctx.root, timeout: 240000 });
  if (r.code === 127) return { status: "NOT_RUN", message: "The flutter tool is not installed." };
  const issues = (r.out.match(/^\s*(error|warning) •.*$/gm) ?? []);
  return { status: r.code === 0 ? "PASSED" : "FAILED", message: `flutter analyze exited with ${r.code}.`, findings: issues.slice(0, 50).map((l): Finding => ({ title: l.trim().slice(0, 100), description: l.trim(), severity: /^\s*error/.test(l) ? "HIGH" : "LOW", affected: "flutter analyze", ruleId: "flutter.analyze" })) };
};

const DANGEROUS = ["READ_SMS", "SEND_SMS", "RECEIVE_SMS", "READ_CONTACTS", "WRITE_CONTACTS", "RECORD_AUDIO", "ACCESS_FINE_LOCATION", "ACCESS_BACKGROUND_LOCATION", "CAMERA", "READ_CALL_LOG", "READ_PHONE_STATE", "READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE", "MANAGE_EXTERNAL_STORAGE", "SYSTEM_ALERT_WINDOW"];
export const androidManifest: Engine = async (ctx) => {
  const files = ctx.files.filter((x) => /(^|\/)AndroidManifest\.xml$/.test(x) && !/\/(build|generated)\//.test(x)); if (!files.length) return { status: "SKIPPED", message: "No AndroidManifest.xml." };
  const f: Finding[] = [];
  for (const p of files.slice(0, 5)) {
    const t = readFileSync(join(ctx.root, p), "utf8");
    const app = /<application\b[^>]*>/s.exec(t)?.[0] ?? "";
    if (/android:debuggable\s*=\s*"true"/.test(app)) f.push({ title: "Application is debuggable", description: "android:debuggable=\"true\" must not ship in release builds.", severity: "HIGH", affected: p, ruleId: "android.debuggable" });
    if (/android:usesCleartextTraffic\s*=\s*"true"/.test(app)) f.push({ title: "Cleartext HTTP traffic allowed", description: "usesCleartextTraffic=\"true\" permits unencrypted connections.", severity: "HIGH", affected: p, ruleId: "android.cleartext" });
    if (!/android:allowBackup\s*=\s*"false"/.test(app)) f.push({ title: "Backups allowed", description: "allowBackup is not disabled, so app data can be extracted with adb backup.", severity: "MEDIUM", affected: p, ruleId: "android.allow-backup" });
    for (const m of t.matchAll(/<(activity|service|receiver|provider)\b([^>]*?)(\/?)>([\s\S]*?(?=<\/\1>|$))?/g)) {
      const attrs = m[2] ?? ""; const body = m[4] ?? "";
      const exported = /android:exported\s*=\s*"true"/.test(attrs) || (!/android:exported/.test(attrs) && /<intent-filter/.test(body));
      const launcher = /android\.intent\.action\.MAIN/.test(body);
      if (exported && !launcher && !/android:permission/.test(attrs)) f.push({ title: `Exported ${m[1]} without permission`, description: `${/android:name\s*=\s*"([^"]+)"/.exec(attrs)?.[1] ?? m[1]} can be invoked by other apps and is not protected by a permission.`, severity: "MEDIUM", affected: p, ruleId: "android.exported" });
    }
    for (const m of t.matchAll(/<uses-permission[^>]+android:name\s*=\s*"android\.permission\.([A-Z_]+)"/g)) if (DANGEROUS.includes(m[1]!)) f.push({ title: `Sensitive permission: ${m[1]}`, description: "Request sensitive permissions only when necessary and explain why to users.", severity: "INFORMATIONAL", affected: p, ruleId: `android.perm.${m[1]}` });
  }
  return { status: f.some((x) => x.severity === "HIGH" || x.severity === "MEDIUM") ? "FAILED" : "PASSED", message: `${files.length} manifest(s) reviewed statically.`, findings: f };
};

export const androidGradle: Engine = async (ctx) => {
  const files = ctx.files.filter((x) => /(^|\/)build\.gradle(\.kts)?$/.test(x)); if (!files.length) return { status: "SKIPPED", message: "No build.gradle." };
  const f: Finding[] = [];
  for (const p of files.slice(0, 6)) {
    const t = readFileSync(join(ctx.root, p), "utf8");
    const num = (re: RegExp) => { const m = re.exec(t); return m ? Number(m[1]) : null; };
    const target = num(/targetSdk(?:Version)?\s*[= ]\s*\(?(\d+)/); const min = num(/minSdk(?:Version)?\s*[= ]\s*\(?(\d+)/);
    if (target !== null && target < 34) f.push({ title: "Outdated targetSdk", description: `targetSdk is ${target}; Google Play currently requires recent API levels for new releases.`, severity: "MEDIUM", affected: p, ruleId: "gradle.target-sdk" });
    if (min !== null && min < 21) f.push({ title: "Very low minSdk", description: `minSdk ${min} increases maintenance and security risk.`, severity: "LOW", affected: p, ruleId: "gradle.min-sdk" });
    if (/(storePassword|keyPassword)\s*[= ]\s*["'][^"']+["']/.test(t)) f.push({ title: "Signing password hard-coded in Gradle", description: "Read signing credentials from local properties or the environment.", severity: "HIGH", affected: p, ruleId: "gradle.signing-password" });
    if (/debuggable\s*(=)?\s*true/.test(t)) f.push({ title: "debuggable enabled in a build type", description: "Make sure release does not enable debuggable.", severity: "HIGH", affected: p, ruleId: "gradle.debuggable" });
    if (/release\s*\{[^}]*isMinifyEnabled\s*=\s*false|release\s*\{[^}]*minifyEnabled\s+false/s.test(t)) f.push({ title: "Release build not minified", description: "Enable R8/minification for release builds.", severity: "LOW", affected: p, ruleId: "gradle.minify" });
  }
  return { status: f.some((x) => x.severity === "HIGH" || x.severity === "MEDIUM") ? "FAILED" : "PASSED", message: `${files.length} Gradle file(s) reviewed statically.`, findings: f };
};
