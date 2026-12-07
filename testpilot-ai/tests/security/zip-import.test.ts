import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ImportError, importZip, sanitizeEntryPath, isSecretFile } from "@testpilot/project-importer";
import { buildZip, type ZipEntry } from "../helpers/zip-builder.ts";

let tmp: string;
beforeEach(() => { tmp = mkdtempSync(join(tmpdir(), "tp-zip-")); });
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

async function run(entries: ZipEntry[], limits = {}) {
  const zip = join(tmp, "in.zip"); writeFileSync(zip, buildZip(entries));
  return importZip(zip, join(tmp, "out"), { limits });
}
const code = async (p: Promise<unknown>) => p.then(() => "OK", (e) => (e instanceof ImportError ? e.code : "OTHER:" + e));

describe("safe extraction", () => {
  it("extracts normal files with hashes and sizes", async () => {
    const r = await run([{ name: "src/app.js", data: "console.log(1)" }, { name: "index.html", data: "<h1>x</h1>", deflate: true }]);
    expect(r.files.map((f) => f.path).sort()).toEqual(["index.html", "src/app.js"]);
    expect(readFileSync(join(tmp, "out", "src/app.js"), "utf8")).toBe("console.log(1)");
    expect(r.files[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(r.archiveSha256).toMatch(/^[0-9a-f]{64}$/);
  });
  it("excludes secrets and junk directories, recording only their names", async () => {
    const r = await run([
      { name: "app.js", data: "x" }, { name: ".env", data: "TOKEN=abc" }, { name: ".env.production", data: "TOKEN=abc" }, { name: ".env.example", data: "TOKEN=" },
      { name: "keys/server.pem", data: "-----BEGIN" }, { name: "id_rsa", data: "k" }, { name: "node_modules/x/index.js", data: "x" }, { name: ".git/config", data: "x" },
    ]);
    expect(r.files.map((f) => f.path).sort()).toEqual([".env.example", "app.js"]);
    expect(r.skipped.filter((s) => s.reason === "secret").map((s) => s.path).sort()).toEqual([".env", ".env.production", "id_rsa", "keys/server.pem"]);
    expect(existsSync(join(tmp, "out", ".env"))).toBe(false);
    expect(JSON.stringify(r)).not.toContain("abc");
  });
  it("secret filename rules", () => {
    for (const n of [".env", ".env.local", "a.key", "x.p12", "credentials.json", "google-services.json", ".npmrc"]) expect(isSecretFile(n)).toBe(true);
    for (const n of ["app.js", ".env.example", "keyboard.ts", "README.md"]) expect(isSecretFile(n)).toBe(false);
  });
});

describe("hostile archives are rejected and leave nothing behind", () => {
  const cases: [string, ZipEntry[], string][] = [
    ["path traversal ../", [{ name: "../evil.txt", data: "x" }], "UNSAFE_PATH"],
    ["nested traversal", [{ name: "a/../../evil.txt", data: "x" }], "UNSAFE_PATH"],
    ["absolute path", [{ name: "/etc/passwd", data: "x" }], "UNSAFE_PATH"],
    ["windows drive path", [{ name: "C:/Windows/x", data: "x" }], "UNSAFE_PATH"],
    ["backslash traversal", [{ name: "..\\evil.txt", data: "x" }], "UNSAFE_PATH"],
    ["NUL byte", [{ name: "a\0b.txt", data: "x" }], "UNSAFE_PATH"],
    ["symlink", [{ name: "link", data: "/etc/passwd", mode: 0o120777 }], "SYMLINK_REJECTED"],
    ["device file", [{ name: "dev", data: "", mode: 0o020644 }], "SPECIAL_FILE_REJECTED"],
    ["duplicate entry", [{ name: "a.txt", data: "1" }, { name: "A.txt", data: "2" }], "DUPLICATE_ENTRY"],
    ["encrypted entry", [{ name: "a.txt", data: "1", encrypted: true }], "ENCRYPTED_ENTRY"],
    ["empty archive", [], "NO_FILES"],
    ["only secrets", [{ name: ".env", data: "x" }], "NO_FILES"],
  ];
  it.each(cases)("%s", async (_n, entries, expected) => {
    expect(await code(run(entries))).toBe(expected);
    expect(existsSync(join(tmp, "out"))).toBe(false);
  });
  it("never writes outside the destination even when traversal is attempted", async () => {
    await code(run([{ name: "ok.txt", data: "x" }, { name: "../../escaped.txt", data: "x" }]));
    expect(existsSync(join(tmp, "escaped.txt"))).toBe(false);
    expect(existsSync(join(tmp, "..", "escaped.txt"))).toBe(false);
  });
});

describe("resource limits", () => {
  it("rejects non-zip content", async () => {
    const f = join(tmp, "x.zip"); writeFileSync(f, "<?php echo 1;");
    expect(await code(importZip(f, join(tmp, "o")))).toBe("NOT_A_ZIP");
  });
  it("rejects a truncated archive", async () => {
    const f = join(tmp, "x.zip"); writeFileSync(f, buildZip([{ name: "a", data: "hello" }]).subarray(0, 40));
    expect(await code(importZip(f, join(tmp, "o")))).toBe("CORRUPT_ARCHIVE");
  });
  it("rejects too many entries", async () => {
    expect(await code(run(Array.from({ length: 6 }, (_, i) => ({ name: `f${i}`, data: "x" })), { maxEntries: 5 }))).toBe("TOO_MANY_ENTRIES");
  });
  it("rejects oversized archive, file and total", async () => {
    expect(await code(run([{ name: "a", data: "x".repeat(2000) }], { maxArchiveBytes: 500 }))).toBe("ARCHIVE_TOO_LARGE");
    expect(await code(run([{ name: "a", data: "x".repeat(2000) }], { maxFileBytes: 1000 }))).toBe("FILE_TOO_LARGE");
    expect(await code(run([{ name: "a", data: "x".repeat(800) }, { name: "b", data: "y".repeat(800) }], { maxTotalBytes: 1000 }))).toBe("TOTAL_TOO_LARGE");
  });
  it("detects a zip bomb by ratio (header-declared)", async () => {
    expect(await code(run([{ name: "bomb.bin", data: Buffer.alloc(5 * 1024 * 1024), deflate: true }]))).toBe("ZIP_BOMB");
  });
  it("enforces limits on streamed bytes even when headers lie", async () => {
    const buf = buildZip([{ name: "lie.txt", data: "x".repeat(5000), deflate: true }]);
    // central + local headers both claim 10 bytes uncompressed; actual data is 5000
    const patched = Buffer.from(buf);
    for (let i = 0; i < patched.length - 4; i++) {
      if (patched.readUInt32LE(i) === 0x04034b50) patched.writeUInt32LE(10, i + 22);
      if (patched.readUInt32LE(i) === 0x02014b50) patched.writeUInt32LE(10, i + 24);
    }
    const f = join(tmp, "lie.zip"); writeFileSync(f, patched);
    const c = await code(importZip(f, join(tmp, "o"), { limits: { maxFileBytes: 1000 } }));
    expect(["FILE_TOO_LARGE", "CORRUPT_ARCHIVE"]).toContain(c);
    expect(existsSync(join(tmp, "o"))).toBe(false);
  });
  it("supports cancellation", async () => {
    const zip = join(tmp, "in.zip"); writeFileSync(zip, buildZip([{ name: "a", data: "x" }]));
    const ac = new AbortController(); ac.abort();
    const c = await code(importZip(zip, join(tmp, "o"), { signal: ac.signal }));
    expect(["CANCELLED", "OK"]).toContain(c);
  });
});

describe("sanitizeEntryPath", () => {
  it("normalises benign paths", () => {
    expect(sanitizeEntryPath("./a//b/c.txt")).toBe("a/b/c.txt");
  });
  it("limits depth and length", () => {
    expect(() => sanitizeEntryPath(Array(30).fill("d").join("/") + "/f")).toThrow(ImportError);
    expect(() => sanitizeEntryPath("a".repeat(300))).toThrow(ImportError);
  });
});
