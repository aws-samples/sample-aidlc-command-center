// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/spaces-view.js. That module built each view as an
// HTML string and escaped every interpolation by hand with esc(); one missed
// call was an XSS hole. Here every value is a JSX text child, so React escapes
// it: there is deliberately no esc() (it would double-encode) and no
// dangerouslySetInnerHTML anywhere. Class names, text, markup order and link
// targets are unchanged, so the existing portfolio/web/*.css keeps applying.
//
// The old createSpaceViews({ api, heading }) factory is gone: each view fetches
// through api() itself, and heading() is the PageHeading component.
import { useEffect, useState } from "react";
import { api } from "../api";
import { useRefreshableLoad } from "./useRefreshableLoad";
import { date, num } from "../format";
import { href, type HrefValues } from "../router";
import { Badge, Card, CardTitle, Empty, IntentLink, PageHeading, ShortSha, Table } from "../chrome/Primitives";

/** A space reference: enough to label and link one. The bare space context carried on an intent has no repositoryName. */
export interface SpaceRef {
  id: string;
  name: string;
  repositoryName?: string | null;
  workspace: { id: string; name: string; directory: string };
}

export interface SpaceCounts {
  intents: number;
  registeredIntents: number;
  reportingIntents: number;
  awaitingAudit: number;
  completed: number;
  needsAttention: number;
  sessions: number;
}

export interface SpaceIssue { spaceId: string; directory: string; code: string; message: string }

/** One row of /api/leadership/spaces. */
export interface SpaceSummary extends SpaceRef {
  repositoryId: string;
  repositoryName: string;
  branch: string;
  directory: string;
  demo: boolean;
  lastSynced: string | null;
  lastAuditAt: string | null;
  syncFailed: boolean;
  pausedSync: boolean;
  issues: SpaceIssue[];
  registry: { path: string; state: "available" | "missing" | "unreadable" };
  memory: Array<{ scope: "org" | "team" | "project"; path: string }>;
  summary: SpaceCounts;
}

export interface SpacesResponse {
  spaces: SpaceSummary[];
  repositories: Array<{ id: string; name: string }>;
}

/** One row of the intents table in the space detail. */
export interface SpaceIntentRow {
  intentId: string;
  title: string;
  status: string | null;
  statusLabel: string;
  registryStatus: string | null;
  repositoriesInScope: string[];
  checkpoint: {
    needsAttention: boolean;
    attention: Array<{ label: string }>;
    publication: { at: string | null; sha: string };
  } | null;
}

/** /api/leadership/spaces/:id — a summary row plus its intents. */
export interface SpaceDetail extends SpaceSummary { intents: SpaceIntentRow[] }

export const spaceLabel = (space: SpaceRef): string =>
  `${space.name} · ${space.repositoryName || space.workspace.name}${space.repositoryName && space.workspace.directory !== "." ? " / " + space.workspace.directory : ""}`;

/** The old spaceLink(space, qualified) helper, which other views import. */
export function SpaceLink({ space, qualified = false }: { space?: SpaceRef | null; qualified?: boolean }) {
  if (!space) return <span className="muted">Space not recorded</span>;
  return <a className="space-link" href={href("space", { id: space.id })} title={spaceLabel(space)}>◈ {qualified ? spaceLabel(space) : space.name}</a>;
}

/**
 * Space picker for the other views' filter bars. Uncontrolled, as the old
 * markup was: the enclosing form reads it by name on submit.
 */
export function SpaceFilter({ spaces = [], selected = "", id = "space-filter" }: {
  spaces?: SpaceRef[]; selected?: string; id?: string;
}) {
  return (
    <div className="field space-filter">
      <label htmlFor={id}>Space</label>
      <select id={id} name="space" defaultValue={selected}>
        <option value="">All spaces</option>
        {spaces.map(s => <option key={s.id} value={s.id}>{spaceLabel(s)}</option>)}
      </select>
    </div>
  );
}

