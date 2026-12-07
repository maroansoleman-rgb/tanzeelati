import type { Adapter, CaseDraft } from "./index.ts";
import { mkCase, unsupported } from "./index.ts";

const VIEWPORTS = [["small-mobile", "Small mobile", 320, 640], ["mobile", "Standard mobile", 390, 844], ["tablet", "Tablet", 768, 1024], ["desktop", "Desktop", 1366, 768]] as const;

export function webCases(root: string): CaseDraft[] {
  const iso = { isolation: true };
  const p = { root };
  const c: CaseDraft[] = [
    mkCase("ui.page-load", "ui", "Pages load successfully", "Serves the built site on loopback inside the isolated worker and opens every discovered page in Chromium.", "Every page responds 200 and renders content.", "web.page-load", { params: p, requires: iso, requiredTools: ["chromium"], steps: ["Discover pages from index.html and internal links", "Open each page", "Check status and visible content"] }),
    mkCase("ui.console-errors", "ui", "No console errors or JavaScript exceptions", "Records console.error messages and uncaught exceptions while loading pages.", "No errors logged.", "web.console", { params: p, requires: iso, requiredTools: ["chromium"], risk: "MEDIUM" }),
    mkCase("ui.network", "ui", "No missing assets or failed requests", "Detects 4xx/5xx responses, failed requests and blocked external requests.", "All requested assets load.", "web.network", { params: p, requires: iso, requiredTools: ["chromium"], risk: "MEDIUM" }),
    mkCase("ui.links", "ui", "Internal links resolve", "Checks that every internal link points to an existing page or file.", "No broken internal links.", "web.links", { params: p, requires: iso, requiredTools: ["chromium"] }),
    mkCase("ui.navigation", "ui", "Navigation works", "Clicks internal links on the home page and verifies the target loads.", "Navigation lands on a loaded page.", "web.navigation", { params: p, requires: iso, requiredTools: ["chromium"] }),
    mkCase("ui.forms", "ui", "Forms and buttons are interactive", "Discovers forms/buttons, fills text inputs with sample data and verifies no script error occurs. Submissions to external hosts are blocked.", "Interaction raises no error.", "web.forms", { params: p, requires: iso, requiredTools: ["chromium"] }),
    mkCase("func.form-validation", "functional", "Form validation prevents empty submission", "For forms with required fields, submits them empty and verifies the browser blocks the submission.", "Required fields block submission.", "web.form-validation", { params: p, requires: iso, requiredTools: ["chromium"] }),
    mkCase("a11y.axe", "accessibility", "axe-core accessibility audit", "Runs axe-core on each discovered page.", "No axe violations.", "a11y.axe", { params: p, requires: iso, requiredTools: ["chromium"], risk: "MEDIUM" }),
    mkCase("a11y.keyboard", "accessibility", "Keyboard navigation", "Tabs through the page and verifies interactive elements receive focus.", "All interactive elements are reachable by keyboard.", "a11y.keyboard", { params: p, requires: iso, requiredTools: ["chromium"] }),
    mkCase("perf.resources", "performance", "Load timing and asset size (lab)", "Measures load time, transfer size and request count in Chromium. These are lab measurements, not real-user field data.", "Page weight and timings within budget (2 MB, 3 s).", "perf.resources", { params: p, requires: iso, requiredTools: ["chromium"] }),
    mkCase("perf.lighthouse", "performance", "Lighthouse audit (lab)", "Runs Lighthouse (performance, accessibility, best-practices, SEO) against the local copy. Lab data only.", "Performance score >= 0.5.", "perf.lighthouse", { params: p, requires: iso, requiredTools: ["chromium", "lighthouse"], risk: "LOW" }),
  ];
  for (const [id, label, w, h] of VIEWPORTS) c.push(mkCase(`resp.${id}`, "responsive", `Responsive layout: ${label} (${w}x${h})`, "Checks horizontal overflow, elements outside the viewport, undersized touch targets, layout shift and missing content.", "No horizontal overflow, no unreachable content.", "web.responsive", { params: { root, viewport: { id, w, h } }, requires: iso, requiredTools: ["chromium"], risk: "MEDIUM" }));
  return c;
}

export const staticWebAdapter: Adapter = {
  id: "static-web", name: "Static web site",
  detect: (_c, a) => (a.staticWebRoots.length ? { kind: "adapter", name: "static-web", confidence: "high", evidence: a.staticWebRoots.map((r) => (r ? `${r}/index.html` : "index.html")) } : null),
  capabilities: ["page load", "console errors", "network failures", "links", "navigation", "forms", "responsive layouts", "axe-core", "keyboard", "load timing", "Lighthouse (if installed)", "screenshots and traces"],
  requiredTools: [{ name: "chromium", purpose: "Playwright browser" }, { name: "lighthouse", purpose: "Lighthouse (optional)" }],
  environmentNotes: "Only pre-built static output is served. Server-side code is never run. Chromium runs inside the isolated worker (no network).",
  engines: ["web.*", "a11y.*", "perf.*"],
  plan: (_c, a) => webCases(a.staticWebRoots[0] ?? ""),
};

function frameworkAdapter(id: string, name: string): Adapter {
  return {
    id, name: `${name} application`,
    detect: (_c, a) => { const d = a.detections.find((x) => x.kind === "framework" && x.name === name); return d ? { kind: "adapter", name: id, confidence: d.confidence, evidence: d.evidence } : null; },
    capabilities: ["framework detection", "static analysis of sources", "web tests when a built static output is uploaded"],
    requiredTools: [],
    environmentNotes: `${name} sources need a build, which requires installing dependencies. TestPilot never installs dependencies or runs build scripts automatically. Upload the built output (for example dist/, build/ or out/) to run browser tests.`,
    engines: [],
    plan(_c, a, env) {
      if (a.staticWebRoots.length) return [];
      return webCases("").map((x) => unsupported(x, `${name} sources are not built. TestPilot does not install dependencies or run build scripts; upload the built static output to enable this test.`));
    },
  };
}
export const webFrameworkAdapters: Adapter[] = [frameworkAdapter("react", "React"), frameworkAdapter("nextjs", "Next.js"), frameworkAdapter("vue", "Vue"), frameworkAdapter("angular", "Angular")];
