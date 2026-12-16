// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import type { IntentModel } from "../../../server/types";
import { fmtTime, fmtTokens, tilde } from "../format";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { agentTime, fmtDur } from "./derive";
import { settingCommands } from "./settingCommands";

/** Intent header: name, title, chips, the five KPIs and any data notes (⚠). */
export function Kpis({ model: m, wsLabel }: { model: IntentModel; wsLabel: string }) {
  const at = agentTime(m);
  const modes = m.events.filter((e) => e.kind === "AUTONOMY_MODE_SET" && e.raw?.fields?.Mode);
  const recordPath = `${m.workspace}/aidlc/spaces/${m.space}/intents/${m.dir}`;
  /** A setting chip: clicking one with `/aidlc` commands shows them in a tooltip that can be copied from. */
  const lever = (name: string, label: string, value: string | null, title: string, mono = false) => {
    const body = <><span className="faint">{label}</span> <span className={mono ? "mono" : undefined}>{value || "—"}</span></>;
    const commands = settingCommands(name, value);
    if (!commands) return <span className="chip cfg" key={name} title={title}>{body}</span>;
    return <Lever key={`${m.key}:${name}`} name={name} title={title} commands={commands} intent={m.name}>{body}</Lever>;
  };
  const notes = [...m.notes, ...(m.unparsed ? [`${m.unparsed} audit block${m.unparsed === 1 ? "" : "s"} could not be parsed (no timestamp) and are not shown`] : [])];
  return (
    <>
      <div className="ihead">
        <div>
          <h2>{m.name}</h2>
          {m.title ? <div className="dim">{m.title}</div> : <div className="faint" title="aidlc-state.md has no Project line">No project title recorded</div>}
          <div className="row" style={{ marginTop: 6, flexWrap: "wrap" }}>
            <span className="chip" title={m.workspace}>workspace {wsLabel}</span>
            {lever("Scope", "scope", m.scope, "Scope")}
            {lever("Depth", "depth", m.depth, "Depth")}
            <span className="chip" title={m.started ?? "start not recorded"}>started {m.started ? fmtTime(m.started) : "—"}</span>
            {m.status !== "in-flight" && <span className="chip">{m.status}</span>}
            {modes.length > 0 && (
              <span className="chip" title={modes.map((e) => `${fmtTime(e.ts)} → ${e.raw.fields.Mode}`).join("\n")}>
                autonomy: {modes.at(-1)!.raw.fields.Mode}{modes.length > 1 ? ` · changed ×${modes.length}` : ""}
              </span>
            )}
          </div>
          {m.settings.length > 0 && (
            <div className="row" style={{ marginTop: 6, flexWrap: "wrap" }} aria-label="Settings and levers from aidlc-state.md">
              {m.settings.map((x) => lever(x.name, x.name.toLowerCase(), x.value, `${x.name}: ${x.value || "not set"}${x.source ? ` (from ${x.source})` : ""}\nRecorded in aidlc-state.md`, x.name === "Construction Verification Command"))}
            </div>
          )}
        </div>
        <div className="mono faint" style={{ fontSize: ".8rem", maxWidth: 360, textAlign: "right", overflowWrap: "anywhere" }} title={recordPath}>{tilde(recordPath)}</div>
      </div>
      {notes.map((n) => <div className="warn" key={n} style={{ margin: "-4px 0 8px" }}>⚠ {n}</div>)}
      <div className="kpis">
        <div className="kpi" title="Done ÷ planned (EXECUTE) stages. Skipped stages are excluded from the denominator.">
          <span className="s">Progress</span><span className="v">{m.doneCount} of {m.plannedCount}</span>
          <span className="s">planned stages · {m.skippedCount} skipped by scope</span>
        </div>
        <div className="kpi" title={m.unitsPlanned === null ? "No planned-unit count: inception/units-generation/unit-of-work.md is missing or lists no units." : "A unit is complete when its code-generation step is done (or inferred done)."}>
          <span className="s">Units</span><span className="v">{m.unitsDone} / {m.unitsPlanned ?? "—"}</span>
          <span className="s">{m.unitsPlanned === null ? "planned units not recorded" : "construction units complete"}</span>
        </div>
        <div className="kpi" title="Per stage: first STAGE_STARTED → STAGE_COMPLETED, minus time the workflow was parked. Includes time spent waiting on you at gates and questions.">
          <span className="s">Agent time</span><span className="v">{at ? fmtDur(at.ms) : "—"}</span>
          <span className="s">{at ? `across ${at.stages} timed stage${at.stages === 1 ? "" : "s"}` : "no stage has both a start and a completion event"}</span>
        </div>
        <div className="kpi" title="REVIEW_COMPLETED verdicts in the audit">
          <span className="s">Reviews</span>
          <span className="v">{m.reviews.ready} <span className="ok" style={{ fontSize: ".85rem" }}>✓</span> {m.reviews.notReady} <span className="bad" style={{ fontSize: ".85rem" }}>✗</span></span>
          <span className="s">READY / NOT-READY verdicts</span>
        </div>
        <div className="kpi" title={m.tokens.recorded ? `${m.tokens.value.input.toLocaleString()} input · ${m.tokens.value.output.toLocaleString()} output` : m.tokens.reason}>
          <span className="s">Tokens</span>
          {m.tokens.recorded
            ? <><span className="v">{fmtTokens(m.tokens.value.input)}</span><span className="s">in · {fmtTokens(m.tokens.value.output)} out</span></>
            : <><span className="v">—</span><span className="s">{m.tokens.reason}</span></>}
        </div>
      </div>
    </>
  );
}

