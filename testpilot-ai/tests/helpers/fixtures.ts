import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildZip, type ZipEntry } from "./zip-builder.ts";

export const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");

/** Zips a demo fixture directory exactly as a user would (including files that must be excluded, like .env). */
export function zipFixture(name: string, overrides: Record<string, string | null> = {}): Buffer {
  const root = join(FIXTURES, name); const entries: ZipEntry[] = [];
  const walk = (d: string) => { for (const e of readdirSync(d)) { const p = join(d, e); if (statSync(p).isDirectory()) walk(p); else entries.push({ name: relative(root, p).split("\\").join("/"), data: readFileSync(p), deflate: true }); } };
  walk(root);
  const kept = entries.filter((e) => overrides[e.name] === undefined);
  for (const [n, c] of Object.entries(overrides)) if (c !== null) kept.push({ name: n, data: c, deflate: true });
  return buildZip(kept);
}
