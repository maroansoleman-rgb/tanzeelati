"use client";
import Link from "next/link";
import type { Page, ProjectDTO } from "@testpilot/shared";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Async, Badge, Empty, fmtDate, useLoad } from "@/components/ui";

interface Plan { id: string; status: string; createdAt: string }

export default function PlansPage() {
  const { t, f, locale } = useI18n();
  const { data, loading, error, reload } = useLoad(async () => {
    const ps = await api<Page<ProjectDTO>>("/projects?pageSize=50");
    return Promise.all(ps.items.map(async (p) => ({ project: p, plans: (await api<{ items: Plan[] }>(`/projects/${p.id}/test-plans`)).items })));
  }, []);
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-4"><h1 className="text-2xl font-bold">{t.x.plans.title}</h1>
      <Async loading={loading} error={error} onRetry={reload}>
        {!data?.length ? <Empty>{t.x.plans.noProjects}</Empty> : data.map(({ project, plans }) => (
          <section key={project.id} className="card flex flex-col gap-2"><h2 className="font-semibold"><Link className="hover:underline" href={`/projects/${project.id}`}>{project.name}</Link></h2>
            {!plans.length ? <Empty>{t.x.plans.none}</Empty> : <ul className="divide-y divide-slate-200 dark:divide-slate-800">{plans.map((pl) => (<li key={pl.id}><Link className="flex min-h-11 items-center justify-between gap-2 py-2 hover:underline" href={`/projects/${project.id}/plans/${pl.id}`}><span>{fmtDate(pl.createdAt, locale)}</span><Badge status={pl.status} /></Link></li>))}</ul>}</section>))}
      </Async></div>
  );
}
