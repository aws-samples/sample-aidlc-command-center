// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Workspace list and workspace detail, ported from the HTML-string renderers in
// portfolio/web/workspaces-view.js (workspaceLink, workspaceFilter,
// workspaceScope, createWorkspaceViews).
//
// That module's esc() helper is gone rather than reimplemented: every value
// below is a JSX text child or an attribute, so React escapes it and a
// workspace name, intent title, space directory or sync issue message can no
// longer carry markup into the page. The pure helpers (intentWorkspace,
// workspaceLabel) stay plain functions because other modules import them.
// Class names, ids and element order are preserved byte-for-byte so the
// existing stylesheets (style.css, repository.css, spaces-view.css) keep
// applying.
import type { ReactNode } from "react";
import { api } from "../api";
import { useRefreshableLoad } from "./useRefreshableLoad";
import { date, num } from "../format";
import { href, type HrefValues } from "../router";
import { Badge, Card, CardTitle, Empty, IntentLink, PageHeading, ShortSha, Stat, Table } from "../chrome/Primitives";

/** A workspace reference: one project root, as every audit payload reports it. */
export interface WorkspaceRef {
  id: string;
  name: string;
  repositoryName?: string | null;
}

/** Anything the audit API hangs a workspace off: an intent row, member or session. */
export interface WorkspaceScoped {
  workspaceContext?: WorkspaceRef | null;
  space?: { workspace?: WorkspaceRef | null } | null;
}

/** The per-workspace counters the detail stats and the scope strip read. */
export interface WorkspaceCounts {
  intents: number;
  registeredIntents: number;
  reportingIntents: number;
  awaitingAudit: number;
  needsAttention: number;
  completed: number;
}

/** One row of GET /api/leadership/workspaces, passed through to renderCards. */
export interface WorkspaceSummary extends WorkspaceRef {
  directory: string;
  repositoryId: string;
  branch: string;
  summary: WorkspaceCounts;
}

export interface IntentCheckpoint {
  needsAttention: boolean;
  attention: Array<{ label: string }>;
  publication: { at: string | null; sha: string };
}

export interface WorkspaceIntentRow {
  intentId: string;
  title: string;
  status: string | null;
  statusLabel: string;
  space?: { name: string } | null;
  repositoriesInScope: string[];
  checkpoint: IntentCheckpoint | null;
}

export interface WorkspaceSpaceRow {
  id: string;
  name: string;
  directory: string;
  summary: { intents: number };
}

/** GET /api/leadership/workspaces/:id */
export interface WorkspaceDetail extends WorkspaceRef {
  repositoryName: string;
  directory: string;
  branch: string;
  demo?: boolean;
  lastSynced: string | null;
  syncFailed: boolean;
  pausedSync: boolean;
  issues: Array<{ message: string }>;
  spaces: WorkspaceSpaceRow[];
  intents: WorkspaceIntentRow[];
  summary: WorkspaceCounts;
}

export interface InitiativeGroup {
  id: string;
  name: string;
  intentIds: string[];
}

/** One audit overview row. The list view only needs its identity and workspace. */
export interface AuditIntent extends WorkspaceScoped {
  intentId: string;
}

/** GET /api/leadership, the paged audit overview the list view folds together. */
interface AuditOverview {
  intents: AuditIntent[];
  initiativeGroups: InitiativeGroup[];
  summary: { matchingIntents: number };
  limit: number;
}

/** GET /api/leadership/workspaces */
interface WorkspaceListPayload {
  workspaces: WorkspaceSummary[];
  repositories: Array<{ id: string; name: string }>;
}

/** The workspace an intent belongs to, or null when no audit recorded one. */
export const intentWorkspace = (intent: WorkspaceScoped): WorkspaceRef | null =>
  intent.workspaceContext || intent.space?.workspace || null;

/** "root · repository" where the two differ, so equal project roots stay distinct. */
export const workspaceLabel = (workspace: WorkspaceRef): string =>
  workspace.repositoryName && workspace.name !== workspace.repositoryName
    ? `${workspace.name} · ${workspace.repositoryName}` : workspace.name;

/** Link to one workspace, or the recorded absence of one. */
export function WorkspaceLink({ workspace, qualified = false }: {
  workspace: WorkspaceRef | null | undefined; qualified?: boolean;
}) {
  if (!workspace) return <span className="muted">Workspace not recorded</span>;
  const label = workspaceLabel(workspace);
  return (
    <a className="space-link" href={href("workspace", { id: workspace.id })} title={label}>
      ◈ {qualified ? label : workspace.name}
    </a>
  );
}

