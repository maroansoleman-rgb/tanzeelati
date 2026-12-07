import { randomBytes, scrypt as scryptCb, timingSafeEqual, createHash } from "node:crypto";

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 } as const;

function scrypt(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scryptCb(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p }, (e, k) => (e ? reject(e) : resolve(k))),
  );
}

/** Returns `scrypt$N$r$p$saltB64$hashB64`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt);
  return ["scrypt", SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString("base64"), key.toString("base64")].join("$");
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const salt = Buffer.from(parts[4]!, "base64");
  const expected = Buffer.from(parts[5]!, "base64");
  const actual = await scrypt(password, salt);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function newSessionToken(): string { return randomBytes(32).toString("base64url"); }
/** Only the hash of a session token is stored, so a DB leak does not leak sessions. */
export function hashToken(token: string): string { return createHash("sha256").update(token).digest("hex"); }

/** Fixed-window in-memory limiter, keyed by an arbitrary string. */
export class RateLimiter {
  private hits = new Map<string, { count: number; resetAt: number }>();
  constructor(private max: number, private windowMs: number, private now: () => number = Date.now) {}
  /** Returns true if the action is allowed (and records it). */
  attempt(key: string): boolean {
    const t = this.now();
    const e = this.hits.get(key);
    if (!e || e.resetAt <= t) { this.hits.set(key, { count: 1, resetAt: t + this.windowMs }); return true; }
    if (e.count >= this.max) return false;
    e.count++;
    return true;
  }
  reset(key: string): void { this.hits.delete(key); }
}

export function isLoopbackHost(host: string): boolean {
  return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

/** Keys whose values must never reach logs or audit details. */
const SENSITIVE = /pass(word)?|secret|token|authorization|cookie|api[-_]?key|private/i;
export function redact(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = SENSITIVE.test(k) ? "[REDACTED]" : redact(v, depth + 1);
  return out;
}
