import { guard, getSession, slug, type PageRecord } from "./web-session.ts";
import type { Engine, Finding } from "./types.ts";

const noRoot = { status: "NOT_RUN" as const, message: "No static web root was detected for this version." };
const asset = (u: string) => { try { return new URL(u).pathname; } catch { return u; } };

export const pageLoad: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx);
  const f: Finding[] = [];
  for (const p of s.pages) {
    if (p.status === 404 && p.path !== "/") continue; // missing link targets are reported by ui.links
    if (p.status === 0) f.push({ title: "Page failed to load", description: `The page ${p.path} could not be opened: ${p.pageErrors[0] ?? "unknown error"}.`, severity: "CRITICAL", affected: p.path, ruleId: "ui.load-failed" });
    else if (p.status >= 400) f.push({ title: `Page returned HTTP ${p.status}`, description: `${p.path} responded with status ${p.status}.`, severity: "HIGH", affected: p.path, ruleId: "ui.http-error", artifact: p.screenshot });
    else if (p.textLength === 0) f.push({ title: "Page renders no visible text", description: `${p.path} loaded but its body contains no visible text. It may be blank or depend on a build step or server.`, severity: "MEDIUM", affected: p.path, ruleId: "ui.blank-page", artifact: p.screenshot });
    if (p.status >= 200 && p.status < 400 && !p.title) f.push({ title: "Page has no <title>", description: `${p.path} has an empty document title.`, severity: "LOW", affected: p.path, ruleId: "ui.no-title" });
  }
  const bad = f.some((x) => x.severity !== "LOW");
  return { status: bad ? "FAILED" : "PASSED", message: `${s.pages.length} page(s) opened; ${f.length} finding(s).`, findings: f, metrics: { pages: s.pages.length }, details: { pages: s.pages.map((p) => ({ path: p.path, status: p.status, title: p.title })) } };
};

export const consoleErrors: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx);
  const f: Finding[] = [];
  for (const p of s.pages) {
    for (const m of new Set(p.pageErrors)) f.push({ title: "Uncaught JavaScript exception", description: `An exception was thrown while loading ${p.path}.`, severity: "HIGH", affected: p.path, ruleId: "ui.js-exception", evidence: m, artifact: p.screenshot });
    for (const m of new Set(p.consoleErrors)) f.push({ title: "Console error", description: `console.error was called while loading ${p.path}.`, severity: "MEDIUM", affected: p.path, ruleId: "ui.console-error", evidence: m, artifact: p.screenshot });
  }
  return { status: f.length ? "FAILED" : "PASSED", message: f.length ? `${f.length} error(s) logged.` : `No errors on ${s.pages.length} page(s).`, findings: f };
};

export const network: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx);
  const f: Finding[] = []; const ext = new Set<string>();
  for (const p of s.pages) {
    for (const b of p.badResponses.filter((x) => !x.document)) f.push({ title: `Missing or failing asset (HTTP ${b.status})`, description: `${p.path} requests ${asset(b.url)} which returned ${b.status}.`, severity: "MEDIUM", affected: asset(b.url), ruleId: "ui.asset-error", artifact: p.screenshot });
    for (const r of p.failed) f.push({ title: "Request failed", description: `${p.path}: ${asset(r.url)} failed (${r.reason}).`, severity: "MEDIUM", affected: asset(r.url), ruleId: "ui.request-failed" });
    p.blockedExternal.forEach((u) => ext.add(u));
  }
  for (const u of ext) f.push({ title: "External resource not verified", description: `The page references ${new URL(u).host}. The test environment has no network access, so this resource was blocked and could not be verified.`, severity: "INFORMATIONAL", affected: u.slice(0, 200), ruleId: "ui.external-blocked" });
  const real = f.filter((x) => x.severity !== "INFORMATIONAL");
  return { status: real.length ? "FAILED" : "PASSED", message: real.length ? `${real.length} failed request(s).` : `All same-origin requests succeeded${ext.size ? `; ${ext.size} external resource(s) could not be verified offline` : ""}.`, findings: f };
};

