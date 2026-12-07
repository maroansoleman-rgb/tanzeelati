import yauzl from "yauzl";
import { createWriteStream, mkdirSync, rmSync, openSync, readSync, closeSync, statSync } from "node:fs";
import { dirname, join, resolve, sep, posix } from "node:path";
import { createHash } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface ImportLimits {
  maxArchiveBytes: number; maxEntries: number; maxFileBytes: number; maxTotalBytes: number;
  maxRatio: number; maxPathLength: number; maxDepth: number;
}
export const DEFAULT_LIMITS: ImportLimits = {
  maxArchiveBytes: 50 * 1024 * 1024, maxEntries: 5000, maxFileBytes: 20 * 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024, maxRatio: 100, maxPathLength: 240, maxDepth: 20,
};

export type ImportErrorCode =
  | "NOT_A_ZIP" | "ARCHIVE_TOO_LARGE" | "TOO_MANY_ENTRIES" | "FILE_TOO_LARGE" | "TOTAL_TOO_LARGE" | "ZIP_BOMB"
  | "UNSAFE_PATH" | "SYMLINK_REJECTED" | "SPECIAL_FILE_REJECTED" | "ENCRYPTED_ENTRY" | "DUPLICATE_ENTRY"
  | "UNSUPPORTED_COMPRESSION" | "NO_FILES" | "CORRUPT_ARCHIVE" | "CANCELLED";

export class ImportError extends Error {
  constructor(readonly code: ImportErrorCode, message: string) { super(message); this.name = "ImportError"; }
}

export interface ImportedFile { path: string; size: number; sha256: string }
export interface SkippedEntry { path: string; reason: "secret" | "excluded_dir" | "duplicate_ignored" }
export interface ImportResult { files: ImportedFile[]; skipped: SkippedEntry[]; totalBytes: number; archiveSha256: string }

const EXCLUDED_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv", "venv", ".ssh", ".aws", ".gradle", ".dart_tool", ".idea", "__MACOSX"]);
const SECRET_BASENAME = [
  /^\.env$/i, /^\.env\.(?!example$|sample$|template$|dist$).+$/i, /^\.npmrc$/i, /^\.pypirc$/i, /^\.netrc$/i, /^\.htpasswd$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i, /\.(pem|key|p12|pfx|jks|keystore|ppk|kdbx)$/i,
  /^credentials(\.json|\.ya?ml)?$/i, /^secrets?\.(json|ya?ml|toml)$/i, /^service[-_]account.*\.json$/i, /^google-services\.json$/i,
];
export function isSecretFile(name: string): boolean { return SECRET_BASENAME.some((r) => r.test(name)); }

/** Cheap pre-check on the first bytes: ZIP local header, empty-archive EOCD or spanned marker. */
export function looksLikeZip(file: string): boolean {
  const fd = openSync(file, "r");
  try {
    const b = Buffer.alloc(4);
    if (readSync(fd, b, 0, 4, 0) < 4) return false;
    return b.equals(Buffer.from([0x50, 0x4b, 3, 4])) || b.equals(Buffer.from([0x50, 0x4b, 5, 6]));
  } finally { closeSync(fd); }
}

/** Returns a normalised safe relative POSIX path, or throws. Exported for tests. */
export function sanitizeEntryPath(raw: string, limits: ImportLimits = DEFAULT_LIMITS): string {
  if (raw.includes("\0")) throw new ImportError("UNSAFE_PATH", "Entry name contains a NUL byte.");
  if (raw.includes("\\")) throw new ImportError("UNSAFE_PATH", `Backslash in entry name: ${show(raw)}`);
  if (raw.startsWith("/") || /^[A-Za-z]:/.test(raw)) throw new ImportError("UNSAFE_PATH", `Absolute path: ${show(raw)}`);
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f\x7f]/.test(raw)) throw new ImportError("UNSAFE_PATH", "Control characters in entry name.");
  const parts = raw.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.some((p) => p === "..")) throw new ImportError("UNSAFE_PATH", `Path traversal: ${show(raw)}`);
  const norm = parts.join("/");
  if (!norm) throw new ImportError("UNSAFE_PATH", "Empty entry name.");
  if (norm.length > limits.maxPathLength) throw new ImportError("UNSAFE_PATH", "Path too long.");
  if (parts.length > limits.maxDepth) throw new ImportError("UNSAFE_PATH", "Path too deep.");
  if (posix.normalize(norm) !== norm) throw new ImportError("UNSAFE_PATH", `Non-normalised path: ${show(raw)}`);
  return norm;
}
const show = (s: string) => JSON.stringify(s.slice(0, 80));

export interface ImportOptions { limits?: Partial<ImportLimits>; signal?: AbortSignal }

/**
 * Safely extracts `zipPath` into `destDir` (must not exist or be empty).
 * Nothing is executed. On any failure the destination is removed.
 * Sizes are enforced on bytes actually streamed, never on header values alone.
 */
