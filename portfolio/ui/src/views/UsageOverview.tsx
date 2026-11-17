// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/usage-overview.js, which returned the portfolio
// token panel as an HTML string for portfolio-views.js to concatenate into the
// page. That module's esc() helper is gone rather than reimplemented: every
// value below is a JSX text child or an attribute value, so React builds text
// nodes and a workspace name, repository name or recorded directory can no
// longer carry markup into the document.
//
// Class names, ids, ARIA attributes and element order are preserved
// byte-for-byte because portfolio/web/usage-overview.css is the contract with
// this markup (.token-summary-cards, .token-phase-bars, .token-heat-cell,
// .heat-0 … .heat-4). The heatmap table is hand-rolled rather than built from
// chrome/Primitives' <Table>: that primitive emits a bare <div class="table-wrap">
// around a class-less <table>, and this markup needs `table-wrap
// token-heatmap-wrap` with role/aria-label/tabindex plus a `token-heatmap`
// table whose body rows open with <th scope="row">. Identical classes outrank
// reuse, so none of the summary tiles use <Stat> either — they are
// .token-summary-cards articles, not .stat blocks.
//
// Three data-* hooks are kept because they are queried from outside the bundle,
// by portfolio/scripts/verify-token-overview-browser.mjs (and scripts/capture-readme.mjs
// for the first): data-overview-token, data-token-overview-metric and
// data-token-workspace. data-token-custom-dates is dropped — it existed only as
// the document-level click delegation hook that is now a real onClick.
//
// Old export → new export:
//   tokenOverviewState(query, changes) → unchanged pure helper
//   renderTokenOverview(data, query)   → <TokenOverview data={…} params={…} … />
//   createTokenOverview({ modal, closeModal, getParams, update }).{bind,handleClick}
//     → the same component's props: modal → onOpenModal, closeModal →
//       onCloseModal, getParams → params, update → onUpdate. bind() and
//       handleClick() disappear with the delegation they existed for: the
//       metric buttons and "Edit dates" carry onClick and the time-range
//       <select> carries its own onChange.
//
// tokenShort, tokenExact and overviewTokenUsage are imported from the converted
// UsageView rather than duplicated, exactly as the vanilla module imported them
// from usage-view.js. This file needs no words() variant: every label it shows
// is a literal in `metrics`, `periods` or `phases`, so none of format.ts's three
// variants applies.
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { ModalRequest } from "../chrome/Modal";
import {
  overviewTokenUsage, tokenExact, tokenShort,
  type TokenMetricKey, type TokenUsage, type TokenUsageWindow, type UsageRow,
} from "./UsageView";
import { intentWorkspace, workspaceLabel, type WorkspaceRef, type WorkspaceScoped } from "./WorkspacesView";

const metrics: Record<TokenMetricKey, string> = {
  input: "Input", output: "Output", cacheRead: "Cache read", cacheWrite: "Cache write",
};
const metricKeys = Object.keys(metrics) as TokenMetricKey[];
/** One glyph per summary card, in the order the cards are rendered. */
const symbols = ["↘", "↗", "↻", "＋"];

export type TokenPeriod = "all" | "7d" | "30d" | "90d" | "custom";
const periods: Record<TokenPeriod, string> = {
  all: "All time", "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days", custom: "Custom dates…",
};
const periodKeys = Object.keys(periods) as TokenPeriod[];

/** Heatmap columns: the five recorded phases plus the explicit no-allocation column. */
const phases: readonly (readonly [string, string])[] = [
  ["initialization", "Initialization"], ["ideation", "Ideation"], ["inception", "Inception"],
  ["construction", "Construction"], ["operation", "Operation"], ["unattributed", "Unattributed"],
];

/** A recorded counter is never inferred: absent stays absent, it is not zero. */
const valid = (value: number | null | undefined): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const isPeriod = (value: string | null): value is TokenPeriod =>
  value !== null && Object.hasOwn(periods, value);
const isMetric = (value: string | null): value is TokenMetricKey =>
  value !== null && Object.hasOwn(metrics, value);
/** A real calendar day, by the same rule as tokenWindow() in src/usage.ts. */
const isDay = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(value + "T00:00:00.000Z");
  // Guard before toISOString(), which throws on an invalid date.
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
};

/**
 * The date-window view of an intent's usage. UsageView's TokenUsageWindow
 * declares the counters the intent panel reads; the same payload also carries
 * the per-phase rows and the comparison bookkeeping this overview reads.
 */
export interface OverviewWindowUsage extends TokenUsageWindow {
  phases?: UsageRow[];
  updates?: number;
  comparisonUnavailable?: string[];
}

