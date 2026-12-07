"use client";
import Link from "next/link";
import { useState } from "react";
import type { Page, ProjectDTO } from "@testpilot/shared";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Empty, fmtDate, useLoad } from "@/components/ui";

const SIZE = 10;
export default function ProjectsPage() {
  const { t, f, locale } = useI18n();
  const [q, setQ] = useState("");
  const [applied, setApplied] = useState("");
  const [page, setPage] = useState(1);
  const { data, loading, error, reload } = useLoad(() => api<Page<ProjectDTO>>(`/projects?pageSize=${SIZE}&page=${page}&q=${encodeURIComponent(applied)}`), [page, applied]);
  const pages = data ? Math.max(1, Math.ceil(data.total / SIZE)) : 1;
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <div className="flex items-center justify-between gap-2"><h1 className="text-2xl font-bold">{t.projects.title}</h1><Link className="btn-primary" href="/projects/new">{t.projects.new}</Link></div>
      <form role="search" className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setPage(1); setApplied(q.trim()); }}>
        <input className="input" type="search" aria-label={t.common.search} placeholder={t.projects.searchPlaceholder} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn-ghost">{t.common.search}</button>
      </form>
      <Async loading={loading} error={error} onRetry={reload}>
        {data && (data.items.length === 0 ? <Empty>{t.projects.empty}</Empty> : (<>
          <p className="muted">{f(t.projects.total, { n: data.total })}</p>
          <ul className="flex flex-col gap-2">
            {data.items.map((p) => (
              <li key={p.id}><Link href={`/projects/${p.id}`} className="card block hover:border-indigo-400">
                <div className="font-semibold">{p.name}</div>
                {p.description && <div className="muted line-clamp-2">{p.description}</div>}
                <div className="muted mt-1">{t.projects.created}: {fmtDate(p.createdAt, locale)}</div>
              </Link></li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-2">
            <button className="btn-ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t.common.previous}</button>
            <span className="muted">{f(t.common.page, { p: page, n: pages })}</span>
            <button className="btn-ghost" disabled={page >= pages} onClick={() => setPage(page + 1)}>{t.common.next}</button>
          </div>
        </>))}
      </Async>
    </div>
  );
}
