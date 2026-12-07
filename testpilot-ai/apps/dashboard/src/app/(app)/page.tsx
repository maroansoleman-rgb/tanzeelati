"use client";
import Link from "next/link";
import type { DashboardSummary } from "@testpilot/shared";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Empty, fmtDate, useLoad } from "@/components/ui";

export default function DashboardPage() {
  const { t, locale } = useI18n();
  const { data, loading, error, reload } = useLoad(() => api<DashboardSummary>("/dashboard/summary"), []);
  const metric = (label: string, v: number | null | undefined) => (
    <div className="card" key={label}>
      <div className="muted">{label}</div>
      <div className="mt-1 text-3xl font-bold" dir="ltr">{v === null || v === undefined ? "—" : v}</div>
      {v === null && <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{t.common.notAvailable}</div>}
    </div>
  );
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-6">
      <h1 className="text-2xl font-bold">{t.dashboard.title}</h1>
      <Async loading={loading} error={error} onRetry={reload}>
        {data && (<>
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-5" aria-label={t.dashboard.title}>
            {metric(t.dashboard.totalProjects, data.totalProjects)}
            {metric(t.dashboard.totalRuns, data.totalTestRuns)}
            {metric(t.dashboard.passed, data.passedTests)}
            {metric(t.dashboard.failed, data.failedTests)}
            {metric(t.dashboard.critical, data.criticalDefects)}
          </section>
          {data.totalTestRuns === null && <p className="muted">{t.dashboard.notImplemented}</p>}
          <div className="grid gap-4 md:grid-cols-2">
            <section className="card flex flex-col gap-3">
              <h2 className="font-semibold">{t.dashboard.recentProjects}</h2>
              {data.recentProjects.length === 0 ? (
                <Empty>{t.dashboard.noProjects} <Link className="text-indigo-600 underline dark:text-indigo-400" href="/projects/new">{t.dashboard.createFirst}</Link></Empty>
              ) : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                  {data.recentProjects.map((p) => (
                    <li key={p.id}><Link className="flex min-h-11 items-center justify-between gap-2 py-2 hover:underline" href={`/projects/${p.id}`}>
                      <span className="truncate font-medium">{p.name}</span><span className="muted shrink-0">{fmtDate(p.createdAt, locale)}</span></Link></li>
                  ))}
                </ul>
              )}
            </section>
            <section className="card flex flex-col gap-3">
              <h2 className="font-semibold">{t.dashboard.recentActivity}</h2>
              {data.recentActivity.length === 0 ? <Empty>{t.dashboard.noActivity}</Empty> : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                  {data.recentActivity.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                      <span>{(t.activity as Record<string, string>)[a.action] ?? a.action}</span><span className="muted shrink-0">{fmtDate(a.createdAt, locale)}</span></li>
                  ))}
                </ul>
              )}
            </section>
            <section className="card flex flex-col gap-3"><h2 className="font-semibold">{t.dashboard.history}</h2><Empty>{t.dashboard.noHistory}</Empty></section>
            <section className="card flex flex-col gap-3"><h2 className="font-semibold">{t.dashboard.health}</h2><Empty>{t.dashboard.noHealth}</Empty></section>
          </div>
        </>)}
      </Async>
    </div>
  );
}