/** This entry describes all authorized spaces, independently of the chart filters. */
export function SpacesOverview({ data }: { data: { spaces?: SpaceSummary[] | null } }) {
  const spaces = data.spaces || [], repositories = new Set(spaces.map(s => s.repositoryId)).size;
  const intents = spaces.reduce((total, s) => total + s.summary.intents, 0);
  const pending = spaces.reduce((total, s) => total + s.summary.awaitingAudit, 0);
  return (
    <section className="spaces-overview" aria-labelledby="overview-spaces-title">
      <div className="spaces-overview-copy">
        <span className="spaces-overview-icon" aria-hidden="true">◈</span>
        <div>
          <h2 id="overview-spaces-title">Spaces <span className="spaces-overview-count">{num(spaces.length)}</span></h2>
          <p>Shared working context across all connected repositories.</p>
        </div>
      </div>
      <div className="spaces-overview-summary">
        {spaces.length ? (
          <>
            <strong>{num(intents)} {intents === 1 ? "intent" : "intents"} · {num(repositories)} audit {repositories === 1 ? "repository" : "repositories"}</strong>
            <span>{pending ? `${num(pending)} awaiting a readable audit` : "Discovered from committed workflow records"}</span>
          </>
        ) : <span>Spaces appear when teams commit their workflow records.</span>}
      </div>
      <a className="secondary" href={href("spaces")}>Explore spaces →</a>
    </section>
  );
}

export interface SpaceScopeData {
  selectedSpace?: SpaceRef | null;
  summary?: { awaitingAudit?: number } | null;
  scope?: { repository?: string | null } | null;
}

export function SpaceScope({ data }: { data: SpaceScopeData }) {
  const s = data.selectedSpace, pending = data.summary?.awaitingAudit || 0;
  return (
    <>
      {s ? <div className="space-scope"><span>Space</span><SpaceLink space={s} qualified /></div> : null}
      {pending ? (
        <div className="info-strip">
          <div>
            {num(pending)} committed {pending === 1 ? "intent is" : "intents are"} awaiting a readable audit. Delivery charts show recorded audit checkpoints.{" "}
            <a href={s ? href("space", { id: s.id }) : href("spaces", { repository: data.scope?.repository })}>View space records →</a>
          </div>
        </div>
      ) : null}
    </>
  );
}

/**
 * One GET, re-run when the path changes. This replaces the `await api(...)` at
 * the top of the old listView()/detailView(), which could only render once the
 * response had arrived; the loading and error branches match the ones App.tsx
 * already shows around a view.
 */
function useLoad<T>(path: string, refreshKey?: number, onLoaded?: () => void): { data: T | null; error: string | null } {
  return useRefreshableLoad<T>(path, refreshKey, () => api<T>(path), onLoaded, "This view is unavailable.");
}

export interface SpacesViewProps {
  params: URLSearchParams;
  /** Same signature as App's navigate(); the filter bar replaces a bare form submit with it. */
  navigate: (view: string, values?: HrefValues) => void;
}

