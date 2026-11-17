// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Initiative list, initiative detail, and the three initiative dialogs, ported
// from portfolio/web/initiatives-view.js. That module built every screen as an
// HTML string and wrote seven of them straight into the live DOM with
// `.innerHTML`: five inside the link dialog (its "choose an initiative",
// "loading membership", "could not load" notes, its initiative preview and its
// intent list) and two inside the editor (its intent list and its
// selected-intent chips). All seven are ordinary children here, so nothing is
// parsed as markup.
//
// That module's esc() helper is gone rather than reimplemented: every value
// below is a JSX text child or an attribute, so React escapes it and an
// initiative name, intent title, repository name or server error message can no
// longer carry markup into the page. Calling esc() here would double-encode,
// showing &amp;lt; where the reader should see <.
//
// words() is the CASE-PRESERVING variant. This module's own words() did not
// lowercase first, so a recorded phase or stage of STAGE_COMPLETED must read
// "STAGE COMPLETED" and not "Stage Completed"; format.ts spells that variant
// wordsKeepingCase, and plain words() would be a silent text regression.
//
// Class names, ids and element order are preserved byte-for-byte so
// initiatives-view.css and workspace-navigation.css keep applying. Four shared
// primitives are deliberately NOT used, because each would add markup this
// module's own strings do not have:
//   * Stat wraps the stat name in a <span> and appends a .stat-icon span; the
//     four .initiative-stats tiles are plain name/number/caption divs.
//   * Table renders <th scope="col">; the members table has bare <th>.
//   * ShortSha renders <code title={sha}>; the checkpoint sha is a bare <code>.
//     Only format.ts's shortSha() string is reused.
//   * Card hardcodes class="card", while .initiative-explore and
//     .initiative-members need "card initiative-explore" / "card
//     initiative-members". CardTitle, whose output here is identical, is used.
// WorkspacesView's exports are reused as they are: intentWorkspace,
// workspaceLabel, WorkspaceLink, WorkspaceFilter, and its WorkspaceDetail,
// WorkspaceIntentRow, WorkspaceRef, WorkspaceScoped and IntentCheckpoint types.
//
// data-initiative-member, data-intent-choice and data-link-intent stay on the
// elements that carry them: they identify a row, not an action, and the browser
// checks in portfolio/scripts/verify-repository-browser.mjs,
// portfolio/scripts/verify-workspace-navigation.mjs and
// scripts/capture-readme.mjs select on them. The attributes that existed only
// to be read back by the app's document-level click listener
// (data-create-initiative, data-initial-workspace, data-seed-intent,
// data-link-initiative, data-edit-initiative, data-remove-initiative,
// data-remove-intent and data-action) are gone, replaced by onClick.
//
// The factory callbacks of createInitiativeViews() map as follows: `api` is the
// shared module function, `heading` becomes <PageHeading>, `href` becomes the
// router's href(), `route` becomes the navigate prop, `getParams` becomes
// paramsOf(location.hash) read at submit time exactly as before, `modal`
// becomes an onOpenModal(ModalRequest) prop, and `canManage`, `toast` and
// `changed` become props. handleClick() is gone with the delegation it served.
// reset() has no equivalent: each dialog's state lives in the closure of the
// call that opened it and ends with the dialog. The old linkEpoch guards
// survive as that closure's `epoch` token, so the most recently opened dialog
// wins, plus a per-dialog request counter for the link picker's own fetches;
// the `form.isConnected` probe becomes the body component's effect cleanup, so
// a late response can neither reopen a dismissed dialog nor overwrite a newer
// one.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../api";
import { useRefreshableLoad } from "./useRefreshableLoad";
import { Badge, CardTitle, Empty, PageHeading } from "../chrome/Primitives";
import type { ModalRequest } from "../chrome/Modal";
import { date, num, shortSha, stateColors, stateNames as sharedStateNames, wordsKeepingCase } from "../format";
import { href, paramsOf, type HrefValues } from "../router";
import {
  WorkspaceFilter, WorkspaceLink, intentWorkspace, workspaceLabel,
  type IntentCheckpoint, type WorkspaceDetail, type WorkspaceIntentRow, type WorkspaceRef, type WorkspaceScoped,
} from "./WorkspacesView";

/** The counters every initiative payload carries, list row or detail alike. */
export interface InitiativeCounts {
  intents: number; repositories: number; workspaces: number; spaces: number;
  completed: number; needsAttention: number; blocked: number; missing: number;
  needsVerification: number; pendingDecisions: number; sessionsRecorded: number;
  states: Record<string, number>;
}

/** One workspace an initiative reaches into, with the intents it contributes. */
export interface InitiativeWorkspace extends WorkspaceRef { intentIds: string[] }

/** The checkpoint fields the members table reads, beyond WorkspacesView's slice. */
export interface InitiativeCheckpoint extends IntentCheckpoint {
  status: string; statusLabel: string; phase: string | null; stage: string | null;
  stale: boolean; ageDays: number | null; sourceUnavailable: boolean; pausedSync: boolean;
}

/** One member of an initiative: an intent, with or without a readable audit. */
export interface InitiativeMember extends WorkspaceScoped {
  intentId: string; repositoryId: string; repositoryName: string; branch: string;
  title: string; workspace: string; directory: string | null;
  /** The native space, named: a member doubles as an editor picker row. */
  space?: { name: string; workspace?: WorkspaceRef | null } | null;
  availabilityLabel: string | null; checkpoint: InitiativeCheckpoint | null;
}

