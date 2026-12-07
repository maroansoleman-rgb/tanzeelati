import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { chromium } from "playwright-core";
import type { Db, DefectDTO, ReportDTO } from "@testpilot/database";
import * as R from "@testpilot/database";
import { summarizeRun } from "@testpilot/ai-analyzer";
import { compareRuns, severityDistribution, SEVERITY_ORDER, type Comparison } from "@testpilot/defect-manager";
import type { Locale } from "@testpilot/shared";

export interface ReportData {
  generatedAt: string; locale: Locale;
  project: { name: string; description: string };
  version: { number: number; label: string; archiveName: string; archiveSha256: string; fileCount: number; uploadedAt: string; skippedSecrets: number } | null;
  run: { id: string; status: string; startedAt: string | null; finishedAt: string | null; durationSec: number | null; options: Record<string, unknown>; environment: Record<string, unknown> };
  technologies: { kind: string; name: string; confidence: string }[];
  counts: Record<string, number>; byCategory: Record<string, { total: number; counts: Record<string, number> }>;
  executions: { key: string; category: string; name: string; status: string; message: string; durationMs: number | null; findings: number }[];
  defects: (Pick<DefectDTO, "id" | "title" | "severity" | "category" | "affected" | "description" | "suggestedFix" | "rootCauseHint" | "analysisSource" | "status" | "caseKey"> & { evidence: string[]; screenshot?: string })[];
  severity: Record<string, number>; notRun: { key: string; status: string; reason: string }[];
  performance: { metrics: Record<string, number> }; summary: string;
  comparison: Comparison | null; screenshots: { name: string; dataUri: string }[];
  limitations: string[]; disclaimer: string;
}

const DISCLAIMER = "A successful automated test run does not guarantee that an application is completely free of defects or security vulnerabilities. This report describes only the checks that actually executed; it is not a certification.";
const DISCLAIMER_AR = "نجاح تشغيل الاختبارات الآلية لا يضمن خلو التطبيق تماماً من العيوب أو الثغرات الأمنية. يصف هذا التقرير الفحوص التي نُفّذت فعلاً فقط، وهو ليس شهادة اعتماد.";

