"use client";
import { useRef, useState } from "react";
import { useI18n } from "./Providers";

interface Uploaded { version: { versionNumber: number; fileCount: number; skippedSecretCount: number } }

/** Uploads with real progress via XHR so it can be cancelled; cancelling aborts server-side processing too. */
export function Upload({ projectId, onDone }: { projectId: string; onDone: () => void }) {
  const { t, f, toast } = useI18n();
  const input = useRef<HTMLInputElement>(null); const xhr = useRef<XMLHttpRequest | null>(null);
  const [label, setLabel] = useState(""); const [pct, setPct] = useState<number | null>(null); const [err, setErr] = useState("");
  const errors = t.x.upload.errors as Record<string, string>;

  function start() {
    const file = input.current?.files?.[0]; setErr("");
    if (!file) { setErr(errors.file_required!); return; }
    if (!/\.zip$/i.test(file.name)) { setErr(errors.zip_required!); return; }
    const fd = new FormData(); fd.append("file", file); if (label.trim()) fd.append("label", label.trim());
    const x = new XMLHttpRequest(); xhr.current = x; setPct(0);
    x.open("POST", `/api/projects/${projectId}/upload`); x.setRequestHeader("x-testpilot-csrf", "1");
    x.upload.onprogress = (e) => { if (e.lengthComputable) setPct(Math.round((e.loaded / e.total) * 100)); };
    x.onerror = () => { setPct(null); setErr(t.common.error); };
    x.onabort = () => { setPct(null); toast(t.x.upload.cancelled); };
    x.onload = () => {
      setPct(null);
      let body: (Uploaded & { error?: { code: string } }) | null = null; try { body = JSON.parse(x.responseText); } catch { /* ignore */ }
      if (x.status === 201 && body) {
        toast(f(t.x.upload.done, { n: body.version.versionNumber, c: body.version.fileCount }));
        if (body.version.skippedSecretCount) toast(f(t.x.upload.skippedSecrets, { n: body.version.skippedSecretCount }));
        if (input.current) input.current.value = ""; setLabel(""); onDone();
      } else setErr(errors[body?.error?.code ?? ""] ?? t.common.error);
    };
    x.send(fd);
  }
  return (
    <section className="card flex flex-col gap-3" aria-labelledby="upload-h">
      <h2 id="upload-h" className="font-semibold">{t.x.upload.title}</h2>
      <p className="muted">{t.x.upload.hint}</p>
      <label className="flex flex-col gap-1 text-sm">{t.x.upload.file}<input ref={input} data-testid="zip-input" type="file" accept=".zip,application/zip" className="input" disabled={pct !== null} /></label>
      <label className="flex flex-col gap-1 text-sm">{t.x.upload.label}<input className="input" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} disabled={pct !== null} /></label>
      {err && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{err}</p>}
      {pct !== null && <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} className="h-2 overflow-hidden rounded bg-slate-200 dark:bg-slate-700"><div className="h-full bg-indigo-600" style={{ width: `${pct}%` }} /></div>}
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary" onClick={start} disabled={pct !== null}>{pct !== null ? f(t.x.upload.uploading, { p: pct }) : t.x.upload.start}</button>
        {pct !== null && <button className="btn-ghost" onClick={() => xhr.current?.abort()}>{t.x.upload.cancel}</button>}
      </div>
    </section>
  );
}