export interface OverviewUsage extends TokenUsage {
  window?: OverviewWindowUsage | null;
}

/** One portfolio row: its recorded usage and the workspace the audit reported. */
export interface TokenOverviewIntent extends WorkspaceScoped {
  repositoryId: string;
  repositoryName: string;
  usage?: OverviewUsage | null;
}

/**
 * The workspace a heatmap row describes. `directory` and `repositoryId` are
 * optional because WorkspaceRef — the shared type the converted workspaces view
 * exports — does not declare them, while the committed workspace context an
 * intent carries always does.
 */
export interface HeatmapWorkspace extends WorkspaceRef {
  directory?: string;
  repositoryId?: string;
}

/** One row of the workspace inventory the overview payload carries. */
export interface TokenOverviewWorkspace extends HeatmapWorkspace {
  directory: string;
  repositoryId: string;
}

export interface TokenOverviewScope {
  workspaceIds?: string[] | null;
  repositoryIds?: string[] | null;
  repository?: string | null;
  workspace?: string | null;
}

export interface TokenOverviewWindow {
  period: TokenPeriod;
  from: string | null;
  label: string;
}

/** The slice of the portfolio payload this panel reads. */
export interface TokenOverviewData {
  intents: TokenOverviewIntent[];
  workspaces?: TokenOverviewWorkspace[] | null;
  scope?: TokenOverviewScope | null;
  tokenWindow?: TokenOverviewWindow | null;
  filtered?: boolean;
}

/** The four token params this panel owns, resolved from the current hash. */
export interface TokenOverviewState {
  tokenPeriod: TokenPeriod;
  tokenFrom: string;
  tokenTo: string;
  tokenMetric: TokenMetricKey;
}

/** Overrides applied over the hash, as the controls and the date form produce them. */
export interface TokenOverviewChanges {
  tokenPeriod?: string;
  tokenFrom?: string;
  tokenTo?: string;
  tokenMetric?: string;
}

export function tokenOverviewState(query: URLSearchParams, changes: TokenOverviewChanges = {}): TokenOverviewState {
  const value = (key: keyof TokenOverviewChanges): string | null => changes[key] ?? query.get(key);
  const period = value("tokenPeriod");
  let tokenPeriod: TokenPeriod = isPeriod(period) ? period : "all";
  const tokenFrom = tokenPeriod === "custom" ? String(value("tokenFrom") || "").slice(0, 10) : "";
  const tokenTo = tokenPeriod === "custom" ? String(value("tokenTo") || "").slice(0, 10) : "";
  // A custom range needs two real dates in order, which is exactly what the
  // server's tokenWindow() accepts. A truncated or hand-edited link used to be
  // forwarded as-is, the server answered invalid_token_date, and the whole
  // portfolio view errored. Fall back to all time instead.
  if (tokenPeriod === "custom" && !(isDay(tokenFrom) && isDay(tokenTo) && tokenFrom <= tokenTo)) tokenPeriod = "all";
  const tokenMetric = value("tokenMetric");
  return {
    tokenPeriod,
    tokenFrom: tokenPeriod === "custom" ? tokenFrom : "",
    tokenTo: tokenPeriod === "custom" ? tokenTo : "",
    tokenMetric: isMetric(tokenMetric) ? tokenMetric : "input",
  };
}

/** The window counts when a range is selected, otherwise the cumulative totals. */
const selectedUsage = (intent: TokenOverviewIntent): OverviewUsage | OverviewWindowUsage | null | undefined =>
  intent.usage?.window ?? intent.usage;

interface HeatmapRow {
  id: string;
  workspace: HeatmapWorkspace | null;
  intents: TokenOverviewIntent[];
}

/**
 * Every workspace in scope, with its intents folded in across native spaces.
 * An intent whose audit reported no workspace keeps its usage in an explicit
 * "unassigned" row rather than disappearing from the matrix.
 */
