"use client";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import type { ProjectDTO } from "@testpilot/shared";
import { ApiError, api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Empty, fmtDate, useLoad } from "@/components/ui";

export default function ProjectDetail() {
  const { t, locale, toast } = useI18n();
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data, loading, error, reload } = useLoad(() => api<{ project: ProjectDTO }>(`/projects/${id}`), [id]);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [formError, setFormError] = useState("");

  const p = data?.project;
  const start = () => { if (p) { setName(p.name); setDescription(p.description); setFormError(""); setEditing(true); } };
  async function save() {
    try { await api(`/projects/${id}`, { method: "PATCH", body: { name, description } }); toast(t.projects.savedToast); setEditing(false); reload(); }
    catch (e) { setFormError(e instanceof ApiError && e.code === "project_name_taken" ? t.projects.nameTaken : t.common.error); }
  }
  async function remove() {
    if (!confirm(t.projects.confirmDelete)) return;
    try { await api(`/projects/${id}`, { method: "DELETE" }); toast(t.projects.deletedToast); router.push("/projects"); } catch { toast(t.common.error, "err"); }
  }
  const sections: [string, string][] = [[t.detail.stack, t.detail.stackNone], [t.detail.versions, t.detail.versionsNone], [t.detail.runs, t.detail.runsNone], [t.detail.defects, t.detail.defectsNone], [t.detail.reports, t.detail.reportsNone]];
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4">
      <Async loading={loading} error={error} onRetry={reload}>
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
              <div className="flex gap-2"><button className="btn-ghost" onClick={start}>{t.common.edit}</button><button className="btn-danger" onClick={remove}>{t.common.delete}</button></div>
            </>)}
          </div>
          {sections.map(([title, none]) => (<section key={title} className="card flex flex-col gap-2"><h2 className="font-semibold">{title}</h2><Empty>{none}</Empty></section>))}
        </>)}
      </Async>
    </div>
  );
}