/**
 * A setting chip that opens a tooltip on click listing the `/aidlc` commands that change it, each with a Copy button.
 * Clicking the chip again, clicking outside, or pressing Escape closes it.
 */
function Lever({ name, title, commands, intent, children }: { name: string; title: string; commands: string[]; intent: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away); return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <span ref={ref} style={{ position: "relative", display: "inline-flex" }} onKeyDown={(e) => { if (e.key === "Escape") setOpen(false); }}>
      <button type="button" className={`chip cfg clk${open ? " on" : ""}`} title={open ? undefined : `${title}\nClick for the /aidlc command that changes it`} aria-describedby={open ? id : undefined} aria-expanded={open} onClick={() => setOpen((o) => !o)}>{children}</button>
      {open && (
        <div id={id} role="tooltip" style={{ position: "absolute", top: "calc(100% + 4px)", left: 0, zIndex: 50, minWidth: 280, padding: "8px 10px", background: "var(--surf)", border: "1px solid var(--line)", borderRadius: 8, boxShadow: "var(--shadow)", whiteSpace: "nowrap", fontSize: ".82rem" }}>
          <div className="dim" style={{ marginBottom: 4 }}>{title.split("\n")[0]}</div>
          {commands.map((c) => <div className="row" key={c} style={{ gap: 8 }}><code className="mono">{c}</code><CopyCmd text={c} /></div>)}
          <div className="faint" style={{ marginTop: 4 }}>Type it in your AI tool's chat with {intent} as the active intent.</div>
        </div>
      )}
    </span>
  );
}
/** Copies the command and says so in place; a refusal is reported, never swallowed. */
function CopyCmd({ text }: { text: string }) {
  const [state, setState] = useState<"" | "copied" | "failed">("");
  useEffect(() => { if (!state) return; const t = setTimeout(() => setState(""), 1600); return () => clearTimeout(t); }, [state]);
  const copy = async () => { try { await navigator.clipboard.writeText(text); setState("copied"); } catch { setState("failed"); } };
  return <button type="button" className="linkbtn" onClick={() => void copy()}>{state === "copied" ? "copied ✓" : state === "failed" ? "copy refused" : "Copy"}</button>;
}
