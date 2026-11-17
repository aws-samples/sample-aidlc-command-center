// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { useEffect, useId, useRef, useState } from "react";
import "./learnings-export.css";

export interface ExportScope { id: string; label: string; description: string; url: string }
export function LearningsExportControl({ scopes, request }: {
  scopes: ExportScope[]; request: (url: string, signal: AbortSignal) => Promise<Response>;
}) {
  const id = useId(), active = useRef<AbortController | null>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const [scope, setScope] = useState(scopes[0]!.id), [format, setFormat] = useState("markdown");
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(""), [error, setError] = useState("");
  useEffect(() => () => { active.current?.abort(); }, []);
  const selected = scopes.find(item => item.id === scope) ?? scopes[0]!;
  const close = () => {
    active.current?.abort(); setBusy(false);
    if (details.current) { details.current.open = false; details.current.querySelector("summary")?.focus(); }
  };
  return <details ref={details} className="learnings-export-control" onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <summary>Export learnings</summary>
    <form className="learnings-export-panel" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      const controller = new AbortController(); active.current = controller;
      setBusy(true); setError(""); setStatus("");
      try {
        const response = await request(`${selected.url}${selected.url.includes("?") ? "&" : "?"}format=${format}`, controller.signal);
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          throw new Error(body?.message ?? `Could not export learnings (${response.status}). Refresh the page and try again.`);
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        const url = URL.createObjectURL(blob), link = document.createElement("a");
        const filename = /filename="([a-zA-Z0-9._-]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
        link.href = url; link.download = filename ?? `aidlc-learnings.${format === "json" ? "json" : "md"}`;
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        const count = response.headers.get("X-Export-Entries"), issues = Number(response.headers.get("X-Export-Issues"));
        setStatus(`Downloaded${count ? ` ${count} ${count === "1" ? "entry" : "entries"}` : ""}.${issues ? ` ${issues} collection issue${issues === 1 ? " is" : "s are"} listed in the file.` : ""}`);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Export failed. Try again.");
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }}>
      <div className="learnings-export-title"><strong>Export learnings</strong><button type="button" onClick={close} aria-label="Close export">×</button></div>
      <label htmlFor={`${id}-scope`}>Scope</label>
      <select id={`${id}-scope`} value={selected.id} disabled={busy} onChange={event => setScope(event.target.value)}>
        {scopes.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select>
      <p>{selected.description}</p>
      <label htmlFor={`${id}-format`}>Format</label>
      <select id={`${id}-format`} value={format} disabled={busy} onChange={event => setFormat(event.target.value)}>
        <option value="markdown">Markdown (.md)</option><option value="json">JSON (.json)</option>
      </select>
      <p>Original text, categories, and source references in one file.</p>
      <button type="submit" disabled={busy}>{busy ? "Preparing export…" : "Download"}</button>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  </details>;
}
