// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/learnings-heatmap.js. That module built the matrix
// as an HTML string and relied on a document-level click listener plus a
// bind() pass to re-attach scroll state after every re-render; here the cells
// are elements, the toggle and the cell links carry their own handlers, and
// the horizontal scroll offset lives in a ref instead of a module closure.
// The esc() helper is gone: JSX interpolation produces text nodes, so escaping
// is React's job and doing it by hand would double-encode.
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { num } from "../format";
import type { HrefValues } from "../router";

const labels: Record<string, string> = {
  rule: "Rules learned", note: "Agent notes", practice: "Practices",
  interpretation: "Interpretations", deviation: "Deviations", tradeoff: "Tradeoffs",
  open_question: "Open questions", mandated: "Mandated practices", forbidden: "Forbidden practices",
};

export interface HeatmapWorkspace { id: string; name: string }
/** One matrix column: a recorded stage, grouped under a phase heading. */
export interface HeatmapStage { key: string; stage: string | null; name: string; phase: string }
/** One matrix row: a workspace, its per-stage counts, and its row total. */
export interface HeatmapRow { workspace: HeatmapWorkspace; counts: number[]; total: number }
export interface HeatmapMatrix {
  stages: HeatmapStage[]; rows: HeatmapRow[]; columnTotals: number[]; total: number;
}
export interface HeatmapScope { kind: string | null; category: string | null }
export interface HeatmapSelectionScope {
  workspace: HeatmapWorkspace | null; stage: HeatmapStage | null; total: number;
}
/** The slice of the /api/leadership/learnings payload this view reads. */
export interface LearningsHeatmapData {
  heatmap: HeatmapMatrix;
  scope: HeatmapScope;
  selection: HeatmapSelectionScope | null;
  total: number;
}

/** Builds a learnings href from the current params plus the given changes. */
export type HeatmapTarget = (changes: HrefValues) => string;
/** Navigates to a built href and focuses the element the destination lives in. */
export type HeatmapNavigate = (next: string, focusId: string) => void;

export interface LearningsHeatmapProps {
  data: LearningsHeatmapData;
  params: URLSearchParams;
  target: HeatmapTarget;
  onNavigate: HeatmapNavigate;
}

export interface HeatmapSelectionProps {
  data: LearningsHeatmapData;
  target: HeatmapTarget;
  onNavigate: HeatmapNavigate;
}

/** A plain left click is handled here; a modified click stays the browser's. */
const modified = (event: MouseEvent<HTMLAnchorElement>) =>
  event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;

