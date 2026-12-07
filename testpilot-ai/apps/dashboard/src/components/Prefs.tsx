"use client";
import { useRouter } from "next/navigation";
import { setPref } from "@/lib/api";
import { useI18n } from "./Providers";

export function Prefs({ theme }: { theme: "light" | "dark" }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const apply = (name: "tp_lang" | "tp_theme", v: string) => { setPref(name, v); router.refresh(); };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button className="btn-ghost" aria-label={t.common.language} onClick={() => apply("tp_lang", locale === "ar" ? "en" : "ar")}>
        {locale === "ar" ? "English" : "العربية"}
      </button>
      <button className="btn-ghost" aria-label={t.common.theme} onClick={() => apply("tp_theme", theme === "dark" ? "light" : "dark")}>
        {theme === "dark" ? t.common.light : t.common.dark}
      </button>
    </div>
  );
}
