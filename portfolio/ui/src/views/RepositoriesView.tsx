// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Tracked repositories and the "Connect a Git repository" dialog, ported from
// repositoriesView() and localForm() in portfolio/web/repository-app.js.
//
// The admin buttons were dispatched by the document-level click listener off
// data-action="local" / "sync-all", data-sync and data-enabled +
// data-repository; each carries its own onClick now, with the same
// disable-while-pending, toast and re-render. Nothing under portfolio/scripts/
// or scripts/ selects on those attributes.
//
// words() is the lowercasing variant repository-app.js defined, so the state
// badge reads e.g. "Workspaces Found · Awaiting Audits" exactly as before.
import { useEffect, useRef, useState } from "react";
import { api, post, type Principal } from "../api";
import { Badge, Card, Empty, PageHeading, ShortSha } from "../chrome/Primitives";
import { date, num, words } from "../format";
import { href } from "../router";
import { isAdmin, usePortfolioApp, useViewData, Loading } from "./AppContext";
import { providerNames } from "./ProviderConnections";
import { ConnectButton } from "./RepositoryShared";

export interface TrackedRepository {
  id: string;
  name: string;
  enabled: boolean;
  demo?: boolean;
  kind?: string;
  branch: string;
  intervalSeconds: number;
  location?: string | null;
  intentCount: number;
  workspaceCount: number;
  provider?: { provider: string; namespace: string } | null;
  github?: { organization: string } | null;
  auditIssues: Array<{ directory: string; message: string }>;
  spaceIssues?: Array<{ directory: string; message: string }> | null;
  status: {
    state: string; auditFiles: number; lastSynced: string | null; head?: string | null;
    historyRewrittenAt?: string | null; shallow?: boolean; error?: string | null;
  };
}

/** GET /api/repositories */
export interface RepositoriesPayload { repositories: TrackedRepository[] }

const errorMessage = (error: unknown): string => (error instanceof Error ? error.message : "Request failed.");

