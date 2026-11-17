// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/intent-views.js. That module held no innerHTML of
// its own: it returned HTML strings that repository-app.js assigned, so every
// value it interpolated was parsed as markup by its caller — an intent title, a
// workspace name, a native-space directory, an initiative name and a recorded
// attention reason all reached the page that way. Here the markup is elements.
// The esc() helper is deliberately gone rather than reimplemented: JSX
// interpolation produces text nodes, so escaping is React's job and doing it by
// hand would double-encode (&amp;lt; where the reader should see <).
//
// The local words() at line 10 of the source is the case-preserving,
// blank-when-empty variant, so this file imports wordsOrBlank from ../format.
// Plain words() lower-cases first and answers "Not recorded" for an empty
// value. Both differences are visible here: it would print a recorded
// STAGE_COMPLETED stage as "Stage Completed", and the lifecycle cell's second
// line is written as `words(i.stage) || "<n> stage completions recorded"`, so a
// "Not recorded" fallback would swallow the stage-completion count.
//
// Class names and element order are preserved byte-for-byte because
// portfolio/web/intent-views.css is the contract with this markup — it selects
// structurally as well as by class (`.it-table-spaces th:nth-child(2)`,
// `.it-lifecycle-cell > strong`, `.it-checkpoint-cell > span:first-child`,
// `.it-connection > span:nth-child(2)`, `.it-status-cell .tag.purple`).
//
// Old export → new export:
//   intentLayout(query)                  → unchanged pure function
//   intentListState(query)               → unchanged pure function
//   intentListHref(query, changes, view) → unchanged pure function
//   renderIntentViewSwitch(query, view)  → <IntentViewSwitch query={…} view={…} />
//   renderIntentConnections(data, query, view)
//     → <IntentConnections data={…} query={…} view={…} onOpenAttention={…} />
//
// The onOpenAttention prop is new, and it is what data-action delegation turns
// into: the row's "See why" button was dispatched through repository-app.js's
// document-level click listener, which read data-attention-* back off the DOM.
// AttentionTrigger from ./AttentionView takes a real onClick handler instead,
// so the trigger is wired rather than inferred.
//
// data-intent-layout, data-intent-row and data-workspace-group stay on the
// elements that carry them: they identify a link, a row and a group rather than
// an action. repository-app.js re-focuses `.intent-view-switch
// [data-intent-layout=…]` after a re-render, and the Playwright checks in
// portfolio/scripts/verify-intent-table-options.mjs,
// verify-attention-browser.mjs, preview-navigation.mjs,
// verify-workspace-navigation.mjs and scripts/capture-readme.mjs select on
// [data-intent-row], [data-intent-layout] and .it-space-group. Those scripts
// run outside `bun test`, so dropping one would leave the suite green.
//
// ShortSha from ../chrome/Primitives is the checkpoint cell's `<code title=…>`
// exactly, and it is handed `sha ?? ""` because an absent sha reached the old
// attribute through esc(), which rendered title="" rather than omitting it.
import { Badge, ShortSha } from "../chrome/Primitives";
import { date, num, stateLabel, stateNames, wordsOrBlank } from "../format";
import { href, type HrefValues } from "../router";
import { AttentionTrigger, type AttentionIntent, type AttentionOpen } from "./AttentionView";
import { CompactDelivery, type DeliveryIntent } from "./DeliveryView";
import {
  intentWorkspace, workspaceLabel,
  type InitiativeGroup, type WorkspaceRef, type WorkspaceScoped,
} from "./WorkspacesView";

/** The two table designs the view switch offers. */
export type IntentLayout = "columns" | "workspaces";

/**
 * The list scope both tables and every outbound link carry. The key order is
 * load-bearing: it is the order intentListHref() writes into the query string,
 * so the hrefs this module produces stay character-for-character what the
 * string renderer produced.
 */
export interface IntentListState {
  repository: string; q: string; status: string; phase: string; attention: string;
  page: string; initiative: string; space: string; workspace: string;
  layout: IntentLayout;
}

/**
 * The workspace an audit row reports. WorkspaceRef from ./WorkspacesView omits
 * `directory`, which the workspace tag and the group heading both print.
 */
export interface IntentWorkspaceRef extends WorkspaceRef { directory: string }

/**
 * One intent row of GET /api/leadership, narrowed to what this table reads.
 * The three bases are the converted modules this view hands rows to:
 * WorkspaceScoped for intentWorkspace(), AttentionIntent for AttentionTrigger
 * and DeliveryIntent for CompactDelivery.
 */