/**
 * The shared workspace <select> for every filterbar. Uncontrolled, as the
 * string version was: the surrounding form reads it through FormData on submit.
 */
export function WorkspaceFilter({ workspaces = [], selected = "", id = "workspace-filter" }: {
  workspaces?: WorkspaceRef[]; selected?: string | null; id?: string;
}) {
  return (
    <div className="field space-filter">
      <label htmlFor={id}>Workspace</label>
      <select id={id} name="workspace" defaultValue={selected ?? ""}>
        <option value="">All workspaces</option>
        {workspaces.map(workspace => (
          <option key={workspace.id} value={workspace.id}>{workspaceLabel(workspace)}</option>
        ))}
      </select>
    </div>
  );
}

export interface WorkspaceScopeData {
  selectedWorkspace?: WorkspaceRef | null;
  selectedSpace?: { name: string; repositoryName?: string | null; workspace: WorkspaceRef } | null;
  summary?: { awaitingAudit?: number } | null;
  scope?: { repository?: string | null } | null;
}

/** What the current view is scoped to, plus the intents still awaiting an audit. */
export function WorkspaceScope({ data, showWorkspace = true }: {
  data: WorkspaceScopeData; showWorkspace?: boolean;
}) {
  const workspace = data.selectedWorkspace || (data.selectedSpace
    ? { ...data.selectedSpace.workspace, repositoryName: data.selectedSpace.repositoryName } : null);
  const pending = data.summary?.awaitingAudit || 0;
  return (
    <>
      {workspace && showWorkspace ? (
        <div className="space-scope">
          <span>Workspace</span>
          <WorkspaceLink workspace={workspace} qualified />
          {data.selectedSpace ? <span>· Native space: {data.selectedSpace.name}</span> : null}
        </div>
      ) : null}
      {pending ? (
        <div className="info-strip">
          <div>
            {num(pending)} committed {pending === 1 ? "intent is" : "intents are"} awaiting a readable audit. Delivery charts show recorded audit checkpoints.{" "}
            <a href={workspace ? href("workspace", { id: workspace.id }) : href("workspaces", { repository: data.scope?.repository })}>View workspace records →</a>
          </div>
        </div>
      ) : null}
    </>
  );
}

const auditFilters = (query: URLSearchParams): URLSearchParams =>
  new URLSearchParams([...query].filter(([key]) => ["q", "repository"].includes(key)));

/**
 * Every audit page folded into one deduplicated intent list, four pages at a
 * time, exactly as the string renderer did before handing the rows to the cards.
 */
async function allAuditIntents(auditQuery: URLSearchParams, first: AuditOverview): Promise<AuditIntent[]> {
  const intents = [...first.intents], pages = Math.ceil(first.summary.matchingIntents / first.limit);
  for (let page = 2; page <= pages; page += 4) {
    const batch = await Promise.all(Array.from({ length: Math.min(4, pages - page + 1) }, (_, offset) => {
      const next = new URLSearchParams(auditQuery);
      next.set("page", String(page + offset));
      return api<AuditOverview>("/api/leadership?" + next);
    }));
    intents.push(...batch.flatMap(received => received.intents));
  }
  return [...new Map(intents.map(intent => [intent.intentId, intent])).values()];
}

export interface WorkspacesListViewProps {
  query: URLSearchParams;
  navigate: (view: string, values?: HrefValues) => void;
  canConnectOrganization?: boolean;
  /**
   * The workspace cards, still owned by the portfolio views module. Declared as
   * a method so a caller may narrow the row types it renders.
   */
  renderCards(
    workspaces: WorkspaceSummary[],
    intents: AuditIntent[],
    query: URLSearchParams,
    initiativeGroups: InitiativeGroup[],
  ): ReactNode;
  /** App's refresh counter: a change re-fetches in place, without the loading state. */
  refreshKey?: number;
  /** Called once fresh data is on screen, so App can stamp its last refresh. */
  onLoaded?: () => void;
}

