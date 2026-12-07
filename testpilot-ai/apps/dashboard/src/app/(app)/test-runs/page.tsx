"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Badge, Empty, Pager, fmtDate, useLoad } from "@/components/ui";

interface Run { id: string; projectId: string; status: string; createdAt: string; finishedCases: number; totalCases: number }

export default function RunsPage() {
  const { t, f, locale } = useI18n(); const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useLoad(() => api<{ items: Run[]; total: number; pageSize: number }>(`/test-runs?page=${page}`), [page]);
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4"><h1 className="text-2xl font-bold">{t.x.runs.title}</h1>
      <Async loading={loading} error={error} onRetry={reload}>
        {!data?.items.length ? <Empty>{t.x.runs.none}</Empty> : (<>
          <ul className="card divide-y divide-slate-200 dark:divide-slate-800">{data.items.map((r) => (
            <li key={r.id}><Link className="flex min-h-11 flex-wrap items-center justify-between gap-2 py-2 hover:underline" href={`/test-runs/${r.id}`}>
              <span>{fmtDate(r.createdAt, locale)}</span><span className="muted">{f(t.x.runs.progress, { a: r.finishedCases, b: r.totalCases })}</span><Badge status={r.status} /></Link></li>))}</ul>
          <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} /></>)}
      </Async></div>
  );
}
