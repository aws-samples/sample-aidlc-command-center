// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Portfolio home, ported from portfolio/web/portfolio-views.js. That module held
// no innerHTML of its own: it returned HTML strings that repository-app.js
// assigned, so all 99 interpolations in the vanilla portfolio — including every
// intent title, workspace name, repository name, stage slug and initiative name
// below — were parsed as markup by the caller. Here the markup is elements, so
// the escaping is structural rather than remembered.
//
// The source's esc() helper is deliberately gone rather than reimplemented: JSX
// interpolation produces text nodes, and escaping by hand on top of that would
// double-encode (&amp;lt; where the reader should see <). The one place the
// source really did inject markup — icon(), which spliced trusted <path>/<rect>
// literals into an <svg> string — is a map of elements now.
//
// Class names, ids, ARIA attributes, element order and text are preserved
// byte-for-byte because portfolio/web/portfolio-views.css is the contract with
// this markup, and several of its rules are structural rather than by-class:
// `.v-initiative-link > span:nth-child(2)`, `.v-tile-bottom > span:last-child`,
// `.v-completed-tray > div:last-child`, `.v-followup > span:last-child` and
// `.v-followup > svg:last-child`. Empty-string class values (`class=""` where a
// modifier is absent, and the trailing space in `v-intent-tile v-<state> `) are
// kept as the template produced them.
//
// The local words() at line 12 of the source is the case-preserving variant, so
// this file imports wordsKeepingCase from ../format. Plain words() lower-cases
// first and would render a recorded `STAGE_COMPLETED` stage as "Stage
// Completed" instead of "STAGE COMPLETED" — a silent text change no test here
// would catch. day() stays local: format.ts's shortDate() is the same formatter
// without the empty guard, so it answers "Invalid Date" where this view has
// always shown "Not recorded".
//
// Old export → new export:
//   renderPortfolioViews(source, query) → <PortfolioViews source={…} params={…} … />
//   renderWorkspaceCards(w, i, q, g)    → <WorkspaceCards workspaces={…} intents={…} params={…} initiativeGroups={…} />
//     (the shape WorkspacesView.tsx's renderCards prop takes)
//   portfolioState(query, changes)      → unchanged pure function
//   portfolioHref(query, changes)       → unchanged pure function
//
// data-portfolio-layout and data-phase stay: portfolio/scripts/verify-visual-options.mjs
// selects on `.portfolio-workspace[data-portfolio-layout=…]` and
// `.v-lane[data-phase=…]`, and scripts/capture-readme.mjs on the first.
// data-portfolio-view stays because repository-app.js restores focus through
// `[data-portfolio-view="<layout>"]` after a layout switch. data-workspace-card
// stays because it identifies a card rather than an action, as data-delivery-unit
// does in DeliveryView.tsx. Those Playwright scripts run outside `bun test`, so
// dropping one would leave the suite green. data-portfolio-repository and
// data-portfolio-initiative are gone: they existed only as the document-level
// change-delegation hooks that are a real onChange here.
import { type ReactNode } from "react";
import type { ModalRequest } from "../chrome/Modal";
import { num, wordsKeepingCase, date as when } from "../format";
import { href } from "../router";
import { Badge } from "../chrome/Primitives";
import { CompactDelivery, type DeliveryIntent } from "./DeliveryView";
import { overviewTokenUsage } from "./UsageView";
import {
  TokenOverview, tokenOverviewState,
  type OverviewUsage, type TokenOverviewChanges, type TokenOverviewScope,
  type TokenOverviewWindow, type TokenOverviewWorkspace,
} from "./UsageOverview";
import {
  intentWorkspace, WorkspaceFilter, WorkspaceScope,
  type InitiativeGroup, type WorkspaceRef, type WorkspaceScopeData, type WorkspaceScoped, type WorkspaceSummary,
} from "./WorkspacesView";

/** Day only. Local because format.ts's shortDate() has no empty guard. */
const day = (value: string | number | null | undefined): string =>
  value ? new Date(value).toLocaleDateString([], { month: "short", day: "numeric" }) : "Not recorded";

const DAY = 86_400_000;

const phases: readonly (readonly [string, string])[] = [
  ["initialization", "Initialization"], ["ideation", "Ideation"], ["inception", "Inception"],
  ["construction", "Construction"], ["operation", "Operation"],
];

/** Recorded state: id, label, chart colour. */
type StateRow = readonly [string, string, string];
/** The last row, which state() falls back to exactly as states.at(-1) did. */
const UNKNOWN: StateRow = ["unknown", "Needs verification", "#9a5a00"];
const states: readonly StateRow[] = [
  ["in_progress", "In progress", "#1f6fb8"],
  ["awaiting_approval", "Awaiting decision", "#9a5a00"],
  ["blocked", "Blocked", "#b53030"],
  ["revising", "Revising", "#6a4bc4"],
  ["parked", "Paused", "#98a0ad"],
  ["completed", "Completed", "#1d7a4a"],
  ["archived", "Archived", "#98a0ad"],
  UNKNOWN,
];
const state = (id: string | null | undefined): StateRow => states.find(row => row[0] === id) ?? UNKNOWN;

/** The two layouts the switcher offers. Portfolio has never shipped a third. */
const LAYOUTS = ["map", "board"] as const;
export type PortfolioLayout = (typeof LAYOUTS)[number];
const views: Record<PortfolioLayout, { name: string; description: string }> = {
  map: { name: "Portfolio map", description: "Status across workspaces, with each intent’s latest checkpoint." },
  board: { name: "Lifecycle board", description: "Intents grouped by the phase recorded in their audits." },
};
const isLayout = (value: string | undefined): value is PortfolioLayout =>
  value === "map" || value === "board";

// ---------------------------------------------------------------------------
// Payload types
// ---------------------------------------------------------------------------

/** One phase of one intent, as phaseProgress() recorded it. */
export interface PortfolioPhase { id: string; name: string; status: string }

/**
 * One portfolio row from /api/leadership. It extends DeliveryIntent so
 * CompactDelivery can read the recorded counters, and WorkspaceScoped so
 * intentWorkspace() can resolve the workspace the audit reported.
 */
