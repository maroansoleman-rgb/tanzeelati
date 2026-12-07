"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Badge, Empty, Sev, fmtBytes, useLoad } from "@/components/ui";

interface Exec { id: string; caseKey: string; category: string; name: string; status: string; message: string; durationMs: number | null }
interface Art { id: string; kind: string; name: string; size: number; mime: string }
interface Detail { run: { id: string; projectId: string; status: string; currentTest: string | null; totalCases: number; finishedCases: number; error: string | null; environment: { isolation?: { available: boolean; reason: string } } }; projectName: string; executions: Exec[]; counts: Record<string, number>; artifacts: Art[]; defects: { id: string; title: string; severity: string }[] }
interface Log { id: number; stream: string; line: string }
interface Rep { id: string; runId: string; format: string; size: number }

export default function RunDetail() {
  const { t, f, toast } = useI18n(); const { id } = useParams<{ id: string }>();
  const { data, loading, error, reload } = useLoad(() => api<Detail>(`/test-runs/${id}`), [id]);
  const reports = useLoad(() => api<{ items: Rep[] }>(`/reports`), [id]);
  const [logs, setLogs] = useState<Log[]>([]); const after = useRef(0); const [locale2, setLocale2] = useState<"en" | "ar">("en"); const [busy, setBusy] = useState(false);
  const status = data?.run.status; const active = status === "QUEUED" || status === "RUNNING";

  // Poll while active (and once more when it ends so final lines and results are loaded).
  useEffect(() => {
    let live = true;
    const tick = async () => {
      try { const r = await api<{ items: Log[] }>(`/test-runs/${id}/logs?after=${after.current}`); if (!live) return; if (r.items.length) { after.current = r.items[r.items.length - 1]!.id; setLogs((l) => [...l, ...r.items]); } } catch { /* retry next tick */ }
      if (live) reload();
    };
    void tick(); if (!active && data) return () => { live = false; };
    const h = setInterval(tick, 2000); return () => { live = false; clearInterval(h); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, active, !!data]);

  async function cancel() { try { await api(`/test-runs/${id}/cancel`, { method: "POST" }); toast(t.x.runs.cancelled); reload(); } catch { toast(t.common.error, "err"); } }
  async function gen(format: "html" | "pdf" | "json") {
    setBusy(true);
    try { await api(`/test-runs/${id}/reports`, { method: "POST", body: { format, locale: locale2 } }); toast(t.x.runs.generated); reports.reload(); } catch (e) { toast(e instanceof Error ? e.message : t.common.error, "err"); } finally { setBusy(false); }
  }
  const run = data?.run;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-4">
      <Async loading={loading && !data} error={error && !data ? error : undefined} onRetry={reload}>
        {data && run && (<>
          <div className="card flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2"><h1 className="break-words text-2xl font-bold">{data.projectName}</h1><Badge status={run.status} /></div>
            <p data-testid="progress">{f(t.x.runs.progress, { a: run.finishedCases, b: run.totalCases })}</p>
            {run.currentTest && active && <p className="muted" dir="ltr">{t.x.runs.current}: {run.currentTest}</p>}
            {run.error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t.x.runs.error}: {run.error}</p>}
            {run.environment.isolation && <p className="muted">{t.x.runs.isolation}: {run.environment.isolation.available ? t.x.env.available : t.x.env.unavailable} — {run.environment.isolation.reason}</p>}
            {active && <button className="btn-danger self-start" onClick={cancel}>{t.x.runs.cancel}</button>}
          </div>
          {Object.keys(data.counts).length > 0 && (<section className="card flex flex-col gap-2" aria-label={t.x.runs.summary}><h2 className="font-semibold">{t.x.runs.summary}</h2>
            <ul className="flex flex-wrap gap-3">{Object.entries(data.counts).map(([s, n]) => <li key={s} className="flex items-center gap-1"><Badge status={s} /><span dir="ltr" className="font-semibold">{n}</span></li>)}</ul></section>)}

          <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.x.runs.executions}</h2>
            {!data.executions.length ? <Empty>{t.x.runs.noExec}</Empty> : (<div className="overflow-x-auto"><table className="w-full text-start text-sm"><thead><tr className="text-start"><th className="p-2 text-start">{t.x.runs.test}</th><th className="p-2 text-start">{t.x.runs.status}</th><th className="p-2 text-start">{t.x.runs.message}</th><th className="p-2 text-start">{t.x.runs.duration}</th></tr></thead>
              <tbody>{data.executions.map((e) => (<tr key={e.id} className="border-t border-slate-200 align-top dark:border-slate-800"><td className="p-2"><div className="font-medium">{e.name}</div><div className="muted" dir="ltr">{e.caseKey}</div></td><td className="p-2"><Badge status={e.status} /></td><td className="p-2 break-words">{e.message}</td><td className="p-2" dir="ltr">{e.durationMs === null ? "—" : `${e.durationMs} ms`}</td></tr>))}</tbody></table></div>)}</section>

          <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.x.runs.defectsFound}</h2>
            {!data.defects.length ? <Empty>{t.x.runs.noDefects}</Empty> : <ul className="flex flex-col gap-1">{data.defects.map((d) => <li key={d.id}><Link href={`/defects/${d.id}`} className="inline-flex min-h-11 items-center gap-2 hover:underline"><Sev severity={d.severity} />{d.title}</Link></li>)}</ul>}</section>

          <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.x.runs.artifacts}</h2>
            {!data.artifacts.length ? <Empty>{t.x.runs.noArtifacts}</Empty> : (<ul className="grid gap-3 sm:grid-cols-2">{data.artifacts.map((a) => (<li key={a.id} className="flex flex-col gap-1 text-sm">
              {a.mime.startsWith("image/") && <a href={`/api/artifacts/${a.id}`} target="_blank" rel="noreferrer"><img src={`/api/artifacts/${a.id}`} alt={a.name} loading="lazy" className="max-h-48 rounded border border-slate-300 dark:border-slate-700" /></a>}
              <a className="break-all text-indigo-600 underline dark:text-indigo-400" href={`/api/artifacts/${a.id}`} dir="ltr">{a.name}</a><span className="muted" dir="ltr">{a.kind} · {fmtBytes(a.size)}</span></li>))}</ul>)}</section>

          <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.x.runs.logs}</h2>
            <pre dir="ltr" tabIndex={0} aria-label={t.x.runs.logs} className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-slate-900 p-3 text-xs text-slate-100">{logs.length ? logs.map((l) => `[${l.stream}] ${l.line}`).join("\n") : t.x.runs.noLogs}</pre></section>

          {!active && (<section className="card flex flex-col gap-3"><h2 className="font-semibold">{t.x.runs.report}</h2>
            <label className="flex flex-col gap-1 text-sm">{t.x.runs.lang}<select className="input" value={locale2} onChange={(e) => setLocale2(e.target.value as "en" | "ar")}><option value="en">English</option><option value="ar">العربية</option></select></label>
            <div className="flex flex-wrap gap-2"><button className="btn-ghost" disabled={busy} onClick={() => gen("html")}>{t.x.runs.genHtml}</button><button className="btn-ghost" disabled={busy} onClick={() => gen("pdf")}>{t.x.runs.genPdf}</button><button className="btn-ghost" disabled={busy} onClick={() => gen("json")}>{t.x.runs.genJson}</button></div>
            <ul className="flex flex-col gap-1">{(reports.data?.items ?? []).filter((r) => r.runId === id).map((r) => <li key={r.id}><a className="inline-flex min-h-11 items-center text-indigo-600 underline dark:text-indigo-400" href={`/api/reports/${r.id}/download`}>{t.x.runs.download} {r.format.toUpperCase()} ({fmtBytes(r.size)})</a></li>)}</ul>
            <p className="muted">{t.x.runs.disclaimer}</p></section>)}
        </>)}
      </Async>
    </div>
  );
}