function RepositoryCard({ r, admin, busy, onAction }: {
  r: TrackedRepository; admin: boolean; busy: Set<string>;
  onAction: (key: string, run: () => Promise<unknown>, message?: string) => void;
}) {
  const s = r.status;
  const state = !r.enabled ? "Sync paused"
    : s.state === "ready" && (r.auditIssues.length || r.spaceIssues?.length) ? "Audit needs attention"
      : s.state === "ready" && !r.intentCount ? r.workspaceCount ? "Workspaces found · awaiting audits" : "No audits found"
        : s.state;
  const source = r.provider ? providerNames[r.provider.provider] + " · " + r.provider.namespace
    : r.github ? "GitHub · " + r.github.organization
      : r.kind === "local" ? "Local Git repository" : "Remote Git repository";
  return (
    <div className="source-card">
      <div>
        <div className="repo-head"><h3>{r.name}</h3><Badge color={state === "ready" ? "green" : ["error", "No audits found", "Audit needs attention"].includes(state) ? "amber" : "gray"}>{words(state)}</Badge>{r.demo ? <Badge color="blue">Demo</Badge> : null}</div>
        <p className="repo-description">{source} · Branch <strong>{r.branch}</strong></p>
        <div className="source-badges"><Badge>{num(r.intentCount) + " intents with audits"}</Badge><Badge>{num(r.workspaceCount) + " workspaces"}</Badge><Badge>{num(s.auditFiles) + " audit files"}</Badge><Badge>{"Sync every " + r.intervalSeconds + "s"}</Badge></div>
        <p className="repo-description">Last successful sync: {date(s.lastSynced)}{s.head ? <>{" · "}<ShortSha sha={s.head} /></> : null}</p>
        {s.state === "ready" && !r.intentCount && !r.auditIssues.length ? <p className="repo-description">{r.workspaceCount ? "Committed workspace records are available. Intent delivery status appears when their audits are committed." : "No audit was found on this branch. AIDLC records may live in a separate workspace repository; connect that repository to report its intents."}</p> : null}
        {s.historyRewrittenAt ? <p className="repo-description">Branch history changed {date(s.historyRewrittenAt)}. The view follows the current committed files.</p> : null}
        {s.shallow ? <p className="repo-description">Shallow Git history: the original audit publication may precede the available history.</p> : null}
        {s.error ? <p className="source-error">{s.error}</p> : null}
        {[...r.auditIssues, ...(r.spaceIssues || [])].map((issue, index) => <p className="source-error" key={index}>{issue.directory} · {issue.message}</p>)}
        {r.location ? <details className="repo-options"><summary>Repository address</summary><code>{r.location}</code></details> : null}
      </div>
      <div className="source-actions">
        <a className="secondary" href={href("intents", { repository: r.id })}>View intents</a>
        {r.workspaceCount ? <a className="secondary" href={href("workspaces", { repository: r.id })}>View workspaces</a> : null}
        {admin ? (
          <>
            <button className="secondary" disabled={s.state === "syncing" || busy.has("sync:" + r.id)}
              onClick={() => onAction("sync:" + r.id, () => post(`/api/repositories/${encodeURIComponent(r.id)}/sync`), "Repository sync started.")}>Sync now</button>
            <button className="ghost" disabled={busy.has("enabled:" + r.id)}
              onClick={() => onAction("enabled:" + r.id, () => api(`/api/repositories/${encodeURIComponent(r.id)}`, { method: "PATCH", body: JSON.stringify({ enabled: !r.enabled }) }))}>{r.enabled ? "Pause" : "Resume"}</button>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function RepositoriesContent({ data }: { data: RepositoriesPayload }) {
  const { session, toast, reloadView, openLocalForm } = usePortfolioApp();
  const admin = isAdmin(session);
  // The buttons a pending action disabled. The old markup stayed disabled
  // until render() replaced it, so a key is cleared on failure or when the
  // next payload arrives.
  const [busy, setBusy] = useState<Set<string>>(() => new Set());
  useEffect(() => { setBusy(new Set()); }, [data]);

  const onAction = (key: string, run: () => Promise<unknown>, message?: string) => {
    setBusy(current => new Set(current).add(key));
    void (async () => {
      try {
        await run();
        if (message) toast(message);
        reloadView();
      } catch (error) {
        toast(errorMessage(error));
        setBusy(current => { const next = new Set(current); next.delete(key); return next; });
      }
    })();
  };

  return (
    <>
      <PageHeading
        title="Repositories"
        description="Choose where Portfolio reads committed AIDLC checkpoints."
        actions={
          <>
            {admin ? (
              <>
                <button className="secondary" onClick={openLocalForm}>Connect a repository</button>
                <button className="secondary" disabled={busy.has("sync-all")} onClick={() => onAction("sync-all", () => post("/api/repositories/sync"), "Repository sync started.")}>↻ Sync now</button>
              </>
            ) : null}
            <ConnectButton />
          </>
        }
      />
      <Card title="Tracked repositories" description="Each repository follows a selected branch. Organization connections start with its default branch.">
        {data.repositories.length
          ? data.repositories.map(r => <RepositoryCard key={r.id} r={r} admin={admin} busy={busy} onAction={onAction} />)
          : <Empty title="Connect your organization" description="Choose the repositories whose committed audits should appear in the portfolio."><ConnectButton /></Empty>}
      </Card>
      <div className="info-strip"><div>All audit records present at the tracked commit are read, including older sessions. Audits removed from that branch leave the current portfolio. <a href="#view=guide">About this data →</a></div></div>
    </>
  );
}

export function RepositoriesView() {
  const { params } = usePortfolioApp();
  const data = useViewData<RepositoriesPayload>("repositories", params.toString(), () => api<RepositoriesPayload>("/api/repositories"));
  return data ? <RepositoriesContent data={data} /> : <Loading />;
}

/** The fields of #local-form, as the body posted to /api/repositories. */
interface LocalRepositoryBody { [field: string]: string | number }

/**
 * The body of the "Connect a Git repository" dialog. Was the form markup in
 * localForm() plus its submit listener. The submit button lives in the dialog
 * footer (form="local-form"), so its disabled state is reported out through
 * onBusy and the caller re-renders the footer.
 */
export function LocalRepositoryForm({ principal, onBusy, onConnected, onGone }: {
  principal: Principal;
  onBusy: (busy: boolean) => void;
  onConnected: () => void;
  /** The dialog closed; a late response must not reopen it. */
  onGone: () => void;
}) {
  const [error, setError] = useState("");
  const gone = useRef(onGone);
  gone.current = onGone;
  useEffect(() => () => gone.current(), []);
  return (
    <form id="local-form" onSubmit={event => {
      event.preventDefault();
      const form = event.currentTarget;
      onBusy(true);
      void (async () => {
        try {
          const body: LocalRepositoryBody = {};
          for (const [key, value] of new FormData(form)) if (typeof value === "string") body[key] = value;
          body.intervalSeconds = Number(body.intervalSeconds);
          await post("/api/repositories", body);
          onConnected();
        } catch (failure) {
          setError(errorMessage(failure));
          onBusy(false);
        }
      })();
    }}>
      <div className="form-grid">
        <div className="field full"><label htmlFor="local-location">Repository directory or URL</label><input id="local-location" name="location" required placeholder="/path/to/repository or https://…" /></div>
        <div className="field"><label htmlFor="local-name">Display name</label><input id="local-name" name="name" placeholder="Optional" /></div>
        <div className="field"><label htmlFor="local-branch">Branch</label><input id="local-branch" name="branch" placeholder="Default branch" /></div>
        <div className="field"><label htmlFor="local-interval">Sync interval</label><select id="local-interval" name="intervalSeconds"><option value="60">Every minute</option><option value="300">Every 5 minutes</option><option value="900">Every 15 minutes</option></select></div>
        {!principal.projects.includes("*") ? (
          <div className="field full"><label htmlFor="local-project">Access project</label><select id="local-project" name="projectId">{principal.projects.map((project, index) => <option key={index}>{project}</option>)}</select></div>
        ) : null}
      </div>
      <p className="help section-space">HTTPS and SSH URLs use the dashboard server’s Git credentials. Works with other Git hosts, including Gitea, Forgejo, Bitbucket Data Center, and AWS CodeCommit. Local repositories are also supported.</p>
      <p className="form-error" id="local-error">{error}</p>
    </form>
  );
}
