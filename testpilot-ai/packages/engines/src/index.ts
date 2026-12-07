export * from "./types.ts";
import type { Engine } from "./types.ts";
import * as web from "./web.ts";
import * as ap from "./a11y-perf.ts";
import * as sec from "./security.ts";
import * as q from "./quality.ts";
import * as api from "./api.ts";
import * as dm from "./db-mobile.ts";
export { closeSessions } from "./web-session.ts";

export const ENGINES: Record<string, Engine> = {
  "web.page-load": web.pageLoad, "web.console": web.consoleErrors, "web.network": web.network, "web.links": web.links, "web.navigation": web.navigation,
  "web.forms": web.forms, "web.form-validation": web.formValidation, "web.responsive": web.responsive,
  "a11y.axe": ap.axe, "a11y.keyboard": ap.keyboard, "perf.resources": ap.resources, "perf.lighthouse": ap.lighthouse,
  "security.secrets": sec.secrets, "security.patterns": sec.patterns, "security.semgrep": sec.semgrep, "security.inventory": sec.inventory, "security.dep-audit": sec.depAudit,
  "quality.json": q.json, "quality.deps": q.deps, "quality.js-syntax": q.jsSyntax, "quality.py-syntax": q.pySyntax, "quality.ruff": q.ruff, "quality.pytest": q.pytest,
  "api.openapi": api.openapi, "api.live": api.live, "api.headers": api.headers,
  "db.sql-schema": dm.sqlSchema, "mobile.flutter-pubspec": dm.flutterPubspec, "mobile.flutter-analyze": dm.flutterAnalyze, "mobile.android-manifest": dm.androidManifest, "mobile.android-gradle": dm.androidGradle,
};
