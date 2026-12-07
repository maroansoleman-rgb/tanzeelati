import { AUTH_MODES, type AuthMode } from "@testpilot/shared";
import { isLoopbackHost } from "@testpilot/security-policy";
import { join, resolve } from "node:path";

export interface Config {
  authMode: AuthMode;
  host: string;
  port: number;
  dbFile: string;
  allowRegistration: boolean;
  secureCookies: boolean;
  trustProxy: boolean;
  sessionTtlMs: number;
  dataDir: string;
  storageDir: string;
  maxUploadBytes: number;
  quotaBytes: number;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const authMode = (env.TESTPILOT_AUTH_MODE ?? "password") as AuthMode;
  if (!AUTH_MODES.includes(authMode)) throw new Error(`TESTPILOT_AUTH_MODE must be one of: ${AUTH_MODES.join(", ")}`);
  const host = env.TESTPILOT_API_HOST ?? "127.0.0.1";
  // Local single-user mode has no login: refuse to start where others could reach it.
  if (authMode === "local" && !isLoopbackHost(host)) {
    throw new Error("TESTPILOT_AUTH_MODE=local is only allowed when TESTPILOT_API_HOST is a loopback address. Use password mode for network-accessible deployments.");
  }
  const dataDir = resolve(env.TESTPILOT_DATA_DIR ?? "data");
  return {
    authMode, host,
    port: Number(env.TESTPILOT_API_PORT ?? 4000),
    dbFile: env.TESTPILOT_DB_FILE ?? join(dataDir, "testpilot.sqlite"),
    allowRegistration: env.TESTPILOT_ALLOW_REGISTRATION === "true",
    secureCookies: env.TESTPILOT_COOKIE_SECURE ? env.TESTPILOT_COOKIE_SECURE === "true" : env.NODE_ENV === "production",
    trustProxy: env.TESTPILOT_TRUST_PROXY === "true",
    sessionTtlMs: 12 * 60 * 60 * 1000,
    dataDir, storageDir: join(dataDir, "storage"),
    maxUploadBytes: Number(env.TESTPILOT_MAX_UPLOAD_MB ?? 50) * 1024 * 1024,
    quotaBytes: Number(env.TESTPILOT_QUOTA_MB ?? 1024) * 1024 * 1024,
  };
}