export interface IntentConnectionIntent extends WorkspaceScoped, AttentionIntent, DeliveryIntent {
  repositoryName: string;
  sessionsRecorded: number;
  status: string;
  statusLabel: string;
  phase: string | null;
  stage: string | null;
  stagesCompleted: number;
  phases: Array<{ name: string; status: string }>;
  /** `sha` is read through optional chaining in the source, so it may be absent. */
  publication: { at: string | null; sha?: string };
  retained: boolean;
  sourceUnavailable: boolean;
  stale: boolean;
  pausedSync: boolean;
  ageDays: number | null;
  /** Narrowed from WorkspaceScoped so the printed `directory` is typed. */
  workspaceContext?: IntentWorkspaceRef | null;
  space?: { workspace?: IntentWorkspaceRef | null } | null;
}

/** A row with the three fields renderIntentConnections() derived onto it. */
interface IntentConnectionRow extends IntentConnectionIntent {
  showReason: boolean;
  initiatives: InitiativeGroup[];
  href: string;
}

// format.ts's stateNames is this module's statusNames, key for key and value
// for value, so it is imported rather than restated. Its stateColors is NOT
// this module's statusColors: it tones `revising` amber where the intent table
// tones it purple, which intent-views.css styles explicitly
// (`.it-status-cell .tag.purple`). The divergent half stays local.
const statusColors: Record<string, string> = {
  in_progress: "blue", awaiting_approval: "amber", blocked: "red", revising: "purple",
  parked: "gray", completed: "green", archived: "gray", unknown: "amber",
};

const repoName = (intent: IntentConnectionIntent): string =>
  intent.repositoryName.replace(/\s*·\s*demo$/i, "");

/**
 * intentWorkspace() from ./WorkspacesView owns the "recorded workspace context,
 * else the native space's workspace, else none" choice and is reused for it.
 * Its declared WorkspaceRef result drops `directory`; the assertion restores
 * only that field, which this row type already guarantees on both of the
 * properties intentWorkspace() reads.
 */
const rowWorkspace = (intent: IntentConnectionIntent): IntentWorkspaceRef | null =>
  intentWorkspace(intent) as IntentWorkspaceRef | null;

/** A project root as the cells print it. */
const directoryLabel = (workspace: IntentWorkspaceRef): string =>
  workspace.directory === "." ? "Repository root" : workspace.directory;

/** Three query spellings reach the grouped table; "columns" is the default. */
export const intentLayout = (query: URLSearchParams): IntentLayout =>
  ["workspaces", "spaces", "grouped"].includes(query.get("layout") ?? "") ? "workspaces" : "columns";

export function intentListState(query: URLSearchParams): IntentListState {
  const read = (key: string): string => query.get(key) || "";
  return {
    repository: read("repository"), q: read("q"), status: read("status"), phase: read("phase"),
    attention: read("attention"), page: read("page"), initiative: read("initiative"),
    space: read("space"), workspace: read("workspace"),
    layout: intentLayout(query),
  };
}

export const intentListHref = (query: URLSearchParams, changes: HrefValues = {}, view = "intents"): string =>
  href(view, { ...intentListState(query), ...changes });

/** The two-view switch. Was renderIntentViewSwitch(query, view). */
export function IntentViewSwitch({ query, view = "intents" }: {
  query: URLSearchParams; view?: string;
}) {
  const current = intentLayout(query);
  const options: ReadonlyArray<readonly [IntentLayout, string, string]> = [
    ["columns", "Separate columns", "▤"], ["workspaces", "Group by workspace", "◈"],
  ];
  return (
    <nav className="intent-view-switch" aria-label="Intent views">
      {options.map(([layout, name, icon]) => (
        <a key={layout} href={intentListHref(query, { layout }, view)} data-intent-layout={layout}
          aria-current={layout === current ? "page" : undefined}>
          <span aria-hidden="true">{icon}</span>{name}
        </a>
      ))}
    </nav>
  );
}

/**
 * The workspace cell. WorkspaceLink from ./WorkspacesView renders class
 * "space-link" with its glyph inline in the link text; this cell needs the
 * "it-connection it-space space-link" trio, three separate spans and the
 * sibling "it-space-source" line, so it is hand-rolled. Identical classes
 * outrank reuse, and `.it-connection > span:nth-child(2)` depends on the spans.
 */
