"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { ApiError, api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Badge, useLoad } from "@/components/ui";

interface Case { key: string; category: string; name: string; description: string; steps: string[]; expected: string; risk: string; engine: string; requires: { isolation?: boolean; network?: boolean; targetUrl?: boolean }; support: string; unsupportedReason: string | null; enabled: boolean; status: string }
interface Plan { id: string; status: string; cases: Case[] }

export default function PlanPage() {
  const { t, f, toast } = useI18n();
  const { id, planId } = useParams<{ id: string; planId: string }>();
  const router = useRouter();
  const { data, loading, error, reload } = useLoad(() => api<{ plan: Plan }>(`/projects/${id}/test-plans/${planId}`), [id, planId]);
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [cats, setCats] = useState<string[]>([]); const [target, setTarget] = useState(""); const [auth, setAuth] = useState(false); const [net, setNet] = useState(false); const [err, setErr] = useState("");
  const plan = data?.plan;
  const isOn = (c: Case) => enabled[c.key] ?? c.enabled;
  const categories = plan ? [...new Set(plan.cases.map((c) => c.category))] : [];

  async function patch(body: unknown, msg: string) {
    try { await api(`/projects/${id}/test-plans/${planId}`, { method: "PATCH", body }); toast(msg); setEnabled({}); reload(); } catch { toast(t.common.error, "err"); }
  }
  const saveSel = () => patch({ cases: Object.entries(enabled).map(([key, v]) => ({ key, enabled: v })) }, t.x.plans.saved);
  async function start() {
    setErr("");
    try {
      const r = await api<{ run: { id: string } }>(`/projects/${id}/runs`, { method: "POST", body: { planId, categories: cats.length ? cats : undefined, targetUrl: target.trim() || undefined, targetAuthorized: auth, allowNetworkChecks: net } });
      toast(t.x.run.started); router.push(`/test-runs/${r.run.id}`);
    } catch (e) { setErr(e instanceof ApiError ? e.message : t.common.error); }
  }
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Link className="text-sm text-indigo-600 underline dark:text-indigo-400" href={`/projects/${id}`}>←</Link>
      <Async loading={loading} error={error} onRetry={reload}>
        {plan && (<>
          <div className="card flex flex-wrap items-center justify-between gap-2"><h1 className="text-2xl font-bold">{t.x.plans.title}</h1><Badge status={plan.status} /></div>
          {plan.status === "DRAFT" && <p className="muted">{t.x.plans.draftNote}</p>}
          <p className="muted">{t.x.plans.unsupportedNote}</p>
          <ul className="flex flex-col gap-2">
            {plan.cases.map((c) => (
              <li key={c.key} className="card flex flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex min-h-11 items-center gap-2 font-medium"><input type="checkbox" className="size-5" checked={isOn(c) && c.support === "SUPPORTED"} disabled={c.support !== "SUPPORTED" || plan.status === "APPROVED"} onChange={(e) => setEnabled({ ...enabled, [c.key]: e.target.checked })} />{c.name}</label>
                  <span className="flex items-center gap-2"><span className="muted">{c.category}</span>{c.support === "UNSUPPORTED" ? <Badge status="UNSUPPORTED" /> : <Badge status={c.status} />}</span>
                </div>
                <p className="muted">{c.description}</p>
                {c.support === "UNSUPPORTED" && <p className="text-sm text-amber-800 dark:text-amber-300">{t.x.plans.reason}: {c.unsupportedReason}</p>}
                <details><summary className="cursor-pointer text-sm">{t.x.plans.steps}</summary>
                  <ol className="ms-5 list-decimal text-sm">{c.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
                  <p className="text-sm"><strong>{t.x.plans.expected}:</strong> {c.expected}</p>
                  <p className="muted" dir="ltr">{t.x.plans.engine}: {c.engine} · {t.x.plans.risk}: {c.risk}{Object.entries(c.requires).filter(([, v]) => v).length ? ` · ${t.x.plans.requires}: ${Object.keys(c.requires).filter((k) => (c.requires as Record<string, boolean>)[k]).join(", ")}` : ""}</p></details>
              </li>))}
          </ul>
          {plan.status === "DRAFT" ? (
            <div className="flex flex-wrap gap-2">
              <button className="btn-ghost" disabled={!Object.keys(enabled).length} onClick={saveSel}>{t.x.plans.save}</button>
              <button className="btn-primary" onClick={() => patch({ cases: Object.entries(enabled).map(([key, v]) => ({ key, enabled: v })), approve: true }, t.x.plans.approved)}>{t.x.plans.approve}</button>
            </div>
          ) : (
            <section className="card flex flex-col gap-3" aria-labelledby="run-h"><h2 id="run-h" className="font-semibold">{t.x.run.title}</h2>
              <fieldset className="flex flex-col gap-1"><legend className="muted">{t.x.run.categories}</legend>
                <div className="flex flex-wrap gap-3">{categories.map((c) => (<label key={c} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={cats.includes(c)} onChange={(e) => setCats(e.target.checked ? [...cats, c] : cats.filter((x) => x !== c))} />{c}</label>))}</div></fieldset>
              <label className="flex flex-col gap-1 text-sm">{t.x.run.targetUrl}<input className="input" dir="ltr" inputMode="url" placeholder="http://localhost:3000" value={target} onChange={(e) => setTarget(e.target.value)} /></label>
              <p className="muted">{t.x.run.targetHint}</p>
              {target.trim() && <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={auth} onChange={(e) => setAuth(e.target.checked)} />{t.x.run.authorize}</label>}
              <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-5" checked={net} onChange={(e) => setNet(e.target.checked)} />{t.x.run.allowNet}</label>
              {err && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{err}</p>}
              <button className="btn-primary self-start" onClick={start}>{t.x.run.start}</button></section>)}
        </>)}
      </Async>
    </div>
  );
}