export function buildReportData(db: Db, storageDir: string, ownerId: string, runId: string, locale: Locale = "en"): ReportData {
  const run = R.getRun(db, runId); if (!run) throw new Error("run not found");
  const project = db.getProject(ownerId, run.projectId); if (!project) throw new Error("run not found");
  const v = R.getVersion(db, run.projectId, run.versionId);
  const execs = R.listExecutions(db, runId); const arts = R.listArtifacts(db, runId);
  const counts: Record<string, number> = {}; const byCategory: ReportData["byCategory"] = {};
  for (const e of execs) { counts[e.status] = (counts[e.status] ?? 0) + 1; const c = (byCategory[e.category] ??= { total: 0, counts: {} }); c.total++; c.counts[e.status] = (c.counts[e.status] ?? 0) + 1; }
  const defs = R.defectsSeenInRun(db, runId).sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const shots = arts.filter((a) => a.kind === "screenshot").slice(0, 12).map((a) => { try { return { name: a.name, dataUri: `data:image/png;base64,${readFileSync(join(storageDir, a.relPath)).toString("base64")}` }; } catch { return null; } }).filter(Boolean) as ReportData["screenshots"];
  const metrics: Record<string, number> = {}; for (const e of execs) if (e.category === "performance") Object.assign(metrics, e.details.metrics ?? {});
  const prev = R.listRuns(db, ownerId, { projectId: run.projectId, page: 1, pageSize: 50 }).items.filter((r) => r.status === "COMPLETED" && r.id !== runId && r.createdAt < run.createdAt)[0];
  const defectsOut = defs.map((d) => {
    const ev = R.listEvidence(db, d.id).filter((x) => x.runId === runId);
    const shotId = ev.find((x) => x.artifactId && arts.find((a) => a.id === x.artifactId)?.kind === "screenshot")?.artifactId;
    const shot = shotId ? shots.find((s) => s.name === arts.find((a) => a.id === shotId)?.name)?.dataUri : undefined;
    return { id: d.id, title: d.title, severity: d.severity, category: d.category, affected: d.affected, description: d.description, suggestedFix: d.suggestedFix, rootCauseHint: d.rootCauseHint, analysisSource: d.analysisSource, status: d.status, caseKey: d.caseKey, evidence: ev.filter((x) => x.kind === "finding").map((x) => x.content).slice(0, 3), screenshot: shot };
  });
  const limitations = [
    "Only checks marked PASSED or FAILED actually executed. NOT_RUN, BLOCKED, SKIPPED and ERROR tests are unverified areas.",
    "Uploaded server code is never started; API, database and login/CRUD workflows are validated statically or not at all.",
    "Performance numbers are lab measurements on a local server, not real-user field data.",
    "Dependencies are never installed automatically; tests that need them are BLOCKED or NOT_RUN.",
    "Automated accessibility checks (axe-core) cover only part of WCAG; manual review is still required.",
    "Mobile apps (Flutter/Android) are analysed statically; no emulator or device tests were executed.",
  ];
  const iso = (run.environment as { isolation?: { available?: boolean } }).isolation;
  if (iso && !iso.available) limitations.push("Isolated execution was unavailable in this environment, so tests that execute uploaded code were BLOCKED.");
  return {
    generatedAt: new Date().toISOString(), locale, project: { name: project.name, description: project.description },
    version: v && { number: v.versionNumber, label: v.label, archiveName: v.archiveName, archiveSha256: v.archiveSha256, fileCount: v.fileCount, uploadedAt: v.createdAt, skippedSecrets: v.skippedSecretCount },
    run: { id: run.id, status: run.status, startedAt: run.startedAt, finishedAt: run.finishedAt, durationSec: run.startedAt && run.finishedAt ? Math.round((Date.parse(run.finishedAt) - Date.parse(run.startedAt)) / 1000) : null, options: { ...run.options, targetUrl: run.options.targetUrl ? "(provided)" : undefined }, environment: run.environment },
    technologies: R.getTechs(db, run.versionId).map((t) => ({ kind: t.kind, name: t.name, confidence: t.confidence })),
    counts, byCategory, executions: execs.map((e) => ({ key: e.caseKey, category: e.category, name: e.name, status: e.status, message: e.message, durationMs: e.durationMs, findings: ((e.details.findings ?? []) as unknown[]).length })),
    defects: defectsOut, severity: severityDistribution(defs), notRun: execs.filter((e) => !["PASSED", "FAILED"].includes(e.status)).map((e) => ({ key: e.caseKey, status: e.status, reason: e.message })),
    performance: { metrics }, summary: summarizeRun({ executions: execs.map((e) => ({ caseKey: e.caseKey, category: e.category, status: e.status, message: e.message, findingCount: ((e.details.findings ?? []) as unknown[]).length })), defects: defs }),
    comparison: prev ? compareRuns(db, storageDir, run.projectId, prev.id, runId) : null, screenshots: shots, limitations, disclaimer: locale === "ar" ? DISCLAIMER_AR : DISCLAIMER,
  };
}

export const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
const T = {
  en: { title: "QA Report", project: "Project", version: "Version", run: "Test run", date: "Execution date", env: "Environment", tech: "Detected technologies", summary: "Summary", results: "Test results", cat: "Category", test: "Test", status: "Status", msg: "Details", defects: "Defects", sev: "Severity distribution", evidence: "Evidence", fix: "Suggested fix (suggestion, not guaranteed)", cause: "Root-cause hint", analyzedBy: "Analysis source", notRun: "Tests that did not run", perf: "Performance (lab)", shots: "Screenshots", reco: "Recommendations", limits: "Known limitations", disclaimer: "Disclaimer", none: "None.", regression: "Comparison with previous run", newD: "New defects", resolvedD: "Resolved defects", regressed: "Regressed tests", improved: "Improved tests", file: "Archive", sha: "SHA-256", files: "files", secrets: "secret files excluded", iso: "Isolation", dur: "Duration", rules: "deterministic rules (no AI model)" },
  ar: { title: "تقرير ضمان الجودة", project: "المشروع", version: "الإصدار", run: "تشغيل الاختبار", date: "تاريخ التنفيذ", env: "البيئة", tech: "التقنيات المكتشفة", summary: "الملخص", results: "نتائج الاختبارات", cat: "الفئة", test: "الاختبار", status: "الحالة", msg: "التفاصيل", defects: "العيوب", sev: "توزيع الخطورة", evidence: "الأدلة", fix: "الإصلاح المقترح (اقتراح وليس مضموناً)", cause: "تلميح السبب الجذري", analyzedBy: "مصدر التحليل", notRun: "اختبارات لم تُنفَّذ", perf: "الأداء (مخبري)", shots: "لقطات الشاشة", reco: "التوصيات", limits: "قيود معروفة", disclaimer: "إخلاء مسؤولية", none: "لا يوجد.", regression: "المقارنة مع التشغيل السابق", newD: "عيوب جديدة", resolvedD: "عيوب محلولة", regressed: "اختبارات تراجعت", improved: "اختبارات تحسنت", file: "الأرشيف", sha: "SHA-256", files: "ملف", secrets: "ملفات أسرار مستبعدة", iso: "العزل", dur: "المدة", rules: "قواعد حتمية (بدون نموذج ذكاء اصطناعي)" },
};
const COLORS: Record<string, string> = { PASSED: "#15803d", FAILED: "#b91c1c", BLOCKED: "#b45309", SKIPPED: "#475569", NOT_RUN: "#475569", ERROR: "#9a3412", CRITICAL: "#7f1d1d", HIGH: "#b91c1c", MEDIUM: "#b45309", LOW: "#1d4ed8", INFORMATIONAL: "#475569" };
const badge = (s: string) => `<span class="b" style="background:${COLORS[s] ?? "#475569"}">${esc(s)}</span>`;