export interface PortfolioIntent extends DeliveryIntent, WorkspaceScoped {
  id: string;
  intentId: string;
  repositoryId: string;
  repositoryName: string;
  workspace: string;
  /** The native space, whose `workspace` is where intentWorkspace() looks second. */
  space?: { name: string; workspace?: WorkspaceRef | null } | null;
  intent: string;
  scope: string | null;
  title: string;
  status: string;
  phase: string | null;
  stage: string | null;
  phases: PortfolioPhase[];
  publication: { at: string; sha: string };
  completedAt: string | null;
  ageDays: number | null;
  stale: boolean;
  retained: boolean;
  sourceUnavailable: boolean;
  pausedSync: boolean;
  needsAttention: boolean;
  attention: Array<{ label: string }>;
  repositoriesInScope?: string[];
  sessionsRecorded: number;
  /** The heatmap reads window.phases, which only the overview usage declares. */
  usage?: OverviewUsage | null;
}

/** A row with its initiative memberships folded in, as withInitiatives() returns it. */
export interface PortfolioRow extends PortfolioIntent {
  initiatives: InitiativeGroup[];
}

export interface PortfolioScope extends TokenOverviewScope {
  repository: string | null;
  space: string | null;
  workspace: string | null;
  repositoryIds: string[];
  workspaceIds: string[];
}

/** The portfolio counters this view reads, plus what it recomputes per selection. */
export interface PortfolioSummary {
  repositories: number;
  reportingRepositories: number;
  sessionsRecorded: number;
  intents: number;
  needsAttention: number;
  tokenUsage: ReturnType<typeof overviewTokenUsage>;
  /** Read by WorkspaceScope, which declares it optional. */
  awaitingAudit?: number;
}

export interface PortfolioRepository {
  id: string;
  name: string;
  status: { state: string };
}

export interface PortfolioGap {
  repositoryName: string;
  message: string;
}

export interface SelectedInitiative {
  id: string;
  name: string;
  summary: { intents: number; missing: number };
}

/** GET /api/leadership as repositories.overview() composes it. */
export interface PortfolioSource extends WorkspaceScopeData {
  asOf: string;
  staleAfterDays: number;
  intents: PortfolioIntent[];
  initiativeGroups: InitiativeGroup[];
  selectedInitiative: SelectedInitiative | null;
  repositories: PortfolioRepository[];
  workspaces: TokenOverviewWorkspace[];
  gaps: PortfolioGap[];
  scope: PortfolioScope | null;
  tokenWindow: TokenOverviewWindow | null;
  summary: PortfolioSummary;
}

/** The per-selection view of the payload the layouts and the token panel read. */
interface PortfolioData extends PortfolioSource {
  allIntents: PortfolioIntent[];
  intents: PortfolioRow[];
  filtered: boolean;
}

/** Overrides applied over the hash, as the filter form and the token panel produce them. */
export interface PortfolioChanges extends TokenOverviewChanges {
  layout?: string;
  repository?: string;
  initiative?: string;
  space?: string;
  workspace?: string;
  q?: string;
  focus?: string;
  days?: string | number;
}

/**
 * The portfolio params resolved from the current hash. A type alias rather than
 * an interface on purpose: only an object-literal type gets the implicit index
 * signature that lets it be spread straight into router.ts's HrefValues, which
 * is exactly what portfolioHref() does with it.
 */
export type PortfolioSelection = {
  layout: PortfolioLayout;
  repository: string;
  initiative: string;
  space: string;
  workspace: string;
  q: string;
  focus: "attention" | "";
  days: "14" | "30";
  tokenPeriod: ReturnType<typeof tokenOverviewState>["tokenPeriod"];
  tokenFrom: string;
  tokenTo: string;
  tokenMetric: ReturnType<typeof tokenOverviewState>["tokenMetric"];
};

// ---------------------------------------------------------------------------
// Pure helpers repository-app.js imports
// ---------------------------------------------------------------------------

/**
 * The portfolio params, clamped. Pure, and deliberately so: it is called from
 * link builders all over the view. The remembered layout in localStorage under
 * "aidlc.portfolio.layout" is NOT read here — it never was. That key, with its
 * try/catch, lives in repository-app.js's preferredLayout(), which consults it
 * once per navigation before canonicalising the hash. Reading it here would
 * make every href depend on local storage and would make a pure function
 * impure, so the key is left exactly where it is.
 */
export function portfolioState(query: URLSearchParams, changes: PortfolioChanges = {}): PortfolioSelection {
  const values = {
    layout: query.get("layout") || query.get("option") || "map",
    repository: query.get("repository"), initiative: query.get("initiative"), space: query.get("space"),
    workspace: query.get("workspace"), q: query.get("q"), focus: query.get("focus"),
    days: query.get("days"),
    ...changes,
  };
  return {
    layout: isLayout(values.layout) ? values.layout : "map",
    repository: String(values.repository || "").slice(0, 200),
    initiative: String(values.initiative || "").slice(0, 100),
    space: String(values.space || "").slice(0, 100),
    workspace: String(values.workspace || "").slice(0, 100),
    q: String(values.q || "").trim().slice(0, 200),
    focus: values.focus === "attention" ? "attention" : "",
    days: String(values.days) === "30" ? "30" : "14",
    ...tokenOverviewState(query, changes),
  };
}

/**
 * The canonical portfolio hash. route() in the source filtered null, undefined
 * and "" exactly as router.ts's href() does, so href() replaces it verbatim and
 * the key order of portfolioState() is what keeps the URLs byte-identical.
 */
export const portfolioHref = (query: URLSearchParams, changes: PortfolioChanges = {}): string =>
  href("portfolio", portfolioState(query, changes));

const intentHref = (intent: PortfolioIntent, query: URLSearchParams): string =>
  href("intent", { id: intent.intentId || intent.id, from: "portfolio", ...portfolioState(query) });

const listFilters = (query: URLSearchParams) => ({
  repository: query.get("repository"), initiative: query.get("initiative"), space: query.get("space"),
  workspace: query.get("workspace"), q: query.get("q"),
  attention: query.get("focus") === "attention" ? "true" : "",
});

const repoName = (repository: { name: string }): string => repository.name.replace(/\s*·\s*demo$/i, "");
const phaseName = (intent: PortfolioIntent): string =>
  phases.find(([id]) => id === intent.phase)?.[1]
  || (intent.status === "completed" ? "Workflow completed" : "Phase not recorded");
const finished = (intent: PortfolioIntent): boolean => ["completed", "archived"].includes(intent.status);
const age = (intent: PortfolioIntent): string =>
  intent.ageDays == null ? "Date unavailable" : intent.ageDays === 0 ? "Today" : `${num(intent.ageDays)}d ago`;