/** Workspace × stage matrix of recorded learnings. */
export function LearningsHeatmap({ data, params, target, onNavigate }: LearningsHeatmapProps) {
  const [collapsed, setCollapsed] = useState(false);
  const scrollLeft = useRef(0);
  const scroller = useRef<HTMLDivElement | null>(null);

  // bind() used to restore the offset after each string re-render; the element
  // survives a React re-render, so only the first mount needs it.
  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = scrollLeft.current;
  }, []);

  const map = data.heatmap;
  if (!map.rows.length) return null;

  const label = labels[data.scope.category || data.scope.kind || ""] || "All entries";
  const max = map.rows.reduce((maximum, row) => row.counts.reduce((value, count) => Math.max(value, count), maximum), 0);
  const level = (count: number) => count ? Math.max(1, Math.ceil(count / max * 4)) : 0;
  const phases: Array<{ name: string; count: number }> = [];
  for (const stage of map.stages) {
    const previous = phases[phases.length - 1];
    if (previous && previous.name === stage.phase) previous.count++;
    else phases.push({ name: stage.phase, count: 1 });
  }

  return (
    <section id="learning-heatmap" className="learning-heatmap" aria-labelledby="learning-heatmap-title" tabIndex={-1}>
      <header>
        <div><h2 id="learning-heatmap-title">Workspace × stage</h2><p>Where learnings are recorded. Select a count to read the entries behind it.</p></div>
        <div className="learning-heatmap-tools"><span>{label} <b>{num(map.total)}</b></span>
          <button className="ghost" aria-controls="learning-heatmap-chart" aria-expanded={!collapsed}
            onClick={() => setCollapsed(value => !value)}>{collapsed ? "Show heatmap" : "Hide heatmap"}</button></div>
      </header>
      <div id="learning-heatmap-chart" hidden={collapsed}>
        <div className="learning-heatmap-scroll" role="region" aria-label="Workspace by stage heatmap" tabIndex={0}
          ref={scroller} onScroll={event => { scrollLeft.current = event.currentTarget.scrollLeft; }}>
          <table>
            <caption className="sr-only">{label} by workspace and recorded stage. Numbers are entry counts; select a nonzero count to read its sources.</caption>
            <colgroup><col className="learning-heatmap-workspace" />{map.stages.map(stage => <col key={stage.key} />)}<col className="learning-heatmap-total" /></colgroup>
            <thead><tr className="learning-heatmap-phases"><th scope="col" rowSpan={2}>Workspace</th>
              {phases.map((phase, index) => <th scope="colgroup" colSpan={phase.count} key={`${phase.name}-${index}`}>{phase.name}</th>)}
              <th scope="col" rowSpan={2}>Total</th></tr>
              <tr>{map.stages.map(stage => <th scope="col" key={stage.key}>{stage.name}</th>)}</tr>
            </thead>
            <tbody>{map.rows.map(row => <tr key={row.workspace.id}><th scope="row">{row.workspace.name}</th>
              {row.counts.map((count, index) => {
                const stage = map.stages[index]!;
                const selected = params.get("cellWorkspace") === row.workspace.id && params.get("cellStage") === stage.key;
                const description = `${row.workspace.name} · ${stage.name} · ${num(count)} ${count === 1 ? "entry" : "entries"}`;
                const cellHref = target({ cellWorkspace: row.workspace.id, cellStage: stage.key });
                return <td key={stage.key}>{count ? <a className={`learning-heatmap-cell learning-heat-${level(count)}`}
                  href={cellHref}
                  aria-label={description} title={description} aria-current={selected ? "true" : undefined}
                  onClick={event => {
                    if (modified(event)) return;
                    event.preventDefault();
                    onNavigate(cellHref, "learning-results");
                  }}>{num(count)}</a> :
                  <span className="learning-heatmap-cell learning-heat-0" title={description}>0</span>}</td>;
              })}<td className="learning-heatmap-row-total">{num(row.total)}</td></tr>)}
            </tbody>
            <tfoot><tr><th scope="row">Total entries</th>{map.columnTotals.map((count, index) => <td key={map.stages[index]?.key ?? index}>{num(count)}</td>)}<td>{num(map.total)}</td></tr></tfoot>
          </table>
        </div>
        <footer><span>Counts from committed memory · 0 means no recorded entries in this selection.</span>
          {max ? <div className="learning-heatmap-legend" aria-label="Color intensity shows entry counts"><span>0</span>{[0, 1, 2, 3, 4].map(value =>
            <i className={`learning-heat-${value}`} aria-hidden="true" key={value}></i>)}<span>{num(max)} entries / cell</span></div> : <span>No entries of this type recorded.</span>}</footer>
      </div>
    </section>
  );
}

/** The "which cell is open" banner that sits above the reader. */
export function HeatmapSelection({ data, target, onNavigate }: HeatmapSelectionProps) {
  if (!data.selection) return null;
  const names = [data.selection.workspace?.name, data.selection.stage?.name].filter(Boolean);
  const clearHref = target({ cellWorkspace: "", cellStage: "" });
  return (
    <div className="learning-pattern-selection" role="status"><div><span>Heatmap selection</span>
      <strong>{names.join(" · ") || "No longer in this selection"}</strong><span>{num(data.total)} {data.total === 1 ? "entry" : "entries"}</span></div>
      <a className="ghost" href={clearHref} onClick={event => {
        if (modified(event)) return;
        event.preventDefault();
        onNavigate(clearHref, "learning-heatmap");
      }}>Clear selection ×</a></div>
  );
}