export const links: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx);
  const f: Finding[] = []; const checked = new Set<string>(); let external = 0;
  for (const p of s.pages) {
    for (const href of p.links) {
      if (!href || /^(mailto:|tel:|javascript:|sms:)/i.test(href)) continue;
      let u: URL; try { u = new URL(href, p.url); } catch { f.push({ title: "Malformed link", description: `${p.path} has an invalid href.`, severity: "LOW", affected: p.path, evidence: href.slice(0, 100) }); continue; }
      if (u.origin !== s.origin) { external++; continue; }
      if (href.startsWith("#") && href.length > 1) {
        const ok = await s.ctx.newPage().then(async (pg) => { guard(pg, s.origin, { failed: [], badResponses: [], blockedExternal: [], consoleErrors: [], pageErrors: [] }); await pg.goto(p.url); const r = await pg.evaluate((id) => !!document.getElementById(id) || !!document.getElementsByName(id)[0], decodeURIComponent(href.slice(1))); await pg.close(); return r; }).catch(() => true);
        if (!ok) f.push({ title: "In-page anchor target missing", description: `${p.path} links to ${href} but no element with that id exists.`, severity: "LOW", affected: p.path, ruleId: "ui.broken-anchor" });
        continue;
      }
      const key = u.origin + u.pathname + u.search; if (checked.has(key)) continue; checked.add(key);
      const r = await fetch(key, { redirect: "follow" }).catch(() => null);
      if (!r || r.status >= 400) f.push({ title: "Broken internal link", description: `${p.path} links to ${u.pathname}, which ${r ? `returns HTTP ${r.status}` : "cannot be reached"}.`, severity: "MEDIUM", affected: u.pathname, ruleId: "ui.broken-link" });
    }
  }
  return { status: f.some((x) => x.severity !== "LOW") ? "FAILED" : "PASSED", message: `${checked.size} internal link(s) checked; ${external} external link(s) not checked (no network).`, findings: f };
};

export const navigation: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx);
  const home = s.pages[0]; if (!home) return { status: "ERROR", message: "No pages were crawled." };
  const targets = [...new Set(home.links.map((h) => { try { const u = new URL(h, home.url); return u.origin === s.origin && u.pathname !== "/" && !h.startsWith("#") ? u.pathname : null; } catch { return null; } }).filter(Boolean) as string[])].slice(0, 3);
  if (!targets.length) return { status: "SKIPPED", message: "The home page has no internal links to navigate." };
  const f: Finding[] = [];
  for (const t of targets) {
    const pg = await s.ctx.newPage(); const rec = { failed: [], badResponses: [], blockedExternal: [], consoleErrors: [], pageErrors: [] as string[] };
    guard(pg, s.origin, rec);
    await pg.goto(home.url);
    const a = pg.locator(`a[href$="${t}"], a[href="${t.replace(/^\//, "")}"]`).first();
    try {
      await a.click({ timeout: 5000 });
      await pg.waitForLoadState("load");
      if (!pg.url().includes(t.replace(/^\//, "").replace(/index\.html$/, ""))) f.push({ title: "Navigation did not reach the target", description: `Clicking the link to ${t} ended at ${new URL(pg.url()).pathname}.`, severity: "MEDIUM", affected: t, ruleId: "ui.nav-mismatch" });
    } catch (e) { f.push({ title: "Link could not be clicked", description: `The link to ${t} was not clickable: ${(e as Error).message.split("\n")[0]}`, severity: "MEDIUM", affected: t, ruleId: "ui.nav-click" }); }
    await pg.close();
  }
  return { status: f.length ? "FAILED" : "PASSED", message: `${targets.length} navigation(s) tried.`, findings: f };
};

export const forms: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx);
  const f: Finding[] = []; let interacted = 0;
  for (const p of s.pages.slice(0, 6)) {
    const pg = await s.ctx.newPage(); const rec = { failed: [], badResponses: [], blockedExternal: [], consoleErrors: [], pageErrors: [] as string[] };
    guard(pg, s.origin, rec);
    await pg.goto(p.url);
    const inputs = pg.locator('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=password]), textarea');
    const n = Math.min(await inputs.count(), 10);
    for (let i = 0; i < n; i++) {
      const el = inputs.nth(i); const type = (await el.getAttribute("type")) ?? "text";
      if (!(await el.isVisible()) || !(await el.isEnabled())) continue;
      await el.fill(type === "email" ? "test@example.com" : type === "number" ? "1" : type === "url" ? "https://example.com" : "test").catch(() => {}); interacted++;
    }
    const buttons = pg.locator('button:not([type=submit]):not([disabled])'); const b = Math.min(await buttons.count(), 5);
    for (let i = 0; i < b; i++) { if (await buttons.nth(i).isVisible()) { await buttons.nth(i).click({ timeout: 2000 }).catch(() => {}); interacted++; } }
    await pg.waitForTimeout(200);
    for (const e of rec.pageErrors) f.push({ title: "JavaScript error during interaction", description: `Interacting with controls on ${p.path} raised an error.`, severity: "HIGH", affected: p.path, ruleId: "ui.interaction-error", evidence: e });
    await pg.close();
  }
  if (!interacted) return { status: "SKIPPED", message: "No text inputs or plain buttons were discovered on the crawled pages." };
  return { status: f.length ? "FAILED" : "PASSED", message: `${interacted} control(s) interacted with.`, findings: f };
};

