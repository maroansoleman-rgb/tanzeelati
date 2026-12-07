import http from "node:http";
import { readFileSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import { chromium, type Browser, type BrowserContext, type Page, type Request } from "playwright-core";
import type { EngineContext } from "./types.ts";

const MIME: Record<string, string> = { ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".txt": "text/plain", ".woff": "font/woff", ".woff2": "font/woff2", ".xml": "application/xml", ".map": "application/json" };

export interface StaticServer { origin: string; close(): Promise<void> }
/** Serves files from `root` on loopback only; refuses anything that resolves outside it. */
export async function serveStatic(root: string): Promise<StaticServer> {
  const base = resolve(root);
  const srv = http.createServer((req, res) => {
    try {
      const u = new URL(req.url ?? "/", "http://x");
      let rel = decodeURIComponent(u.pathname);
      if (rel.includes("\0")) throw new Error("bad");
      let abs = resolve(join(base, normalize(rel)));
      if (abs !== base && !abs.startsWith(base + sep)) { res.writeHead(403).end("forbidden"); return; }
      try { if (statSync(abs).isDirectory()) abs = join(abs, "index.html"); } catch { /* handled below */ }
      const body = readFileSync(abs);
      res.writeHead(200, { "content-type": MIME[extname(abs).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-store" }).end(body);
    } catch { res.writeHead(404, { "content-type": "text/plain" }).end("not found"); }
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as { port: number }).port;
  return { origin: `http://127.0.0.1:${port}`, close: () => new Promise((r) => srv.close(() => r())) };
}

export const chromiumPath = () => process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined;
export async function launchBrowser(): Promise<Browser> {
  return chromium.launch({ executablePath: chromiumPath(), args: ["--no-sandbox", "--disable-dev-shm-usage"] });
}

export interface PageRecord {
  url: string; path: string; status: number; title: string; textLength: number;
  consoleErrors: string[]; pageErrors: string[];
  failed: { url: string; reason: string }[]; badResponses: { url: string; status: number; document: boolean }[]; blockedExternal: string[];
  links: string[]; screenshot?: string;
}

/** Hooks a page so every request outside the loopback server is aborted and recorded. */
export function guard(page: Page, origin: string, rec: Pick<PageRecord, "failed" | "badResponses" | "blockedExternal" | "consoleErrors" | "pageErrors">) {
  void page.route("**/*", (route) => {
    const u = route.request().url();
    if (u.startsWith(origin) || u.startsWith("data:") || u.startsWith("blob:") || u.startsWith("about:")) return route.continue();
    rec.blockedExternal.push(u); return route.abort("blockedbyclient");
  });
  page.on("console", (m) => { if (m.type() === "error" && !/^Failed to load resource/.test(m.text())) rec.consoleErrors.push(m.text().slice(0, 300)); });
  page.on("pageerror", (e) => rec.pageErrors.push(String(e.message ?? e).slice(0, 300)));
  page.on("requestfailed", (r: Request) => { if (r.url().startsWith(origin)) rec.failed.push({ url: r.url(), reason: r.failure()?.errorText ?? "failed" }); });
  page.on("response", (res) => { const u = res.url(); if (u.startsWith(origin) && res.status() >= 400 && !/\/favicon\.ico$/.test(u)) rec.badResponses.push({ url: u, status: res.status(), document: res.request().resourceType() === "document" }); });
}

export interface Session { origin: string; browser: Browser; ctx: BrowserContext; pages: PageRecord[]; close(): Promise<void> }
const cache = new Map<string, Promise<Session>>();

/** One crawl per root per worker process; engines reuse it. Max 12 pages, same origin only. */
export function getSession(ctx: EngineContext): Promise<Session> {
  const root = join(ctx.root, String(ctx.params.root ?? ""));
  let s = cache.get(root);
  if (!s) { s = crawl(root, ctx); cache.set(root, s); }
  return s;
}
export async function closeSessions(): Promise<void> { for (const p of cache.values()) await p.then((s) => s.close()).catch(() => {}); cache.clear(); }

async function crawl(root: string, ectx: EngineContext): Promise<Session> {
  const server = await serveStatic(root);
  const browser = await launchBrowser();
  const bctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  await bctx.tracing.start({ screenshots: true, snapshots: true }).catch(() => {});
  const queue = ["/"]; const seen = new Set<string>(); const pages: PageRecord[] = [];
  while (queue.length && pages.length < 12) {
    const path = queue.shift()!;
    if (seen.has(path)) continue; seen.add(path);
    const page = await bctx.newPage();
    const rec: PageRecord = { url: server.origin + path, path, status: 0, title: "", textLength: 0, consoleErrors: [], pageErrors: [], failed: [], badResponses: [], blockedExternal: [], links: [] };
    guard(page, server.origin, rec);
    try {
      const resp = await page.goto(rec.url, { waitUntil: "load", timeout: 15000 });
      rec.status = resp?.status() ?? 0;
      await page.waitForTimeout(300);
      rec.title = await page.title();
      rec.textLength = await page.evaluate(() => (document.body?.innerText ?? "").trim().length);
      rec.links = await page.evaluate(() => [...document.querySelectorAll("a[href]")].map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? ""));
      if (pages.length < 8) { rec.screenshot = ectx.saveArtifact("screenshot", `page-${pages.length + 1}-${slug(path)}.png`, await page.screenshot({ fullPage: true }), "image/png"); }
      for (const href of rec.links) {
        try { const u = new URL(href, rec.url); const np = u.pathname.replace(/\/index\.html?$/, "/"); if (u.origin === server.origin && !queue.includes(np) && !seen.has(np) && /(\/|\.html?)$/.test(np)) queue.push(np); } catch { /* ignore */ }
      }
    } catch (e) { rec.status = 0; rec.pageErrors.push(`navigation failed: ${(e as Error).message.split("\n")[0]}`); }
    pages.push(rec);
    await page.close();
  }
  try {
    const tracePath = join(ectx.outDir, "trace.zip");
    await bctx.tracing.stop({ path: tracePath });
    ectx.saveArtifact("trace", "browser-trace.zip", readFileSync(tracePath), "application/zip");
  } catch { /* tracing is best-effort evidence */ }
  return { origin: server.origin, browser, ctx: bctx, pages, close: async () => { await browser.close().catch(() => {}); await server.close(); } };
}
export const slug = (s: string) => s.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 40) || "home";
