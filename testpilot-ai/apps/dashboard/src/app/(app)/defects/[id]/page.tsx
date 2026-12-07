"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Badge, Empty, Sev, fmtDate, useLoad } from "@/components/ui";

interface Defect { id: string; title: string; description: string; severity: string; status: string; category: string; affected: string; caseKey: string; suggestedFix: string; rootCauseHint: string; analysisSource: string; occurrences: number; firstDetectedAt: string; latestDetectedAt: string; latestRunId: string | null; retestResult: string | null }
const STATS = ["OPEN", "IN_PROGRESS", "RESOLVED", "WONT_FIX"];

export default function DefectPage() {
  const { t, f, locale, toast } = useI18n(); const { id } = useParams<{ id: string }>(); const router = useRouter();
  const { data, loading, error, reload } = useLoad(() => api<{ defect: Defect; evidence: { id: string; kind: string; content: string }[] }>(`/defects/${id}`), [id]);
  async function setStatus(status: string) { try { await api(`/defects/${id}`, { method: "PATCH", body: { status } }); toast(t.x.defects.updated); reload(); } catch { toast(t.common.error, "err"); } }
  async function retest() { try { const r = await api<{ run: { id: string } }>(`/defects/${id}/retest`, { method: "POST" }); toast(t.x.defects.retestStarted); router.push(`/test-runs/${r.run.id}`); } catch { toast(t.common.error, "err"); } }
  const d = data?.defect;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <Link className="text-sm text-indigo-600 underline dark:text-indigo-400" href="/defects">←</Link>
      <Async loading={loading} error={error} onRetry={reload}>
        {d && (<>
          <div className="card flex flex-col gap-2"><h1 className="break-words text-xl font-bold">{d.title}</h1>
            <div className="flex flex-wrap items-center gap-2"><Sev severity={d.severity} /><Badge status={d.status} /><span className="muted" dir="ltr">{d.category} · {d.caseKey}</span></div>
            <p className="whitespace-pre-wrap break-words">{d.description}</p>
            {d.affected && <p className="text-sm break-all" dir="ltr"><strong>{t.x.defects.affected}:</strong> {d.affected}</p>}
            <p className="muted">{f(t.x.defects.occurrences, { n: d.occurrences })} · {t.x.defects.firstSeen}: {fmtDate(d.firstDetectedAt, locale)} · {t.x.defects.lastSeen}: {fmtDate(d.latestDetectedAt, locale)}</p>
            {d.retestResult && <p className="text-sm"><strong>{t.x.defects.retestResult}:</strong> {d.retestResult}</p>}
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1 text-sm">{t.x.defects.changeStatus}<select className="input" value={d.status} onChange={(e) => setStatus(e.target.value)}>{STATS.map((s) => <option key={s} value={s}>{(t.x.status as Record<string, string>)[s]}</option>)}</select></label>
              <button className="btn-ghost" onClick={retest}>{t.x.defects.retest}</button>{d.latestRunId && <Link className="btn-ghost" href={`/test-runs/${d.latestRunId}`}>{t.x.runs.title}</Link>}</div></div>
          <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.x.defects.rootCause}</h2><p>{d.rootCauseHint}</p>
            <h2 className="font-semibold">{t.x.defects.suggestedFix}</h2><p>{d.suggestedFix}</p><p className="muted">{t.x.defects.suggestionNote}</p></section>
          <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.x.defects.evidence}</h2>
            {!data.evidence.length ? <Empty>{t.x.defects.noEvidence}</Empty> : data.evidence.map((e) => <pre key={e.id} dir="ltr" className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-100 p-2 text-xs dark:bg-slate-800">{e.content}</pre>)}</section>
        </>)}
      </Async></div>
  );
}
