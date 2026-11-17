// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/usage-view.js, which built markup as strings for the
// intent view to parse into the document. The manual escaping helper that file
// needed is gone: every value below is a JSX text child or an attribute value,
// so React creates text nodes and no value is ever parsed as markup. Class
// names, ids, ARIA attributes and element order are preserved byte-for-byte
// because portfolio/web/usage-view.css is the contract with this markup
// (e.g. `.usage-panel .card-head`, `.usage-table`).
//
// Old export → new export:
//   tokenShort / tokenExact / overviewTokenUsage → unchanged pure helpers
//   compactTokenUsage(usage)   → <CompactTokenUsage usage={…} />
//   renderTokenMetric(intent)  → <TokenMetric intent={…} onJump={…} />
//   renderTokenUsage(intent)   → <UsageView intent={…} onOpenModal={…} …/>
//   createTokenUsageView({ modal, getIntent }).handleClick → real onClick props
//     (data-usage-jump → onJump, data-usage-group → setGroup, data-usage-sources
//      → onOpenModal with a ReactNode body, data-delivery-file → onOpenFile)
import { useCallback, useState } from "react";
import type { ModalRequest } from "../chrome/Modal";
import { date, shortSha } from "../format";

export type TokenMetricKey = "input" | "output" | "cacheRead" | "cacheWrite";
export type TokenCounts = Record<TokenMetricKey, number | null>;

/** One breakdown row (a phase, stage, model or agent) as the audit recorded it. */
export interface UsageRow {
  key: string;
  counts: TokenCounts;
  evidence: string[];
  approximate: boolean;
}

/** The date-window view of the same counts, which the overview prefers. */
export interface TokenUsageWindow {
  recorded: boolean;
  counts: TokenCounts;
}

export interface TokenUsage {
  recorded: boolean;
  basis: "not_recorded" | "workflow_rollup" | "stage_rollups";
  counts: TokenCounts;
  at: string | null;
  evidence: string[];
  phases: UsageRow[];
  stages: UsageRow[];
  models: UsageRow[];
  agents: UsageRow[];
  modelsPartial: boolean;
  agentsPartial: boolean;
  window?: TokenUsageWindow | null;
}

/** An audit event from the intent detail payload, with its committed location. */
export interface UsageEvidenceEvent {
  id: string;
  type: string;
  at: string | null;
  stage: string | null;
  unit: string | null;
  fields: Record<string, string>;
  ref: { line: number };
  path: string;
  commit: string;
  url?: string | null;
}

/** A committed audit file the receipt can link through to. */
export interface UsageFile {
  id: string;
  path: string;
}

/** Anything carrying recorded usage — a portfolio row or a full intent. */
export interface UsageIntent {
  usage?: TokenUsage | null;
}

export interface UsageIntentDetail extends UsageIntent {
  evidence: UsageEvidenceEvent[];
  deliveryDetail?: { files: UsageFile[] } | null;
}

export type UsageGroupKey = "phases" | "stages" | "models" | "agents";

const groups: Record<UsageGroupKey, string> = {
  phases: "By phase", stages: "By stage", models: "By model", agents: "By agent",
};
const dimensions: Record<UsageGroupKey, string> = {
  phases: "Phase", stages: "Stage", models: "Model", agents: "Agent",
};
/** metric key, column label, audit field name. */
const fields: readonly (readonly [TokenMetricKey, string, string])[] = [
  ["input", "Input", "Tokens In"],
  ["output", "Output", "Tokens Out"],
  ["cacheRead", "Cache read", "Cache Read"],
  ["cacheWrite", "Cache write", "Cache Write"],
];
const rawBreakdowns = ["Tokens By Model", "Tokens By Agent"] as const;

/**
 * Title-cases a slug while preserving capitals already in the value. This is
 * deliberately not format.ts's words(), which lower-cases first and would turn
 * the recorded `STAGE_COMPLETED` into "Stage Completed" rather than the
 * "STAGE COMPLETED" this view has always shown.
 */
