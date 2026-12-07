import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { guard, getSession, launchBrowser, serveStatic, chromiumPath } from "./web-session.ts";
import type { Engine, Finding } from "./types.ts";
import type { Severity } from "@testpilot/shared";
import { join } from "node:path";

const require_ = createRequire(import.meta.url);
const IMPACT: Record<string, Severity> = { critical: "HIGH", serious: "MEDIUM", moderate: "LOW", minor: "LOW" };
const noRoot = { status: "NOT_RUN" as const, message: "No static web root was detected for this version." };

export const axe: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx);
  const axeSrc = readFileSync(require_.resolve("axe-core/axe.min.js"), "utf8");
  const f: Finding[] = []; let checked = 0;
  for (const p of s.pages.slice(0, 8)) {
    if (p.status >= 400 || p.status === 0) continue;
    const pg = await s.ctx.newPage(); guard(pg, s.origin, { failed: [], badResponses: [], blockedExternal: [], consoleErrors: [], pageErrors: [] });
    await pg.goto(p.url); await pg.addScriptTag({ content: axeSrc });
    const res = await pg.evaluate(async () => {
      const r = await (window as unknown as { axe: { run: () => Promise<{ violations: { id: string; impact: string; help: string; helpUrl: string; nodes: { html: string; target: string[] }[] }[] }> } }).axe.run();
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, url: v.helpUrl, count: v.nodes.length, sample: v.nodes[0]?.target.join(" ") ?? "", html: (v.nodes[0]?.html ?? "").slice(0, 160) }));
    });
    checked++;
    for (const v of res) f.push({ title: `Accessibility: ${v.help}`, description: `axe rule "${v.id}" (${v.impact}) affects ${v.count} element(s) on ${p.path}. More: ${v.url}`, severity: IMPACT[v.impact] ?? "LOW", affected: `${p.path} ${v.sample}`.trim(), ruleId: `axe.${v.id}`, evidence: v.html, artifact: p.screenshot });
    await pg.close();
  }
  return { status: f.length ? "FAILED" : "PASSED", message: `axe-core checked ${checked} page(s): ${f.length} violation(s). Automated checks find only part of all accessibility problems.`, findings: f, metrics: { axeViolations: f.length } };
};

export const keyboard: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx);
  const f: Finding[] = []; let total = 0;
  for (const p of s.pages.slice(0, 5)) {
    if (p.status >= 400 || p.status === 0) continue;
    const pg = await s.ctx.newPage(); guard(pg, s.origin, { failed: [], badResponses: [], blockedExternal: [], consoleErrors: [], pageErrors: [] });
    await pg.goto(p.url);
    const count = await pg.evaluate(() => { let n = 0; document.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea,[tabindex]").forEach((e) => { const el = e as HTMLElement; const r = el.getBoundingClientRect(); if (r.width > 0 && r.height > 0 && el.tabIndex >= 0 && !(el as HTMLInputElement).disabled) { el.setAttribute("data-tp-focusable", String(n++)); } }); return n; });
    total += count;
    const reached = new Set<string>();
    for (let i = 0; i < Math.min(count + 2, 60); i++) { await pg.keyboard.press("Tab"); const id = await pg.evaluate(() => document.activeElement?.getAttribute("data-tp-focusable") ?? ""); if (id) reached.add(id); }
    if (count > 0 && reached.size < count) f.push({ title: "Interactive elements unreachable by keyboard", description: `${count - reached.size} of ${count} interactive element(s) on ${p.path} did not receive focus when tabbing.`, severity: "MEDIUM", affected: p.path, ruleId: "a11y.kbd-unreachable" });
    const noOutline = await pg.evaluate(() => { const st = [...document.querySelectorAll("*")].some((e) => /outline:\s*(none|0)/.test(e.getAttribute("style") ?? "")); return st; });
    if (noOutline) f.push({ title: "Focus outline removed inline", description: `Inline styles on ${p.path} remove the focus outline, which hurts keyboard users.`, severity: "LOW", affected: p.path, ruleId: "a11y.focus-outline" });
    await pg.close();
  }
  if (!total) return { status: "SKIPPED", message: "No focusable elements found on the crawled pages." };
  return { status: f.some((x) => x.severity !== "LOW") ? "FAILED" : "PASSED", message: `${total} focusable element(s) checked.`, findings: f };
};

export const resources: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx);
  const f: Finding[] = []; const metrics: Record<string, number> = {}; const per: unknown[] = [];
  for (const p of s.pages.slice(0, 4)) {
    if (p.status >= 400 || p.status === 0) continue;
    const bctx = await s.browser.newContext({ viewport: { width: 1366, height: 768 } }); const pg = await bctx.newPage();
    guard(pg, s.origin, { failed: [], badResponses: [], blockedExternal: [], consoleErrors: [], pageErrors: [] });
    await pg.goto(p.url, { waitUntil: "load" });
    const m = await pg.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
      const res = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
      const lcp = (performance.getEntriesByType("largest-contentful-paint").pop() as PerformanceEntry | undefined)?.startTime ?? 0;
      const bytes = (nav?.encodedBodySize ?? 0) + res.reduce((a, r) => a + (r.encodedBodySize || r.decodedBodySize || 0), 0);
      const big = res.filter((r) => (r.encodedBodySize || 0) > 500 * 1024).map((r) => ({ n: r.name.split("/").pop() ?? "", b: r.encodedBodySize }));
      return { load: Math.round(nav?.loadEventEnd ?? 0), dcl: Math.round(nav?.domContentLoadedEventEnd ?? 0), lcp: Math.round(lcp), bytes, requests: res.length + 1, big };
    });
    const key = p.path === "/" ? "home" : p.path.replace(/[^a-z0-9]+/gi, "_");
    metrics[`${key}.loadMs`] = m.load; metrics[`${key}.bytes`] = m.bytes; metrics[`${key}.requests`] = m.requests; if (m.lcp) metrics[`${key}.lcpMs`] = m.lcp;
    per.push({ path: p.path, ...m });
    if (m.bytes > 2 * 1024 * 1024) f.push({ title: "Page weight over 2 MB", description: `${p.path} transfers ${(m.bytes / 1048576).toFixed(2)} MB (lab, uncompressed local serving).`, severity: "MEDIUM", affected: p.path, ruleId: "perf.page-weight" });
    if (m.load > 3000) f.push({ title: "Slow load event (lab)", description: `${p.path} reached the load event after ${m.load} ms on a local server with no network latency.`, severity: "MEDIUM", affected: p.path, ruleId: "perf.slow-load" });
    for (const b of m.big) f.push({ title: "Large asset", description: `${p.path} loads ${b.n} (${Math.round(b.b / 1024)} KB). Consider compressing or lazy-loading it.`, severity: "LOW", affected: p.path, ruleId: "perf.large-asset" });
    if (m.requests > 60) f.push({ title: "Many requests", description: `${p.path} makes ${m.requests} requests.`, severity: "LOW", affected: p.path, ruleId: "perf.many-requests" });
    await bctx.close();
  }
  ctx.saveArtifact("metrics", "performance-metrics.json", JSON.stringify({ lab: true, per }, null, 2), "application/json");
  return { status: f.some((x) => x.severity !== "LOW") ? "FAILED" : "PASSED", message: "Lab measurements on a local server (no network latency, not real-user data).", findings: f, metrics, details: { per } };
};

