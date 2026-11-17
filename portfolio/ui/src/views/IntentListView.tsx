// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// All intents and Needs attention, ported from intentsView(attention) and
// intentTable(data, view) in portfolio/web/repository-app.js. The table body
// is IntentConnections and the layout switch IntentViewSwitch; this file owns
// the request (every page when grouped by workspace), the heading, the
// filterbar and the pagination.
//
// What renderContext() inserted into the page from outside it is rendered in
// place here: the preview's Intents/Sessions tabs (no workspace in scope) or
// the workspace section tabs (a workspace in scope) directly after the
// heading, and the "＋ Link initiative" action first among the heading
// actions.
//
// data-intent-layout and data-attention stay on .intent-list as the template
// wrote them. data-view on #intent-filters is gone: it existed only so
// bindForms() could read back which view to route the submit to.
import { api } from "../api";
import { Card, CardTitle, Empty, PageHeading, Pagination } from "../chrome/Primitives";
import { num, phaseLabel, stateNames } from "../format";
import { href } from "../router";
import { usePortfolioApp, useViewData, Loading } from "./AppContext";
import { IntentConnections, IntentViewSwitch, intentLayout, intentListState, type IntentConnectionIntent } from "./IntentViews";
import { PreviewContextTabs } from "./NavigationPreview";
import { ConnectButton, DatasetNote, RepositorySelect, formValues, type DatasetNoteData } from "./RepositoryShared";
import { LinkInitiativeButton, WorkspaceSectionTabs } from "./WorkspaceNavigation";
import { WorkspaceFilter, WorkspaceScope, type InitiativeGroup, type WorkspaceRef, type WorkspaceScopeData } from "./WorkspacesView";

/** GET /api/leadership as intentsView() read it. */
export interface IntentListPayload extends DatasetNoteData, WorkspaceScopeData {
  intents: IntentConnectionIntent[];
  repositories: Array<{ id: string; name: string; status: { state: string } }>;
  workspaces: WorkspaceRef[];
  initiativeGroups: InitiativeGroup[];
  summary: { matchingIntents: number; awaitingAudit?: number };
  page: number;
  limit: number;
  scope?: { repository?: string | null; repositoryIds?: string[] | null } | null;
  selectedWorkspace?: (WorkspaceRef & { repositoryName: string; directory: string }) | null;
}

const QUERY_KEYS = ["repository", "q", "status", "phase", "attention", "page", "initiative", "space", "workspace"];

/** The /api/leadership query intentsView() built. */
export function intentListQuery(params: URLSearchParams, attention: boolean): URLSearchParams {
  const query = new URLSearchParams([...params].filter(([key]) => QUERY_KEYS.includes(key)));
  if (attention) query.set("attention", "true");
  if (intentLayout(params) === "workspaces") query.set("page", "1");
  return query;
}