function workspaceRows(data: TokenOverviewData): HeatmapRow[] {
  const byId = new Map<string, { workspace: HeatmapWorkspace | null; intents: TokenOverviewIntent[] }>();
  for (const workspace of data.workspaces || []) {
    if (data.scope?.workspaceIds && !data.scope.workspaceIds.includes(workspace.id)) continue;
    if (data.scope?.repositoryIds && !data.scope.repositoryIds.includes(workspace.repositoryId)) continue;
    if (data.scope?.repository && data.scope.repository !== workspace.repositoryId) continue;
    if (data.scope?.workspace && data.scope.workspace !== workspace.id) continue;
    byId.set(workspace.id, { workspace, intents: [] });
  }
  for (const intent of data.intents) {
    const workspace = intentWorkspace(intent), key = workspace?.id || "unassigned";
    if (!byId.has(key)) byId.set(key, { workspace: workspace ? {
      ...workspace, repositoryId: intent.repositoryId, repositoryName: intent.repositoryName,
    } : null, intents: [] });
    byId.get(key)!.intents.push(intent);
  }
  return [...byId].map(([id, row]) => ({ id, ...row }))
    .filter(row => !data.filtered || row.intents.length)
    .sort((a, b) => a.workspace && b.workspace
      ? workspaceLabel(a.workspace).localeCompare(workspaceLabel(b.workspace))
      : a.workspace ? -1 : b.workspace ? 1 : 0);
}

interface HeatmapCell { key: string; value: number | null; intents: number }
interface PhaseTotal { key: string; name: string; value: number | null }

/** The leading phase, which needs a real recorded count above zero to exist. */
const leads = (phase: PhaseTotal): phase is PhaseTotal & { value: number } =>
  phase.key !== "unattributed" && valid(phase.value) && phase.value > 0;

function PhaseHeatmap({ data, params, metric, onSelectMetric }: {
  data: TokenOverviewData;
  params: URLSearchParams;
  metric: TokenMetricKey;
  /**
   * Asks the caller to record the new metric. The second argument restores
   * focus to the button that was pressed, which the old
   * update(changes, '[data-token-overview-metric="…"]') did by re-querying the
   * document after it had replaced this markup wholesale.
   */
  onSelectMetric: (key: TokenMetricKey, focus: () => void) => void;
}) {
  const buttons = useRef(new Map<TokenMetricKey, HTMLButtonElement | null>());

  const rows = workspaceRows(data).map(row => ({ ...row, cells: phases.map(([key]): HeatmapCell => {
    const values = row.intents
      .map(intent => selectedUsage(intent)?.phases?.find(phase => phase.key === key)?.counts[metric])
      .filter(valid);
    const total = values.reduce((sum, value) => sum + value, 0);
    return { key, value: values.length && Number.isSafeInteger(total) ? total : null, intents: values.length };
  }) }));
  const totals = phases.map(([key, name]): PhaseTotal => {
    const values = rows.map(row => row.cells.find(cell => cell.key === key)?.value).filter(valid);
    const sum = values.reduce((a, b) => a + b, 0);
    return { key, name, value: values.length && Number.isSafeInteger(sum) ? sum : null };
  });
  const max = Math.max(1, ...rows.flatMap(row => row.cells.map(cell => cell.value ?? 0)));
  const phaseMax = Math.max(1, ...totals.map(phase => phase.value ?? 0));
  const top = totals.filter(leads).sort((a, b) => b.value - a.value)[0];
  // A selected range reports newly recorded usage; "all time" is cumulative.
  const newlyReported = data.tokenWindow?.period !== "all" && Boolean(data.tokenWindow?.from);
  const scope = tokenOverviewState(params);

  return (
    <section id="token-phase-heatmap" className="token-phase-panel" aria-labelledby="token-phase-title">
      <div className="token-heatmap-heading"><div><h3 id="token-phase-title">Tokens by workspace and phase</h3><p>{`${newlyReported ? "Newly reported usage" : "Cumulative recorded usage"} · ${data.tokenWindow?.label || "All time"}${newlyReported ? " · UTC" : ""}`}</p></div>
        <div className="token-metric-switch" role="group" aria-label="Heatmap token metric">{metricKeys.map(key => (
          <button
            key={key}
            type="button"
            data-token-overview-metric={key}
            aria-pressed={metric === key}
            className={metric === key ? "selected" : ""}
            ref={element => { buttons.current.set(key, element); }}
            onClick={() => onSelectMetric(key, () => buttons.current.get(key)?.focus({ preventScroll: true }))}
          >{metrics[key]}</button>
        ))}</div></div>
      <div className="token-phase-summary"><p>{top
        ? <><strong>{top.name}</strong> has the most recorded {metrics[metric].toLowerCase()} tokens</>
        : "No phase allocation recorded in this selection"}</p><span className="token-heat-legend">Less<span className="heat-1"></span><span className="heat-2"></span><span className="heat-3"></span><span className="heat-4"></span>More</span></div>
      <div className="token-phase-bars">{totals.map(phase => (
        <div key={phase.key}><span>{phase.name}</span><strong title={tokenExact(phase.value)}>{tokenShort(phase.value)}</strong><svg viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true"><rect className="token-bar-track" width="100" height="4" rx="2" /><rect className="token-bar-fill" width={(phase.value ?? 0) / phaseMax * 100} height="4" rx="2" /></svg></div>
      ))}</div>
      <div className="table-wrap token-heatmap-wrap" role="region" aria-label="Tokens by workspace and phase" tabIndex={0}><table className="token-heatmap"><thead><tr><th scope="col">Workspace</th>{phases.map(([key, name]) => <th scope="col" key={key}>{name}</th>)}</tr></thead><tbody>
        {rows.length ? rows.map(row => (
          <tr data-token-workspace={row.id} key={row.id}><th scope="row">{row.workspace
            ? <><a href={`#${new URLSearchParams({ view: "workspace", id: row.workspace.id, ...scope })}`} title={workspaceLabel(row.workspace)}>◈ {row.workspace.name} ↗</a><small>{row.workspace.repositoryName || ""} · {row.workspace.directory === "." ? "Repository root" : row.workspace.directory}</small></>
            : <strong>Workspace not recorded</strong>}
            <small>{row.intents.length} {row.intents.length === 1 ? "intent" : "intents"}{!row.intents.length ? " with a readable audit" : ""}</small></th>
            {row.cells.map(cell => (
              <td key={cell.key}><span
                className={`token-heat-cell ${cell.value == null ? "heat-missing" : cell.value === 0 ? "heat-0" : "heat-" + Math.max(1, Math.ceil(cell.value / max * 4))}`}
                title={cell.value == null ? "No recorded allocation" : `${tokenExact(cell.value)} tokens · ${cell.intents} contributing ${cell.intents === 1 ? "intent" : "intents"}`}
              >{tokenShort(cell.value)}</span></td>
            ))}</tr>
        )) : <tr><td colSpan={7} className="token-empty-option">No workspaces in this selection.</td></tr>}
      </tbody></table></div>
      <div className="token-panel-footer"><span>Each row totals a workspace’s intents across its native spaces.</span><span>— Not recorded · Unattributed = no phase allocation</span></div>
    </section>
  );
}