const words = (value: string): string =>
  value.replace(/[-_]+/g, " ").replace(/(^|\s)\S/g, s => s.toUpperCase());

/** Exact count, or "Not recorded" — a missing counter is never zero. */
export const tokenExact = (value: number | null | undefined): string =>
  value == null ? "Not recorded" : Number(value).toLocaleString();

/** Compact count for headline figures. */
export const tokenShort = (value: number | null | undefined): string =>
  value == null ? "—"
    : value >= 1e6 ? `${Number((value / 1e6).toFixed(1))}M`
      : value >= 1e3 ? `${Number((value / 1e3).toFixed(1))}k`
        : String(value);

/** Portfolio-wide totals with the per-counter coverage that must accompany them. */
export function overviewTokenUsage(intents: UsageIntent[]): {
  counts: TokenCounts; coverage: Record<TokenMetricKey, number>; intents: number;
} {
  const coverage = {} as Record<TokenMetricKey, number>;
  const counts = {} as TokenCounts;
  for (const [key] of fields) {
    const values = intents
      .map(intent => (intent.usage?.window ?? intent.usage)?.counts[key])
      .filter((value): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0);
    const total = values.reduce((a, b) => a + b, 0);
    coverage[key] = values.length;
    counts[key] = values.length && Number.isSafeInteger(total) ? total : null;
  }
  return { counts, coverage, intents: intents.length };
}

/** Scrolls the token panel into view and focuses it, as data-usage-jump did. */
export function focusTokenUsage(): void {
  const panel = document.getElementById("token-usage");
  panel?.scrollIntoView({ behavior: "smooth", block: "start" });
  panel?.focus({ preventScroll: true });
}

/** Inline totals for a delivery row. */
export function CompactTokenUsage({ usage }: { usage?: TokenUsage | null }) {
  if (!usage?.recorded) return null;
  return (
    <span className="delivery-compact-tokens" title="Usage recorded in the committed audit">{tokenShort(usage.counts.input)} in · {tokenShort(usage.counts.output)} out tokens</span>
  );
}

/** The delivery summary tile that jumps to the token panel. */
export function TokenMetric({ intent, onJump = focusTokenUsage }: {
  intent: UsageIntent; onJump?: () => void;
}) {
  const usage = intent.usage;
  return (
    <article className="delivery-metric token-summary">
      <span>Tokens recorded</span>
      <button type="button" onClick={onJump} aria-label="View token usage"><strong>{usage?.recorded ? tokenShort(usage.counts.input) : "—"} <span>{usage?.recorded ? "in" : ""}</span></strong></button>
      <p>
        {usage?.recorded
          ? <>{tokenShort(usage.counts.output)} out · <button type="button" onClick={onJump}>View breakdown →</button></>
          : <>Not recorded · <button type="button" onClick={onJump}>Details →</button></>}
      </p>
    </article>
  );
}

function SourcesButton({ ids, label = "View evidence", onOpenSources }: {
  ids?: string[]; label?: string; onOpenSources: (ids: string[]) => void;
}) {
  const list = ids ?? [];
  if (!list.length) return null;
  return (
    <button type="button" className="delivery-text-button" onClick={() => onOpenSources(list)}>{label} ↗</button>
  );
}

function Cell({ value, approximate = false }: { value: number | null; approximate?: boolean }) {
  return (
    <span className={value == null ? "usage-missing" : ""} title={(approximate && value != null ? "Approximately " : "") + tokenExact(value)}>{approximate && value != null ? "≈ " : ""}{tokenShort(value)}</span>
  );
}

