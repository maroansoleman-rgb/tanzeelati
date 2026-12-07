"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Badge, Empty, Pager, Sev, useLoad } from "@/components/ui";

interface Defect { id: string; title: string; severity: string; status: string; category: string; occurrences: number; affected: string }
const SEVS = ["CRITICAL", "HIGH", "MEDIUM", "LOW", "INFORMATIONAL"], STATS = ["OPEN", "IN_PROGRESS", "RESOLVED", "WONT_FIX"];

function List() {
  const { t, f } = useI18n(); const sp = useSearchParams(); const projectId = sp.get("projectId") ?? "";
  const [sev, setSev] = useState(""); const [st, setSt] = useState(""); const [q, setQ] = useState(""); const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page: String(page), ...(sev && { severity: sev }), ...(st && { status: st }), ...(q && { q }), ...(projectId && { projectId }) }).toString();
  const { data, loading, error, reload } = useLoad(() => api<{ items: Defect[]; total: number; pageSize: number }>(`/defects?${qs}`), [qs]);
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4"><h1 className="text-2xl font-bold">{t.x.defects.title}</h1>
      <div className="grid gap-2 sm:grid-cols-3">
        <input className="input" aria-label={t.x.defects.search} placeholder={t.x.defects.search} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <select className="input" aria-label={t.x.defects.severity} value={sev} onChange={(e) => { setSev(e.target.value); setPage(1); }}><option value="">{t.x.defects.severity}: {t.x.defects.all}</option>{SEVS.map((s) => <option key={s} value={s}>{(t.x.sev as Record<string, string>)[s]}</option>)}</select>
        <select className="input" aria-label={t.x.defects.status} value={st} onChange={(e) => { setSt(e.target.value); setPage(1); }}><option value="">{t.x.defects.status}: {t.x.defects.all}</option>{STATS.map((s) => <option key={s} value={s}>{(t.x.status as Record<string, string>)[s]}</option>)}</select></div>
      <Async loading={loading} error={error} onRetry={reload}>
        {!data?.items.length ? <Empty>{t.x.defects.none}</Empty> : (<>
          <ul className="card divide-y divide-slate-200 dark:divide-slate-800">{data.items.map((d) => (
            <li key={d.id}><Link className="flex min-h-11 flex-col gap-1 py-2 hover:underline sm:flex-row sm:items-center sm:justify-between" href={`/defects/${d.id}`}>
              <span className="min-w-0 break-words font-medium">{d.title}</span><span className="flex shrink-0 items-center gap-2"><Sev severity={d.severity} /><Badge status={d.status} /><span className="muted">{f(t.x.defects.occurrences, { n: d.occurrences })}</span></span></Link></li>))}</ul>
          <Pager page={page} pageSize={data.pageSize} total={data.total} onPage={setPage} /></>)}
      </Async></div>
  );
}
export default function DefectsPage() { return <Suspense fallback={null}><List /></Suspense>; }