/** GET /api/leadership/initiatives/:id */
export interface InitiativeDetail {
  id: string; name: string; description: string; version: number;
  createdBy: string; updatedAt: string; canManage: boolean; demo: boolean;
  status: string; statusLabel: string;
  summary: InitiativeCounts;
  workspaces: InitiativeWorkspace[];
  repositories: Array<{ id: string; name: string; branch: string }>;
  intents: InitiativeMember[];
}

/** One row of GET /api/leadership/initiatives: the detail, members as ids. */
export interface InitiativeRow extends Omit<InitiativeDetail, "intents"> { intentIds: string[] }

/** GET /api/leadership/initiatives */
interface InitiativeListPayload { initiatives: InitiativeRow[]; canManage: boolean }

/** One selectable intent in the editor's picker. */
export interface InitiativeChoice extends WorkspaceScoped {
  intentId: string; repositoryId: string; repositoryName: string; title: string;
  workspace: string; directory: string | null;
  space?: { name: string; workspace?: WorkspaceRef | null } | null;
  status?: string | null; statusLabel: string;
  /** An existing member with no readable audit, kept until explicitly removed. */
  missing: boolean;
}

/** One page of GET /api/leadership/intent-catalogue. */
interface CataloguePayload {
  intents: Array<Omit<InitiativeChoice, "missing">>;
  total: number; limit: number;
  repositories: Array<{ id: string; name: string }>;
  workspaces: WorkspaceRef[];
}

/** GET /api/leadership/workspaces/:id, with the status the link picker shows. */
export interface InitiativeWorkspaceDetail extends Omit<WorkspaceDetail, "intents"> {
  intents: Array<Omit<WorkspaceIntentRow, "checkpoint"> & { checkpoint: InitiativeCheckpoint | null }>;
}

// The shared state maps from format.ts, plus the "missing" pseudo-state this
// module adds for an intent whose audit is no longer readable.
const stateNames: Record<string, string> = { ...sharedStateNames, missing: "Audit unavailable" };
// A state the map does not know read as "undefined" in the summaries; fall
// back to a readable form of the raw value instead.
const stateLabel = (state: string): string => stateNames[state] ?? wordsKeepingCase(state);
const colors: Record<string, string> = { ...stateColors, missing: "amber" };

const message = (error: unknown): string => error instanceof Error ? error.message : "Request failed.";

/** The initiative mark, decorative in the same way the old glyph string was. */
function Glyph() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
      <path d="m3 7 9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4" />
    </svg>
  );
}

/** Was groupBadge(group). */
function GroupBadge({ group }: { group: { status: string; statusLabel: string } }) {
  return (
    <Badge color={group.status === "completed" ? "green" : group.status === "attention" ? "amber"
      : group.status === "in_progress" ? "blue" : "gray"}>{group.statusLabel}</Badge>
  );
}

/** Was bar(group): one segment per recorded intent state, read out as one label. */
function StatusBar({ summary }: { summary: InitiativeCounts }) {
  const label = [
    ...Object.entries(summary.states).filter(([, count]) => count).map(([state, count]) => `${count} ${stateLabel(state).toLowerCase()}`),
    ...(summary.missing ? [`${summary.missing} audit unavailable`] : []),
  ].join(", ");
  return (
    <div className="initiative-status-bar" role="img" aria-label={label}>
      {Object.entries({ ...summary.states, missing: summary.missing }).flatMap(([state, count]) =>
        Array.from({ length: count }, (_, index) => (
          <span key={`${state}-${index}`} className={`initiative-segment state-${state}`} title={stateLabel(state)}></span>
        )))}
    </div>
  );
}

/** Was createButton(allowed, workspace). */
function CreateInitiativeButton({ allowed, workspace = "", onOpen }: {
  allowed: boolean; workspace?: string; onOpen: (workspace: string) => void;
}) {
  if (!allowed) return null;
  return <button className="primary" onClick={() => onOpen(workspace)}>＋ Create initiative</button>;
}

const detailHref = (group: { id: string }, query: URLSearchParams): string =>
  href("initiative", { id: group.id, fromWorkspace: query.get("workspace") || "" });
const memberHref = (member: InitiativeMember, group: InitiativeDetail, query: URLSearchParams): string =>
  href("intent", { id: member.intentId, from: "initiative", initiative: group.id, fromWorkspace: query.get("fromWorkspace") || "" });
const visualHref = (group: InitiativeDetail, layout: string): string =>
  href("portfolio", { layout, initiative: group.id });

const listFilters = (query: URLSearchParams): URLSearchParams => {
  const filters = new URLSearchParams();
  for (const key of ["q", "workspace"]) {
    const value = query.get(key);
    if (value) filters.set(key, value);
  }
  return filters;
};

export interface InitiativeViewProps {
  /** Current hash params, as the old views took their `query`. */
  query: URLSearchParams;
  /** Was route(). */
  navigate: (view: string, values?: HrefValues) => void;
  /** Was canManage(): an admin or reviewer may manage shared initiatives. */
  canManage: boolean;
  /** Was modal(title, description, body, footer). */
  onOpenModal: (request: ModalRequest) => void;
  onCloseModal: () => void;
  toast: (message: string) => void;
  /** Was changed(removedId): the caller's portfolio caches to drop. */
  onChanged: (removedId?: string) => void;
  /** App's refresh counter: a change re-fetches in place, without the loading state. */
  refreshKey?: number;
  /** Called once fresh data is on screen, so App can stamp its last refresh. */
  onLoaded?: () => void;
}