function freshnessNote(intent: PortfolioIntent): string {
  if (intent.retained) return "Previous checkpoint retained";
  if (intent.sourceUnavailable) return "Sync failed · last checkpoint";
  if (intent.pausedSync) return "Repository sync paused";
  if (intent.stale) return `${num(intent.ageDays)} days without an audit update`;
  return `Audit committed ${day(intent.publication.at)}`;
}

/** Was withInitiatives(intents, groups): one pass over the groups, then a lookup per row. */
function withInitiatives<T extends { intentId: string; id?: string }>(
  intents: T[], groups: InitiativeGroup[] = [],
): Array<T & { initiatives: InitiativeGroup[] }> {
  const memberships = new Map<string, InitiativeGroup[]>();
  for (const group of groups) for (const id of group.intentIds) {
    if (!memberships.has(id)) memberships.set(id, []);
    memberships.get(id)!.push(group);
  }
  return intents.map(intent => ({ ...intent, initiatives: memberships.get(intent.intentId || intent.id || "") || [] }));
}

// ---------------------------------------------------------------------------
// Chrome
// ---------------------------------------------------------------------------

/**
 * Was icon(name, size), which concatenated trusted path literals into an <svg>
 * string. The shapes are elements now, so nothing is parsed; the unknown-name
 * fallback to "layers" is kept.
 */
const icons: Record<string, ReactNode> = {
  repository: <><path d="M4 5h6l2 3h8v11H4z" /><path d="M4 9h16" /></>,
  arrow: <path d="M5 12h14m-5-5 5 5-5 5" />,
  clock: <><circle cx="12" cy="12" r="8" /><path d="M12 7v5l3 2" /></>,
  check: <path d="m5 12 4 4L19 6" />,
  layers: <path d="m3 7 9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4" />,
  map: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
  board: <><rect x="3" y="4" width="5" height="16" rx="1" /><rect x="10" y="4" width="5" height="11" rx="1" /><rect x="17" y="4" width="4" height="14" rx="1" /></>,
  timeline: <><path d="M3 6h18M3 12h18M3 18h18" /><circle cx="8" cy="6" r="2" fill="currentColor" stroke="none" /><circle cx="15" cy="12" r="2" fill="currentColor" stroke="none" /><circle cx="11" cy="18" r="2" fill="currentColor" stroke="none" /></>,
};

function Icon({ name, size = 18 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name] ?? icons.layers}</svg>
  );
}

/**
 * Was statusPill(intent). Hand-rolled rather than reusing Badge from
 * ../chrome/Primitives: that primitive renders `tag <color>` and this pill is
 * `v-status v-<state>` with a leading decorative <span> that
 * portfolio-views.css styles. Identical classes outrank reuse.
 */
function StatusPill({ status }: { status: string | null | undefined }) {
  const row = state(status);
  return <span className={`v-status v-${row[0]}`}><span aria-hidden="true" />{row[1]}</span>;
}

/** Was phaseStrip(intent). */
function PhaseStrip({ intent }: { intent: PortfolioIntent }) {
  return (
    <div className="v-phase-strip" aria-label={intent.phases.map(phase => `${phase.name}: ${wordsKeepingCase(phase.status)}`).join("; ")}>
      {intent.phases.map(phase => (
        <span className={`v-phase-${phase.status}`} title={phase.name + ": " + wordsKeepingCase(phase.status)} key={phase.id} />
      ))}
    </div>
  );
}

/** Was statusLegend(rows, counts, query): a link per recorded state, or a plain label. */
function StatusLegend({ rows, counts = false, params = new URLSearchParams() }: {
  rows: PortfolioIntent[]; counts?: boolean; params?: URLSearchParams;
}) {
  return (
    <>
      {states.map(([id, name]) => {
        const count = rows.filter(intent => intent.status === id).length;
        if (!count) return null;
        return counts ? (
          <a className={`v-legend-item v-${id}`} href={href("intents", { ...listFilters(params), status: id })} key={id}>
            <span className="v-dot" /><span>{name}</span><strong>{num(count)}</strong>
          </a>
        ) : (
          <span className={`v-legend-item v-${id}`} key={id}><span className="v-dot" /><span>{name}</span></span>
        );
      })}
    </>
  );
}

/** Was statusRing(rows): one arc per recorded state, offsets accumulated in order. */
function StatusRing({ rows }: { rows: PortfolioIntent[] }) {
  const circumference = 2 * Math.PI * 54;
  let offset = 0;
  const arcs = states.flatMap(([id, , color]) => {
    const count = rows.filter(intent => intent.status === id).length;
    if (!count) return [];
    const length = circumference * count / rows.length;
    const arc = (
      <circle cx="70" cy="70" r="54" fill="none" stroke={color} strokeWidth="13"
        strokeDasharray={`${Math.max(0, length - (count === rows.length ? 0 : 3))} ${circumference}`}
        strokeDashoffset={-offset} transform="rotate(-90 70 70)" key={id} />
    );
    offset += length;
    return [arc];
  });
  const label = rows.length + " intents. " + states.filter(([id]) => rows.some(intent => intent.status === id))
    .map(([id, name]) => `${rows.filter(intent => intent.status === id).length} ${name.toLowerCase()}`).join(", ");
  return (
    <div className="v-ring" role="img" aria-label={label}>
      <svg viewBox="0 0 140 140" aria-hidden="true"><circle cx="70" cy="70" r="54" fill="none" stroke="#edf0f5" strokeWidth="13" />{arcs}</svg>
      <div><strong>{num(rows.length)}</strong><span>intents</span></div>
    </div>
  );
}

/**
 * Was phaseChart(rows, query). Up to sixteen open intents get one rect each so
 * a reader can hover a specific intent; above that the lane is stacked by
 * recorded status instead, with the `bottom` cursor walking up the bar.
 */