function WorkspaceTag({ intent }: { intent: IntentConnectionRow }) {
  const workspace = rowWorkspace(intent);
  if (!workspace) return <span className="it-unlinked">Workspace not recorded</span>;
  return (
    <>
      <a className="it-connection it-space space-link" href={href("workspace", { id: workspace.id })}
        title={workspaceLabel({ ...workspace, repositoryName: intent.repositoryName })}>
        <span aria-hidden="true">◈</span><span>{workspace.name}</span><span className="it-link-arrow" aria-hidden="true">↗</span>
      </a>
      <span className="it-space-source">{directoryLabel(workspace)}</span>
    </>
  );
}

/** The initiative cell, or the recorded absence of a membership. */
function InitiativeTags({ intent }: { intent: IntentConnectionRow }) {
  if (!intent.initiatives.length) return <span className="it-unlinked">No initiative shown</span>;
  return (
    <div className="it-initiatives">
      {intent.initiatives.map(group => (
        <a className="it-connection it-initiative" key={group.id} href={href("initiative", { id: group.id })}>
          <span aria-hidden="true">▱</span><span>{group.name}</span><span className="it-link-arrow" aria-hidden="true">↗</span>
        </a>
      ))}
    </div>
  );
}

/**
 * Was intentCell(i). The row title keeps its own anchor rather than reusing
 * IntentLink from ../chrome/Primitives: that primitive builds its own href with
 * `id` first, which would reorder the query string, and this link is the
 * precomputed row href carrying the whole list state.
 */
function IntentCell({ intent, onOpenAttention }: {
  intent: IntentConnectionRow; onOpenAttention: AttentionOpen;
}) {
  return (
    <td className="it-intent-cell">
      <a className="row-title" href={intent.href}>{intent.title}</a>
      <span className="row-meta">{repoName(intent)}</span>
      <span className="row-meta">{num(intent.sessionsRecorded)} {intent.sessionsRecorded === 1 ? "session" : "sessions"} recorded</span>
      <AttentionTrigger intent={intent} onOpen={onOpenAttention} />
    </td>
  );
}

/** The lifecycle, status and checkpoint cells. Was deliveryCells(i). */
function DeliveryCells({ intent }: { intent: IntentConnectionRow }) {
  const phase = intent.phase ? wordsOrBlank(intent.phase)
    : intent.status === "completed" ? "Workflow completed" : "Phase not recorded";
  const freshness = intent.retained ? "Previous audit retained"
    : intent.sourceUnavailable ? "Sync failed · last checkpoint"
      : intent.stale ? `${num(intent.ageDays)} days without an audit update`
        : intent.pausedSync ? "Sync paused" : "Audit committed";
  const item = intent.attention[0];
  return (
    <>
      <td className="it-lifecycle-cell"><strong>{phase}</strong><span className="row-meta">{wordsOrBlank(intent.stage) || `${num(intent.stagesCompleted)} stage completions recorded`}</span>
        <div className="mini-phases" aria-label={intent.phases.map(p => `${p.name}: ${p.status}`).join(", ")}>{intent.phases.map((p, index) => (
          <span className={p.status} key={index}></span>
        ))}</div><CompactDelivery intent={intent} /></td>
      <td className="it-status-cell"><Badge color={statusColors[intent.status] || "gray"}>{stateNames[intent.status] || intent.statusLabel || stateLabel(intent.status)}</Badge>{item ? (
        <>
          <span className="row-meta">{item.label}</span>
          {intent.showReason ? <p className="it-attention-reason">{item.reason || item.label}</p> : null}
        </>
      ) : null}</td>
      <td className="it-checkpoint-cell"><span>{date(intent.publication.at)}</span><span className={`row-meta ${intent.stale || intent.retained || intent.sourceUnavailable ? "freshness-warning" : ""}`}>{freshness} · <ShortSha sha={intent.publication.sha ?? ""} /></span></td>
    </>
  );
}

/**
 * Was table(rows, layout). Table from ../chrome/Primitives renders class
 * "table-wrap" with a bare <table> and no room for "it-table-wrap", the scroll
 * region's role, label and tabIndex, or the "it-table it-table-columns" pair
 * that intent-views.css sizes its columns through, so this is hand-rolled.
 */