/** Was intentTable(data, view). */
function IntentTable({ data, view }: { data: IntentListPayload; view: string }) {
  const { params: p, navigate, openAttention } = usePortfolioApp();
  const layout = intentLayout(p), attention = view === "attention" || p.get("attention") === "true";
  const phase = p.get("phase");
  const filtered = p.get("q") || p.get("status") || p.get("repository") || p.get("phase") || p.get("space") || p.get("workspace") || p.get("initiative");
  const filters = (
    // Keyed on the params: the string form was rebuilt with the current values
    // on every render, and these controls are uncontrolled.
    <form id="intent-filters" className="filterbar" key={p.toString()}
      onSubmit={event => { event.preventDefault(); navigate(view, formValues(event.currentTarget)); }}>
      <input type="hidden" name="layout" value={layout} />
      {attention ? <input type="hidden" name="attention" value="true" /> : null}
      <div className="field search"><label htmlFor="intent-search">Find an intent</label><input id="intent-search" type="search" name="q" defaultValue={p.get("q") ?? ""} placeholder="Intent, repository, or stage…" /></div>
      <RepositorySelect repositories={data.repositories} value={p.get("repository") || ""} />
      <WorkspaceFilter workspaces={data.workspaces} selected={p.get("workspace")} />
      {p.get("space") ? <input type="hidden" name="space" value={p.get("space") ?? ""} /> : null}
      <div className="field intent-initiative-filter"><label htmlFor="intent-initiative">Initiative</label><select id="intent-initiative" name="initiative" defaultValue={p.get("initiative") ?? ""}><option value="">All initiatives</option>{data.initiativeGroups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
      <div className="field"><label htmlFor="status-filter">Recorded status</label><select id="status-filter" name="status" defaultValue={p.get("status") ?? ""}><option value="">All statuses</option>{Object.entries(stateNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></div>
      {phase ? <input type="hidden" name="phase" value={phase} /> : null}
      <button className="secondary">Apply</button>
      {filtered ? <a className="ghost" href={href(view, { layout, attention: attention ? "true" : "", workspace: p.get("workspace"), space: p.get("space") })}>Reset filters</a> : null}
    </form>
  );
  return (
    <section className="intent-list" data-intent-layout={layout} data-attention={String(attention)}>
      <Card
        title={<CardTitle count={data.summary.matchingIntents}>{attention ? "Intents needing attention" : layout === "workspaces" ? "Intents by workspace" : "Intent portfolio"}</CardTitle>}
        description={(phase ? `${phaseLabel(phase)} · ` : "") + (layout === "workspaces" ? "All matching intents, grouped by their workspace." : "One row per intent · status at the latest audit checkpoint")}
        extra={<IntentViewSwitch query={p} view={view} />}
      >
        {filters}
        {data.intents.length ? (
          <>
            <IntentConnections data={data} query={p} view={view} onOpenAttention={openAttention} />
            {layout === "workspaces"
              ? <div className="table-foot"><span>{num(data.intents.length)} matching intents · all matching records shown</span></div>
              : <Pagination total={data.summary.matchingIntents} page={data.page} limit={data.limit} view={view} values={{ ...intentListState(p) }} />}
          </>
        ) : (
          <Empty
            title={data.repositories.length ? "No matching intents" : "Your organization, in one view"}
            description={data.repositories.length ? "Adjust the filters or check whether AIDLC audits are committed to the tracked branch." : "Connect your Git provider and choose the repositories you want to follow."}
          ><ConnectButton /></Empty>
        )}
      </Card>
    </section>
  );
}

export function IntentListContent({ data, attention }: { data: IntentListPayload; attention: boolean }) {
  const { params, preview, view, dialogs } = usePortfolioApp();
  const query = intentListQuery(params, attention);
  const workspace = data.selectedWorkspace;
  return (
    <>
      <PageHeading
        title={attention ? "Needs attention" : workspace?.name || "All intents"}
        description={attention ? "Recorded decisions and blockers, plus checkpoints that need a fresh update."
          : workspace ? `${workspace.repositoryName} · ${workspace.directory === "." ? "Repository root" : workspace.directory}`
            : "Delivery status across the intents committed to your repositories."}
        actions={
          <>
            <LinkInitiativeButton onLink={id => dialogs.openLinker(id)} />
            {workspace ? null : <a className="secondary" href={href("workspaces", { repository: params.get("repository") })}>Browse workspaces</a>}
            <a className="secondary" href={`/api/leadership/export.csv?${query}`}>↓ Export portfolio</a>
          </>
        }
      />
      <PreviewContextTabs state={preview} view={view} />
      <WorkspaceSectionTabs />
      <DatasetNote data={data} />
      <WorkspaceScope data={data} showWorkspace={!workspace} />
      <IntentTable data={data} view={attention ? "attention" : "intents"} />
    </>
  );
}

export function IntentListView({ attention = false }: { attention?: boolean }) {
  const { params } = usePortfolioApp();
  const query = intentListQuery(params, attention);
  const grouped = intentLayout(params) === "workspaces";
  const view = attention ? "attention" : "intents";

  const data = useViewData<IntentListPayload>(view, params.toString(), async () => {
    const first = await api<IntentListPayload>("/api/leadership?" + query);
    if (grouped) {
      const pages = Math.ceil(first.summary.matchingIntents / first.limit);
      for (let page = 2; page <= pages; page += 4) {
        const batch = await Promise.all(Array.from({ length: Math.min(4, pages - page + 1) }, (_, offset) => {
          const next = new URLSearchParams(query); next.set("page", String(page + offset));
          return api<IntentListPayload>("/api/leadership?" + next);
        }));
        first.intents.push(...batch.flatMap(received => received.intents));
      }
      first.intents = [...new Map(first.intents.map(i => [i.intentId || i.id, i])).values()];
    }
    return first;
  });

  return data ? <IntentListContent data={data} attention={attention} /> : <Loading />;
}
