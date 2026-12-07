import { describe, expect, it } from "vitest";
import { RateLimiter, hashPassword, hashToken, isLoopbackHost, newSessionToken, redact, verifyPassword } from "@testpilot/security-policy";

describe("password hashing", () => {
  it("verifies the right password and rejects the wrong one", async () => {
    const h = await hashPassword("s3cret-pass-phrase");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(h).not.toContain("s3cret");
    expect(await verifyPassword("s3cret-pass-phrase", h)).toBe(true);
    expect(await verifyPassword("wrong", h)).toBe(false);
  });
  it("salts every hash", async () => {
    expect(await hashPassword("same")).not.toBe(await hashPassword("same"));
  });
  it("rejects malformed stored hashes", async () => {
    expect(await verifyPassword("x", "garbage")).toBe(false);
    expect(await verifyPassword("x", "bcrypt$1$2$3$4$5")).toBe(false);
  });
});

describe("tokens", () => {
  it("generates unique, high-entropy tokens and hashes deterministically", () => {
    const a = newSessionToken(), b = newSessionToken();
    expect(a).not.toBe(b);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(hashToken(a)).toBe(hashToken(a));
    expect(hashToken(a)).not.toBe(a);
  });
});

describe("RateLimiter", () => {
  it("blocks after max attempts and recovers after the window", () => {
    let t = 0;
    const rl = new RateLimiter(2, 1000, () => t);
    expect(rl.attempt("k")).toBe(true);
    expect(rl.attempt("k")).toBe(true);
    expect(rl.attempt("k")).toBe(false);
    expect(rl.attempt("other")).toBe(true);
    t = 1001;
    expect(rl.attempt("k")).toBe(true);
  });
  it("reset clears the counter", () => {
    const rl = new RateLimiter(1, 1000);
    rl.attempt("k"); rl.reset("k");
    expect(rl.attempt("k")).toBe(true);
  });
});

describe("helpers", () => {
  it("detects loopback hosts", () => {
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("0.0.0.0")).toBe(false);
    expect(isLoopbackHost("192.168.1.5")).toBe(false);
  });
  it("redacts sensitive keys recursively", () => {
    expect(redact({ username: "a", password: "p", nested: { apiKey: "k", ok: 1 }, list: [{ token: "t" }] })).toEqual({
      username: "a", password: "[REDACTED]", nested: { apiKey: "[REDACTED]", ok: 1 }, list: [{ token: "[REDACTED]" }],
    });
  });
});
