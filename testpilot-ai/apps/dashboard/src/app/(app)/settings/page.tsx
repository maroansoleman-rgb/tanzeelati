"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Prefs } from "@/components/Prefs";

export default function SettingsPage() {
  const { t } = useI18n();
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
      <section className="card flex flex-col gap-2"><h2 className="font-semibold">{t.settings.aboutTitle}</h2><p className="muted">{t.settings.about}</p></section>
    </div>
  );
}
