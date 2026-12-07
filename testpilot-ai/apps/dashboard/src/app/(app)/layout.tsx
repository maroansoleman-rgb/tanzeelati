import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const theme = (await cookies()).get("tp_theme")?.value === "dark" ? "dark" : "light";
  return <AppShell theme={theme}>{children}</AppShell>;
}
