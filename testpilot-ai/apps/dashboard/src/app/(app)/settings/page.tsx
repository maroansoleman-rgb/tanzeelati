"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Prefs } from "@/components/Prefs";
import { Async, Badge, useLoad } from "@/components/ui";

interface Env { isolation: { available: boolean; reason: string; features: Record<string, boolean> }; tools: Record<string, boolean>; limits: { runTimeoutMs: number; memoryBytes: number; diskBytes: number; cpuSeconds: number }; node: string; platform: string; ai: { provider: string; enabled: boolean } }

export default function SettingsPage() {
  const { t, f } = useI18n();
  const env = useLoad(() => api<Env>("/environment"), []);
  const [me, setMe] = useState<{ username: string; role: string } | null>(null);
  const [theme, setTheme] = useState<"light" | "dark">("light");
  useEffect(() => {
    setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    api<{ user: { username: string; role: string } }>("/auth/me").then((r) => setMe(r.user)).catch(() => {});
  }, []);
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <h1 className="text-2xl font-bold">{t.settings.title}</h1>
      <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.settings.account}</h2>
        {me && <p dir="ltr" className="text-start">{me.username} · {t.settings.role}: {me.role}</p>}</section>
      <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.settings.appearance}</h2><Prefs theme={theme} /></section>
      <section className="card flex flex-col gap-2" aria-labelledby="env-h"><h2 id="env-h" className="font-semibold">{t.x.env.title}</h2>
        <Async loading={env.loading} error={env.error} onRetry={env.reload}>{env.data && (<>
          <p data-testid="isolation">{t.x.env.isolation}: <strong>{env.data.isolation.available ? t.x.env.available : t.x.env.unavailable}</strong></p>
          <p className="muted">{env.data.isolation.reason}</p>
          {!env.data.isolation.available && <p className="text-sm text-amber-800 dark:text-amber-300">{t.x.env.blockedNote}</p>}
          <h3 className="mt-2 text-sm font-semibold">{t.x.env.tools}</h3>
          <ul className="flex flex-wrap gap-2 text-sm" dir="ltr">{Object.entries(env.data.tools).map(([k, v]) => <li key={k} className="rounded border border-slate-300 px-2 py-0.5 dark:border-slate-700">{k}: {v ? t.x.env.present : t.x.env.missing}</li>)}</ul>
          <h3 className="mt-2 text-sm font-semibold">{t.x.env.limits}</h3>
          <p className="muted" dir="ltr">{t.x.env.timeout}: {Math.round(env.data.limits.runTimeoutMs / 60000)} min · {t.x.env.memory}: {(env.data.limits.memoryBytes / 1024 ** 3).toFixed(1)} GB · {t.x.env.disk}: {(env.data.limits.diskBytes / 1024 ** 3).toFixed(1)} GB · {t.x.env.cpu}: {env.data.limits.cpuSeconds}s</p>
          <h3 className="mt-2 text-sm font-semibold">{t.x.env.ai}</h3>
          <p className="muted">{env.data.ai.enabled ? f(t.x.env.aiOn, { p: env.data.ai.provider }) : t.x.env.aiOff}</p>
        </>)}</Async></section>
      <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.settings.aboutTitle}</h2><p className="muted">{t.settings.about}</p></section>
    </div>
  );
}