export const formValidation: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx);
  const f: Finding[] = []; let tested = 0;
  for (const p of s.pages.slice(0, 8)) {
    const pg = await s.ctx.newPage(); guard(pg, s.origin, { failed: [], badResponses: [], blockedExternal: [], consoleErrors: [], pageErrors: [] });
    await pg.goto(p.url);
    const res = await pg.evaluate(() => [...document.forms].map((fm, i) => ({ i, required: fm.querySelectorAll("[required]").length, valid: fm.checkValidity(), hasPassword: !!fm.querySelector("input[type=password]"), name: fm.id || fm.getAttribute("name") || `form#${i}` })));
    for (const r of res) {
      if (r.required === 0) continue;
      tested++;
      if (r.valid) f.push({ title: "Required fields do not block empty submission", description: `${p.path} ${r.name}: has required fields but is valid while empty (fields may be pre-filled or required is not enforced).`, severity: "MEDIUM", affected: p.path, ruleId: "func.required-not-enforced" });
    }
    await pg.close();
  }
  if (!tested) return { status: "NOT_RUN", message: "No form with required fields was discovered. Login, CRUD and session workflows cannot be tested: server code is never executed." };
  return { status: f.length ? "FAILED" : "PASSED", message: `${tested} form(s) with required fields checked (client-side validation only).`, findings: f };
};