function UsageHead({ usage, onOpenSources }: {
  usage?: TokenUsage | null; onOpenSources: (ids: string[]) => void;
}) {
  return (
    <div className="card-head">
      <div>
        <h2 id="token-usage-title">Tokens</h2>
        <p>{usage?.recorded
          ? `${usage.basis === "workflow_rollup" ? "Workflow total" : "Recorded stages"} · last recorded ${date(usage.at)}`
          : "Usage in the committed audit"}</p>
      </div>
      <SourcesButton ids={usage?.evidence} label="Read audit evidence" onOpenSources={onOpenSources} />
    </div>
  );
}

function BreakdownTable({ rows, group, total, onOpenSources }: {
  rows: UsageRow[]; group: UsageGroupKey; total: number; onOpenSources: (ids: string[]) => void;
}) {
  const dimension = dimensions[group];
  if (!rows.length) {
    return <p className="usage-no-breakdown">This audit does not include a breakdown by {dimension.toLowerCase()}.</p>;
  }
  return (
    <div className="table-wrap usage-table-wrap" role="region" aria-label="Token breakdown" tabIndex={0}>
      <table className="usage-table">
        <thead>
          <tr>
            <th scope="col">{dimension}</th>
            {fields.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}
            <th scope="col">Input share</th>
            <th scope="col">Source</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(row => {
            const share = row.counts.input == null || !total ? null : (row.counts.input / total) * 100;
            const name = row.key === "unattributed" ? `${dimension} not recorded`
              : group === "phases" || group === "stages" ? words(row.key) : row.key;
            return (
              <tr key={row.key}>
                <th scope="row">{name}</th>
                {fields.map(([key]) => <td key={key}><Cell value={row.counts[key]} approximate={row.approximate} /></td>)}
                <td>
                  <div className="usage-share">
                    {share == null ? <span className="usage-missing">—</span> : (
                      <>
                        <svg viewBox="0 0 100 6" role="img" aria-label={`${Math.round(share)}% of input in this breakdown`}>
                          <rect className="usage-share-track" width="100" height="6" rx="2" />
                          <rect className="usage-share-fill" width={share} height="6" rx="2" />
                        </svg>
                        <span>{Math.round(share)}%</span>
                      </>
                    )}
                  </div>
                </td>
                <td>
                  <SourcesButton
                    ids={row.evidence}
                    label={`${row.evidence.length} ${row.evidence.length === 1 ? "record" : "records"}`}
                    onOpenSources={onOpenSources}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One evidence receipt in the modal body — a ReactNode now, not an HTML string. */
function UsageReceipt({ event, file, onOpenFile }: {
  event: UsageEvidenceEvent;
  file?: UsageFile;
  onOpenFile?: (fileId: string, line: number) => void;
}) {
  const fileId = file?.id;
  return (
    <article className="usage-receipt">
      <h3>{words(event.type)}{event.stage ? ` · ${words(event.stage)}` : ""}</h3>
      <p>{date(event.at)}{event.unit ? ` · event unit: ${event.unit}` : ""}</p>
      <dl className="usage-receipt-counts">
        {fields.map(([, label, field]) => (
          <div key={field}><dt>{label}</dt><dd>{event.fields[field] ?? "Not recorded"}</dd></div>
        ))}
      </dl>
      {rawBreakdowns.filter(key => event.fields[key]).map(key => (
        <p className="usage-raw-breakdown" key={key}><strong>{key}</strong><code>{event.fields[key]}</code></p>
      ))}
      <div className="usage-source-ref">
        <code>{event.path}:{event.ref.line}</code>
        <span>Commit {shortSha(event.commit)}</span>
        {fileId
          ? <button type="button" className="delivery-text-button" onClick={() => onOpenFile?.(fileId, event.ref.line)}>Read audit file ↗</button>
          : null}
        {event.url
          ? <a target="_blank" rel="noopener noreferrer" href={event.url}>Open in repository ↗</a>
          : null}
      </div>
    </article>
  );
}

export interface UsageViewProps {
  intent: UsageIntentDetail;
  /** Declarative replacement for the old modal(title, description, bodyHtml, footerHtml). */
  onOpenModal: (request: ModalRequest) => void;
  /** Closes the dialog the footer button offers; the old markup used data-action="close". */
  onCloseModal: () => void;
  /** Opens a committed audit file, as data-delivery-file / data-delivery-line did. */
  onOpenFile?: (fileId: string, line: number) => void;
}

/** The intent's token usage panel, ported from renderTokenUsage(intent). */
export function UsageView({ intent, onOpenModal, onCloseModal, onOpenFile }: UsageViewProps) {
  // The selected breakdown was module-level mutable state that re-rendered the
  // panel through outerHTML; it is component state now and React re-renders.
  const [group, setGroup] = useState<UsageGroupKey>("phases");

  const openSources = useCallback((ids: string[]) => {
    const wanted = new Set(ids);
    const events = intent.evidence.filter(event => wanted.has(event.id));
    onOpenModal({
      title: "Token usage evidence",
      description: "The counts below are the values recorded in the committed audit.",
      body: events.length
        ? events.map(event => (
          <UsageReceipt
            key={event.id}
            event={event}
            file={intent.deliveryDetail?.files.find(file => file.path === event.path)}
            onOpenFile={onOpenFile}
          />
        ))
        : <p className="help">The source record is unavailable. Refresh the intent to reload its evidence.</p>,
      footer: <button type="button" className="secondary" onClick={onCloseModal}>Close</button>,
    });
  }, [intent, onOpenModal, onCloseModal, onOpenFile]);

  const usage = intent.usage;
  if (!usage?.recorded) {
    return (
      <section className="card usage-panel" id="token-usage" aria-labelledby="token-usage-title" tabIndex={-1}>
        <UsageHead usage={usage} onOpenSources={openSources} />
        <div className="usage-empty">
          <strong>Not recorded</strong>
          <p>This audit has no usable token totals. Counts will appear when the workflow records usage and the audit is committed.</p>
          <p>Session duration and code changes do not establish token usage.</p>
        </div>
      </section>
    );
  }

  const rows = usage[group] || [];
  const total = rows.reduce((sum, row) => sum + (row.counts.input ?? 0), 0);
  const partial = group === "models" ? usage.modelsPartial : group === "agents" ? usage.agentsPartial : false;

  return (
    <section className="card usage-panel" id="token-usage" aria-labelledby="token-usage-title" tabIndex={-1}>
      <UsageHead usage={usage} onOpenSources={openSources} />
      <div className="usage-metrics">
        {fields.map(([key, label]) => (
          <article data-token-metric={key} key={key}>
            <span>{label}</span>
            <strong>{tokenShort(usage.counts[key])}</strong>
            <small>{usage.counts[key] == null ? "Not recorded" : `${tokenExact(usage.counts[key])} tokens`}</small>
          </article>
        ))}
      </div>
      <div className="usage-controls" role="group" aria-label="Token breakdown view">
        {(Object.keys(groups) as UsageGroupKey[]).map(key => (
          <button
            key={key}
            type="button"
            className={key === group ? "selected" : ""}
            aria-pressed={key === group}
            onClick={() => setGroup(key)}
          >{groups[key]}</button>
        ))}
      </div>
      <BreakdownTable rows={rows} group={group} total={total} onOpenSources={openSources} />
      <div className="usage-notes">
        {usage.basis === "stage_rollups"
          ? <p>Totals cover the latest recorded rollup for each stage. Usage in ongoing or unreported stages may be missing.</p>
          : <p>The workflow total includes stage usage. Any remainder is shown as stage not recorded.</p>}
        {(group === "models" || group === "agents") && rows.length > 0
          ? <p>{partial ? "Only part of this usage has a recorded breakdown. " : ""}Model and agent counts may be rounded in the audit; ≈ marks rounded values.</p>
          : null}
        <p>Counts are cumulative for the intent and can span units and sessions. Cache read and write are shown separately as recorded.</p>
      </div>
    </section>
  );
}
