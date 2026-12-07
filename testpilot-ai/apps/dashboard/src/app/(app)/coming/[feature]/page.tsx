"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useI18n } from "@/components/Providers";

const PHASE: Record<string, number> = { "test-runs": 3, "test-plans": 3, defects: 6, reports: 7 };
export default function Coming() {
  const { t, f } = useI18n();
  const { feature } = useParams<{ feature: string }>();
  const n = PHASE[feature] ?? 0;
  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <h1 className="text-2xl font-bold">{t.coming.title}</h1>
      <div className="card flex flex-col gap-3"><p>{f(t.coming.body, { n })}</p><Link className="btn-ghost self-start" href="/">{t.coming.back}</Link></div>
    </div>
  );
}
