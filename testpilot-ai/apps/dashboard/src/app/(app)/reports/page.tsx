"use client";
import Link from "next/link";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Empty, fmtBytes, fmtDate, useLoad } from "@/components/ui";

interface Rep { id: string; runId: string; format: string; size: number; createdAt: string }

export default function ReportsPage() {
  const { t, locale } = useI18n();
  const { data, loading, error, reload } = useLoad(() => api<{ items: Rep[] }>("/reports"), []);
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4"><h1 className="text-2xl font-bold">{t.x.reports.title}</h1>
      <Async loading={loading} error={error} onRetry={reload}>
        {!data?.items.length ? <Empty>{t.x.reports.none}</Empty> : (
          <ul className="card divide-y divide-slate-200 dark:divide-slate-800">{data.items.map((r) => (
            <li key={r.id} className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2">
              <span className="flex flex-col"><span dir="ltr">{r.format.toUpperCase()} · {fmtBytes(r.size)}</span><span className="muted">{fmtDate(r.createdAt, locale)}</span></span>
              <span className="flex gap-2"><Link className="btn-ghost" href={`/test-runs/${r.runId}`}>{t.x.reports.run}</Link><a className="btn-primary" href={`/api/reports/${r.id}/download`}>{t.x.runs.download}</a></span></li>))}</ul>)}
        <p className="muted">{t.x.runs.disclaimer}</p>
      </Async></div>
  );
}