function IntentTable({ rows, layout, onOpenAttention }: {
  rows: IntentConnectionRow[]; layout: IntentLayout; onOpenAttention: AttentionOpen;
}) {
  const columns = layout === "columns";
  return (
    <div className="table-wrap it-table-wrap" tabIndex={0} role="region" aria-label="Intent connections table">
      <table className={`it-table it-table-${columns ? "columns" : "spaces"}`}>
        <thead><tr><th scope="col">Intent</th>{columns ? <th className="it-space-heading" scope="col"><span aria-hidden="true">◈</span> Workspace</th> : null}
          <th className="it-initiative-heading" scope="col"><span aria-hidden="true">▱</span> Initiatives</th><th scope="col">Lifecycle</th><th scope="col">Recorded status</th><th scope="col">Last audit update</th></tr></thead>
        <tbody>{rows.map(intent => {
          const id = intent.intentId || intent.id || "";
          return (
            <tr data-intent-row={id} key={id}>
              <IntentCell intent={intent} onOpenAttention={onOpenAttention} />
              {columns ? <td className="it-space-cell"><WorkspaceTag intent={intent} /></td> : null}
              <td className="it-initiative-cell"><InitiativeTags intent={intent} /></td>
              <DeliveryCells intent={intent} />
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

/** One workspace group: its rows, and the first row that named the workspace. */
interface WorkspaceGroup {
  workspace: IntentWorkspaceRef | null;
  example: IntentConnectionRow;
  rows: IntentConnectionRow[];
}

/**
 * Rows folded by workspace, unrecorded workspaces last, then by display
 * repository name and project root — the comparator groupedTable() used.
 */
function groupByWorkspace(rows: IntentConnectionRow[]): WorkspaceGroup[] {
  const groups = new Map<string, WorkspaceGroup>();
  for (const intent of rows) {
    const workspace = rowWorkspace(intent), key = workspace?.id || "unrecorded";
    let group = groups.get(key);
    if (!group) {
      group = { workspace, example: intent, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(intent);
  }
  return [...groups.values()].sort((a, b) => Number(!a.workspace) - Number(!b.workspace) ||
    repoName(a.example).localeCompare(repoName(b.example)) ||
    (a.workspace?.directory || "").localeCompare(b.workspace?.directory || ""));
}

/** Was groupedTable(rows): one bordered section per workspace. */
function GroupedTables({ rows, onOpenAttention }: {
  rows: IntentConnectionRow[]; onOpenAttention: AttentionOpen;
}) {
  return (
    <div className="it-space-groups">
      {groupByWorkspace(rows).map(group => {
        const key = group.workspace?.id || "unrecorded";
        return (
          <section className="it-space-group" data-workspace-group={key} key={key}>
            <div className="it-group-heading"><div className="it-group-title"><span className="it-group-icon" aria-hidden="true">◈</span><div><span className="it-group-label">Workspace</span>
              <h3>{group.workspace
                ? <a href={href("workspace", { id: group.workspace.id })}>{group.workspace.name} <span aria-hidden="true">↗</span></a>
                : "Workspace not recorded"}</h3>
              <p>{group.workspace
                ? `${repoName(group.example)} · ${directoryLabel(group.workspace)}`
                : "Intent records without workspace context"}</p>
            </div></div><span className="it-group-count">{num(group.rows.length)} {group.rows.length === 1 ? "intent" : "intents"}</span></div>
            <IntentTable rows={group.rows} layout="workspaces" onOpenAttention={onOpenAttention} />
          </section>
        );
      })}
    </div>
  );
}

/** GET /api/leadership, narrowed to what this table reads. */
export interface IntentConnectionsData {
  intents: IntentConnectionIntent[];
  initiativeGroups?: InitiativeGroup[] | null;
}

export interface IntentConnectionsProps {
  data: IntentConnectionsData;
  query: URLSearchParams;
  view?: string;
  /** Was the row's data-attention-* trio; useAttentionView().open serves it. */
  onOpenAttention: AttentionOpen;
}

/** The chosen table plus its footnote. Was renderIntentConnections(data, query, view). */
export function IntentConnections({ data, query, view = "intents", onOpenAttention }: IntentConnectionsProps) {
  const memberships = new Map<string, InitiativeGroup[]>();
  for (const group of data.initiativeGroups || []) for (const id of group.intentIds) {
    let member = memberships.get(id);
    if (!member) {
      member = [];
      memberships.set(id, member);
    }
    member.push(group);
  }
  const showReason = view === "attention" || query.get("attention") === "true";
  const rows: IntentConnectionRow[] = data.intents.map(intent => ({
    ...intent, showReason,
    initiatives: memberships.get(intent.intentId || intent.id || "") || [],
    href: href("intent", { ...intentListState(query), id: intent.intentId || intent.id, from: view }),
  }));
  return (
    <>
      {intentLayout(query) === "workspaces"
        ? <GroupedTables rows={rows} onOpenAttention={onOpenAttention} />
        : <IntentTable rows={rows} layout="columns" onOpenAttention={onOpenAttention} />}
      <div className="it-table-note"><span>Workspace and initiative names open their detail pages.</span><span>Initiatives group intents across workspaces and repositories.</span></div>
    </>
  );
}