export function renderHtml(d: ReportData): string {
  const t = T[d.locale]; const rtl = d.locale === "ar";
  const tbl = (head: string[], rows: (string | string[])[]) => `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${Array.isArray(r) ? r.join("") : r}</tr>`).join("")}</tbody></table>`;
  const td = (s: string, raw = false) => `<td>${raw ? s : esc(s)}</td>`;
  const iso = (d.run.environment as { isolation?: { available?: boolean; reason?: string } }).isolation;
  const byCat = Object.entries(d.byCategory).map(([c, v]) => td(c) + td(String(v.total)) + td(Object.entries(v.counts).map(([s, n]) => `${badge(s)} ${n}`).join(" "), true));
  const reco = [...new Map(d.defects.filter((x) => x.suggestedFix).map((x) => [x.suggestedFix, x])).values()].slice(0, 8);
  return `<!doctype html><html lang="${d.locale}" dir="${rtl ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t.title)} - ${esc(d.project.name)}</title>
<style>body{font:14px/1.5 system-ui,sans-serif;color:#0f172a;max-width:1000px;margin:0 auto;padding:16px}h1{font-size:24px}h2{margin-top:28px;border-bottom:2px solid #e2e8f0;padding-bottom:4px}table{border-collapse:collapse;width:100%;margin:8px 0}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:start;vertical-align:top;overflow-wrap:anywhere}th{background:#f1f5f9}.b{color:#fff;border-radius:4px;padding:1px 6px;font-size:12px;white-space:nowrap}.card{border:1px solid #cbd5e1;border-radius:8px;padding:10px;margin:10px 0;break-inside:avoid}.muted{color:#475569}.shots{display:flex;flex-wrap:wrap;gap:8px}.shots figure{margin:0;width:230px}.shots img{width:100%;border:1px solid #cbd5e1}pre{white-space:pre-wrap;background:#f8fafc;padding:6px;border-radius:4px;overflow-wrap:anywhere}.disc{background:#fff7ed;border:1px solid #fdba74;padding:10px;border-radius:8px}@media print{body{max-width:none}}</style></head><body>
<h1>${esc(t.title)}: ${esc(d.project.name)}</h1><p class="muted">${esc(d.project.description)}</p>
${tbl([t.project, t.version, t.date, t.dur, t.iso], [[td(d.project.name), td(d.version ? `#${d.version.number} ${d.version.label} (${d.version.archiveName}, ${d.version.fileCount} ${t.files}, ${d.version.skippedSecrets} ${t.secrets})` : "-"), td(`${d.run.startedAt ?? "-"} → ${d.run.finishedAt ?? "-"}`), td(d.run.durationSec === null ? "-" : `${d.run.durationSec}s`), td(iso ? (iso.available ? "isolated worker" : `unavailable: ${iso.reason}`) : "-")]])}
${d.version ? `<p class="muted">${esc(t.sha)}: <code>${esc(d.version.archiveSha256)}</code> · ${esc(t.run)}: <code>${esc(d.run.id)}</code> · Node ${esc((d.run.environment as { node?: string }).node ?? "")}</p>` : ""}
<h2>${esc(t.summary)}</h2><p>${esc(d.summary)}</p><p class="muted">${esc(t.analyzedBy)}: ${esc(t.rules)}</p>
<p>${Object.entries(d.counts).map(([s, n]) => `${badge(s)} ${n}`).join(" ") || esc(t.none)}</p>
<h2>${esc(t.tech)}</h2><p>${d.technologies.map((x) => `${esc(x.name)} <span class="muted">(${esc(x.kind)}, ${esc(x.confidence)})</span>`).join(" · ") || esc(t.none)}</p>
<h2>${esc(t.results)}</h2>${tbl([t.cat, "#", t.status], byCat)}
${tbl([t.cat, t.test, t.status, t.msg], d.executions.map((e) => td(e.category) + td(e.name) + td(badge(e.status), true) + td(e.message + (e.findings ? ` (${e.findings})` : ""))))}
<h2>${esc(t.defects)}</h2><h3>${esc(t.sev)}</h3><p>${SEVERITY_ORDER.map((s) => `${badge(s)} ${d.severity[s] ?? 0}`).join(" ")}</p>
${d.defects.map((x) => `<div class="card"><div>${badge(x.severity)} <strong>${esc(x.title)}</strong> <span class="muted">· ${esc(x.category)} · ${esc(x.affected)} · ${esc(x.status)}</span></div><p>${esc(x.description)}</p>${x.evidence.length ? `<div class="muted">${esc(t.evidence)}:</div><pre>${esc(x.evidence.join("\n---\n"))}</pre>` : ""}${x.screenshot ? `<img src="${x.screenshot}" alt="" style="max-width:320px;border:1px solid #cbd5e1">` : ""}<div><strong>${esc(t.cause)}:</strong> ${esc(x.rootCauseHint)}</div><div><strong>${esc(t.fix)}:</strong> ${esc(x.suggestedFix)}</div><div class="muted">${esc(t.analyzedBy)}: ${x.analysisSource === "rules" ? esc(t.rules) : esc(x.analysisSource)}</div></div>`).join("") || `<p>${esc(t.none)}</p>`}
<h2>${esc(t.notRun)}</h2>${d.notRun.length ? tbl([t.test, t.status, t.msg], d.notRun.map((n) => td(n.key) + td(badge(n.status), true) + td(n.reason))) : `<p>${esc(t.none)}</p>`}
<h2>${esc(t.perf)}</h2>${Object.keys(d.performance.metrics).length ? tbl(["metric", "value"], Object.entries(d.performance.metrics).map(([k, v]) => td(k) + td(String(v)))) : `<p>${esc(t.none)}</p>`}
${d.screenshots.length ? `<h2>${esc(t.shots)}</h2><div class="shots">${d.screenshots.map((s) => `<figure><img src="${s.dataUri}" alt=""><figcaption class="muted">${esc(s.name)}</figcaption></figure>`).join("")}</div>` : ""}
${d.comparison ? `<h2>${esc(t.regression)}</h2><p>${esc(t.newD)}: ${d.comparison.defects.new.length} · ${esc(t.resolvedD)}: ${d.comparison.defects.resolved.length} · ${esc(t.regressed)}: ${d.comparison.tests.regressed.length} · ${esc(t.improved)}: ${d.comparison.tests.improved.length}</p>` : ""}
<h2>${esc(t.reco)}</h2><ul>${reco.map((x) => `<li>${esc(x.suggestedFix)}</li>`).join("") || `<li>${esc(t.none)}</li>`}</ul>
<h2>${esc(t.limits)}</h2><ul>${d.limitations.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
<h2>${esc(t.disclaimer)}</h2><p class="disc">${esc(d.disclaimer)}</p><p class="muted">${esc(d.generatedAt)}</p></body></html>`;
}
export const renderJson = (d: ReportData) => JSON.stringify(d, null, 2);

/** PDF from our own generated HTML, rendered by Chromium with JavaScript disabled. Throws if Chromium is unavailable. */
export async function renderPdf(html: string): Promise<Buffer> {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined, args: ["--no-sandbox"] });
  try { const ctx = await browser.newContext({ javaScriptEnabled: false }); const page = await ctx.newPage(); await page.setContent(html, { waitUntil: "load" }); return Buffer.from(await page.pdf({ format: "A4", printBackground: true, margin: { top: "14mm", bottom: "14mm", left: "10mm", right: "10mm" } })); }
  finally { await browser.close(); }
}

export async function generateReport(db: Db, storageDir: string, ownerId: string, runId: string, format: "html" | "pdf" | "json", locale: Locale = "en"): Promise<ReportDTO> {
  const data = buildReportData(db, storageDir, ownerId, runId, locale);
  const body: Buffer = format === "json" ? Buffer.from(renderJson(data)) : format === "html" ? Buffer.from(renderHtml(data)) : await renderPdf(renderHtml(data));
  const rel = join("reports", runId, `report-${locale}.${format}`); mkdirSync(join(storageDir, "reports", runId), { recursive: true }); writeFileSync(join(storageDir, rel), body);
  const run = R.getRun(db, runId)!;
  return R.saveReport(db, { projectId: run.projectId, runId, format, relPath: rel, size: body.length, sha256: createHash("sha256").update(body).digest("hex") });
}
