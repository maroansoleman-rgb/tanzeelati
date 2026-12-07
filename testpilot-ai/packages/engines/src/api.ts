import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import type { Engine, Finding } from "./types.ts";

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const HTTP = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

function loadSpec(ctx: { root: string; params: Record<string, unknown> }): { doc: Json | null; error?: string } {
  const p = String(ctx.params.spec ?? "");
  try { const t = readFileSync(join(ctx.root, p), "utf8"); return { doc: (p.endsWith(".json") ? JSON.parse(t) : parseYaml(t)) as Json }; }
  catch (e) { return { doc: null, error: (e as Error).message.slice(0, 160) }; }
}
function resolveRef(doc: Json, ref: string): Json | null {
  if (!ref.startsWith("#/")) return null;
  let cur: any = doc; for (const seg of ref.slice(2).split("/")) { cur = cur?.[seg.replace(/~1/g, "/").replace(/~0/g, "~")]; if (cur === undefined) return null; } // eslint-disable-line @typescript-eslint/no-explicit-any
  return cur;
}

export const openapi: Engine = async (ctx) => {
  const { doc, error } = loadSpec(ctx);
  const file = String(ctx.params.spec);
  if (!doc) return { status: "FAILED", message: `The specification cannot be parsed: ${error}`, findings: [{ title: "OpenAPI document cannot be parsed", description: error ?? "", severity: "HIGH", affected: file, ruleId: "openapi.unparsable" }] };
  const f: Finding[] = []; const add = (title: string, description: string, severity: Finding["severity"], affected: string, ruleId: string) => f.push({ title, description, severity, affected: `${file} ${affected}`.trim(), ruleId: `openapi.${ruleId}` });
  const v3 = typeof doc.openapi === "string";
  if (!v3 && doc.swagger !== "2.0") add("Missing or unsupported version", "Neither `openapi: 3.x` nor `swagger: \"2.0\"` is declared.", "HIGH", "", "version");
  if (!doc.info?.title) add("Missing info.title", "info.title is required.", "MEDIUM", "info", "info-title");
  if (!doc.info?.version) add("Missing info.version", "info.version is required.", "MEDIUM", "info", "info-version");
  const paths = (doc.paths ?? {}) as Json;
  if (!Object.keys(paths).length) add("No paths defined", "The API declares no paths.", "HIGH", "paths", "no-paths");
  const ids = new Map<string, string>(); let ops = 0;
  const schemes = Object.keys((v3 ? doc.components?.securitySchemes : doc.securityDefinitions) ?? {});
  const checkRefs = (node: unknown, where: string, depth = 0) => {
    if (!node || typeof node !== "object" || depth > 12) return;
    for (const [k, v] of Object.entries(node as Json)) {
      if (k === "$ref" && typeof v === "string" && !resolveRef(doc, v)) add("Unresolvable $ref", `${v} does not resolve${v.startsWith("#/") ? "" : " (only local references are checked)"}.`, v.startsWith("#/") ? "HIGH" : "LOW", where, "bad-ref");
      else checkRefs(v, where, depth + 1);
    }
  };
  for (const [path, item] of Object.entries(paths)) {
    if (!path.startsWith("/")) add("Path must start with /", path, "MEDIUM", path, "path-slash");
    const pathParams = new Set(((item as Json).parameters ?? []).map((p: Json) => p.name));
    for (const m of HTTP) {
      const op = (item as Json)[m] as Json | undefined; if (!op) continue; ops++;
      const at = `${m.toUpperCase()} ${path}`;
      if (op.operationId) { if (ids.has(op.operationId)) add("Duplicate operationId", `${op.operationId} is used by ${ids.get(op.operationId)} and ${at}.`, "MEDIUM", at, "dup-operation-id"); else ids.set(op.operationId, at); }
      const responses = (op.responses ?? {}) as Json;
      if (!Object.keys(responses).length) add("No responses documented", "Every operation needs at least one response.", "HIGH", at, "no-responses");
      else if (!Object.keys(responses).some((c) => /^(2\d\d|default|2XX)$/i.test(c))) add("No success response documented", "No 2xx response is documented.", "LOW", at, "no-2xx");
      const opParams = new Set((op.parameters ?? []).map((p: Json) => p.name ?? (p.$ref ? (resolveRef(doc, p.$ref) as Json | null)?.name : undefined)));
      for (const m2 of path.matchAll(/\{([^}]+)\}/g)) if (!pathParams.has(m2[1]) && !opParams.has(m2[1])) add("Path parameter not declared", `{${m2[1]}} appears in the path but is not declared as a parameter.`, "HIGH", at, "undeclared-path-param");
      for (const sec of (op.security ?? doc.security ?? []) as Json[]) for (const k of Object.keys(sec)) if (!schemes.includes(k)) add("Unknown security scheme", `"${k}" is not defined in security schemes.`, "MEDIUM", at, "unknown-security");
      if (["post", "put", "patch"].includes(m) && v3 && !op.requestBody) add("Write operation without requestBody", "POST/PUT/PATCH usually define a requestBody.", "LOW", at, "no-request-body");
      checkRefs(op, at);
    }
  }
  checkRefs(doc.components ?? doc.definitions ?? {}, "components");
  if (!(doc.servers?.length) && v3) add("No servers declared", "Without servers, clients cannot discover the base URL.", "INFORMATIONAL", "servers", "no-servers");
  return { status: f.some((x) => x.severity === "HIGH" || x.severity === "MEDIUM") ? "FAILED" : "PASSED", message: `${Object.keys(paths).length} path(s), ${ops} operation(s) checked statically.`, findings: f, metrics: { operations: ops } };
};