/** All initiatives, or the initiatives linked through one workspace's intents. */
export function InitiativesListView(props: InitiativeViewProps) {
  const { query, navigate } = props;
  const { openEditor, openLinker, revision } = useInitiativeDialogs(props);
  const search = query.toString();
  const { data: loaded, error } = useRefreshableLoad<{ data: InitiativeListPayload; workspace: InitiativeWorkspaceDetail | null }>(
    `${search}|${revision}`, props.refreshKey,
    async () => {
      const current = new URLSearchParams(search);
      const scoped = current.get("workspace");
      const [data, workspace] = await Promise.all([
        api<InitiativeListPayload>("/api/leadership/initiatives?" + listFilters(current)),
        scoped
          ? api<InitiativeWorkspaceDetail>("/api/leadership/workspaces/" + encodeURIComponent(scoped))
          : Promise.resolve(null),
      ]);
      return { data, workspace };
    },
    props.onLoaded,
  );

  if (error) return <Empty title="Initiatives are unavailable" description={error} />;
  if (!loaded) return <div className="loading">Loading initiatives…</div>;
  const { data, workspace } = loaded;
  const groups = data.initiatives;
  const clearHref = href("initiatives", { workspace: workspace?.id });

  return (
    <>
      <PageHeading
        title={workspace?.name || "All initiatives"}
        description={workspace
          ? "Initiatives linked through this workspace’s intents."
          : "Group intents around a shared outcome, across your connected workspaces."}
        actions={
          <>
            {workspace && data.canManage
              ? <button className="secondary" onClick={() => openLinker(workspace.id)}>＋ Link initiative</button>
              : null}
            <CreateInitiativeButton allowed={data.canManage} workspace={workspace?.id}
              onOpen={initial => openEditor(null, undefined, initial)} />
          </>
        }
      />
      {workspace ? (
        <div className="initiative-workspace-scope">Each initiative keeps its full scope across workspaces. <a href={href("initiatives")}>View all initiatives →</a></div>
      ) : (
        <div className="initiative-intro"><span className="initiative-symbol"><Glyph /></span><div><strong>One outcome. Multiple intents. Any workspace.</strong><p>Group only the work you want to follow together. An intent can belong to more than one initiative.</p></div><a href={href("intents")}>Browse all intents →</a></div>
      )}
      <form
        id="initiative-filters"
        className="initiative-list-filters"
        onSubmit={event => {
          event.preventDefault();
          const entries = [...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value)] as [string, string]);
          navigate("initiatives", Object.fromEntries(entries));
        }}
      >
        {workspace ? <input type="hidden" name="workspace" value={workspace.id} /> : null}
        <div className="field">
          <label htmlFor="initiative-search">Find an initiative</label>
          <input id="initiative-search" type="search" name="q" maxLength={200} defaultValue={query.get("q") ?? ""} placeholder="Name, intent, or repository…" />
        </div>
        <button className="secondary">Apply</button>
        {query.get("q") ? <a className="ghost" href={clearHref}>Clear</a> : null}
        <span>{num(groups.length)} {groups.length === 1 ? "initiative" : "initiatives"}</span>
      </form>
      {groups.length ? (
        <div className="initiative-grid">
          {groups.map(group => (
            <article className="card initiative-card" key={group.id}>
              <div className="initiative-card-top"><span className="initiative-symbol"><Glyph /></span><GroupBadge group={group} />{group.demo ? <Badge color="blue">Demo</Badge> : null}</div>
              <h2><a href={detailHref(group, query)}>{group.name}</a></h2><p className="initiative-description">{group.description || "A shared view of the intents grouped into this initiative."}</p>
              <div className="initiative-card-counts"><strong>{num(group.summary.intents)} intents</strong><span>across {num(group.summary.workspaces)} workspaces · {num(group.summary.repositories)} audit {group.summary.repositories === 1 ? "repository" : "repositories"}</span></div>
              {workspace ? <p className="initiative-scoped-count">{num(group.workspaces.find(scope => scope.id === workspace.id)?.intentIds.length)} of {num(group.summary.intents)} intents in this workspace · status below covers the full initiative</p> : null}
              <StatusBar summary={group.summary} /><div className="initiative-completion"><span><strong>{num(group.summary.completed)} of {num(group.summary.intents)}</strong> intents completed</span><span className={group.summary.needsAttention ? "initiative-attention" : ""}>{num(group.summary.needsAttention)} {group.summary.needsAttention === 1 ? "needs" : "need"} attention</span></div>
              <div className="initiative-repositories">{group.repositories.map(repository => <span key={repository.id} title={repository.branch}>⑂ {repository.name}</span>)}</div>
              {group.summary.missing ? <p className="initiative-attention">{num(group.summary.missing)} {group.summary.missing === 1 ? "intent has" : "intents have"} no current audit.</p> : null}
              <a className="initiative-card-link" href={detailHref(group, query)} aria-label={"Open initiative " + group.name}>Open full initiative <span aria-hidden="true">→</span></a>
            </article>
          ))}
        </div>
      ) : (
        <section className="card initiative-empty">
          <Glyph />
          <h2>{query.get("q") ? "No matching initiatives" : workspace ? "No initiatives linked yet" : "Bring related intents together"}</h2>
          <p>{query.get("q") ? "Try another name, intent, or repository."
            : workspace ? "Link one or more of this workspace’s intents to an existing initiative, or create a new initiative."
              : "For example, a customer onboarding initiative could bring together an interface intent and a data import intent from different workspaces."}</p>
          {query.get("q") ? <a className="secondary" href={clearHref}>Clear search</a>
            : data.canManage ? (
              <>
                {workspace ? <><button className="secondary" onClick={() => openLinker(workspace.id)}>＋ Link initiative</button>{" "}</> : null}
                <CreateInitiativeButton allowed workspace={workspace?.id} onOpen={initial => openEditor(null, undefined, initial)} />
              </>
            ) : <p className="help">An admin or reviewer can manage shared initiatives.</p>}
        </section>
      )}
    </>
  );
}