export const lighthouse: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  let lh: { default: (url: string, flags: Record<string, unknown>) => Promise<{ lhr: { categories: Record<string, { score: number | null }>; audits: Record<string, { score: number | null; title: string; description: string }> } } | undefined> };
  try { lh = await import("lighthouse") as typeof lh; } catch { return { status: "NOT_RUN", message: "The lighthouse package is not installed." }; }
  const server = await serveStatic(join(ctx.root, String(ctx.params.root)));
  const port = 9300 + Math.floor(Math.random() * 500);
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ executablePath: chromiumPath(), args: ["--no-sandbox", "--disable-dev-shm-usage", `--remote-debugging-port=${port}`] });
  try {
    const r = await lh.default(server.origin + "/", { port, output: "json", logLevel: "silent", onlyCategories: ["performance", "accessibility", "best-practices", "seo"], throttlingMethod: "simulate" });
    if (!r) return { status: "ERROR", message: "Lighthouse returned no result." };
    const cats = Object.fromEntries(Object.entries(r.lhr.categories).map(([k, v]) => [k, v.score ?? 0]));
    const metrics = Object.fromEntries(Object.entries(cats).map(([k, v]) => [`lighthouse.${k}`, Math.round(v * 100)]));
    ctx.saveArtifact("lighthouse", "lighthouse-summary.json", JSON.stringify({ lab: true, categories: cats }, null, 2), "application/json");
    const f: Finding[] = [];
    if ((cats.performance ?? 1) < 0.5) f.push({ title: "Lighthouse performance score below 50", description: `Lab performance score ${Math.round((cats.performance ?? 0) * 100)}/100 (simulated throttling).`, severity: "MEDIUM", affected: "/", ruleId: "lighthouse.performance" });
    for (const [id, a] of Object.entries(r.lhr.audits)) if (a.score === 0 && ["document-title", "meta-description", "viewport", "html-has-lang"].includes(id)) f.push({ title: `Lighthouse: ${a.title}`, description: a.description.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").slice(0, 300), severity: "LOW", affected: "/", ruleId: `lighthouse.${id}` });
    return { status: f.some((x) => x.severity !== "LOW") ? "FAILED" : "PASSED", message: `Lighthouse (lab): performance ${metrics["lighthouse.performance"]}, accessibility ${metrics["lighthouse.accessibility"]}, best-practices ${metrics["lighthouse.best-practices"]}, SEO ${metrics["lighthouse.seo"]}.`, findings: f, metrics };
  } catch (e) { return { status: "ERROR", message: `Lighthouse failed: ${(e as Error).message.split("\n")[0]}` }; }
  finally { await browser.close().catch(() => {}); await server.close(); }
};
