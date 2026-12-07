"use client";
import { useEffect, useState, type ReactNode } from "react";
import { useI18n } from "./Providers";

/** Loads data with explicit loading and error states. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    set((s) => ({ ...s, loading: true, error: undefined }));
    load().then((data) => live && set({ data, loading: false })).catch((e) => live && set({ error: e instanceof Error ? e.message : "error", loading: false }));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

export function Async({ loading, error, onRetry, children }: { loading: boolean; error?: string; onRetry: () => void; children: ReactNode }) {
  const { t } = useI18n();
  if (loading) return <p role="status" className="muted">{t.common.loading}</p>;
  if (error) return <div role="alert" className="card flex flex-col items-start gap-2"><p>{t.common.error}</p><button className="btn-ghost" onClick={onRetry}>{t.common.retry}</button></div>;
  return <>{children}</>;
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-lg border border-dashed border-slate-300 p-4 text-sm text-slate-600 dark:border-slate-700 dark:text-slate-400">{children}</p>;

export function fmtDate(iso: string, locale: string) {
  return new Date(iso).toLocaleString(locale === "ar" ? "ar" : "en", { dateStyle: "medium", timeStyle: "short" });
}

const STATUS_STYLE: Record<string, string> = {
  PASSED: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200", COMPLETED: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200", APPROVED: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200", RESOLVED: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200",
  FAILED: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200", ERROR: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200", OPEN: "bg-red-100 text-red-900 dark:bg-red-900/40 dark:text-red-200",
  BLOCKED: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200", IN_PROGRESS: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200", RUNNING: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200", QUEUED: "bg-sky-100 text-sky-900 dark:bg-sky-900/40 dark:text-sky-200",
};
/** Status is always shown as text; colour is only a secondary cue. */
export function Badge({ status }: { status: string }) {
  const { t } = useI18n();
  const label = (t.x.status as Record<string, string>)[status] ?? status;
  return <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLE[status] ?? "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100"}`}>{label}</span>;
}
const SEV_STYLE: Record<string, string> = { CRITICAL: "bg-red-700 text-white", HIGH: "bg-orange-600 text-white", MEDIUM: "bg-amber-400 text-slate-900", LOW: "bg-sky-200 text-slate-900", INFORMATIONAL: "bg-slate-200 text-slate-900" };
export function Sev({ severity }: { severity: string }) {
  const { t } = useI18n();
  return <span className={`inline-block whitespace-nowrap rounded px-2 py-0.5 text-xs font-semibold ${SEV_STYLE[severity] ?? "bg-slate-200 text-slate-900"}`}>{(t.x.sev as Record<string, string>)[severity] ?? severity}</span>;
}
export function Pager({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) {
  const { t, f } = useI18n(); const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (<div className="flex items-center justify-between gap-2"><button className="btn-ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>{t.common.previous}</button>
    <span className="muted">{f(t.common.page, { p: page, n: pages })}</span><button className="btn-ghost" disabled={page >= pages} onClick={() => onPage(page + 1)}>{t.common.next}</button></div>);
}
export const fmtBytes = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n > 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} B`);