const VIEW = (v: unknown) => v as { id: string; w: number; h: number };
export const responsive: Engine = async (ctx) => {
  if (ctx.params.root === undefined) return noRoot;
  const s = await getSession(ctx); const v = VIEW(ctx.params.viewport);
  const f: Finding[] = [];
  const mobile = v.w <= 768;
  const bctx = await s.browser.newContext({ viewport: { width: v.w, height: v.h }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  let shot = 0;
  for (const p of s.pages.filter((x) => x.status >= 200 && x.status < 400).slice(0, 6)) {
    const pg = await bctx.newPage(); const rec = { failed: [], badResponses: [], blockedExternal: [], consoleErrors: [], pageErrors: [] as string[] };
    guard(pg, s.origin, rec);
    await pg.addInitScript(() => { (window as unknown as { __cls: number }).__cls = 0; new PerformanceObserver((l) => { for (const e of l.getEntries() as unknown as { value: number; hadRecentInput: boolean }[]) if (!e.hadRecentInput) (window as unknown as { __cls: number }).__cls += e.value; }).observe({ type: "layout-shift", buffered: true }); });
    await pg.goto(p.url, { waitUntil: "load" }); await pg.waitForTimeout(600);
    const m = await pg.evaluate((w) => {
      const de = document.documentElement; const out: Record<string, unknown> = {};
      out.overflow = de.scrollWidth - de.clientWidth;
      const off: string[] = [];
      for (const el of document.body.querySelectorAll("*")) { const r = el.getBoundingClientRect(); if (r.width > 0 && r.right > w + 1 && getComputedStyle(el).position !== "fixed") { off.push(el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.className && typeof el.className === "string" ? "." + el.className.split(" ")[0] : "")); if (off.length >= 3) break; } }
      out.offenders = off;
      let clipped = 0; for (const el of document.body.querySelectorAll("*")) { const cs = getComputedStyle(el); if ((cs.overflowX === "hidden" || cs.overflow === "hidden") && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) clipped++; }
      out.clipped = clipped;
      let small = 0; for (const el of document.querySelectorAll("a[href],button,input:not([type=hidden]),select,textarea,[role=button]")) { const r = el.getBoundingClientRect(); const st = getComputedStyle(el); if (r.width > 0 && st.visibility !== "hidden" && (r.width < 24 || r.height < 24)) small++; }
      out.smallTargets = small;
      out.brokenImages = [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc).length;
      out.text = (document.body.innerText ?? "").trim().length;
      out.cls = (window as unknown as { __cls: number }).__cls;
      return out;
    }, v.w);
    const shotName = shot < 3 ? ctx.saveArtifact("screenshot", `${v.id}-${slug(p.path)}.png`, await pg.screenshot({ fullPage: false }), "image/png") : undefined; shot++;
    const at = `${p.path} @${v.w}px`;
    if ((m.overflow as number) > 1) f.push({ title: `Horizontal overflow on ${v.id}`, description: `${p.path} is ${m.overflow}px wider than the ${v.w}px viewport, forcing sideways scrolling.`, severity: "HIGH", affected: at, ruleId: "resp.overflow", evidence: (m.offenders as string[]).join(", "), artifact: shotName });
    if ((m.clipped as number) > 0) f.push({ title: "Content clipped by overflow:hidden", description: `${m.clipped} element(s) on ${p.path} hide content that does not fit at ${v.w}px.`, severity: "MEDIUM", affected: at, ruleId: "resp.clipped", artifact: shotName });
    if ((m.smallTargets as number) > 0 && mobile) f.push({ title: "Touch targets smaller than 24x24 px", description: `${m.smallTargets} interactive element(s) on ${p.path} are smaller than 24x24 CSS px at ${v.w}px.`, severity: "LOW", affected: at, ruleId: "resp.small-targets", artifact: shotName });
    if ((m.brokenImages as number) > 0) f.push({ title: "Broken images", description: `${m.brokenImages} image(s) on ${p.path} failed to render.`, severity: "MEDIUM", affected: at, ruleId: "resp.broken-image", artifact: shotName });
    if ((m.cls as number) > 0.1) f.push({ title: "Layout shift after load", description: `Cumulative layout shift of ${(m.cls as number).toFixed(3)} on ${p.path} (budget 0.1).`, severity: "MEDIUM", affected: at, ruleId: "resp.cls" });
    if ((m.text as number) === 0) f.push({ title: "No visible content", description: `${p.path} shows no text at ${v.w}px.`, severity: "MEDIUM", affected: at, ruleId: "resp.empty" });
    await pg.close();
  }
  await bctx.close();
  return { status: f.some((x) => x.severity !== "LOW") ? "FAILED" : "PASSED", message: `${Math.min(s.pages.filter((x) => x.status >= 200 && x.status < 400).length, 6)} page(s) checked at ${v.w}x${v.h}. Overlap detection is not implemented.`, findings: f };
};
