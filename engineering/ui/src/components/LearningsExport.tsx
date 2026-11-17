// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { useEffect, useId, useRef, useState } from "react";
import "./learnings-export.css";

export interface ExportScope {
  id: string; label: string; description: string; url: string;
  downloadLabel?: string; onDownload?: () => void;
}
function DownloadIcon() {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" />
  </svg>;
}
export function LearningsExportControl({ scopes, request }: {
  scopes: ExportScope[]; request: (url: string, signal: AbortSignal) => Promise<Response>;
}) {
  const id = useId(), active = useRef<AbortController | null>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const [scope, setScope] = useState(scopes[0]!.id), [format, setFormat] = useState("markdown");
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(""), [error, setError] = useState("");
  useEffect(() => () => { active.current?.abort(); }, []);
  const selected = scopes.find(item => item.id === scope) ?? scopes[0]!;
  useEffect(() => {
    active.current?.abort(); active.current = null;
    setBusy(false); setStatus(""); setError("");
  }, [selected.url, format]);
  const cancel = () => { active.current?.abort(); active.current = null; setBusy(false); };
  const close = () => {
    cancel();
    if (details.current) { details.current.open = false; details.current.querySelector("summary")?.focus(); }
  };
  return <details ref={details} className="learnings-export-control"
    onToggle={event => { if (!event.currentTarget.open) cancel(); }} onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <summary><DownloadIcon />Export learnings</summary>
    <form className="learnings-export-panel" onSubmit={async event => {
      event.preventDefault();
      if (busy) return;
      selected.onDownload?.();
      const controller = new AbortController(); active.current = controller;
      setBusy(true); setError(""); setStatus("");
      try {
        const response = await request(`${selected.url}${selected.url.includes("?") ? "&" : "?"}format=${format}`, controller.signal);
        if (!response.ok) {
          const detail = response.headers.get("Content-Type")?.includes("application/json")
            ? (await response.json().catch(() => null))?.message : await response.text();
          throw new Error(typeof detail === "string" && detail.trim() ? detail.slice(0, 500)
            : `Could not export learnings (${response.status}). Refresh the page and try again.`);
        }
        const blob = await response.blob();
        if (controller.signal.aborted) return;
        const url = URL.createObjectURL(blob), link = document.createElement("a");
        const filename = /filename="([a-zA-Z0-9._-]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1];
        link.href = url; link.download = filename ?? `aidlc-learnings.${format === "json" ? "json" : "md"}`;
        document.body.append(link); link.click(); link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        const count = response.headers.get("X-Export-Entries"), issues = Number(response.headers.get("X-Export-Issues"));
        setStatus(`${count === "0" ? "No learnings matched this scope. Downloaded an empty file." :
          `Downloaded${count ? ` ${count} ${count === "1" ? "entry" : "entries"}` : ""}.`}${issues ? ` ${issues} collection issue${issues === 1 ? " is" : "s are"} listed in the file.` : ""}`);
      } catch (error) {
        if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Export failed. Try again.");
      } finally { if (!controller.signal.aborted) setBusy(false); }
    }}>
      <div className="learnings-export-title"><strong>Export learnings</strong><button type="button" onClick={close} aria-label="Close export">×</button></div>
      {scopes.length > 1 ? <fieldset className="learnings-export-scopes" disabled={busy}>
        <legend>What to export</legend>
        {scopes.map(item => <label className="learnings-export-option" key={item.id}>
          <input type="radio" name={`${id}-scope`} value={item.id} checked={selected.id === item.id}
            aria-labelledby={`${id}-${item.id}-label`} aria-describedby={`${id}-${item.id}-description`}
            onChange={() => { setScope(item.id); setStatus(""); setError(""); }} />
          <span>
            <strong id={`${id}-${item.id}-label`}>{item.label}</strong>
            <span id={`${id}-${item.id}-description`} className="learnings-export-option-description">{item.description}</span>
          </span>
        </label>)}
      </fieldset> : <>
        <strong className="learnings-export-scope">{selected.label}</strong>
        <p>{selected.description}</p>
      </>}
      <label htmlFor={`${id}-format`}>Format</label>
      <select id={`${id}-format`} value={format} disabled={busy} onChange={event => setFormat(event.target.value)}>
        <option value="markdown">Markdown (.md)</option><option value="json">JSON (.json)</option>
      </select>
      <p>Original text, categories, and source references in one file.</p>
      <button type="submit" className="learnings-export-download" disabled={busy} aria-busy={busy}>
        <DownloadIcon />{busy ? "Preparing export…" : selected.downloadLabel ?? `Download ${format === "json" ? "JSON" : "Markdown"}`}
      </button>
      {status && <p role="status">{status}</p>}
      {error && <p role="alert">{error}</p>}
    </form>
  </details>;
}
