"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useI18n } from "./Providers";
import { Prefs } from "./Prefs";

export interface Me { id: string; username: string; role: string }
interface NavItem { href: string; key: keyof ReturnType<typeof useI18n>["t"]["nav"]; phase?: number; slug?: string }

const NAV: NavItem[] = [
  { href: "/", key: "dashboard" }, { href: "/projects", key: "projects" }, { href: "/projects/new", key: "newProject" },
  { href: "/coming/test-runs", key: "testRuns", phase: 3 }, { href: "/coming/test-plans", key: "testPlans", phase: 3 },
  { href: "/coming/defects", key: "defects", phase: 6 }, { href: "/coming/reports", key: "reports", phase: 7 }, { href: "/settings", key: "settings" },
];

export function AppShell({ theme, children }: { theme: "light" | "dark"; children: ReactNode }) {
  const { t, f } = useI18n();
  const path = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    api<{ user: Me }>("/auth/me").then((r) => setMe(r.user)).catch(() => router.replace("/login"));
  }, [router]);
  useEffect(() => setOpen(false), [path]);

  const active = (h: string) => (h === "/" ? path === "/" : h === "/projects" ? path === "/projects" || (path.startsWith("/projects/") && path !== "/projects/new") : path.startsWith(h));
  const logout = async () => { await api("/auth/logout", { method: "POST" }).catch(() => {}); router.replace("/login"); };

  const links = (
    <nav aria-label="Main" className="flex flex-col gap-1">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} aria-current={active(n.href) ? "page" : undefined}
          className={`flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 text-sm ${active(n.href) ? "bg-indigo-600 text-white" : "hover:bg-slate-200 dark:hover:bg-slate-800"}`}>
          <span>{t.nav[n.key]}</span>
          {n.phase && <span className={`rounded px-1.5 py-0.5 text-[10px] ${active(n.href) ? "bg-white/20" : "bg-slate-200 dark:bg-slate-700"}`}>{f(t.phase, { n: n.phase })}</span>}
        </Link>
      ))}
    </nav>
  );

  if (!me) return <div className="p-8 text-center muted" role="status">{t.common.loading}</div>;

  return (
    <div className="min-h-dvh md:flex">
      <aside className="hidden w-64 shrink-0 border-e border-slate-200 p-4 md:block dark:border-slate-800">
        <div className="mb-6 text-lg font-bold">{t.appName}</div>
        {links}
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b border-slate-200 bg-white/90 px-4 py-2 backdrop-blur dark:border-slate-800 dark:bg-slate-950/90">
          <button className="btn-ghost md:hidden" aria-expanded={open} aria-controls="mobile-menu" onClick={() => setOpen(!open)}>{t.common.menu}</button>
          <span className="font-bold md:hidden">{t.appName}</span>
          <div className="ms-auto hidden items-center gap-2 md:flex">
            <span className="text-sm muted" dir="ltr">{me.username}</span>
            <Prefs theme={theme} />
            <button className="btn-ghost" onClick={logout}>{t.common.logout}</button>
          </div>
        </header>
        {open && (
          <div id="mobile-menu" className="flex flex-col gap-3 border-b border-slate-200 p-3 md:hidden dark:border-slate-800">
            {links}
            <hr className="border-slate-200 dark:border-slate-800" />
            <span className="text-sm muted" dir="ltr">{me.username}</span>
            <Prefs theme={theme} />
            <button className="btn-ghost" onClick={logout}>{t.common.logout}</button>
          </div>
        )}
        <main className="min-w-0 flex-1 p-4 md:p-6" id="main">{children}</main>
      </div>
    </div>
  );
}
