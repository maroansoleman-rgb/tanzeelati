import "./globals.css";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { DEFAULT_LOCALE, LOCALES, dirOf, type Locale } from "@/lib/i18n";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = { title: "TestPilot AI", description: "Application testing platform" };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const jar = await cookies();
  const l = jar.get("tp_lang")?.value as Locale | undefined;
  const locale: Locale = l && LOCALES.includes(l) ? l : DEFAULT_LOCALE;
  const theme = jar.get("tp_theme")?.value === "dark" ? "dark" : "light";
  return (
    <html lang={locale} dir={dirOf(locale)} className={theme === "dark" ? "dark" : ""} data-theme={theme}>
      <body><Providers locale={locale}>{children}</Providers></body>
    </html>
  );
}
