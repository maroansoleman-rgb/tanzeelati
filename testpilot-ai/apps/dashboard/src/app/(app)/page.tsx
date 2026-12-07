"use client";
import Link from "next/link";
import type { DashboardSummary } from "@testpilot/shared";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Empty, fmtDate, useLoad } from "@/components/ui";

export default function DashboardPage() {
  const { t, f, locale } = useI18n();
  const { data, loading, error, reload } = useLoad(() => api<DashboardSummary>("/dashboard/summary"), []);
  const metric = (label: string, v: number) => (
    <div className="card" key={label}>
      <div className="muted">{label}</div>
      <div className="mt-1 text-3xl font-bold" dir="ltr">{v}</div>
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
            <section className="card flex flex-col gap-3"><h2 className="font-semibold">{t.x.dash.history}</h2>
              {!data.recentRuns.length ? <Empty>{t.x.dash.noHistory}</Empty> : (
                <ul className="flex flex-col gap-2" aria-label={t.x.dash.history}>{data.recentRuns.map((r) => {
                  const pass = r.counts.PASSED ?? 0, fail = r.counts.FAILED ?? 0, other = Object.entries(r.counts).filter(([k]) => k !== "PASSED" && k !== "FAILED").reduce((a, [, n]) => a + n, 0), tot = pass + fail + other || 1;
                  return (<li key={r.runId} className="flex flex-col gap-1 text-sm"><Link className="flex justify-between gap-2 hover:underline" href={`/test-runs/${r.runId}`}><span className="truncate">{r.projectName}</span><span className="muted shrink-0" dir="ltr">{pass}✓ {fail}✗ {other}·</span></Link>
                    <div className="flex h-2 overflow-hidden rounded bg-slate-200 dark:bg-slate-700" aria-hidden="true"><div className="bg-emerald-600" style={{ width: `${(pass / tot) * 100}%` }} /><div className="bg-red-600" style={{ width: `${(fail / tot) * 100}%` }} /></div></li>); })}</ul>)}</section>
            <section className="card flex flex-col gap-3"><h2 className="font-semibold">{t.x.dash.health}</h2>
              {!data.recentRuns.length ? <Empty>{t.x.dash.noHealth}</Empty> : (
                <ul className="flex flex-col gap-1 text-sm">{[...new Map([...data.recentRuns].reverse().map((r) => [r.projectName, r])).values()].map((r) => {
                  const ex = (r.counts.PASSED ?? 0) + (r.counts.FAILED ?? 0);
                  return <li key={r.projectName} className="flex justify-between gap-2"><span className="truncate">{r.projectName}</span><span dir="ltr" className="shrink-0">{ex ? f(t.x.dash.ofExecuted, { p: Math.round(((r.counts.PASSED ?? 0) / ex) * 100), n: ex }) : "—"}</span></li>; })}</ul>)}</section>
          </div>
        </>)}
      </Async>
    </div>
  );
}
