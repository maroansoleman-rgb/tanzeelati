"use client";
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { dictionaries, fmt, type Dict, type Locale } from "@/lib/i18n";

interface Ctx { locale: Locale; t: Dict; f: typeof fmt; toast: (msg: string, kind?: "ok" | "err") => void }
const C = createContext<Ctx | null>(null);
export const useI18n = () => { const c = useContext(C); if (!c) throw new Error("no provider"); return c; };

export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: "ok" | "err" }[]>([]);
  const toast = useCallback((msg: string, kind: "ok" | "err" = "ok") => {
    const id = Date.now() + Math.random();
    setToasts((x) => [...x, { id, msg, kind }]);
    setTimeout(() => setToasts((x) => x.filter((i) => i.id !== id)), 4000);
  }, []);
  const value = useMemo(() => ({ locale, t: dictionaries[locale], f: fmt, toast }), [locale, toast]);
  return (
    <C.Provider value={value}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 md:bottom-4">
        {toasts.map((x) => (
          <div key={x.id} role="status" className={`pointer-events-auto rounded-lg px-4 py-3 text-sm text-white shadow-lg ${x.kind === "ok" ? "bg-emerald-600" : "bg-red-600"}`}>{x.msg}</div>
        ))}
      </div>
    </C.Provider>
  );
}