/** All workspaces: the filterbar plus the caller's workspace cards. */
export function WorkspacesListView({ query, navigate, renderCards, canConnectOrganization = false, refreshKey, onLoaded }: WorkspacesListViewProps) {
  const search = query.toString();
  const { data: loaded, error } = useRefreshableLoad<{ data: WorkspaceListPayload; audits: AuditOverview; intents: AuditIntent[] }>(
    search, refreshKey,
    async () => {
      const current = new URLSearchParams(search);
      const auditQuery = new URLSearchParams();
      const repository = current.get("repository");
      if (repository) auditQuery.set("repository", repository);
      const [data, audits] = await Promise.all([
        api<WorkspaceListPayload>("/api/leadership/workspaces?" + auditFilters(current)),
        api<AuditOverview>("/api/leadership?" + auditQuery),
      ]);
      return { data, audits, intents: await allAuditIntents(auditQuery, audits) };
    },
    onLoaded,
  );

  if (error) return <Empty title="Workspaces are unavailable" description={error} />;
  if (!loaded) return <div className="loading">Loading workspaces…</div>;
  const filters = auditFilters(query);

  return (
    <>
      <PageHeading
        title="All workspaces"
        description="Explore each workspace’s intents and their latest committed progress."
        actions={canConnectOrganization
          ? <button className="primary" onClick={() => navigate("connect")}>Connect your organization →</button>
          : null}
      />
      <form
        id="workspace-filters"
        className="filterbar"
        onSubmit={event => {
          event.preventDefault();
          const entries = [...new FormData(event.currentTarget)].map(([key, value]) => [key, String(value)] as [string, string]);
          navigate("workspaces", Object.fromEntries(entries));
        }}
      >
        {query.get("attention") === "true" ? <input type="hidden" name="attention" value="true" /> : null}
        <div className="field search">
          <label htmlFor="workspace-search">Find a workspace</label>
          <input id="workspace-search" type="search" name="q" maxLength={200} defaultValue={query.get("q") ?? ""} placeholder="Workspace or repository…" />
        </div>
        <div className="field">
          <label htmlFor="workspace-repository">Repository</label>
          <select id="workspace-repository" name="repository" defaultValue={query.get("repository") ?? ""}>
            <option value="">All repositories</option>
            {loaded.data.repositories.map(repository => (
              <option key={repository.id} value={repository.id}>{repository.name}</option>
            ))}
          </select>
        </div>
        <button className="secondary">Apply</button>
        {filters.size || query.get("attention") === "true" ? <a className="ghost" href={href("workspaces")}>Reset</a> : null}
      </form>
      {renderCards(loaded.data.workspaces, loaded.intents, query, loaded.audits.initiativeGroups)}
    </>
  );
}

const TOKEN_KEYS: string[] = ["tokenPeriod", "tokenFrom", "tokenTo", "tokenMetric"];

/** One of the detail view's five jumps into a portfolio view scoped to this workspace. */
function JumpLink({ workspace, view, extra = {}, children }: {
  workspace: string; view: string; extra?: HrefValues; children: ReactNode;
}) {
  return <a className="secondary" href={href(view, { workspace, ...extra })}>{children}</a>;
}

export interface WorkspaceDetailViewProps {
  query: URLSearchParams;
  /** App's refresh counter: a change re-fetches in place, without the loading state. */
  refreshKey?: number;
  /** Called once fresh data is on screen, so App can stamp its last refresh. */
  onLoaded?: () => void;
}

