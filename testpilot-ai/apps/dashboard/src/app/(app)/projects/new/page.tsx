"use client";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { ProjectDTO } from "@testpilot/shared";
import { ApiError, api } from "@/lib/api";
import { useI18n } from "@/components/Providers";

export default function NewProjectPage() {
  const { t, toast } = useI18n();
  const router = useRouter();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      const r = await api<{ project: ProjectDTO }>("/projects", { method: "POST", body: { name, description } });
      toast(t.projects.createdToast);
      router.push(`/projects/${r.project.id}`);
    } catch (err) {
      setError(err instanceof ApiError && err.code === "project_name_taken" ? t.projects.nameTaken : t.common.error);
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-4 text-2xl font-bold">{t.projects.new}</h1>
      <form onSubmit={submit} className="card flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">{t.projects.name}
          <input className="input" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm">{t.projects.description}
          <textarea className="input min-h-28" maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <button className="btn-primary" disabled={busy}>{t.common.create}</button>
      </form>
    </div>
  );
}