const BLOCKED_HOST = /^(169\.254\.|metadata\.google\.internal|fd00:ec2)/i;
function target(ctx: { options: { targetUrl?: string } }): URL | string {
  const t = ctx.options.targetUrl; if (!t) return "No target URL was provided for this run.";
  let u: URL; try { u = new URL(t); } catch { return "The target URL is invalid."; }
  if (!/^https?:$/.test(u.protocol)) return "Only http(s) targets are supported.";
  if (BLOCKED_HOST.test(u.hostname)) return "That address range (cloud metadata) is blocked.";
  return u;
}
const tmo = () => AbortSignal.timeout(10000);

export const live: Engine = async (ctx) => {
  const t = target(ctx); if (typeof t === "string") return { status: "NOT_RUN", message: t + " Live tests only run against a base URL you provide and are authorized to test." };
  const { doc } = loadSpec(ctx); if (!doc) return { status: "ERROR", message: "The specification cannot be parsed." };
  const f: Finding[] = []; let tried = 0;
  const paths = Object.entries((doc.paths ?? {}) as Json).filter(([p, item]) => !p.includes("{") && (item as Json).get).slice(0, 30);
  if (!paths.length) return { status: "SKIPPED", message: "The spec has no GET endpoints without path parameters." };
  for (const [p, item] of paths) {
    const op = (item as Json).get as Json; const at = `GET ${p}`;
    const url = new URL(p.replace(/^\//, ""), t.href.endsWith("/") ? t.href : t.href + "/");
    let res: Response; try { res = await fetch(url, { method: "GET", signal: tmo(), redirect: "manual", headers: { accept: "application/json" } }); } catch (e) { f.push({ title: "Endpoint unreachable", description: `${at} could not be reached: ${(e as Error).name}.`, severity: "HIGH", affected: at, ruleId: "api.unreachable" }); continue; }
    tried++;
    const documented = Object.keys(op.responses ?? {});
    const code = String(res.status);
    if (documented.length && !documented.includes(code) && !documented.includes("default") && !documented.includes(code[0] + "XX")) f.push({ title: "Undocumented status code", description: `${at} returned ${code}; documented: ${documented.join(", ")}.`, severity: "MEDIUM", affected: at, ruleId: "api.status-mismatch" });
    const resp = (op.responses?.[code] ?? op.responses?.default) as Json | undefined;
    const ct = res.headers.get("content-type") ?? "";
    const wantCts = Object.keys(resp?.content ?? {});
    if (wantCts.length && !wantCts.some((c) => ct.includes(c.split(";")[0]!))) f.push({ title: "Content type differs from spec", description: `${at} returned "${ct || "none"}"; spec: ${wantCts.join(", ")}.`, severity: "LOW", affected: at, ruleId: "api.content-type" });
    if (res.status === 200 && (op.security ?? doc.security ?? []).length && !(op.security && op.security.length === 0)) f.push({ title: "Protected endpoint reachable without credentials", description: `${at} is documented as requiring authentication but returned 200 with no credentials.`, severity: "HIGH", affected: at, ruleId: "api.auth-missing" });
    if (res.status < 300 && ct.includes("json")) {
      let body: unknown; try { body = await res.json(); } catch { f.push({ title: "Invalid JSON body", description: `${at} declared JSON but the body is not valid JSON.`, severity: "HIGH", affected: at, ruleId: "api.invalid-json" }); continue; }
      let schema = resp?.content?.["application/json"]?.schema as Json | undefined; if (schema?.$ref) schema = resolveRef(doc, schema.$ref) ?? undefined;
      if (schema?.type === "object" && body && typeof body === "object" && !Array.isArray(body)) for (const req of (schema.required ?? []) as string[]) if (!(req in (body as object))) f.push({ title: "Required response field missing", description: `${at} response lacks required field "${req}".`, severity: "MEDIUM", affected: at, ruleId: "api.missing-field" });
      if (schema?.type === "array" && !Array.isArray(body)) f.push({ title: "Response type mismatch", description: `${at} should return an array.`, severity: "MEDIUM", affected: at, ruleId: "api.type-mismatch" });
    }
  }
  return { status: f.some((x) => x.severity !== "LOW") ? "FAILED" : "PASSED", message: `${tried}/${paths.length} GET endpoint(s) contacted on the authorized target (safe methods only). No response bodies are stored.`, findings: f };
};

export const headers: Engine = async (ctx) => {
  const t = target(ctx); if (typeof t === "string") return { status: "NOT_RUN", message: t };
  let res: Response; try { res = await fetch(t, { signal: tmo(), redirect: "manual" }); } catch (e) { return { status: "ERROR", message: `Target unreachable: ${(e as Error).name}` }; }
  const h = res.headers; const f: Finding[] = [];
  const need: [string, boolean, Finding["severity"], string][] = [
    ["content-security-policy", !h.has("content-security-policy"), "MEDIUM", "Add a Content-Security-Policy to limit script and resource origins."],
    ["strict-transport-security", t.protocol === "https:" && !h.has("strict-transport-security"), "MEDIUM", "Send Strict-Transport-Security on HTTPS responses."],
    ["x-content-type-options", h.get("x-content-type-options")?.toLowerCase() !== "nosniff", "LOW", "Send X-Content-Type-Options: nosniff."],
    ["clickjacking protection", !h.has("x-frame-options") && !/frame-ancestors/i.test(h.get("content-security-policy") ?? ""), "LOW", "Send X-Frame-Options or CSP frame-ancestors."],
    ["referrer-policy", !h.has("referrer-policy"), "LOW", "Send a Referrer-Policy."],
  ];
  for (const [n, miss, s, fix] of need) if (miss) f.push({ title: `Missing security header: ${n}`, description: fix, severity: s, affected: t.origin, ruleId: `headers.${n.replace(/\W+/g, "-")}` });
  if (h.has("x-powered-by")) f.push({ title: "Technology disclosure header", description: `X-Powered-By reveals "${h.get("x-powered-by")}".`, severity: "INFORMATIONAL", affected: t.origin, ruleId: "headers.x-powered-by" });
  return { status: f.some((x) => x.severity === "MEDIUM" || x.severity === "HIGH") ? "FAILED" : "PASSED", message: `Response headers of ${t.origin} reviewed (single GET request).`, findings: f };
};
