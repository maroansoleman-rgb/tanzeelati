"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import type { ProjectDTO } from "@testpilot/shared";
import { ApiError, api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Upload } from "@/components/Upload";
import { Async, Badge, Empty, Sev, fmtDate, useLoad } from "@/components/ui";

interface Version { id: string; versionNumber: number; label: string; archiveName: string; fileCount: number; totalBytes: number; createdAt: string; skippedSecretCount: number }
interface Tech { kind: string; name: string; confidence: string; evidence: string[] }
interface Plan { id: string; versionId: string; status: string; createdAt: string }
interface Run { id: string; status: string; createdAt: string; finishedCases: number; totalCases: number }
interface Comparison { defects: { new: { id: string; title: string; severity: string }[]; resolved: { id: string; title: string; severity: string }[]; persistent: number }; tests: { regressed: { key: string; from: string; to: string }[]; improved: { key: string; from: string; to: string }[]; notComparable: number }; metrics: { metric: string; before: number; after: number; changePct: number; regression: boolean }[]; trend: { runId: string; createdAt: string; passed: number; failed: number }[] }

export default function ProjectDetail() {
  const { t, f, locale, toast } = useI18n();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const project = useLoad(() => api<{ project: ProjectDTO }>(`/projects/${id}`), [id]);
  const versions = useLoad(() => api<{ items: Version[] }>(`/projects/${id}/versions`), [id]);
  const plans = useLoad(() => api<{ items: Plan[] }>(`/projects/${id}/test-plans`), [id]);
  const runs = useLoad(() => api<{ items: Run[] }>(`/test-runs?projectId=${id}&pageSize=20`), [id]);
  const latest = versions.data?.items[0];
  const techs = useLoad(() => (latest ? api<{ techs: Tech[] }>(`/projects/${id}/versions/${latest.id}`) : Promise.resolve({ techs: [] as Tech[] })), [id, latest?.id]);
  const [editing, setEditing] = useState(false); const [name, setName] = useState(""); const [description, setDescription] = useState(""); const [formError, setFormError] = useState("");
  const [base, setBase] = useState(""); const [next, setNext] = useState(""); const [cmp, setCmp] = useState<Comparison | null>(null);

  const p = project.data?.project;
  const refresh = () => { versions.reload(); plans.reload(); techs.reload(); };
  async function save() {
    try { await api(`/projects/${id}`, { method: "PATCH", body: { name, description } }); toast(t.projects.savedToast); setEditing(false); project.reload(); }
    catch (e) { setFormError(e instanceof ApiError && e.code === "project_name_taken" ? t.projects.nameTaken : t.common.error); }
  }
  async function remove() {
    if (!confirm(t.projects.confirmDelete)) return;
    try { await api(`/projects/${id}`, { method: "DELETE" }); toast(t.projects.deletedToast); router.push("/projects"); } catch { toast(t.common.error, "err"); }
  }
  async function createPlan(versionId: string) {
    try { const r = await api<{ plan: Plan }>(`/projects/${id}/versions/${versionId}/test-plan`, { method: "POST" }); toast(t.x.versions.planCreated); router.push(`/projects/${id}/plans/${r.plan.id}`); } catch { toast(t.common.error, "err"); }
  }
  async function compare() {
    try { setCmp((await api<{ comparison: Comparison }>(`/projects/${id}/compare?base=${base}&next=${next}`)).comparison); } catch { toast(t.common.error, "err"); }
  }
  const finished = (runs.data?.items ?? []).filter((r) => r.status === "COMPLETED");
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Async loading={project.loading} error={project.error} onRetry={project.reload}>
        {p && (<>
          <div className="card flex flex-col gap-3">
            {editing ? (<>
              <input className="input" aria-label={t.projects.name} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
              <textarea className="input min-h-24" aria-label={t.projects.description} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
              {formError && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{formError}</p>}
              <div className="flex gap-2"><button className="btn-primary" onClick={save}>{t.common.save}</button><button className="btn-ghost" onClick={() => setEditing(false)}>{t.common.cancel}</button></div>
            </>) : (<>
              <h1 className="break-words text-2xl font-bold">{p.name}</h1>
              {p.description && <p className="whitespace-pre-wrap break-words">{p.description}</p>}
              <p className="muted">{t.projects.created}: {fmtDate(p.createdAt, locale)} · {t.projects.updated}: {fmtDate(p.updatedAt, locale)}</p>
              <div className="flex gap-2"><button className="btn-ghost" onClick={() => { setName(p.name); setDescription(p.description); setFormError(""); setEditing(true); }}>{t.common.edit}</button><button className="btn-danger" onClick={remove}>{t.common.delete}</button></div>
            </>)}
          </div>

          <Upload projectId={id} onDone={refresh} />

          <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.x.versions.title}</h2>
            <Async loading={versions.loading} error={versions.error} onRetry={versions.reload}>
              {!versions.data?.items.length ? <Empty>{t.x.versions.none}</Empty> : (
                <ul className="divide-y divide-slate-200 dark:divide-slate-800">{versions.data.items.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0"><span className="font-medium">#{v.versionNumber} {v.label}</span><span className="muted block break-all" dir="ltr">{v.archiveName} · {f(t.x.versions.files, { n: v.fileCount })} · {fmtDate(v.createdAt, locale)}</span></span>
                    <button className="btn-ghost" onClick={() => createPlan(v.id)}>{t.x.versions.createPlan}</button></li>))}</ul>)}
            </Async></section>

          <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.x.stack.title}</h2>
            {!latest ? <Empty>{t.x.stack.none}</Empty> : !techs.data?.techs.length ? <Empty>{t.x.versions.analyzeNone}</Empty> : (
              <ul className="flex flex-wrap gap-2">{techs.data.techs.map((x) => (
                <li key={`${x.kind}:${x.name}`} className="rounded-lg border border-slate-300 px-2 py-1 text-sm dark:border-slate-700" title={x.evidence.join(", ")}>
                  {x.name} <span className="muted">· {x.kind} · {x.confidence}</span></li>))}</ul>)}</section>

          <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.x.plans.title}</h2>
            {!plans.data?.items.length ? <Empty>{t.x.plans.none}</Empty> : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">{plans.data.items.map((pl) => (
                <li key={pl.id}><Link className="flex min-h-11 items-center justify-between gap-2 py-2 hover:underline" href={`/projects/${id}/plans/${pl.id}`}><span>{fmtDate(pl.createdAt, locale)}</span><Badge status={pl.status} /></Link></li>))}</ul>)}</section>

          <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.detail.runs}</h2>
            {!runs.data?.items.length ? <Empty>{t.x.runs.none}</Empty> : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">{runs.data.items.map((r) => (
                <li key={r.id}><Link className="flex min-h-11 items-center justify-between gap-2 py-2 hover:underline" href={`/test-runs/${r.id}`}><span>{fmtDate(r.createdAt, locale)}</span><span className="muted">{f(t.x.runs.progress, { a: r.finishedCases, b: r.totalCases })}</span><Badge status={r.status} /></Link></li>))}</ul>)}
            <Link className="text-sm text-indigo-600 underline dark:text-indigo-400" href={`/defects?projectId=${id}`}>{t.x.defects.title}</Link></section>

          <section className="card flex flex-col gap-3"><h2 className="font-semibold">{t.x.compare.title}</h2>
            {finished.length < 2 ? <Empty>{t.x.compare.needTwo}</Empty> : (<>
              <div className="grid gap-2 sm:grid-cols-3">
                <select className="input" aria-label={t.x.compare.base} value={base} onChange={(e) => setBase(e.target.value)}><option value="">{t.x.compare.base}</option>{finished.map((r) => <option key={r.id} value={r.id}>{fmtDate(r.createdAt, locale)}</option>)}</select>
                <select className="input" aria-label={t.x.compare.next} value={next} onChange={(e) => setNext(e.target.value)}><option value="">{t.x.compare.next}</option>{finished.map((r) => <option key={r.id} value={r.id}>{fmtDate(r.createdAt, locale)}</option>)}</select>
                <button className="btn-primary" disabled={!base || !next || base === next} onClick={compare}>{t.x.compare.go}</button></div>
              {cmp && (<div className="flex flex-col gap-2 text-sm">
                <div><strong>{t.x.compare.newDefects}:</strong> {cmp.defects.new.length ? cmp.defects.new.map((d) => <Link key={d.id} href={`/defects/${d.id}`} className="me-2 inline-flex items-center gap-1 underline"><Sev severity={d.severity} />{d.title}</Link>) : t.x.compare.none}</div>
                <div><strong>{t.x.compare.resolvedDefects}:</strong> {cmp.defects.resolved.length ? cmp.defects.resolved.map((d) => d.title).join("; ") : t.x.compare.none}</div>
                <div>{f(t.x.compare.persistent, { n: cmp.defects.persistent })}</div>
                <div><strong>{t.x.compare.regressed}:</strong> {cmp.tests.regressed.length ? cmp.tests.regressed.map((x) => `${x.key} (${x.from}→${x.to})`).join("; ") : t.x.compare.none}</div>
                <div><strong>{t.x.compare.improved}:</strong> {cmp.tests.improved.length ? cmp.tests.improved.map((x) => `${x.key} (${x.from}→${x.to})`).join("; ") : t.x.compare.none}</div>
                <div className="muted">{f(t.x.compare.notComparable, { n: cmp.tests.notComparable })}</div>
                {cmp.metrics.length > 0 && <div><strong>{t.x.compare.metrics}:</strong> <span dir="ltr">{cmp.metrics.map((m) => `${m.metric}: ${m.before}→${m.after} (${m.changePct}%)${m.regression ? " ⚠" : ""}`).join("; ")}</span></div>}
              </div>)}</>)}</section>
        </>)}
      </Async>
    </div>
  );
}
