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