/**
 * The custom-range dialog body. The validation message used to be written into
 * #token-date-error with textContent after the form had been parsed from a
 * string; it is component state now and the element keeps its id, class and
 * role so the same assistive announcement happens.
 */
function TokenDateForm({ from, to, onApply }: {
  from: string;
  to: string;
  onApply: (values: { tokenFrom: string; tokenTo: string }) => void;
}) {
  const [error, setError] = useState("");
  return (
    <form id="token-date-form" onSubmit={(event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      const tokenFrom = String(values.get("tokenFrom") ?? ""), tokenTo = String(values.get("tokenTo") ?? "");
      if (tokenFrom > tokenTo) { setError("Choose a start date on or before the end date."); return; }
      onApply({ tokenFrom, tokenTo });
    }}><div className="form-grid"><div className="field"><label htmlFor="token-from">From</label><input id="token-from" name="tokenFrom" type="date" required defaultValue={from} /></div>
      <div className="field"><label htmlFor="token-to">Through</label><input id="token-to" name="tokenTo" type="date" required defaultValue={to} /></div></div>
      <p className="help section-space">Shows newly reported token counts. Earlier records establish the starting total.</p><p className="form-error" id="token-date-error" role="alert">{error}</p></form>
  );
}

export interface TokenOverviewProps {
  data: TokenOverviewData;
  /** The current hash params, as getParams() returned them on demand before. */
  params: URLSearchParams;
  /** Declarative replacement for modal(title, description, bodyHtml, footerHtml). */
  onOpenModal: (request: ModalRequest) => void;
  /** Closes the date dialog; the old footer markup used data-action="close". */
  onCloseModal: () => void;
  /**
   * Records the new token params. Replaces update(changes, focusSelector): the
   * caller pushes the params and re-renders, and the focus half of that
   * contract stays here, held in a ref instead of queried from the document.
   */
  onUpdate: (changes: TokenOverviewChanges) => void | Promise<void>;
}

