// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Recorded sessions, ported from sessionsView() in
// portfolio/web/repository-app.js. As in the intent list, the section tabs
// and the "＋ Link initiative" action that renderContext() inserted from
// outside are rendered in place.
import { api } from "../api";
import { Card, CardTitle, Empty, PageHeading, Pagination } from "../chrome/Primitives";
import { usePortfolioApp, useViewData, Loading } from "./AppContext";
import { PreviewContextTabs } from "./NavigationPreview";
import { RepositorySelect, SessionsTable, formValues, type SessionRow } from "./RepositoryShared";
import { LinkInitiativeButton, WorkspaceSectionTabs } from "./WorkspaceNavigation";
import { WorkspaceFilter, type WorkspaceRef } from "./WorkspacesView";

/** GET /api/leadership/sessions */
export interface SessionsPayload {
  sessions: SessionRow[];
  repositories: Array<{ id: string; name: string }>;
  workspaces: WorkspaceRef[];
  total: number;
  page: number;
  limit: number;
}

export function SessionsContent({ data }: { data: SessionsPayload }) {
  const { params, navigate, preview, view, dialogs } = usePortfolioApp();
  const workspace = data.workspaces.find(w => w.id === params.get("workspace"));
  return (
    <>
      <PageHeading
        title={workspace?.name || "Sessions"}
        description={workspace ? "Recorded sessions in this workspace." : "Where agent sessions were at their latest committed checkpoint."}
        actions={<LinkInitiativeButton onLink={id => dialogs.openLinker(id)} />}
      />
      <PreviewContextTabs state={preview} view={view} />
      <WorkspaceSectionTabs />
      <div className="info-strip"><div>A session can end while an intent continues. An absent end event means “end not recorded”; current live activity is outside this view.</div></div>
      <Card title={<CardTitle count={data.total}>Recorded sessions</CardTitle>} description="Sessions within the current workflow of each committed intent">
        <form id="session-filters" className="filterbar" key={params.toString()}
          onSubmit={event => { event.preventDefault(); navigate("sessions", formValues(event.currentTarget)); }}>
          <RepositorySelect repositories={data.repositories} value={params.get("repository") || ""} />
          <WorkspaceFilter workspaces={data.workspaces} selected={params.get("workspace")} />
          {params.get("space") ? <input type="hidden" name="space" value={params.get("space") ?? ""} /> : null}
          <div className="field search"><label htmlFor="session-search">Find a session</label><input id="session-search" type="search" name="q" defaultValue={params.get("q") ?? ""} placeholder="Intent, session, workspace, or stage…" /></div>
          <button className="secondary">Apply</button>
        </form>
        {data.sessions.length ? (
          <>
            <SessionsTable rows={data.sessions} linkIntent />
            <Pagination total={data.total} page={data.page} limit={data.limit} view="sessions"
              values={{ repository: params.get("repository"), q: params.get("q"), space: params.get("space"), workspace: params.get("workspace") }} />
          </>
        ) : (
          <Empty title="No session records in this view" description="Sessions appear when the committed audit includes SESSION_STARTED or SESSION_ENDED events." />
        )}
      </Card>
    </>
  );
}

export function SessionsView() {
  const { params } = usePortfolioApp();
  const query = new URLSearchParams([...params].filter(([key]) => ["repository", "q", "page", "space", "workspace"].includes(key)));
  const data = useViewData<SessionsPayload>("sessions", params.toString(), () => api<SessionsPayload>("/api/leadership/sessions?" + query));
  return data ? <SessionsContent data={data} /> : <Loading />;
}