export async function importZip(zipPath: string, destDir: string, opts: ImportOptions = {}): Promise<ImportResult> {
  const limits = { ...DEFAULT_LIMITS, ...opts.limits };
  const root = resolve(destDir);
  try {
    const archiveSize = statSync(zipPath).size;
    if (archiveSize > limits.maxArchiveBytes) throw new ImportError("ARCHIVE_TOO_LARGE", "Archive is larger than the allowed size.");
    if (!looksLikeZip(zipPath)) throw new ImportError("NOT_A_ZIP", "The file is not a ZIP archive.");
    mkdirSync(root, { recursive: true });
    const archiveSha256 = await sha256File(zipPath);
    const zip = await new Promise<yauzl.ZipFile>((res, rej) =>
      yauzl.open(zipPath, { lazyEntries: true, decodeStrings: false, validateEntrySizes: true, autoClose: true }, (e, z) => (e || !z ? rej(mapLibraryError(e)) : res(z))));
    if (zip.entryCount > limits.maxEntries) { zip.close(); throw new ImportError("TOO_MANY_ENTRIES", "Archive has too many entries."); }

    const files: ImportedFile[] = [];
    const skipped: SkippedEntry[] = [];
    const seen = new Set<string>();
    let total = 0;

    await new Promise<void>((resolveAll, rejectAll) => {
      let failed = false;
      const fail = (e: unknown) => { if (failed) return; failed = true; zip.close(); rejectAll(e instanceof ImportError ? e : mapLibraryError(e)); };
      opts.signal?.addEventListener("abort", () => fail(new ImportError("CANCELLED", "Upload cancelled.")), { once: true });
      zip.on("error", fail);
      zip.on("end", () => { if (!failed) resolveAll(); });
      zip.on("entry", (entry: yauzl.Entry) => {
        void (async () => {
          if (failed) return;
          const rawName = (entry.fileName as unknown as Buffer).toString("utf8") // decodeStrings:false yields a Buffer;
          const isDir = rawName.endsWith("/");
          const mode = (entry.externalFileAttributes >>> 16) & 0xffff;
          const type = mode & 0xf000;
          if (entry.isEncrypted()) throw new ImportError("ENCRYPTED_ENTRY", "Encrypted entries are not supported.");
          if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) throw new ImportError("UNSUPPORTED_COMPRESSION", "Unsupported compression method.");
          if (type === 0xa000) throw new ImportError("SYMLINK_REJECTED", `Symbolic link rejected: ${show(rawName)}`);
          if (type !== 0 && type !== 0x8000 && type !== 0x4000) throw new ImportError("SPECIAL_FILE_REJECTED", `Special file rejected: ${show(rawName)}`);
          const rel = sanitizeEntryPath(rawName, limits);
          if (isDir) { zip.readEntry(); return; }
          if (seen.has(rel.toLowerCase())) throw new ImportError("DUPLICATE_ENTRY", `Duplicate entry: ${show(rel)}`);
          seen.add(rel.toLowerCase());
          const parts = rel.split("/");
          if (parts.slice(0, -1).some((p) => EXCLUDED_DIRS.has(p))) { skipped.push({ path: rel, reason: "excluded_dir" }); zip.readEntry(); return; }
          if (isSecretFile(parts[parts.length - 1]!)) { skipped.push({ path: rel, reason: "secret" }); zip.readEntry(); return; }
          if (entry.uncompressedSize > limits.maxFileBytes) throw new ImportError("FILE_TOO_LARGE", `File too large: ${show(rel)}`);
          if (entry.uncompressedSize > 1024 * 1024 && entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > limits.maxRatio) throw new ImportError("ZIP_BOMB", `Suspicious compression ratio: ${show(rel)}`);
          if (total + entry.uncompressedSize > limits.maxTotalBytes) throw new ImportError("TOTAL_TOO_LARGE", "Extracted size exceeds the allowed total.");

          const target = resolve(root, ...parts);
          if (target !== root && !target.startsWith(root + sep)) throw new ImportError("UNSAFE_PATH", "Entry escapes destination.");
          mkdirSync(dirname(target), { recursive: true });
          const stream = await new Promise<NodeJS.ReadableStream>((res, rej) => zip.openReadStream(entry, (e, s) => (e || !s ? rej(e) : res(s))));
          const hash = createHash("sha256");
          let size = 0;
          const guard = new Transform({
            transform(chunk: Buffer, _enc, cb) {
              size += chunk.length; total += chunk.length; hash.update(chunk);
              if (size > limits.maxFileBytes) return cb(new ImportError("FILE_TOO_LARGE", `File too large: ${show(rel)}`));
              if (total > limits.maxTotalBytes) return cb(new ImportError("TOTAL_TOO_LARGE", "Extracted size exceeds the allowed total."));
              cb(null, chunk);
            },
          });
          await pipeline(stream, guard, createWriteStream(target, { flags: "wx", mode: 0o644 }));
          files.push({ path: rel, size, sha256: hash.digest("hex") });
          zip.readEntry();
        })().catch(fail);
      });
      zip.readEntry();
    });

    if (files.length === 0) throw new ImportError("NO_FILES", "The archive contains no usable files.");
    return { files, skipped, totalBytes: total, archiveSha256 };
  } catch (e) {
    rmSync(root, { recursive: true, force: true });
    throw e instanceof ImportError ? e : new ImportError("CORRUPT_ARCHIVE", "Archive could not be imported.");
  }
}

function mapLibraryError(e: unknown): ImportError {
  const m = e instanceof Error ? e.message : "";
  if (/encrypted/i.test(m)) return new ImportError("ENCRYPTED_ENTRY", "Encrypted entries are not supported.");
  if (/compression method/i.test(m)) return new ImportError("UNSUPPORTED_COMPRESSION", "Unsupported compression method.");
  return new ImportError("CORRUPT_ARCHIVE", "Archive could not be read.");
}

function sha256File(file: string): Promise<string> {
  return new Promise((res, rej) => {
    const h = createHash("sha256");
    import("node:fs").then(({ createReadStream }) => createReadStream(file).on("data", (c) => h.update(c)).on("end", () => res(h.digest("hex"))).on("error", rej));
  });
}