function PhaseChart({ rows, params }: { rows: PortfolioIntent[]; params: URLSearchParams }) {
  const open = rows.filter(intent => !finished(intent));
  const max = Math.max(1, ...phases.map(([id]) => open.filter(intent => intent.phase === id).length));
  return (
    <div className="v-phase-chart">
      {phases.map(([id, name]) => {
        const matching = open.filter(intent => intent.phase === id);
        const height = matching.length / max * 94;
        let bottom = 108;
        const segments = matching.length <= 16
          ? matching.map((intent, index) => (
            <rect x="15" y={108 - (index + 1) * height / matching.length} width="48"
              height={Math.max(1, height / matching.length - 3)} rx="3" fill={state(intent.status)[2]} key={intent.id}>
              <title>{intent.title + " · " + state(intent.status)[1]}</title>
            </rect>
          ))
          : states.flatMap(([status, stateName, color]) => {
            const count = matching.filter(intent => intent.status === status).length;
            if (!count) return [];
            const segmentHeight = count / matching.length * height; bottom -= segmentHeight;
            return [(
              <rect x="15" y={bottom} width="48" height={Math.max(1, segmentHeight - 1)} fill={color} key={status}>
                <title>{count + " " + stateName.toLowerCase()}</title>
              </rect>
            )];
          });
        return (
          <a href={href("intents", { ...listFilters(params), phase: id })} aria-label={name + ": " + matching.length + " open intents"} key={id}>
            <strong>{num(matching.length)}</strong><svg viewBox="0 0 78 116" aria-hidden="true"><rect x="15" y="106" width="48" height="3" rx="1.5" fill="#e8ecf3" />{segments}</svg><span>{name}</span>
          </a>
        );
      })}
    </div>
  );
}