/** The portfolio token panel: the summary counters and the workspace heatmap. */
export function TokenOverview({ data, params, onOpenModal, onCloseModal, onUpdate }: TokenOverviewProps) {
  const range = useRef<HTMLSelectElement>(null);
  // update(changes, selector) pushed the new params, awaited the string
  // re-render and then focused `selector` in the freshly parsed DOM. These
  // elements survive a React re-render, so the control to return focus to is a
  // closure over a ref instead of a document query. It is held in state rather
  // than a ref so the restore is scheduled by this component's own commit and
  // does not depend on the caller re-rendering, and it is applied after that
  // commit has painted. The deferral matters: focus cannot leave an open modal
  // <dialog>, and chrome/Modal closes it in its own effect, which runs after
  // this one.
  const [pendingFocus, setPendingFocus] = useState<(() => void) | null>(null);
  useEffect(() => {
    if (!pendingFocus) return;
    const frame = requestAnimationFrame(() => { setPendingFocus(null); pendingFocus(); });
    return () => cancelAnimationFrame(frame);
  }, [pendingFocus]);

  const applyChanges = (changes: TokenOverviewChanges, focus: () => void) => {
    // Wrapped in an updater so React stores the callback instead of calling it.
    setPendingFocus(() => focus);
    void onUpdate(changes);
  };
  const focusRange = () => range.current?.focus({ preventScroll: true });

  const state = tokenOverviewState(params), usage = overviewTokenUsage(data.intents);
  const ranged = state.tokenPeriod !== "all";
  const missingComparison = data.intents.filter(intent => {
    const window = intent.usage?.window;
    return window?.updates && window.comparisonUnavailable?.length;
  }).length;

  const customDates = () => {
    const current = tokenOverviewState(params);
    const today = new Date().toISOString().slice(0, 10);
    const from = current.tokenFrom || new Date(Date.parse(today) - 29 * 86400000).toISOString().slice(0, 10);
    onOpenModal({
      title: "Choose token dates",
      description: "Select audit record dates in UTC. Both dates are included.",
      body: <TokenDateForm from={from} to={current.tokenTo || today} onApply={values => {
        onCloseModal();
        applyChanges({ tokenPeriod: "custom", ...values }, focusRange);
      }} />,
      footer: <>
        <button type="button" className="secondary" onClick={onCloseModal}>Cancel</button>
        <button className="primary" form="token-date-form">Apply range</button>
      </>,
    });
  };

  return (
    <section className="token-overview" aria-labelledby="overview-token-title">
      <div className="token-summary-panel">
        <div className="token-overview-heading"><div><h2 id="overview-token-title">Tokens</h2><p>{ranged ? `Newly reported · ${data.tokenWindow?.label || ""} · UTC` : "Cumulative totals from committed AIDLC audits"}</p></div>
          <div className="token-overview-actions"><div className="token-range-control"><label htmlFor="token-time-range">Time range</label><select
            id="token-time-range"
            aria-label="Token time range"
            ref={range}
            // Selecting "Custom dates…" opens the dialog without recording a
            // period, and the old handler put the <select> back to the recorded
            // one by hand. The value is controlled by `params` here, so React
            // restores it for us when the params do not change.
            value={state.tokenPeriod}
            onChange={event => {
              const next = event.currentTarget.value;
              if (next === "custom") customDates();
              else applyChanges({ tokenPeriod: next }, focusRange);
            }}
          >{periodKeys.map(key => <option value={key} key={key}>{periods[key]}</option>)}</select>
            {state.tokenPeriod === "custom" ? <button type="button" className="delivery-text-button" onClick={customDates}>Edit dates</button> : null}</div></div></div>
        <div className="token-summary-cards">{metricKeys.map((key, index) => (
          <article data-overview-token={key} className={index < 2 ? "token-primary-counter" : ""} key={key}>
            <div className="token-counter-label"><span>{metrics[key]} tokens</span><span className="token-counter-symbol" aria-hidden="true">{symbols[index]}</span></div>
            <strong title={tokenExact(usage.counts[key])}>{tokenShort(usage.counts[key])}</strong>
            <small>{usage.counts[key] == null ? ranged ? "No comparable usage recorded" : "Not recorded" : `${tokenExact(usage.counts[key])} tokens`}</small>
            <p>{usage.coverage[key]} of {usage.intents} intents report {metrics[key].toLowerCase()} tokens{ranged ? " in this range" : ""}</p></article>
        ))}</div>
        <div className="token-panel-footer"><span>{ranged ? "Time ranges show increases reported at audit checkpoints. A checkpoint can include earlier work." : "Input, output, and cache counts are shown separately as recorded."}</span><span>{ranged ? "Audit record dates · UTC" : "Open an intent for its breakdown and evidence"}</span></div>
        {missingComparison ? <p className="token-comparison-note">Some token changes are unavailable for {missingComparison} {missingComparison === 1 ? "intent" : "intents"} because comparable totals were not recorded.</p> : null}
      </div>
      <PhaseHeatmap
        data={data}
        params={params}
        metric={state.tokenMetric}
        onSelectMetric={(key, focus) => applyChanges({ tokenMetric: key }, focus)}
      />
    </section>
  );
}