/** The spaces list. */
export function SpacesView({ params, navigate }: SpacesViewProps) {
  const filters = new URLSearchParams([...params].filter(([key]) => ["q", "repository"].includes(key)));
  const { data, error } = useLoad<SpacesResponse>("/api/leadership/spaces?" + filters);
  const q = params.get("q") ?? "", repository = params.get("repository") ?? "";
  const [draft, setDraft] = useState({ q, repository });
  // The old view re-rendered its whole form from the hash, so the inputs always
  // showed the applied filters. Re-sync on navigation to keep that.
  useEffect(() => { setDraft({ q, repository }); }, [q, repository]);

  if (error) return <Empty title="This view is unavailable" description={error} />;
  if (!data) return <div className="loading">Loading your workspace…</div>;

  return (
    <>
      <PageHeading title="Spaces" description="Shared working context discovered from your committed AIDLC records." eyebrow="SPACES · WORKING CONTEXT" />
      <div className="info-strip"><div>Spaces hold practices, knowledge, and intents. Initiatives let you group selected intents around an outcome.</div></div>
      <form
        id="space-filters"
        className="filterbar"
        onSubmit={event => { event.preventDefault(); navigate("spaces", { q: draft.q, repository: draft.repository }); }}
      >
        <div className="field search">
          <label htmlFor="space-search">Find a space</label>
          <input id="space-search" type="search" name="q" maxLength={200} value={draft.q} placeholder="Space, workspace, or repository…" onChange={e => setDraft({ ...draft, q: e.target.value })} />
        </div>
        <div className="field">
          <label htmlFor="space-repository">Audit repository</label>
          <select id="space-repository" name="repository" value={draft.repository} onChange={e => setDraft({ ...draft, repository: e.target.value })}>
            <option value="">All repositories</option>
            {data.repositories.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
        <button className="secondary">Apply</button>
        {filters.size ? <a className="ghost" href={href("spaces")}>Reset</a> : null}
      </form>
      <div className="space-grid">
        {data.spaces.length ? data.spaces.map(s => (
          <article className="card space-card" key={s.id}>
            <div className="space-card-label"><span>◈ SPACE</span>{s.demo ? <Badge color="blue">Demo</Badge> : null}</div>
            <h2><SpaceLink space={s} /></h2>
            <p className="space-location">{s.repositoryName}{s.workspace.directory !== "." ? " / " + s.workspace.directory : ""}</p>
            <div className="space-card-stats">
              <div><strong>{num(s.summary.intents)}</strong><span>intents</span></div>
              <div><strong>{num(s.summary.reportingIntents)}</strong><span>with audits</span></div>
              <div><strong>{num(s.summary.needsAttention)}</strong><span>need attention</span></div>
            </div>
            <p className="help">{s.summary.awaitingAudit ? `${num(s.summary.awaitingAudit)} awaiting a readable audit`
              : s.summary.intents ? `Latest audit ${date(s.lastAuditAt)}`
              : "Shared context is committed. No intents recorded yet."}</p>
            {s.syncFailed || s.pausedSync || s.issues.length ? <p className="freshness-warning">Source needs attention · open space for details</p> : null}
            <a className="space-card-open" href={href("space", { id: s.id })}>Open space <span>→</span></a>
          </article>
        )) : (
          // Hand-written rather than <Empty>: this one carries `card empty`, and
          // the Empty primitive can only emit `empty`, so the card frame the
          // stylesheet draws inside .space-grid would be lost.
          <div className="card empty">
            <h2>No committed spaces in this view</h2>
            <p>Spaces appear after their workflow records are committed to a connected repository’s tracked branch.</p>
          </div>
        )}
      </div>
      <details className="card space-how">
        <summary>How spaces appear here</summary>
        <p>AIDLC creates a <code>default</code> space automatically. Engineers can create another with <code>/aidlc space create payments-team</code> and select it with <code>/aidlc space switch payments-team</code>. Once its shared records are committed, the next repository sync discovers it.</p>
        <p>Every committed space is included. A developer’s local active-space selection does not filter this dashboard.</p>
      </details>
    </>
  );
}

/** Colour of a row's audit-status tag: attention first, then completion. */
const statusColor = (i: SpaceIntentRow): string =>
  i.checkpoint ? i.checkpoint.needsAttention ? "amber" : i.status === "completed" ? "green" : "blue" : "gray";

const memoryLabel = (scope: string): string =>
  scope === "org" ? "Framework baseline" : scope === "team" ? "Team practices" : "Project practices";

const registryNote = (state: string): string =>
  state === "available" ? "Read from committed records"
    : state === "missing" ? "Not committed · intents discovered from record files"
      : "Unreadable · metadata needs verification";

export interface SpaceViewProps {
  params: URLSearchParams;
  /** App's refresh counter: a change re-fetches in place, without the loading state. */
  refreshKey?: number;
  /** Called once fresh data is on screen, so App can stamp its last refresh. */
  onLoaded?: () => void;
}

/** One space. */
export function SpaceView({ params, refreshKey, onLoaded }: SpaceViewProps) {
  const { data: s, error } = useLoad<SpaceDetail>("/api/leadership/spaces/" + encodeURIComponent(params.get("id") ?? ""), refreshKey, onLoaded);
  const tokenScope: HrefValues = Object.fromEntries([...params].filter(([key]) => ["tokenPeriod", "tokenFrom", "tokenTo", "tokenMetric"].includes(key)));

  if (error) return <Empty title="This view is unavailable" description={error} />;
  if (!s) return <div className="loading">Loading your workspace…</div>;

  const m = s.summary;
  const jump = (view: string, name: string, extra: HrefValues = {}) =>
    <a className="secondary" href={href(view, { space: s.id, ...extra })}>{name}</a>;
  const stats: Array<[string, number, string]> = [
    ["Intents", m.intents, `${m.registeredIntents} registered in the workflow`],
    ["With audits", m.reportingIntents, `${m.awaitingAudit} awaiting a readable audit`],
    ["Need attention", m.needsAttention, "Recorded blockers, decisions, and gaps"],
    ["Completed", s.intents.filter(i => i.status === "completed").length, "Completed in the committed audit"],
  ];

  return (
    <>
      <a className="back" href={href("workspace", { id: s.workspace.id })}>← Back to workspace</a>
      <PageHeading
        title={s.name}
        description={`${s.repositoryName}${s.workspace.directory !== "." ? " / " + s.workspace.directory : ""} · ${s.branch}`}
        actions={s.demo ? <Badge color="blue">Demo space</Badge> : null}
        eyebrow="NATIVE SPACE · WORKFLOW CONTEXT"
      />
      <div className="space-context-note"><span>Discovered from committed workflow records</span><span>Last synced {date(s.lastSynced)}</span></div>
      {s.syncFailed || s.pausedSync || s.issues.length ? (
        <div className="info-strip warning">
          <div>
            {s.syncFailed ? "Repository sync failed. Showing the last collected space." : s.pausedSync ? "Automatic repository sync is paused." : ""}
            {s.issues.map((issue, n) => <p key={n}>{issue.message}</p>)}
          </div>
        </div>
      ) : null}
      {/* Hand-written rather than <Stat>: this view uses the icon-less stat
          variant, and the Stat primitive always renders a .stat-icon chip. */}
      <div className="space-stats">
        {stats.map(([name, value, note]) => (
          <div className="stat" key={name}>
            <div className="stat-top">{name}</div>
            <div className="stat-number">{num(value)}</div>
            <p className="stat-caption">{note}</p>
          </div>
        ))}
      </div>
      <section className="card space-explore">
        <div><h2>Explore this space</h2><p>Focus the existing views on these intents.</p></div>
        <div>
          {jump("portfolio", "Portfolio map", { layout: "map" })}
          {jump("portfolio", "Lifecycle board", { layout: "board" })}
          {jump("sessions", "Sessions")}
          {jump("portfolio", "Tokens by phase", { ...tokenScope, tokenView: "phases" })}
        </div>
      </section>
      <Card
        title={<CardTitle count={m.intents}>Intents in this space{" "}</CardTitle>}
        description="Each intent keeps its own audit checkpoint and can belong to an Initiative."
      >
        {s.intents.length ? (
          <Table headers={["Intent", "Audit status", "Repositories in scope", "Latest audit"]}>
            {s.intents.map(i => {
              const attention = i.checkpoint?.attention[0];
              return (
                <tr key={i.intentId}>
                  <td>
                    {i.checkpoint ? <IntentLink intent={i} extra={{ from: "space", space: s.id }} /> : <strong>{i.title}</strong>}
                    {i.registryStatus ? <span className="row-meta">Registry: {i.registryStatus}</span> : <span className="row-meta">Registry entry not available</span>}
                  </td>
                  <td>
                    <Badge color={statusColor(i)}>{i.statusLabel}</Badge>
                    {attention ? <span className="row-meta">{attention.label}</span> : null}
                  </td>
                  <td>
                    {i.repositoriesInScope.length
                      ? i.repositoriesInScope.map(r => <span className="space-repo" key={r}>{r}</span>)
                      : <span className="muted">Not listed in registry</span>}
                  </td>
                  <td>
                    {i.checkpoint ? (
                      <>
                        {date(i.checkpoint.publication.at)}
                        <span className="row-meta"><ShortSha sha={i.checkpoint.publication.sha} /></span>
                      </>
                    ) : <span className="muted">No readable audit at this checkpoint</span>}
                  </td>
                </tr>
              );
            })}
          </Table>
        ) : (
          <Empty title="Ready for the first intent" description="This space’s shared context is committed. Intents appear when the team commits their workflow records." />
        )}
        <p className="metric-note">Registry status is workflow metadata. Delivery status comes from readable audit events. Repositories in scope are declared by the intent; this does not establish which repositories were changed.</p>
      </Card>
      <div className="grid-equal">
        <Card title="Shared memory" description="Practices retained in this space for future work">
          <div className="card-body">
            <div className="space-memory">
              {s.memory.length
                ? s.memory.map(entry => <div key={entry.path}><strong>{memoryLabel(entry.scope)}</strong><code>{entry.path}</code></div>)
                : <p className="help">No standard memory files found at this checkpoint.</p>}
            </div>
          </div>
        </Card>
        <Card title="Source context" description="Where this workspace publishes its records">
          <div className="card-body space-source">
            <dl>
              <dt>Audit repository</dt>
              <dd>{s.repositoryName} · {s.branch}</dd>
              <dt>Workspace</dt>
              <dd>{s.workspace.directory === "." ? "Repository root" : s.workspace.directory}</dd>
              <dt>Intent registry</dt>
              <dd><code>{s.registry.path}</code><span className="row-meta">{registryNote(s.registry.state)}</span></dd>
            </dl>
            <p className="help">Code repositories in scope may be separate from the repository publishing these records.</p>
          </div>
        </Card>
      </div>
    </>
  );
}