/** Was coverage(data): one block per repository in scope, gaps marked. */
function Coverage({ data }: { data: PortfolioData }) {
  const selected = data.repositories.filter(repository =>
    (!data.scope?.repository || repository.id === data.scope.repository)
    && (!data.scope?.repositoryIds || data.scope.repositoryIds.includes(repository.id)));
  const counts = (repository: PortfolioRepository): number =>
    data.allIntents.filter(intent => intent.repositoryId === repository.id).length;
  const missing = selected.filter(repository => !counts(repository));
  return (
    <section className="v-panel v-coverage-panel"><div className="v-panel-title"><h3>Reporting coverage</h3><Icon name="repository" /></div>
      <div className="v-big-fraction"><strong>{num(data.summary.reportingRepositories)}</strong><span>{`/ ${num(data.summary.repositories)}`}</span></div>
      <p>repositories with readable audits</p>
      <div className="v-coverage-blocks" aria-label={data.summary.reportingRepositories + " of " + data.summary.repositories + " repositories reporting"}>{selected.map(repository => {
        const retained = data.allIntents.filter(intent => intent.repositoryId === repository.id).every(intent => intent.retained);
        const count = counts(repository), gap = !count || repository.status.state === "error" || retained;
        return (
          <a href="#view=repositories" className={gap ? "v-coverage-gap" : ""} key={repository.id}
            title={repoName(repository) + ": " + (!count ? "No intents recorded" : repository.status.state === "error" ? "Sync failed; previous checkpoint" : retained ? "Previous checkpoint retained" : count + " intents")}>
            <Icon name={gap ? "repository" : "check"} size={16} />
          </a>
        );
      })}</div>
      <a className="v-coverage-note" href="#view=repositories">{data.gaps.length
        ? `${num(data.gaps.length)} reporting ${data.gaps.length === 1 ? "gap" : "gaps"} to review`
        : missing.length ? `${num(missing.length)} repositories without intents` : "All connected repositories reporting"} <Icon name="arrow" size={15} /></a>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Intent tile, shared by the map's workspace cards and the lifecycle board
// ---------------------------------------------------------------------------

/**
 * Was intentTile(intent, query, board, target). The tile is one <a> plus its
 * initiative links; `target` lets the workspace cards point back at themselves
 * instead of at the portfolio.
 */
function IntentTile({ intent, params, board = false, target = null }: {
  intent: PortfolioRow; params: URLSearchParams; board?: boolean; target?: string | null;
}) {
  const workspace = intentWorkspace(intent);
  const inScope = intent.repositoriesInScope?.length ?? 0;
  return (
    <article className={`v-intent-tile v-${state(intent.status)[0]} ${intent.stale ? "v-is-stale" : ""}`}>
      <a className="v-intent-main" href={target ?? intentHref(intent, params)} aria-label={"Open intent " + intent.title}>
        <div className="v-tile-top"><StatusPill status={intent.status} /><span className="v-tile-arrow" aria-hidden="true">↗</span></div>
        <h4>{intent.title}</h4>
        <p className="v-tile-subtitle">{board ? intent.repositoryName.replace(/\s*·\s*demo$/i, "") : phaseName(intent)}</p>
        {workspace ? <p className="v-tile-space">{`Workspace · ${workspace.name}${inScope > 1 ? ` · ${num(inScope)} repos in scope` : ""}`}</p> : null}
        {board ? <p className="v-tile-stage">{wordsKeepingCase(intent.stage)}</p> : <PhaseStrip intent={intent} />}
        {board && intent.attention.length ? <p className="v-tile-attention">{intent.attention[0]!.label}</p> : null}
        <CompactDelivery intent={intent} />
        <div className="v-tile-bottom"><span className={intent.stale || intent.retained || intent.sourceUnavailable ? "v-age-warning" : ""}>{freshnessNote(intent)}</span><span title="Recorded sessions">{`${num(intent.sessionsRecorded)} session${intent.sessionsRecorded === 1 ? "" : "s"}`}</span></div>
      </a>
      <div className="v-tile-initiatives"><span className="v-initiative-label">Initiatives</span>
        <div className="v-initiative-links">{intent.initiatives.length
          ? intent.initiatives.map(group => (
            <a className="v-initiative-link" href={href("initiative", { id: group.id, fromWorkspace: workspace?.id })}
              aria-label={"Open initiative " + group.name} key={group.id}>
              <span aria-hidden="true">▱</span><span>{group.name}</span><span aria-hidden="true">↗</span>
            </a>
          ))
          : <span className="v-initiative-empty">No initiative linked</span>}</div>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Layouts
// ---------------------------------------------------------------------------

/** Was mapView(data, query). */
function MapView({ data, params }: { data: PortfolioData; params: URLSearchParams }) {
  const rows = data.intents;
  const unphased = rows.filter(intent => !finished(intent) && !intent.phase).length;
  return (
    <div className="v-map-top">
      <section className="v-panel v-status-panel"><div className="v-panel-title"><h3>Portfolio at a glance</h3><span>Recorded status</span></div><div className="v-status-summary"><StatusRing rows={rows} /><div className="v-status-legend"><StatusLegend rows={rows} counts params={params} /></div></div></section>
      <section className="v-panel v-phase-panel"><div className="v-panel-title"><h3>Open work by phase</h3><span>{`${num(rows.filter(intent => !finished(intent) && intent.phase).length)} intents`}</span></div><PhaseChart rows={rows} params={params} /><p className="v-chart-note">{unphased
        ? `${num(unphased)} open intents have no recorded phase.`
        : rows.length > 16 ? "Bars show intent counts, colored by recorded status." : "Each segment is an intent. Color shows its recorded status."}</p></section>
      <Coverage data={data} />
    </div>
  );
}

/** A workspace card row. Adds the sync fields the cards read to the shared summary. */
export interface WorkspaceCardRow extends WorkspaceSummary {
  demo?: boolean;
  syncFailed?: boolean;
  pausedSync?: boolean;
  issues?: Array<{ message: string }>;
}

export interface WorkspaceCardsProps {
  workspaces: WorkspaceCardRow[];
  intents: PortfolioIntent[];
  /** Was the `query` argument: the current hash params. */
  params: URLSearchParams;
  initiativeGroups?: InitiativeGroup[];
}

/**
 * The workspace directory, which uses the same checkpoint cards as the
 * lifecycle board. Was renderWorkspaceCards(workspaces, intents, query,
 * initiativeGroups), and it is still the view WorkspacesView.tsx's renderCards
 * prop asks a caller to supply.
 */
export function WorkspaceCards({ workspaces, intents, params, initiativeGroups = [] }: WorkspaceCardsProps) {
  const scope: Record<string, string> = Object.fromEntries([...params].filter(([key]) => ["q", "repository", "attention"].includes(key)));
  const attentionOnly = scope.attention === "true";
  const workspaceIds = new Set(workspaces.map(workspace => workspace.id));
  const all = withInitiatives(intents.filter(intent => {
    const workspace = intentWorkspace(intent);
    return workspace ? workspaceIds.has(workspace.id) : false;
  }), initiativeGroups);
  const rows = all.filter(intent => !attentionOnly || intent.needsAttention);
  const selected = workspaces.filter(workspace => !attentionOnly || rows.some(intent => intentWorkspace(intent)?.id === workspace.id));
  const attentionCount = all.filter(intent => intent.needsAttention).length;
  const toggle = href("workspaces", { ...scope, attention: attentionOnly ? "" : "true" });
  return (
    <section className="portfolio-workspace workspace-map" aria-labelledby="workspace-map-title">
      <div className="v-section-heading"><div><h2 id="workspace-map-title">Explore by workspace</h2><p>{`${attentionOnly ? "Intents needing attention" : "Every audited intent"}, with the latest committed checkpoint.`}</p></div><a className="v-attention-link" href={toggle} aria-current={attentionOnly ? "true" : undefined}><span>{num(attentionCount)}</span> {attentionOnly ? "need attention · show all" : "need attention"} <Icon name="arrow" size={16} /></a></div>
      <div className="v-repository-grid">{selected.length ? selected.map(workspace => {
        const matching = rows.filter(intent => intentWorkspace(intent)?.id === workspace.id);
        const workspaceHref = href("intents", { workspace: workspace.id }), detailsHref = href("workspace", { id: workspace.id });
        return (
          <section className="v-repository" data-workspace-card={workspace.id} key={workspace.id}><div className="v-repository-head"><span className="v-repo-icon"><Icon name="repository" /></span><div><h3><a href={workspaceHref}>{workspace.name}</a></h3><p>{`${num(matching.length)} ${attentionOnly ? "matching intents" : "intents with audits"} · ${workspace.branch}`}</p>{workspace.name !== workspace.repositoryName ? <p>{workspace.repositoryName}</p> : null}</div>{workspace.demo ? <Badge color="blue">Demo</Badge> : null}</div>
            <div className="v-repository-body">{matching.length
              ? matching.map(intent => (
                <IntentTile intent={intent} params={params} target={href("intent", { id: intent.intentId, from: "workspaces", ...scope })} key={intent.id} />
              ))
              : <div className="v-missing-repo"><Icon name="repository" size={32} /><strong>No readable audits yet</strong><p>{workspace.summary.awaitingAudit ? num(workspace.summary.awaitingAudit) + " registered intents awaiting a committed audit." : "Workspace records are committed; no intent audits recorded yet."}</p><a href={detailsHref}>Review workspace <Icon name="arrow" size={14} /></a></div>}</div>
            {workspace.summary.awaitingAudit && matching.length
              ? <a className="workspace-pending-audits" href={detailsHref}>{`${num(workspace.summary.awaitingAudit)} ${workspace.summary.awaitingAudit === 1 ? "intent" : "intents"} awaiting a committed audit →`}</a>
              : null}
            {workspace.syncFailed || workspace.pausedSync || workspace.issues?.length
              ? <a className="v-repository-warning" href={detailsHref}>{`${workspace.syncFailed ? "Sync needs attention" : workspace.pausedSync ? "Repository sync paused" : "Some audits need attention"} →`}</a>
              : null}
            <div className="workspace-card-footer"><a href={workspaceHref}>Open workspace →</a><a href={detailsHref}>Details ↗</a></div></section>
        );
      }) : <div className="v-panel v-empty"><h3>{attentionOnly ? "No intents need attention in this view" : "No committed workspaces in this view"}</h3><p>{attentionOnly ? "Show all to see the other intents in these workspaces." : "Try another filter, or connect a repository with committed workspace records."}</p></div>}</div>
    </section>
  );
}

/** Was boardView(data, query): one lane per phase, then the trays. */
function BoardView({ data, params }: { data: PortfolioData; params: URLSearchParams }) {
  const onlyAttention = params.get("focus") === "attention";
  const rows = data.intents;
  const open = rows.filter(intent => !finished(intent));
  const complete = rows.filter(intent => intent.status === "completed");
  const unknown = open.filter(intent => !phases.some(([id]) => id === intent.phase));
  const archived = rows.filter(intent => intent.status === "archived");
  return (
    <>
      <div className="v-board-toolbar"><div className="v-inline-legend"><StatusLegend rows={data.intents} /></div><span className="v-board-scroll-hint">Scroll across phases →</span></div>
      <div className="v-board" aria-label="Intents by current lifecycle phase">{phases.map(([id, name], index) => {
        const matching = open.filter(intent => intent.phase === id);
        return (
          <section className="v-lane" data-phase={id} key={id}><div className="v-lane-head"><div><span className="v-phase-number">{index + 1}</span><h3>{name}</h3></div><strong>{num(matching.length)}</strong></div><div className="v-lane-body">{matching.length
            ? matching.map(intent => <IntentTile intent={intent} params={params} board key={intent.id} />)
            : <div className="v-empty-lane"><span aria-hidden="true">○</span><p>{onlyAttention ? "No attention items" : "No open intents"}</p></div>}</div></section>
        );
      })}</div>
      {complete.length ? (
        <section className="v-completed-tray"><div className="v-completed-label"><Icon name="check" size={20} /><div><h3>Completed</h3><p>{`${num(complete.length)} workflow${complete.length === 1 ? "" : "s"} explicitly completed`}</p></div></div><div>{complete.map(intent => (
          <a href={intentHref(intent, params)} key={intent.id}><strong>{intent.title}</strong><span>{`${intent.repositoryName.replace(/\s*·\s*demo$/i, "")} · ${day(intent.completedAt || intent.publication.at)}`}</span><Icon name="arrow" size={16} /></a>
        ))}</div></section>
      ) : null}
      {unknown.length ? (
        <section className="v-other-work"><h3>Phase not recorded <span>{num(unknown.length)}</span></h3><div>{unknown.map(intent => <IntentTile intent={intent} params={params} board key={intent.id} />)}</div></section>
      ) : null}
      {archived.length ? (
        <section className="v-other-work"><h3>Archived <span>{num(archived.length)}</span></h3><div>{archived.map(intent => <IntentTile intent={intent} params={params} board key={intent.id} />)}</div></section>
      ) : null}
      <p className="v-chart-note v-board-note">Cards show the phase recorded in each audit. Open an intent to explore its stages and evidence.</p>
    </>
  );
}

/**
 * Deferred design retained for later review; it is not available in Portfolio.
 *
 * It is unreachable here exactly as it was in the source: `views` offers only
 * the map and the board, portfolioState() clamps `layout` to those two, and the
 * switch below never selects it. It is kept because it is the only producer of
 * the `.v-timeline`, `.v-timeline-panel` and `.v-timeline-row` markup that
 * portfolio-views.css styles and that verify-visual-options.mjs and
 * verify-repository-browser.mjs still select on, and exported so it is not dead
 * weight the moment a reader greps for it. Dropping it would be a decision
 * about the deferred design, which a port is not the place to take.
 */
export function TimelineView({ data, params }: { data: PortfolioData; params: URLSearchParams }) {
  const days = params.get("days") === "30" ? 30 : 14;
  const end = Date.parse(data.asOf), start = end - days * DAY, cutoff = end - data.staleAfterDays * DAY;
  const x = (value: string): number => 16 + Math.max(0, Math.min(1, (Date.parse(value) - start) / (end - start))) * 768;
  const cutoffX = x(new Date(cutoff).toISOString());
  const rows = [...data.intents].sort((a, b) => Number(b.stale) - Number(a.stale) || a.publication.at.localeCompare(b.publication.at));
  const recent = rows.filter(intent => Number.isFinite(Date.parse(intent.publication.at))
    && Date.parse(intent.publication.at) >= cutoff && Date.parse(intent.publication.at) <= end);
  const stale = rows.filter(intent => intent.stale);
  const unavailableDates = rows.filter(intent => !Number.isFinite(Date.parse(intent.publication.at)));
  const lines = [0, .25, .5, .75, 1].map(n => (
    <line x1={16 + n * 768} y1="0" x2={16 + n * 768} y2="58" stroke="#e8edf4" strokeDasharray={n === 1 ? "" : "2 4"} key={n} />
  ));
  const rangeLink = (value: number): string => portfolioHref(params, { days: value });
  const ageLabel = (intent: PortfolioIntent): string => intent.ageDays == null ? "Unknown"
    : intent.ageDays === 0 ? "< 1 day" : `${num(intent.ageDays)} ${intent.ageDays === 1 ? "day" : "days"}`;
  return (
    <>
      <div className="v-timeline-summary">
        <div><span className="v-summary-symbol v-summary-blue"><Icon name="clock" size={22} /></span><strong>{num(recent.length)}</strong><p>audits committed<span>{`in the last ${num(data.staleAfterDays)} days`}</span></p></div>
        <div><span className="v-summary-symbol v-summary-amber"><Icon name="clock" size={22} /></span><strong>{num(stale.length)}</strong><p>{`open ${stale.length === 1 ? "audit needs" : "audits need"} an update`}<span>{`${num(data.staleAfterDays)}+ days since publication`}</span></p></div>
        <div><span className="v-summary-symbol v-summary-purple"><Icon name="layers" size={22} /></span><strong>{num(data.summary.sessionsRecorded)}</strong><p>recorded sessions<span>across this portfolio</span></p></div>
      </div>
      <section className="v-panel v-timeline-panel">
        <div className="v-panel-title"><div><h3>Latest audit checkpoints</h3><p>One marker per intent. The dotted line shows time since its last audit commit.</p></div><div className="v-segmented" aria-label="Timeline range"><a href={rangeLink(14)} aria-current={days === 14 ? "true" : undefined}>14 days</a><a href={rangeLink(30)} aria-current={days === 30 ? "true" : undefined}>30 days</a></div></div>
        <div className="v-timeline-scroll"><div className="v-timeline" aria-label={`${days}-day audit checkpoint timeline`}>
          <div className="v-timeline-axis"><span>Intent / recorded status</span><div><div className="v-axis-dates">{[0, .25, .5, .75, 1].map((n, index) => (
            <span key={n}>{index === 4 ? "Today" : day(start + n * (end - start))}</span>
          ))}</div><svg viewBox="0 0 800 27" preserveAspectRatio="none" aria-hidden="true"><rect x="16" y="6" width={cutoffX - 16} height="16" rx="3" fill="#fcf1df" /><text x="24" y="18" fill="#a47632" fontSize="10">{`Older than ${data.staleAfterDays} days`}</text><line x1={cutoffX} y1="0" x2={cutoffX} y2="27" stroke="#d5b071" strokeDasharray="3 3" /></svg></div><span>Audit age</span></div>
          {rows.length ? rows.map(intent => {
            const published = Date.parse(intent.publication.at), valid = Number.isFinite(published), older = published < start;
            const point = valid ? x(intent.publication.at) : 16, color = state(intent.status)[2];
            return (
              <a href={intentHref(intent, params)} className={`v-timeline-row ${intent.stale ? "v-stale-row" : ""}`} key={intent.id}
                aria-label={intent.title + ". " + state(intent.status)[1] + ". Latest audit committed " + when(intent.publication.at) + ". " + freshnessNote(intent)}>
                <div className="v-timeline-name"><strong>{intent.title}</strong><p><span className={`v-state-dot v-${state(intent.status)[0]}`} />{state(intent.status)[1]}<span>·</span>{phaseName(intent)}</p><CompactDelivery intent={intent} /></div>
                <div className="v-timeline-plot"><svg viewBox="0 0 800 58" preserveAspectRatio="none" role="img" aria-label={valid ? (older ? "Before this window. " : "") + "Audit committed " + when(intent.publication.at) : "Publication date unavailable"}><rect x="16" y="0" width={cutoffX - 16} height="58" fill={intent.stale ? "#fdf6e9" : "#fcfbf8"} />{lines}<line x1={cutoffX} y1="0" x2={cutoffX} y2="58" stroke="#d5b071" strokeDasharray="3 3" />{valid ? (
                  <>
                    <line x1={point} y1="29" x2="784" y2="29" stroke={color} strokeOpacity=".4" strokeDasharray="3 4" /><circle cx={point} cy="29" r="11" fill={color} fillOpacity=".12" /><circle cx={point} cy="29" r="5.5" fill={color} stroke="#fff" strokeWidth="2" />{older ? <path d="m10 25-4 4 4 4" fill="none" stroke={color} strokeWidth="1.5" /> : null}<title>{when(intent.publication.at) + " · " + intent.publication.sha.slice(0, 8)}</title>
                  </>
                ) : <text x="24" y="33" fill="#8a96a8" fontSize="11">Publication date unavailable</text>}</svg></div>
                <div className="v-timeline-age"><strong className={intent.stale ? "v-age-warning" : ""}>{ageLabel(intent)}</strong><span>{intent.retained ? "Retained audit" : intent.sourceUnavailable ? "Sync failed" : intent.stale ? "Update needed" : day(intent.publication.at)}</span></div>
              </a>
            );
          }) : <p className="v-empty">No audit checkpoints to show.</p>}
        </div></div>
        <div className="v-timeline-legend"><div className="v-inline-legend"><StatusLegend rows={rows} /></div><span>{`As of ${when(data.asOf)}`}</span></div>
      </section>
      <div className="v-timeline-followups">
        <section className="v-panel"><div className="v-panel-title"><h3>Follow up on older audits</h3><span>{num(stale.length)}</span></div>{stale.length ? stale.map(intent => (
          <a className="v-followup" href={intentHref(intent, params)} key={intent.id}><span className="v-followup-symbol"><Icon name="clock" size={18} /></span><div><strong>{intent.title}</strong><p>{`${intent.repositoryName.replace(/\s*·\s*demo$/i, "")} · Last audit ${day(intent.publication.at)}`}</p></div><span>{age(intent)} <Icon name="arrow" size={16} /></span></a>
        )) : <p className="v-empty-small">No open audits are older than the freshness threshold.</p>}</section>
        <section className="v-panel"><div className="v-panel-title"><h3>Reporting gaps</h3><span>{num(data.gaps.length)}</span></div>{data.gaps.length ? data.gaps.map((gap, index) => (
          <a className="v-followup" href="#view=repositories" key={index}><span className="v-followup-symbol"><Icon name="repository" size={18} /></span><div><strong>{gap.repositoryName.replace(/\s*·\s*demo$/i, "")}</strong><p>{gap.message}</p></div><Icon name="arrow" size={16} /></a>
        )) : <p className="v-empty-small">No repository reporting gaps at this checkpoint.</p>}</section>
      </div>
      <p className="v-chart-note v-board-note">{`Markers show publication dates, not delivery duration.${rows.some(intent => Date.parse(intent.publication.at) < start) ? " A left arrow marks an audit committed before the selected window." : ""}${unavailableDates.length ? ` ${unavailableDates.length} publication dates are unavailable.` : ""} Work completed locally appears after its audit is committed.`}</p>
    </>
  );
}

// ---------------------------------------------------------------------------
// Portfolio home
// ---------------------------------------------------------------------------

/** The named fields #portfolio-filters submits, which is what the old FormData carried. */
const FIELDS = ["q", "repository", "initiative", "space", "workspace"] as const;

const formChanges = (form: HTMLFormElement): PortfolioChanges => {
  const values = new FormData(form);
  const changes: PortfolioChanges = {};
  for (const field of FIELDS) {
    const value = values.get(field);
    if (value !== null) changes[field] = String(value);
  }
  return changes;
};

export interface PortfolioViewsProps {
  source: PortfolioSource;
  /** Was the `query` argument: the current hash params. */
  params: URLSearchParams;
  /**
   * Records new portfolio params. Replaces two document-level listeners that
   * both produced the same hash: the #portfolio-filters submit handler
   * (`route("portfolio", portfolioState(params, FormData))`) and the change
   * handler on [data-portfolio-repository], [data-portfolio-initiative] and
   * #portfolio-workspace. It also serves the token panel's update(), whose old
   * implementation pushed `portfolioHref(params, changes)` — the same URL — so
   * one callback covers all three. Implement it as a navigation to
   * portfolioHref(params, changes).
   */
  onUpdate: (changes: PortfolioChanges) => void | Promise<void>;
  /** Declarative replacement for modal(title, description, bodyHtml, footerHtml). */
  onOpenModal: (request: ModalRequest) => void;
  /** Closes the token panel's date dialog; the old markup used data-action="close". */
  onCloseModal: () => void;
}

/** Portfolio home: the filters, the layout switcher, the chosen layout and the token panel. */
export function PortfolioViews({ source, params, onUpdate, onOpenModal, onCloseModal }: PortfolioViewsProps) {
  const selection = portfolioState(params);
  const chosen = views[selection.layout];
  const search = selection.q.toLowerCase();
  const queried = source.intents.filter(intent => !search
    || [intent.title, intent.repositoryName, intent.workspace, intent.space?.name, intent.intent, intent.stage,
      intent.scope, ...(intent.repositoriesInScope || [])].some(value => value?.toLowerCase().includes(search)));
  const attentionCount = queried.filter(intent => intent.needsAttention).length;
  const rows = withInitiatives(queried.filter(intent => selection.focus !== "attention" || intent.needsAttention), source.initiativeGroups);
  const data: PortfolioData = {
    ...source, allIntents: source.intents, intents: rows,
    filtered: !!(selection.q || selection.focus),
    summary: {
      ...source.summary, intents: rows.length, needsAttention: rows.filter(intent => intent.needsAttention).length,
      tokenUsage: overviewTokenUsage(rows),
      sessionsRecorded: rows.reduce((sum, intent) => sum + intent.sessionsRecorded, 0),
    },
  };
  const clearHref = portfolioHref(params, { q: "", focus: "", repository: "", initiative: "", space: "", workspace: "" });
  const focusHref = portfolioHref(params, { focus: selection.focus ? "" : "attention" });
  const filtered = !!(selection.q || selection.focus || selection.repository || selection.initiative || selection.space || selection.workspace);

  return (
    <section className="portfolio-workspace" data-portfolio-layout={selection.layout}>
      {source.selectedInitiative ? (
        <div className="portfolio-initiative-note"><span>Initiative</span><a href={href("initiative", { id: source.selectedInitiative.id })}>{`${source.selectedInitiative.name} ↗`}</a><span>{`· ${num(source.selectedInitiative.summary.intents)} intents grouped`}</span>{source.selectedInitiative.summary.missing ? (
          <span className="initiative-attention">{`${num(source.selectedInitiative.summary.missing)} ${source.selectedInitiative.summary.missing === 1 ? "member has" : "members have"} no current audit and cannot appear on the charts. `}<a href={href("initiative", { id: source.selectedInitiative.id })}>Review initiative →</a></span>
        ) : null}</div>
      ) : null}
      <div className="portfolio-controls">
        <div className="portfolio-filter-heading"><h2 id="portfolio-filter-title">Portfolio filters</h2><p id="portfolio-filter-description">Applies to token usage and all delivery views</p></div>
        <form
          id="portfolio-filters"
          className="portfolio-filters"
          aria-labelledby="portfolio-filter-title"
          aria-describedby="portfolio-filter-description"
          onSubmit={event => { event.preventDefault(); void onUpdate(formChanges(event.currentTarget)); }}
          // The old change listener matched [data-portfolio-repository],
          // [data-portfolio-initiative] and #portfolio-workspace — the three
          // and only three <select>s in this form, one of which belongs to the
          // shared WorkspaceFilter and carries no handler of its own. Matching
          // on the element type here is the same set, and it deliberately does
          // not fire for the search box: React's onChange on a text input fires
          // per keystroke, which would navigate on every character typed.
          onChange={event => {
            if (event.target instanceof HTMLSelectElement) void onUpdate(formChanges(event.currentTarget));
          }}
        >
          {/*
            These controls are uncontrolled, as the string markup was, and the
            form is read through FormData on submit. The `key` makes each one
            remount when the recorded value changes, which is what kept them in
            step with the URL when the whole form was rebuilt from a string on
            every render: without it, "Clear filters" would leave the previous
            search text and selections on screen. A key only changes on
            navigation, so typing is untouched.
          */}
          <div className="field portfolio-search"><label htmlFor="portfolio-search">Find an intent</label><input id="portfolio-search" name="q" type="search" maxLength={200} defaultValue={selection.q} key={selection.q} placeholder="Intent, repository, or stage…" /></div>
          <div className="field portfolio-repository"><label htmlFor="portfolio-repository">Repository</label><select id="portfolio-repository" name="repository" defaultValue={selection.repository} key={selection.repository}><option value="">All repositories</option>{source.repositories.map(repository => (
            <option value={repository.id} key={repository.id}>{repoName(repository)}</option>
          ))}</select></div>
          <div className="field portfolio-initiative"><label htmlFor="portfolio-initiative">Initiative</label><select id="portfolio-initiative" name="initiative" defaultValue={selection.initiative} key={selection.initiative}><option value="">All intents</option>{(source.initiativeGroups || []).map(group => (
            <option value={group.id} key={group.id}>{group.name}</option>
          ))}</select></div>
          <WorkspaceFilter workspaces={source.workspaces} selected={selection.workspace} id="portfolio-workspace" key={selection.workspace} />
          <button className="secondary">Apply</button>
          <a className={`portfolio-focus ${selection.focus ? "is-active" : ""}`} href={focusHref} aria-current={selection.focus ? "true" : undefined}>Needs attention <strong>{num(attentionCount)}</strong></a>
          {filtered ? <a className="portfolio-clear" href={clearHref}>Clear filters</a> : null}
        </form>
      </div>
      <WorkspaceScope data={source} />
      <section className="portfolio-delivery" aria-labelledby="portfolio-delivery-title">
        <div className="portfolio-view-heading"><h2 id="portfolio-delivery-title">Delivery progress</h2><span className="portfolio-result-count">{data.filtered
          ? `${num(rows.length)} of ${num(source.intents.length)} intents`
          : `${num(rows.length)} intent${rows.length === 1 ? "" : "s"}`}</span></div>
        <div className="portfolio-view-controls">
          <nav className="portfolio-view-switch" aria-label="Portfolio views">{LAYOUTS.map(id => (
            <a href={portfolioHref(params, { layout: id })} data-portfolio-view={id} aria-current={id === selection.layout ? "page" : undefined} key={id}><Icon name={id} size={17} /><span>{views[id].name}</span></a>
          ))}</nav>
          <p id="portfolio-view-description" className="portfolio-view-description">{chosen.description}</p>
        </div>
        <div id="portfolio-view-content" role="region" aria-label={chosen.name} aria-describedby="portfolio-view-description">{!rows.length && data.filtered
          ? <div className="v-panel portfolio-no-matches"><Icon name="layers" size={28} /><h3>No matching intents</h3><p>Try another search or clear your filters.</p><a className="secondary" href={clearHref}>Clear filters</a></div>
          : selection.layout === "map" ? <MapView data={data} params={params} /> : <BoardView data={data} params={params} />}</div>
      </section>
      <TokenOverview data={data} params={params} onOpenModal={onOpenModal} onCloseModal={onCloseModal} onUpdate={onUpdate} />
      <div className="v-preview-footer"><span><Icon name="layers" size={15} /> {`${num(rows.length)} intents shown · ${num(data.summary.repositories)} connected repositories · ${num(data.summary.sessionsRecorded)} recorded sessions`}</span><a href="#view=guide">From committed AIDLC audits <Icon name="arrow" size={15} /></a></div>
    </section>
  );
}
