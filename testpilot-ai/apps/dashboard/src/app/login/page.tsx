"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, api } from "@/lib/api";
import { useI18n } from "@/components/Providers";
import { Prefs } from "@/components/Prefs";

export default function LoginPage() {
  const { t } = useI18n();
  const router = useRouter();
  const [cfg, setCfg] = useState<{ mode: string; registrationOpen: boolean; firstUserSetup: boolean } | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    setTheme(document.documentElement.classList.contains("dark") ? "dark" : "light");
    api<typeof cfg>("/auth/config").then((c) => {
      if (c?.mode === "local") router.replace("/"); else setCfg(c);
    }).catch(() => setError(t.common.error));
  }, [router, t.common.error]);

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError("");
    try {
      if (cfg?.firstUserSetup) await api("/auth/register", { method: "POST", body: { username, password } });
      await api("/auth/login", { method: "POST", body: { username, password } });
      router.replace("/");
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(code === "invalid_credentials" ? t.auth.invalid : code === "rate_limited" ? t.auth.rateLimited : code === "registration_closed" ? t.auth.registrationClosed : err instanceof ApiError && code === "validation_error" ? err.message : t.common.error);
    } finally { setBusy(false); }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-4">
      <div className="flex items-center justify-between"><h1 className="text-2xl font-bold">{t.appName}</h1><Prefs theme={theme} /></div>
      <form onSubmit={submit} className="card flex flex-col gap-4" aria-busy={busy}>
        <h2 className="text-lg font-semibold">{cfg?.firstUserSetup ? t.auth.setupTitle : t.auth.signIn}</h2>
        {cfg?.firstUserSetup && <p className="muted">{t.auth.setupHint}</p>}
        <label className="flex flex-col gap-1 text-sm">{t.auth.username}
          <input className="input" dir="ltr" autoComplete="username" required minLength={3} value={username} onChange={(e) => setUsername(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1 text-sm">{t.auth.password}
          <input className="input" dir="ltr" type="password" autoComplete={cfg?.firstUserSetup ? "new-password" : "current-password"} required minLength={cfg?.firstUserSetup ? 10 : 1} value={password} onChange={(e) => setPassword(e.target.value)} />
          {cfg?.firstUserSetup && <span className="muted">{t.auth.passwordHint}</span>}
        </label>
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <button className="btn-primary" disabled={busy || !cfg}>{cfg?.firstUserSetup ? t.auth.createAccount : t.auth.signIn}</button>
      </form>
    </main>
  );
}