/** One initiative: its counters, its visual jumps, and its member intents. */
export function InitiativeDetailView(props: InitiativeViewProps) {
  const { query } = props;
  const { openEditor, revision } = useInitiativeDialogs(props);
  const id = query.get("id") ?? "";
  const { data: group, error } = useRefreshableLoad<InitiativeDetail>(
    `${id}|${revision}`, props.refreshKey,
    () => api<InitiativeDetail>("/api/leadership/initiatives/" + encodeURIComponent(id)),
    props.onLoaded,
  );

  if (error) return <Empty title="This initiative is unavailable" description={error} />;
  if (!group) return <div className="loading">Loading initiative…</div>;
  const s = group.summary;
  const fromWorkspace = group.workspaces.find(scope => scope.id === query.get("fromWorkspace"));
  const stats: Array<[string, string, string]> = [
    ["Intents", num(s.intents), "Grouped by your team"],
    ["Repositories", num(s.repositories), "Publishing this initiative’s records"],
    ["Completed intents", `${num(s.completed)} of ${num(s.intents)}`, "Explicit workflow completions"],
    ["Need attention", num(s.needsAttention), "Decisions, blockers, or reporting gaps"],
  ];

  return (
    <>
      <a className="back" href={href("initiatives")}>← All initiatives</a>
      <PageHeading
        title={group.name}
        description={group.description || "Intents grouped around a shared outcome."}
        actions={
          <>
            <GroupBadge group={group} />
            {group.canManage ? <button className="primary" onClick={() => openEditor(group.id)}>Edit initiative</button> : null}
          </>
        }
        eyebrow="INITIATIVE"
      />
      <div className="initiative-metadata"><span>User-created grouping · {num(s.workspaces)} workspaces</span><span>Created by {group.createdBy}</span><span>Edited {date(group.updatedAt)}</span>{group.demo ? <Badge color="blue">Demo grouping</Badge> : null}</div>
      {fromWorkspace ? (
        <div className="initiative-workspace-scope"><strong>Full initiative · all {num(s.intents)} intents across {num(s.workspaces)} workspaces.</strong> <a href={href("initiatives", { workspace: fromWorkspace.id })}>← Linked initiatives in {fromWorkspace.name}</a></div>
      ) : null}
      <div className="initiative-stats">
        {stats.map(([name, value, note], index) => (
          <div className={`stat ${index === 3 && s.needsAttention ? "metric-amber" : index === 2 ? "metric-green" : ""}`} key={name}><div className="stat-top">{name}</div><div className="stat-number">{value}</div><p className="stat-caption">{note}</p></div>
        ))}
      </div>
      {s.needsVerification ? (
        <div className="info-strip warning"><div>{num(s.needsVerification)} {s.needsVerification === 1 ? "intent needs" : "intents need"} verification because an audit is unavailable, retained, uncertain, or its sync is paused or failing. Completion below describes the recorded checkpoint.</div></div>
      ) : null}
      <section className="card initiative-explore"><div><h2>Explore this initiative</h2><p>Explore delivery progress across its intents.</p></div><nav aria-label="Initiative visual views"><a className="secondary" href={visualHref(group, "map")}>▦ Portfolio map</a><a className="secondary" href={visualHref(group, "board")}>▥ Lifecycle board</a></nav></section>
      <section className="card initiative-members">
        <div className="card-head">
          <div><h2><CardTitle count={s.intents}>{"Intents in this initiative "}</CardTitle></h2><p>Each intent keeps its own lifecycle, repository, and committed evidence.</p></div>
          {group.canManage ? <button className="ghost" onClick={() => openEditor(group.id)}>Manage intents</button> : null}
        </div>
        <div className="initiative-member-progress">
          <StatusBar summary={s} />
          <div className="initiative-state-legend">
            {Object.entries({ ...s.states, missing: s.missing }).filter(([, count]) => count).map(([state, count]) => (
              <span key={state}><i className={`state-${state}`}></i>{num(count)} {stateLabel(state).toLowerCase()}</span>
            ))}
          </div>
        </div>
        <div className="table-wrap"><table>
          <thead><tr><th>Intent / repository</th><th>Recorded status</th><th>Lifecycle</th><th>Latest audit checkpoint</th></tr></thead>
          <tbody>
            {group.intents.map(member => {
              const i = member.checkpoint;
              return (
                <tr data-initiative-member={member.intentId} key={member.intentId}>
                  <td>{i ? <a className="row-title" href={memberHref(member, group, query)}>{member.title}</a> : <strong>{member.title}</strong>}<span className="row-meta">{member.repositoryName} · {member.branch}</span><span className="row-meta"><WorkspaceLink workspace={intentWorkspace(member)} /></span></td>
                  <td><Badge color={colors[i?.status || "missing"]}>{i ? i.statusLabel : "Audit unavailable"}</Badge><span className="row-meta status-note">{!i ? member.availabilityLabel : i.attention[0]?.label || (i.sourceUnavailable ? "Repository sync failed" : i.pausedSync ? "Repository sync paused" : "")}</span></td>
                  <td>{i ? (i.phase ? wordsKeepingCase(i.phase) : i.status === "completed" ? "Workflow completed" : "Phase not recorded") : "Unavailable"}<span className="row-meta">{i?.stage ? wordsKeepingCase(i.stage) : ""}</span></td>
                  <td>{i ? (
                    <>
                      {date(i.publication.at)}<span className={`row-meta ${i.stale ? "freshness-warning" : ""}`}>{i.stale ? num(i.ageDays) + " days without an audit update · " : ""}<code>{shortSha(i.publication.sha)}</code></span><a className="initiative-evidence-link" href={memberHref(member, group, query)}>View checkpoint &amp; evidence →</a>
                    </>
                  ) : <span className="row-meta">Retained as an initiative member.<br />Reconnect its audit or remove it from the group.</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table></div>
        <p className="metric-note">An initiative is a grouping of intents. Completion counts describe recorded intent workflows; they do not estimate overall delivery effort.</p>
      </section>
    </>
  );
}

/** Everything the old editor closure held between renderChoices() calls. */
interface EditorState {
  group: InitiativeDetail | null;
  choices: InitiativeChoice[];
  selected: Set<string>;
  search: string;
  repository: string;
  workspace: string;
  error: string;
  /** Set by a rejected submit, so the next valid selection clears the message. */
  selectionError: boolean;
  busy: boolean;
}

/** The picker rows, filtered and ordered as renderChoices() did on every keystroke. */
function choiceRows(state: EditorState): InitiativeChoice[] {
  const search = state.search.toLowerCase().trim();
  return state.choices
    .filter(choice => (!state.repository || choice.repositoryId === state.repository) &&
      (!state.workspace || intentWorkspace(choice)?.id === state.workspace) &&
      (!search || [choice.title, choice.repositoryName, choice.workspace, choice.space?.name, choice.directory]
        .some(value => value?.toLowerCase().includes(search))))
    .sort((a, b) => a.repositoryName.localeCompare(b.repositoryName) || a.title.localeCompare(b.title));
}

const choiceLabel = (choice: InitiativeChoice): string => {
  const workspace = intentWorkspace(choice);
  return workspace ? workspaceLabel({ ...workspace, repositoryName: choice.repositoryName })
    : choice.repositoryName + " · workspace not recorded";
};

function EditorBody({ state, repositories, workspaces, initialWorkspace, onFilter, onToggle, onSubmit, onEnd }: {
  state: EditorState;
  repositories: Array<{ id: string; name: string }>;
  workspaces: WorkspaceRef[];
  initialWorkspace: string;
  onFilter: (next: Partial<EditorState>) => void;
  onToggle: (intentId: string, checked: boolean) => void;
  onSubmit: (form: HTMLFormElement) => void;
  onEnd: () => void;
}) {
  // The old submit handler and the link picker's fetches gave up once their
  // form had left the document (`form.isConnected`). This cleanup is that
  // signal: a response that arrives after the dialog closed is dropped.
  useEffect(() => onEnd, [onEnd]);

  const rows = choiceRows(state);
  const selected = state.choices.filter(choice => state.selected.has(choice.intentId));
  const repositoryCount = new Set(selected.map(choice => choice.repositoryId)).size;

  return (
    <form id="initiative-editor" onSubmit={event => { event.preventDefault(); onSubmit(event.currentTarget); }}>
      <div className="form-grid"><div className="field full"><label htmlFor="initiative-name">Initiative name</label><input id="initiative-name" name="name" maxLength={120} required autoFocus defaultValue={state.group?.name ?? ""} placeholder="For example, Customer onboarding" /></div>
        <div className="field full"><label htmlFor="initiative-description">Outcome or description <span className="muted">(optional)</span></label><textarea id="initiative-description" name="description" rows={2} maxLength={1000} placeholder="What should these intents achieve together?" defaultValue={state.group?.description ?? ""}></textarea></div></div>
      <fieldset className="initiative-picker"><legend>Choose intents</legend><p className="help">Select intents across workspaces and repositories. Their workflow records stay in their original workspace.</p>
        {/*
          The shared WorkspaceFilter takes no onChange prop and wrapping it
          would add markup, so this container carries the handler for that one
          select. The old module attached three listeners that all re-rendered
          the whole picker, which is what these three handlers do.
        */}
        <div className="initiative-picker-filters" onChange={(event: FormEvent<HTMLDivElement>) => {
          const target = event.target as HTMLSelectElement;
          if (target.id === "initiative-workspace-filter") onFilter({ workspace: target.value });
        }}><div className="field"><label htmlFor="initiative-intent-search">Search intents</label><input id="initiative-intent-search" type="search" maxLength={200} placeholder="Intent, workspace, or repository…" onChange={event => onFilter({ search: event.currentTarget.value })} /></div>
        <div className="field"><label htmlFor="initiative-repo-filter">Filter by repository</label><select id="initiative-repo-filter" onChange={event => onFilter({ repository: event.currentTarget.value })}><option value="">All repositories</option>{repositories.map(repository => <option key={repository.id} value={repository.id}>{repository.name}</option>)}</select></div>
        <WorkspaceFilter workspaces={workspaces} selected={initialWorkspace} id="initiative-workspace-filter" /></div>
        <div id="initiative-choices" className="initiative-choices">
          {rows.length ? rows.map(choice => (
            <label className="initiative-choice" key={choice.intentId}>
              <input type="checkbox" data-intent-choice={choice.intentId} checked={state.selected.has(choice.intentId)} onChange={event => onToggle(choice.intentId, event.currentTarget.checked)} aria-label={choice.title + " · " + choice.repositoryName} />
              <span><strong>{choice.title}</strong><small>{choiceLabel(choice)}</small>{choice.missing ? <small className="initiative-attention">Audit unavailable · existing member</small> : null}</span><Badge color={colors[choice.status || "missing"]}>{choice.statusLabel}</Badge></label>
          )) : <p className="initiative-choice-empty">No matching intents. Try another filter, or connect a repository with committed AIDLC audits.</p>}
        </div>
        <div id="initiative-selection" className="initiative-selection" aria-live="polite">{`${selected.length} ${selected.length === 1 ? "intent" : "intents"} selected across ${repositoryCount} ${repositoryCount === 1 ? "repository" : "repositories"}`}</div>
        <div id="initiative-selected" className="initiative-selected">
          {selected.map(choice => (
            <button type="button" key={choice.intentId} aria-label={"Remove " + choice.title + " from selection"} onClick={() => onToggle(choice.intentId, false)}>{choice.title} <span aria-hidden="true">×</span></button>
          ))}
        </div>
      </fieldset><p className="help section-space">This grouping is saved in the dashboard and shared with people who can access every selected repository. Intents can belong to multiple initiatives.</p><p className="form-error" id="initiative-error" role="alert">{state.error}</p>
    </form>
  );
}

function EditorFooter({ state, onRemove, onClose }: {
  state: EditorState; onRemove: (group: InitiativeDetail) => void; onClose: () => void;
}) {
  const group = state.group;
  return (
    <>
      {group ? <button className="ghost initiative-remove" type="button" onClick={() => onRemove(group)}>Remove initiative</button> : null}
      <button className="secondary" onClick={onClose}>Cancel</button>
      <button className="primary" form="initiative-editor" disabled={state.busy}>{group ? "Save changes" : "Create initiative"}</button>
    </>
  );
}

function RemoveBody({ group, error, onEnd }: { group: InitiativeDetail; error: string; onEnd: () => void }) {
  useEffect(() => onEnd, [onEnd]);
  return (
    <>
      <p className="data-explanation">This removes the grouping. Its {num(group.summary.intents)} intents, repositories, and committed audit evidence remain available.</p><p className="form-error" id="initiative-remove-error" role="alert">{error}</p>
    </>
  );
}

/** Which note the link picker shows while no membership is loaded. */
type LinkerChoices = "initial" | "cleared" | "loading" | "failed" | "loaded";

interface LinkerState {
  group: InitiativeDetail | null;
  choices: LinkerChoices;
  selected: Set<string>;
  error: string;
  busy: boolean;
}

const LINK_LIMIT_ERROR = "An initiative can contain up to 500 intents. Select fewer intents.";

/** updateSelection()'s error line: the only message it ever set itself. */
const linkLimitError = (group: InitiativeDetail | null, selected: Set<string>): string =>
  (group?.intents.length ?? 0) + selected.size > 500 ? LINK_LIMIT_ERROR : "";

function LinkerBody({ workspace, groups, state, onChoose, onToggle, onCreate, onSubmit, onEnd }: {
  workspace: InitiativeWorkspaceDetail;
  groups: InitiativeRow[];
  state: LinkerState;
  onChoose: (value: string) => void;
  onToggle: (intentId: string, checked: boolean) => void;
  onCreate: () => void;
  onSubmit: () => void;
  onEnd: () => void;
}) {
  useEffect(() => onEnd, [onEnd]);

  const existing = new Set(state.group?.intents.map(member => member.intentId) ?? []);
  const already = workspace.intents.filter(intent => existing.has(intent.intentId)).length;
  const selected = state.selected.size;

  return (
    <form id="initiative-linker" onSubmit={event => { event.preventDefault(); onSubmit(); }}>
      <div className="initiative-link-context"><div><strong>{workspace.name}</strong><small>{num(workspace.intents.length)} intents · {workspace.repositoryName}</small></div><Badge color="blue">Workspace</Badge></div>
      <div className="initiative-link-picker"><div className="field"><label htmlFor="initiative-link-target">Initiative</label><select id="initiative-link-target" required autoFocus disabled={!groups.length || state.busy} onChange={event => onChoose(event.currentTarget.value)}><option value="">{groups.length ? "Choose an initiative…" : "No initiatives yet"}</option>{groups.map(group => <option key={group.id} value={group.id}>{group.name} · {num(group.summary.intents)} intents across {num(group.summary.workspaces)} workspaces</option>)}</select></div><button type="button" className="secondary" onClick={onCreate}>＋ Create initiative</button></div>
      <div id="initiative-link-preview" className="initiative-link-preview" hidden={!state.group}>{state.group ? <><strong>{state.group.name}</strong>{num(state.group.summary.intents)} existing intents across {num(state.group.summary.workspaces)} workspaces. Linking adds the selected intents to this full initiative.</> : null}</div>
      <h3>Intents in this workspace</h3><p className="help">Selected intents join the initiative. Manage existing membership from its full detail page.</p>
      <div id="initiative-link-choices" className="initiative-choices section-space">
        {state.choices === "loaded"
          ? (workspace.intents.length ? workspace.intents.map(intent => (
            <label className="initiative-link-choice" key={intent.intentId}>
              <input type="checkbox" data-link-intent={intent.intentId} checked={existing.has(intent.intentId) || state.selected.has(intent.intentId)} disabled={existing.has(intent.intentId)} onChange={event => onToggle(intent.intentId, event.currentTarget.checked)} aria-label={intent.title + " · " + workspace.name} />
              <span><strong>{intent.title}</strong><small>{intent.checkpoint?.statusLabel || intent.statusLabel || "Awaiting committed audit"}</small></span>
              {existing.has(intent.intentId) ? <Badge>Already linked</Badge> : null}</label>
          )) : <p className="initiative-choice-empty">No committed intents are recorded in this workspace yet.</p>)
          : (
            <p className="initiative-choice-empty">{
              state.choices === "loading" ? "Loading current initiative membership…"
                : state.choices === "failed" ? "Could not load this initiative. Choose it again to retry."
                  : state.choices === "cleared" ? "Choose an initiative above."
                    : groups.length ? "Choose an initiative above to see which intents are already linked."
                      : "Create an initiative to start grouping related intents."
            }</p>
          )}
      </div>
      <p id="initiative-link-selection" className="initiative-link-selection" aria-live="polite">{state.group
        ? `${num(selected)} ${selected === 1 ? "intent" : "intents"} to add · ${num(already)} already linked from this workspace` : ""}</p>
      <p id="initiative-link-error" className="form-error initiative-link-error" role="alert">{state.error}</p>
    </form>
  );
}

function LinkerFooter({ state, onClose }: { state: LinkerState; onClose: () => void }) {
  const selected = state.selected.size;
  const total = (state.group?.intents.length ?? 0) + selected;
  return (
    <>
      <button type="button" className="secondary" onClick={onClose}>Cancel</button>
      <button className="primary initiative-link-submit" form="initiative-linker" disabled={state.busy || !state.group || !selected || total > 500}>{selected ? `Link ${num(selected)} ${selected === 1 ? "intent" : "intents"}` : "Link intents"}</button>
    </>
  );
}

export interface InitiativeDialogs {
  /** Was openEditor(id, initialIntentId, initialWorkspace). */
  openEditor: (id: string | null, seedIntentId?: string, initialWorkspace?: string) => void;
  /** Was openLinker(workspaceId, initialIntentId). */
  openLinker: (workspaceId: string, seedIntentId?: string) => void;
  /** Bumped after every saved change, where the old code called render(). */
  revision: number;
}

/**
 * The create/edit, link and remove dialogs. Each opener loads what its dialog
 * needs and only then hands a ModalRequest to the caller, as openEditor() and
 * openLinker() only called modal() once their requests had resolved; a failure
 * before that point is a toast and no dialog, exactly as the app's click
 * handler reported it. Every later state change hands over a fresh request, so
 * the body and the footer — which the old code mutated through
 * `document.querySelector` — stay consistent without touching the DOM.
 */
export function useInitiativeDialogs(
  { canManage, navigate, onOpenModal, onCloseModal, onChanged, toast }: InitiativeViewProps,
): InitiativeDialogs {
  const [revision, setRevision] = useState(0);
  // Was linkEpoch: the token of the most recently opened dialog. A response
  // for an older token is dropped instead of overwriting a newer dialog.
  const epoch = useRef(0);

  const openRemove = useCallback((group: InitiativeDetail): void => {
    const token = ++epoch.current;
    let live = true;
    const end = () => { live = false; };
    let state = { error: "", busy: false };
    const show = () => { if (live && token === epoch.current) onOpenModal(request()); };
    const update = (next: Partial<typeof state>) => { state = { ...state, ...next }; show(); };
    const confirm = async () => {
      update({ busy: true });
      try {
        await api("/api/leadership/initiatives/" + group.id, { method: "DELETE", body: JSON.stringify({ version: group.version }) });
        onCloseModal();
        onChanged(group.id);
        setRevision(current => current + 1);
        navigate("initiatives");
        toast("Initiative removed. Its intents remain available.");
      } catch (error) { update({ error: message(error), busy: false }); }
    };
    const request = (): ModalRequest => ({
      title: "Remove initiative",
      description: `Remove “${group.name}” from the dashboard?`,
      body: <RemoveBody group={group} error={state.error} onEnd={end} />,
      footer: (
        <>
          <button className="secondary" onClick={onCloseModal}>Cancel</button>
          <button className="primary" id="confirm-initiative-remove" disabled={state.busy} onClick={() => { void confirm(); }}>Remove grouping</button>
        </>
      ),
    });
    show();
  }, [navigate, onChanged, onCloseModal, onOpenModal, toast]);

  const openEditor = useCallback(async (id: string | null, seedIntentId?: string, initialWorkspace = ""): Promise<void> => {
    if (!canManage) return;
    const token = ++epoch.current;
    let live = true;
    const end = () => { live = false; };
    try {
      const [group, first] = await Promise.all([
        id ? api<InitiativeDetail>("/api/leadership/initiatives/" + encodeURIComponent(id)) : Promise.resolve(null),
        api<CataloguePayload>("/api/leadership/intent-catalogue"),
      ]);
      const all = [...first.intents];
      const pages = Math.ceil(first.total / first.limit);
      for (let page = 2; page <= pages; page += 4) {
        const batch = await Promise.all(Array.from({ length: Math.min(4, pages - page + 1) },
          (_, offset) => api<CataloguePayload>("/api/leadership/intent-catalogue?page=" + (page + offset))));
        all.push(...batch.flatMap(received => received.intents));
      }
      const choices = new Map<string, InitiativeChoice>(all.map(row => [row.intentId, { ...row, missing: false }]));
      // An existing member whose audit is no longer readable stays selectable
      // until the user removes it explicitly.
      for (const member of group?.intents ?? []) {
        if (!choices.has(member.intentId)) choices.set(member.intentId, { ...member, missing: true, statusLabel: "Audit unavailable" });
      }
      let state: EditorState = {
        group,
        choices: [...choices.values()],
        selected: new Set(group ? group.intents.map(member => member.intentId)
          : seedIntentId && choices.has(seedIntentId) ? [seedIntentId] : []),
        search: "",
        repository: "",
        // renderChoices() read the workspace select on its first run, so the
        // picker starts filtered by the workspace the dialog was opened from.
        workspace: initialWorkspace,
        error: "",
        selectionError: false,
        busy: false,
      };
      const show = () => { if (live && token === epoch.current) onOpenModal(request()); };
      const update = (next: Partial<EditorState>) => { state = { ...state, ...next }; show(); };
      const toggle = (intentId: string, checked: boolean) => {
        const selected = new Set(state.selected);
        if (checked) selected.add(intentId); else selected.delete(intentId);
        // renderSelection() cleared a rejected submit's message as soon as the
        // selection became valid again.
        const cleared = state.selectionError && selected.size > 0 && selected.size <= 500;
        update(cleared ? { selected, error: "", selectionError: false } : { selected });
      };
      const submit = async (form: HTMLFormElement) => {
        const fields: Record<string, string> = {};
        for (const [key, value] of new FormData(form)) if (typeof value === "string") fields[key] = value;
        // The intent picker's workspace filter sits inside this form, but it
        // narrows the list being picked from; it is not part of the initiative.
        delete fields.workspace;
        if (!state.selected.size) { update({ selectionError: true, error: "Select at least one intent for this initiative." }); return; }
        if (state.selected.size > 500) { update({ selectionError: true, error: "Choose up to 500 intents for one initiative." }); return; }
        update({ busy: true, error: "" });
        try {
          const saved = await api<{ id: string }>("/api/leadership/initiatives" + (group ? "/" + group.id : ""), {
            method: group ? "PATCH" : "POST",
            body: JSON.stringify({ ...fields, intentIds: [...state.selected], ...(group ? { version: group.version } : {}) }),
          });
          onCloseModal();
          onChanged();
          setRevision(current => current + 1);
          navigate("initiative", { id: saved.id, fromWorkspace: initialWorkspace || paramsOf(location.hash).get("fromWorkspace") || "" });
          toast(group ? "Initiative updated." : "Initiative created.");
        } catch (error) { update({ error: message(error), busy: false }); }
      };
      const request = (): ModalRequest => ({
        title: group ? "Edit initiative" : "Create initiative",
        description: "Bring related intents together across repositories.",
        body: (
          <EditorBody
            state={state}
            repositories={first.repositories}
            workspaces={first.workspaces}
            initialWorkspace={initialWorkspace}
            onFilter={update}
            onToggle={toggle}
            onSubmit={form => { void submit(form); }}
            onEnd={end}
          />
        ),
        footer: <EditorFooter state={state} onRemove={openRemove} onClose={onCloseModal} />,
      });
      show();
    } catch (error) { toast(message(error)); }
  }, [canManage, navigate, onChanged, onCloseModal, onOpenModal, openRemove, toast]);

  const openLinker = useCallback(async (workspaceId: string, seedIntentId?: string): Promise<void> => {
    if (!canManage) return;
    const token = ++epoch.current;
    let live = true;
    // Was the second use of linkEpoch: which membership fetch this picker is
    // still waiting for, independent of which dialog is open.
    let pending = 0;
    const end = () => { live = false; };
    try {
      const [workspace, catalogue] = await Promise.all([
        api<InitiativeWorkspaceDetail>("/api/leadership/workspaces/" + encodeURIComponent(workspaceId)),
        api<InitiativeListPayload>("/api/leadership/initiatives"),
      ]);
      if (token !== epoch.current) return;
      const groups = catalogue.initiatives;
      let state: LinkerState = { group: null, choices: "initial", selected: new Set(), error: "", busy: false };
      const show = () => { if (live && token === epoch.current) onOpenModal(request()); };
      const update = (next: Partial<LinkerState>) => { state = { ...state, ...next }; show(); };
      const choose = async (value: string) => {
        const mine = ++pending;
        update({ group: null, selected: new Set(), error: "", choices: value ? "loading" : "cleared" });
        if (!value) return;
        try {
          const group = await api<InitiativeDetail>("/api/leadership/initiatives/" + encodeURIComponent(value));
          if (mine !== pending || !live || token !== epoch.current) return;
          const existing = new Set(group.intents.map(member => member.intentId));
          const selected = new Set<string>();
          if (seedIntentId && workspace.intents.some(intent => intent.intentId === seedIntentId) && !existing.has(seedIntentId)) {
            selected.add(seedIntentId);
          }
          update({ group, selected, choices: "loaded", error: linkLimitError(group, selected) });
        } catch (error) {
          if (mine !== pending || !live || token !== epoch.current) return;
          update({ choices: "failed", error: message(error) });
        }
      };
      const toggle = (intentId: string, checked: boolean) => {
        const selected = new Set(state.selected);
        if (checked) selected.add(intentId); else selected.delete(intentId);
        update({ selected, error: linkLimitError(state.group, selected) });
      };
      const submit = async () => {
        const group = state.group;
        const selected = [...state.selected];
        if (!group || state.busy || !selected.length || group.intents.length + selected.length > 500) return;
        update({ busy: true, error: "" });
        try {
          const saved = await api<{ id: string; name: string }>("/api/leadership/initiatives/" + group.id, {
            method: "PATCH",
            body: JSON.stringify({
              name: group.name, description: group.description, version: group.version,
              intentIds: [...new Set([...group.intents.map(member => member.intentId), ...selected])],
            }),
          });
          onCloseModal();
          onChanged();
          setRevision(current => current + 1);
          navigate("initiative", { id: saved.id, fromWorkspace: workspace.id });
          toast(`Linked ${num(selected.length)} ${selected.length === 1 ? "intent" : "intents"} to ${saved.name}.`);
        } catch (error) { update({ error: message(error), busy: false }); }
      };
      const request = (): ModalRequest => ({
        title: "Link initiative",
        description: "Choose an initiative, then select the intents to add from this workspace.",
        body: (
          <LinkerBody
            workspace={workspace}
            groups={groups}
            state={state}
            onChoose={value => { void choose(value); }}
            onToggle={toggle}
            onCreate={() => { void openEditor(null, seedIntentId, workspace.id); }}
            onSubmit={() => { void submit(); }}
            onEnd={end}
          />
        ),
        footer: <LinkerFooter state={state} onClose={onCloseModal} />,
      });
      show();
    } catch (error) { toast(message(error)); }
  }, [canManage, navigate, onChanged, onCloseModal, onOpenModal, openEditor, toast]);

  return { openEditor, openLinker, revision };
}