/** One workspace: its counters, its jumps, its intents and its native spaces. */
export function WorkspaceDetailView({ query, refreshKey, onLoaded }: WorkspaceDetailViewProps) {
  const id = query.get("id") ?? "";
  const tokenScope: HrefValues = Object.fromEntries([...query].filter(([key]) => TOKEN_KEYS.includes(key)));
  const { data: workspace, error } = useRefreshableLoad<WorkspaceDetail>(
    id, refreshKey,
    () => api<WorkspaceDetail>("/api/leadership/workspaces/" + encodeURIComponent(id)),
    onLoaded,
  );

  if (error) return <Empty title="This workspace is unavailable" description={error} />;
  if (!workspace) return <div className="loading">Loading workspace…</div>;
  const w = workspace, s = w.summary;

  return (
    <>
      <a className="back" href={href("workspaces")}>← All workspaces</a>
      <PageHeading
        title={w.name}
        description={`${w.repositoryName} · ${w.directory === "." ? "Repository root" : w.directory} · ${w.branch}`}
        actions={w.demo ? <Badge color="blue">Demo workspace</Badge> : null}
        eyebrow="WORKSPACE"
      />
      <div className="space-context-note">
        <span>All intents in this project root</span>
        <span>Last synced {date(w.lastSynced)}</span>
      </div>
      {w.syncFailed || w.pausedSync || w.issues.length ? (
        <div className="info-strip warning">
          <div>
            {w.syncFailed ? "Repository sync failed. Showing the last collected records."
              : w.pausedSync ? "Automatic repository sync is paused." : ""}
            {w.issues.map((issue, index) => <p key={index}>{issue.message}</p>)}
          </div>
        </div>
      ) : null}
      <div className="space-stats">
        <Stat name="Intents" value={s.intents} text={`${s.registeredIntents} registered in the workflow`} />
        <Stat name="With audits" value={s.reportingIntents} text={`${s.awaitingAudit} awaiting a readable audit`} />
        <Stat name="Need attention" value={s.needsAttention} text="Recorded blockers, decisions, and gaps" />
        <Stat name="Completed" value={s.completed} text="Completed in the committed audit" />
      </div>
      <section className="card space-explore">
        <div>
          <h2>Explore this workspace</h2>
          <p>Focus the portfolio views on these intents.</p>
        </div>
        <div>
          <JumpLink workspace={w.id} view="intents">Intents</JumpLink>
          <JumpLink workspace={w.id} view="portfolio" extra={{ layout: "map" }}>Portfolio map</JumpLink>
          <JumpLink workspace={w.id} view="portfolio" extra={{ layout: "board" }}>Lifecycle board</JumpLink>
          <JumpLink workspace={w.id} view="sessions">Sessions</JumpLink>
          <JumpLink workspace={w.id} view="portfolio" extra={{ ...tokenScope, tokenView: "phases" }}>Tokens by phase</JumpLink>
        </div>
      </section>
      <Card
        title={<CardTitle count={s.intents}>{"Intents in this workspace "}</CardTitle>}
        description="Intents retain their identity and initiative membership across native spaces."
      >
        {w.intents.length ? (
          <Table headers={["Intent", "Recorded status", "Repositories in scope", "Last audit update"]}>
            {w.intents.map(intent => (
              <tr key={intent.intentId}>
                <td>
                  {intent.checkpoint
                    ? <IntentLink intent={intent} extra={{ from: "workspace", workspace: w.id }} />
                    : <strong>{intent.title}</strong>}
                  {intent.space ? <span className="row-meta">Native space: {intent.space.name}</span> : null}
                </td>
                <td>
                  <Badge color={intent.checkpoint
                    ? intent.checkpoint.needsAttention ? "amber" : intent.status === "completed" ? "green" : "blue"
                    : "gray"}>
                    {intent.statusLabel}
                  </Badge>
                  {intent.checkpoint?.attention[0]
                    ? <span className="row-meta">{intent.checkpoint.attention[0].label}</span>
                    : null}
                </td>
                <td>
                  {intent.repositoriesInScope.length
                    ? intent.repositoriesInScope.map(repository => <span className="space-repo" key={repository}>{repository}</span>)
                    : <span className="muted">Not listed in registry</span>}
                </td>
                <td>
                  {intent.checkpoint ? (
                    <>
                      {date(intent.checkpoint.publication.at)}
                      <span className="row-meta"><ShortSha sha={intent.checkpoint.publication.sha} /></span>
                    </>
                  ) : <span className="muted">Awaiting committed audit</span>}
                </td>
              </tr>
            ))}
          </Table>
        ) : (
          <Empty title="Ready for the first intent" description="Intents appear when the team commits their workflow records." />
        )}
      </Card>
      <details className="card space-how">
        <summary>Workflow context · {num(w.spaces.length)} native {w.spaces.length === 1 ? "space" : "spaces"}</summary>
        <p>Native spaces keep their own shared memory and intent registry inside this workspace. These are the original workflow records.</p>
        {w.spaces.length ? w.spaces.map(space => (
          <p key={space.id}>
            <a className="space-link" href={href("space", { id: space.id })}>{space.name} →</a>
            {" · "}{num(space.summary.intents)} intents<br /><code>{space.directory}</code>
          </p>
        )) : <p>This workspace uses a legacy audit layout without native spaces.</p>}
      </details>
    </>
  );
}
