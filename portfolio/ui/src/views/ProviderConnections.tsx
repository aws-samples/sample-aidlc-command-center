// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Ported from portfolio/web/provider-connections.js. That module built every
// screen as an HTML string and wrote the two application-registration panels
// by assigning markup strings into `#provider-oauth-app` and
// `#provider-github-app`; both panels are ordinary children of those elements
// here, so nothing is parsed as markup. There is no esc() helper and no
// dangerous-HTML escape hatch: JSX interpolation produces text nodes, so
// escaping is React's job and doing it by hand would double-encode.
//
// Behaviour is deliberately unchanged. In particular the authentication flows
// are reproduced as they were: the submitted payload is still read from the
// form with FormData, so the `disabled` attributes on the inactive sign-in
// sections keep deciding which fields reach the server; the OAuth hand-off is
// still location.assign(authorizeUrl) from /api/provider-oauth/start; and
// credential fields are still wiped from the DOM and from the request object
// after every submit.
//
// The closure callbacks of createProviderConnector() map as follows: `api` and
// `post` are the shared module functions (same CSRF handling), `rerender`
// becomes state updates, `heading` becomes <PageHeading>, and `data-action`
// delegation becomes onClick props. The stale-result guards that compared the
// state object (`state !== context`) now compare the scope string the request
// started in.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, post } from "../api";
import { Badge, Card, PageHeading } from "../chrome/Primitives";
import { href, paramsOf, type HrefValues } from "../router";

/** Provider display names. Imported by other views, so it stays a plain value. */
export const providerNames: Record<string, string> = { github: "GitHub", gitlab: "GitLab", bitbucket: "Bitbucket", "azure-devops": "Azure DevOps" };
const initials: Record<string, string> = { github: "GH", gitlab: "GL", bitbucket: "BB", "azure-devops": "AZ", git: "⑂" };
const descriptions: Record<string, string> = { github: "Cloud & Enterprise", gitlab: "Cloud & self-managed", bitbucket: "Bitbucket Cloud", "azure-devops": "Azure DevOps Services" };
const methodLabels: Record<string, string> = { oauth: "Sign in with {name} (OAuth · SSO)", "github-app": "GitHub App installation", token: "Access token", "github-cli": "GitHub CLI on this server" };
const methodShort: Record<string, string> = { oauth: "OAuth sign-in", "github-app": "GitHub App", token: "Access token", "github-cli": "GitHub CLI" };
const origin = (host: string): string => {
  try { return new URL(/^https:\/\//.test(host) ? host : "https://" + host).origin; } catch { return ""; }
};
const message = (error: unknown): string => error instanceof Error ? error.message : "Request failed.";
/** The connect view is the only place these results may be applied. */
const active = (): boolean => ["connect", "github"].includes(paramsOf(location.hash).get("view") ?? "");

/** One provider entry of /api/providers. */
export interface ProviderDefinition {
  id: string; name: string; scopeName: string; placeholder: string; host: string; selfHosted: boolean;
  authMethods?: string[]; permissions: string; docs: string; oauthSetup: string; githubAppSetup?: string;
}
/** A saved organization connection, without any credential. */
export interface ProviderConnectionRecord {
  id: string; provider: string; host: string; namespace: string; authentication: string;
  account?: string; status?: string;
}
/** A registered OAuth application or GitHub App, without its secret. */
export interface ProviderAppRecord {
  id: string; provider: string; host: string; kind: "oauth" | "github-app";
  clientId?: string; tenant?: string; appId?: string; slug?: string; installUrl?: string;
}
/** One selectable repository from a connection's listing. */
export interface ProviderRepositoryChoice {
  key: string; name: string; fullName: string; description: string; private: boolean; archived: boolean;
  disabled: boolean; defaultBranch: string | null; connected: boolean; tracked: boolean; repositoryId: string | null;
}
export interface RepositoryPageData {
  connection: ProviderConnectionRecord; repositories: ProviderRepositoryChoice[]; nextCursor: string | null;
}
export interface ProviderCatalogResponse {
  providers: ProviderDefinition[]; connections: ProviderConnectionRecord[];
  apps?: ProviderAppRecord[]; oauthCallbackUrl?: string;
}
export interface ConnectResponse {
  connection: ProviderConnectionRecord;
  results: Array<{ key: string; name?: string; repositoryId?: string; error?: string }>;
}
export interface OAuthStartResponse { authorizeUrl: string }

/** The catalog, held for the lifetime of the view as the old closure did. */
interface CatalogState {
  providers: ProviderDefinition[]; connections: ProviderConnectionRecord[]; apps: ProviderAppRecord[]; callbackUrl: string;
}
/** Everything the old emptyState() reset when the provider or connection changed. */
interface ScopeState {
  scope: string; page: RepositoryPageData | null; selected: Set<string>; busy: boolean; error: string; search: string;
}

const appFor = (apps: ProviderAppRecord[], provider: string, host: string, kind: "oauth" | "github-app"): ProviderAppRecord | null =>
  apps.find(a => a.provider === provider && a.host === origin(host) && a.kind === kind) || null;

function defaultMethod(p: ProviderDefinition, previous: ProviderConnectionRecord | undefined, apps: ProviderAppRecord[]): string {
  if (previous) return previous.authentication;
  // The original read `previous?.host || p.host` here; `previous` is always
  // undefined past the line above, so this is the same host it resolved to.
  return appFor(apps, p.id, p.host, "oauth") ? "oauth" :
    appFor(apps, p.id, p.host, "github-app") && p.id === "github" ? "github-app" : "token";
}

/** Replaces mark(): the provider glyph, decorative in the same way. */
function ProviderMark({ id }: { id: string }) {
  return <span className={`provider-mark provider-${id}`} aria-hidden="true">{initials[id] || "⑂"}</span>;
}

const shownFor = (modes: string, method: string): boolean => modes.split(" ").includes(method);

/**
 * Replaces only() plus applyMethod(): a section shown for the selected sign-in
 * method. Its inputs are disabled while hidden, which is what keeps them out of
 * the submitted FormData.
 */
function AuthOnly({ modes, method, id, children }: { modes: string; method: string; id?: string; children: ReactNode }) {
  return <div className="field full" id={id} data-auth-only={modes} hidden={!shownFor(modes, method)}>{children}</div>;
}

const haystack = (r: ProviderRepositoryChoice): string => (r.fullName + " " + r.description).toLowerCase();
const matches = (r: ProviderRepositoryChoice, search: string): boolean => haystack(r).includes(search.toLowerCase());
const selectable = (r: ProviderRepositoryChoice): boolean => !(r.connected || r.disabled || !r.defaultBranch);

export interface ProviderConnectionsProps {
  /** Current hash params: `provider`, `connection`, `edit` and `oauthError`. */
  params: URLSearchParams;
  /** Only a workspace administrator may connect organizations. */
  workspaceAdmin: boolean;
  navigate: (view: string, values?: HrefValues) => void;
  toast: (message: string) => void;
  /** Opens the "other Git host" dialog, previously the openGit callback. */
  onOpenGit: () => void;
}

export function ProviderConnections({ params, workspaceAdmin, navigate, toast, onOpenGit }: ProviderConnectionsProps) {
  const [catalog, setCatalog] = useState<CatalogState | null>(null);
  const [catalogError, setCatalogError] = useState("");
  const [scopeState, setScopeState] = useState<ScopeState>(() => ({
    scope: "", page: null, selected: new Set<string>(), busy: false, error: "", search: "",
  }));
  const scopeRef = useRef("");

  const oauthError = params.get("oauthError") || "";
  const saved = catalog?.connections.find(c => c.id === params.get("connection"));
  const provider = catalog?.providers.find(p => p.id === (saved?.provider || params.get("provider")));
  const scope = `${provider?.id || ""}:${saved?.id || ""}`;

  // The old view() replaced the whole state object whenever the scope changed;
  // adjusting it during render is the React equivalent and keeps this pass from
  // rendering the previous connection's repositories.
  let state = scopeState;
  if (catalog && state.scope !== scope) {
    state = { scope, page: null, selected: new Set<string>(), busy: false, error: oauthError, search: "" };
    setScopeState(state);
  }
  // Read by async continuations to drop results from a superseded scope.
  scopeRef.current = state.scope;

  const setBusy = useCallback((value: boolean, captured: string) =>
    setScopeState(prev => prev.scope === captured ? { ...prev, busy: value } : prev), []);
  const setError = useCallback((text: string, captured: string) =>
    setScopeState(prev => prev.scope === captured ? { ...prev, error: text } : prev), []);

  useEffect(() => {
    if (catalog || catalogError) return;
    let dropped = false;
    void (async () => {
      try {
        const data = await api<ProviderCatalogResponse>("/api/providers");
        if (dropped) return;
        setCatalog({
          providers: data.providers, connections: data.connections,
          apps: data.apps || [], callbackUrl: data.oauthCallbackUrl || "",
        });
      } catch (error) { if (!dropped) setCatalogError(message(error)); }
    })();
    return () => { dropped = true; };
  }, [catalog, catalogError]);

  // Previously inline in view(): load the connection's first page of
  // repositories once, and not again after a failure.
  const savedId = saved?.id;
  useEffect(() => {
    if (!savedId || scopeState.scope !== scope || scopeState.page || scopeState.error) return;
    let dropped = false;
    void (async () => {
      try {
        const data = await api<RepositoryPageData>(`/api/provider-connections/${encodeURIComponent(savedId)}/repositories`);
        if (dropped || scopeRef.current !== scope) return;
        setScopeState(prev => prev.scope === scope ? { ...prev, page: data } : prev);
      } catch (error) {
        if (dropped || scopeRef.current !== scope) return;
        setScopeState(prev => prev.scope === scope ? { ...prev, error: message(error) } : prev);
      }
    })();
    return () => { dropped = true; };
  }, [savedId, scope, scopeState.scope, scopeState.page, scopeState.error]);

  const onAppSaved = useCallback((app: ProviderAppRecord) =>
    setCatalog(prev => prev ? { ...prev, apps: [...prev.apps.filter(a => a.id !== app.id), app] } : prev), []);

  const onRemoveApp = useCallback(async (id: string) => {
    if (state.busy) return;
    setBusy(true, scope); setError("", scope);
    try {
      await api(`/api/provider-apps/${encodeURIComponent(id)}`, { method: "DELETE" });
      setCatalog(prev => prev ? { ...prev, apps: prev.apps.filter(a => a.id !== id) } : prev);
    } catch (error) { setError(message(error), scope); }
    finally { setBusy(false, scope); }
  }, [scope, state.busy, setBusy, setError]);

  const onConnected = useCallback((data: RepositoryPageData, captured: string) => {
    if (scopeRef.current !== captured) return;
    setCatalog(prev => prev ? { ...prev, connections: [...prev.connections.filter(c => c.id !== data.connection.id), data.connection] } : prev);
    setScopeState(prev => prev.scope !== captured ? prev : {
      scope: `${data.connection.provider}:${data.connection.id}`,
      page: data, selected: new Set<string>(), busy: false, error: "", search: "",
    });
    if (active()) navigate("connect", { provider: data.connection.provider, connection: data.connection.id });
  }, [navigate]);

  const onSearch = (value: string) => setScopeState(prev => ({ ...prev, search: value }));

  const onToggle = (key: string, checked: boolean) => {
    if (checked && state.selected.size >= 50) { toast("Select up to 50 repositories at a time."); return; }
    setScopeState(prev => {
      const selected = new Set(prev.selected);
      if (checked) selected.add(key); else selected.delete(key);
      return { ...prev, selected };
    });
  };

  const onSelectVisible = () => setScopeState(prev => {
    if (prev.busy) return prev;
    const selected = new Set(prev.selected);
    for (const r of prev.page?.repositories ?? []) {
      if (!matches(r, prev.search) || !selectable(r)) continue;
      if (selected.size < 50) selected.add(r.key);
    }
    return { ...prev, selected };
  });

  const onClear = () => setScopeState(prev => prev.busy ? prev : { ...prev, selected: new Set<string>() });

  const onMore = async () => {
    const captured = state.scope, page = state.page;
    if (state.busy || !page) return;
    setBusy(true, captured); setError("", captured);
    try {
      const query = new URLSearchParams({ cursor: page.nextCursor ?? "" });
      const data = await api<RepositoryPageData>(`/api/provider-connections/${encodeURIComponent(page.connection.id)}/repositories?${query}`);
      if (scopeRef.current !== captured) return;
      setScopeState(prev => {
        if (prev.scope !== captured || !prev.page) return prev;
        const known = new Set(prev.page.repositories.map(r => r.key));
        return { ...prev, page: {
          ...prev.page,
          repositories: [...prev.page.repositories, ...data.repositories.filter(r => !known.has(r.key))],
          nextCursor: data.nextCursor,
        } };
      });
    } catch (error) { if (scopeRef.current === captured) setError(message(error), captured); }
    finally { setBusy(false, captured); }
  };

  const onConnect = async () => {
    const captured = state.scope, page = state.page;
    if (state.busy || !page) return;
    setBusy(true, captured); setError("", captured);
    try {
      const result = await post<ConnectResponse>(`/api/provider-connections/${encodeURIComponent(page.connection.id)}/connect`, { repositories: [...state.selected] });
      if (scopeRef.current !== captured) return;
      const succeeded = result.results.filter(r => r.repositoryId), failed = result.results.filter(r => r.error);
      const done = new Set(succeeded.map(r => r.key));
      setScopeState(prev => {
        if (prev.scope !== captured) return prev;
        return {
          ...prev,
          selected: new Set([...prev.selected].filter(key => !done.has(key))),
          page: prev.page ? { ...prev.page, repositories: prev.page.repositories.map(r => done.has(r.key) ? { ...r, connected: true } : r) } : prev.page,
          error: failed.length ? failed.map(r => `${r.name || r.key}: ${r.error}`).join(" ") : prev.error,
        };
      });
      if (succeeded.length) toast(`${succeeded.length} ${succeeded.length === 1 ? "repository" : "repositories"} connected. Reading committed AIDLC audits.`);
      if (!failed.length && active()) navigate("repositories");
    } catch (error) { if (scopeRef.current === captured) setError(message(error), captured); }
    finally { setBusy(false, captured); }
  };

  if (!workspaceAdmin) {
    return <PageHeading title="Repository connections" description="A dashboard administrator can connect organizations and manage their access." />;
  }
  // render() used to replace the whole view with this pair when view() threw.
  if (catalogError) {
    return (
      <>
        <PageHeading title="This view is unavailable" description={catalogError} />
        <button className="primary" onClick={() => setCatalogError("")}>Try again</button>
      </>
    );
  }
  if (!catalog) return null;

  const connected = catalog.connections.length;
  const editing = provider ? catalog.connections.find(c => c.id === params.get("edit") && c.provider === provider.id) : undefined;

  return (
    <>
      <PageHeading
        title="Connect your repositories"
        description="Bring your teams’ committed checkpoints together, across organizations and Git hosts."
        actions={<a className="secondary" href={href("repositories")}>Back to repositories</a>}
      />
      <div className="connection-workflow" aria-label="Connection steps">
        <span className="step-done">1 <b>Choose provider</b></span><i>→</i>
        <span className={provider ? "step-done" : ""}>2 <b>Connect organization</b></span><i>→</i>
        <span className={saved ? "step-done" : ""}>3 <b>Select repositories</b></span>
      </div>
      <div className="provider-grid" aria-label="Repository providers">
        {catalog.providers.map(p => (
          <a key={p.id} className={`provider-card ${p.id === provider?.id ? "selected" : ""}`} href={href("connect", { provider: p.id })}
            aria-current={p.id === provider?.id ? "true" : undefined}>
            <ProviderMark id={p.id} />
            <span><strong>{p.name}</strong><small>{descriptions[p.id]}</small></span>
            <span className="provider-arrow" aria-hidden="true">↗</span>
          </a>
        ))}
        <button className="provider-card provider-other" onClick={() => onOpenGit()}>
          <ProviderMark id="git" />
          <span><strong>Other Git host</strong><small>Connect an HTTPS or SSH URL</small></span>
          <span className="provider-arrow" aria-hidden="true">＋</span>
        </button>
      </div>
      <div id="provider-error" className="info-strip warning" role="alert" hidden={!state.error}>{state.error}</div>
      {saved && !state.page ? (
        <Card
          title={saved.namespace}
          description="Restore access, then browse this connection’s repositories."
          extra={<a className="secondary" href={href("connect", { provider: saved.provider, edit: saved.id })}>Update access</a>}
        />
      ) : null}
      {provider && !saved ? (
        <ConnectionForm
          key={`${provider.id}:${editing?.id ?? ""}`}
          provider={provider}
          previous={editing}
          apps={catalog.apps}
          callbackUrl={catalog.callbackUrl}
          scope={state.scope}
          busy={state.busy}
          setBusy={setBusy}
          setError={setError}
          onAppSaved={onAppSaved}
          onRemoveApp={onRemoveApp}
          onConnected={onConnected}
          toast={toast}
        />
      ) : null}
      {state.page ? (
        <RepositoryPicker
          data={state.page}
          selected={state.selected}
          search={state.search}
          busy={state.busy}
          onSearch={onSearch}
          onToggle={onToggle}
          onSelectVisible={onSelectVisible}
          onClear={onClear}
          onMore={onMore}
          onConnect={onConnect}
        />
      ) : null}
      {!saved ? (
        <section className="card saved-connections">
          <div className="card-head">
            <div>
              <h2>Connected organizations <span className="count">{connected}</span></h2>
              <p>Browse repositories or update access for an existing connection.</p>
            </div>
          </div>
          {connected ? (
            <div className="saved-connection-list">
              {catalog.connections.map(c => (
                <div className="saved-connection" key={c.id}>
                  <ProviderMark id={c.provider} />
                  <div>
                    <strong>{c.namespace}</strong>
                    <p>{providerNames[c.provider]} · {new URL(c.host).host} · {methodShort[c.authentication] || c.authentication}{c.account ? " · " + c.account : ""}</p>
                    {c.status === "reauthorize" ? <Badge color="amber">Sign-in required</Badge> : null}
                  </div>
                  <a className="secondary" href={href("connect", { provider: c.provider, connection: c.id })}>Browse repositories</a>
                  <a className="ghost" href={href("connect", { provider: c.provider, edit: c.id })}>{c.status === "reauthorize" ? "Sign in again" : "Update access"}</a>
                </div>
              ))}
            </div>
          ) : (
            <div className="card-body"><p className="help">Your connections will appear here. Add as many providers as your teams use.</p></div>
          )}
        </section>
      ) : null}
      <div className="provider-footnote">
        <span>⑂</span>
        <p><strong>Every provider. One portfolio.</strong> Selected repositories appear together in the portfolio map and lifecycle board. Status comes from the audit files committed to each tracked branch.</p>
      </div>
    </>
  );
}

export interface ConnectionFormProps {
  provider: ProviderDefinition;
  /** The connection being re-authorized, from the `edit` param. */
  previous?: ProviderConnectionRecord;
  apps: ProviderAppRecord[];
  /** The OAuth redirect URI to register with the provider. */
  callbackUrl: string;
  /** The scope this form belongs to; results from another scope are dropped. */
  scope: string;
  busy: boolean;
  setBusy: (value: boolean, scope: string) => void;
  setError: (message: string, scope: string) => void;
  onAppSaved: (app: ProviderAppRecord) => void;
  onRemoveApp: (id: string) => void;
  onConnected: (data: RepositoryPageData, scope: string) => void;
  toast: (message: string) => void;
}

/**
 * Replaces connectionForm() and applicationFields(). The two markup-string
 * writes lived in the latter: the OAuth and GitHub App panels are children here.
 */
export function ConnectionForm({
  provider: p, previous, apps, callbackUrl, scope, busy, setBusy, setError, onAppSaved, onRemoveApp, onConnected, toast,
}: ConnectionFormProps) {
  const [method, setMethod] = useState(() => defaultMethod(p, previous, apps));
  // applicationFields() read #provider-host on the DOM change event, so the
  // registered application is re-resolved when the field is committed, not on
  // every keystroke. React's onChange is the input event, hence onBlur here.
  const [host, setHost] = useState(() => p.selfHosted ? previous?.host || p.host : p.host);
  const tokenRef = useRef<HTMLInputElement>(null);

  const methods = p.authMethods || ["token"];
  const oauthApp = appFor(apps, p.id, host, "oauth");
  const githubApp = appFor(apps, p.id, host, "github-app");
  const shown = (modes: string) => shownFor(modes, method);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const captured = scope, form = event.currentTarget;
    const input: Record<string, string> = { };
    for (const [key, value] of new FormData(form)) if (typeof value === "string") input[key] = value;
    input.provider = p.id;
    const clear = () => form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input[type="password"], textarea')
      .forEach(field => { field.value = ""; });
    setBusy(true, captured); setError("", captured);
    try {
      const kind = input.authentication === "github-app" ? "github-app" : input.authentication === "oauth" ? "oauth" : null;
      if (kind && !appFor(apps, input.provider, input.host, kind)) {
        const app = await post<ProviderAppRecord>("/api/provider-apps", {
          provider: input.provider, host: input.host, kind,
          clientId: input.clientId, clientSecret: input.clientSecret, tenant: input.tenant,
          appId: input.appId, slug: input.slug, privateKey: input.privateKey,
        });
        onAppSaved(app);
        if (kind === "github-app") { clear(); toast("GitHub App saved. Install it on your organization, then continue."); return; }
      }
      clear();
      if (kind === "oauth") {
        const started = await post<OAuthStartResponse>("/api/provider-oauth/start", { provider: input.provider, host: input.host, namespace: input.namespace });
        location.assign(started.authorizeUrl);
        return;
      }
      onConnected(await post<RepositoryPageData>("/api/provider-connections", input), captured);
    } catch (error) { clear(); setError(message(error), captured); }
    finally {
      for (const key of ["token", "email", "clientSecret", "privateKey"]) delete input[key];
      setBusy(false, captured);
    }
  };

  return (
    <section className="card provider-setup">
      <div className="card-head">
        <div>
          <h2>{previous ? "Update" : "Connect"} {p.name} access</h2>
          <p>{p.scopeName} access · choose the repositories to follow in the next step.</p>
        </div>
        <ProviderMark id={p.id} />
      </div>
      <form id="provider-form" data-provider={p.id} className="card-body" onSubmit={submit}>
        <fieldset disabled={busy}>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="provider-namespace">{p.name} {p.scopeName.toLowerCase()}</label>
              <input id="provider-namespace" name="namespace" defaultValue={previous?.namespace ?? ""} placeholder={p.placeholder}
                required autoComplete="off" spellCheck={false} />
            </div>
            <div className="field">
              <label htmlFor="provider-auth">Sign-in method</label>
              <select id="provider-auth" name="authentication" value={method}
                onChange={event => {
                  if (tokenRef.current) tokenRef.current.value = "";
                  setMethod(event.target.value);
                }}>
                {methods.map(m => <option value={m} key={m}>{methodLabels[m].replace("{name}", p.name)}</option>)}
              </select>
            </div>
            {p.selfHosted ? (
              <div className="field full">
                <label htmlFor="provider-host">{p.name} host</label>
                <input id="provider-host" name="host" type="url" defaultValue={previous?.host || p.host} required spellCheck={false}
                  onBlur={event => setHost(event.currentTarget.value)} />
                <p className="help">Use {new URL(p.host).host} or your company’s {p.id === "github" ? "GitHub Enterprise" : "self-managed GitLab"} address.</p>
              </div>
            ) : <input type="hidden" id="provider-host" name="host" defaultValue={p.host} />}
            <AuthOnly modes="oauth" method={method}>
              <p className="help">
                You will sign in on {p.name}. Your organization’s single sign-on and approval policies apply, and the dashboard stores only the granted token, encrypted.
                {p.id === "github" ? <>{" "}GitHub OAuth Apps request the <code>repo</code> scope; use a GitHub App for read-only access.</> : ""}
              </p>
            </AuthOnly>
            <AuthOnly modes="oauth" method={method} id="provider-oauth-app">
              {oauthApp ? (
                <p className="help">
                  <Badge color="green">OAuth application ready</Badge> Client {oauthApp.clientId} ·{" "}
                  <button type="button" className="ghost" data-remove-app={oauthApp.id} onClick={() => onRemoveApp(oauthApp.id)}>Remove</button>
                </p>
              ) : (
                <div className="provider-app-setup">
                  <p className="help">
                    <strong>One-time setup:</strong> register an OAuth application with {p.name} and use this callback URL: <code>{callbackUrl}</code>.{" "}
                    <a href={p.oauthSetup} target="_blank" rel="noopener noreferrer">Setup guide ↗</a>
                  </p>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="oauth-client-id">Client ID</label>
                      <input id="oauth-client-id" name="clientId" required autoComplete="off" spellCheck={false} disabled={!shown("oauth")} />
                    </div>
                    <div className="field">
                      <label htmlFor="oauth-client-secret">Client secret</label>
                      <input id="oauth-client-secret" name="clientSecret" type="password" required autoComplete="off" spellCheck={false} disabled={!shown("oauth")} />
                    </div>
                    {p.id === "azure-devops" ? (
                      <div className="field full">
                        <label htmlFor="oauth-tenant">Microsoft Entra tenant</label>
                        <input id="oauth-tenant" name="tenant" placeholder="contoso.onmicrosoft.com or tenant ID" autoComplete="off" spellCheck={false} disabled={!shown("oauth")} />
                        <p className="help">Leave empty to allow any work or school account.</p>
                      </div>
                    ) : null}
                  </div>
                </div>
              )}
            </AuthOnly>
            {p.id === "github" ? (
              <AuthOnly modes="github-app" method={method} id="provider-github-app">
                {githubApp ? (
                  <p className="help">
                    <Badge color="green">GitHub App ready</Badge>{" "}
                    <a href={githubApp.installUrl} target="_blank" rel="noopener noreferrer">Install it on your organization ↗</a>, choosing the repositories to share, then continue. ·{" "}
                    <button type="button" className="ghost" data-remove-app={githubApp.id} onClick={() => onRemoveApp(githubApp.id)}>Remove</button>
                  </p>
                ) : (
                  <div className="provider-app-setup">
                    <p className="help">
                      <strong>One-time setup:</strong> create a GitHub App with <em>Contents: Read</em> and <em>Metadata: Read</em> repository permissions, then generate a private key.{" "}
                      <a href={p.githubAppSetup || ""} target="_blank" rel="noopener noreferrer">Setup guide ↗</a>
                    </p>
                    <div className="form-grid">
                      <div className="field">
                        <label htmlFor="github-app-id">App ID</label>
                        <input id="github-app-id" name="appId" inputMode="numeric" required autoComplete="off" disabled={!shown("github-app")} />
                      </div>
                      <div className="field">
                        <label htmlFor="github-app-slug">App URL name</label>
                        <input id="github-app-slug" name="slug" required placeholder="aidlc-portfolio" autoComplete="off" spellCheck={false} disabled={!shown("github-app")} />
                      </div>
                      <div className="field full">
                        <label htmlFor="github-app-key">Private key (PEM)</label>
                        <textarea id="github-app-key" name="privateKey" rows={4} required spellCheck={false}
                          placeholder="-----BEGIN RSA PRIVATE KEY-----" disabled={!shown("github-app")}></textarea>
                      </div>
                    </div>
                  </div>
                )}
              </AuthOnly>
            ) : null}
            {p.id === "bitbucket" ? (
              <AuthOnly modes="token" method={method}>
                <label htmlFor="provider-email">Atlassian account email</label>
                <input id="provider-email" name="email" type="email" required autoComplete="off" placeholder="you@company.com" disabled={!shown("token")} />
              </AuthOnly>
            ) : null}
            <AuthOnly modes="token" method={method}>
              <label htmlFor="provider-token">{p.id === "bitbucket" ? "Bitbucket API token" : "Access token"}</label>
              <input id="provider-token" name="token" type="password" required autoComplete="off" spellCheck={false} ref={tokenRef}
                placeholder={previous ? "Enter a replacement token" : "Paste a token with read access"} disabled={!shown("token")} />
              <p className="help">{p.permissions} <a href={p.docs} target="_blank" rel="noopener noreferrer">Token setup ↗</a></p>
            </AuthOnly>
            {p.id === "github" ? (
              <AuthOnly modes="github-cli" method={method}>
                <p className="help">Uses the GitHub account already signed in on the dashboard server. Sign in with <code>gh auth login</code> for your chosen host before continuing.</p>
              </AuthOnly>
            ) : null}
          </div>
          <div className="provider-form-footer">
            <p className="help">Credentials are encrypted on this dashboard’s server.</p>
            <button className="primary" id="provider-submit">{method === "oauth" ? `Sign in with ${p.name}` : "Find repositories"}</button>
          </div>
        </fieldset>
      </form>
    </section>
  );
}

export interface RepositoryPickerProps {
  data: RepositoryPageData;
  selected: Set<string>;
  search: string;
  busy: boolean;
  onSearch: (value: string) => void;
  onToggle: (key: string, checked: boolean) => void;
  onSelectVisible: () => void;
  onClear: () => void;
  onMore: () => void;
  onConnect: () => void;
}

/**
 * Replaces repositoryPicker(), filterRows() and count(). Row visibility and the
 * selection count are derived from state instead of written onto the DOM.
 */
export function RepositoryPicker({
  data, selected, search, busy, onSearch, onToggle, onSelectVisible, onClear, onMore, onConnect,
}: RepositoryPickerProps) {
  const c = data.connection;
  const visible = data.repositories.filter(r => matches(r, search)).length;
  return (
    <section className="card provider-picker">
      <div className="card-head">
        <div>
          <h2>{c.namespace} repositories</h2>
          <p>{providerNames[c.provider]} · {new URL(c.host).host} · {data.repositories.length} loaded</p>
        </div>
        <Badge color="green">Access verified</Badge>
      </div>
      <div className="filterbar">
        <div className="field search">
          <label htmlFor="repository-search">Filter loaded repositories</label>
          <input id="repository-search" type="search" value={search} placeholder="Repository name or description…"
            onChange={event => onSearch(event.target.value)} />
        </div>
        <button className="secondary" disabled={busy} onClick={onSelectVisible}>Select visible</button>
        <button className="ghost" disabled={busy} onClick={onClear}>Clear selection</button>
      </div>
      <div id="repository-choices">
        {data.repositories.length ? data.repositories.map((r, index) => (
          <div className="repo-choice" data-search={haystack(r)} hidden={!matches(r, search)} key={r.key}>
            <input type="checkbox" id={`provider-repo-${index}`} data-provider-repo={r.key}
              checked={selected.has(r.key)} disabled={!selectable(r)}
              onChange={event => onToggle(r.key, event.currentTarget.checked)} />
            <label htmlFor={`provider-repo-${index}`}>
              <strong>{r.fullName}</strong>
              <p>{r.description || "No repository description."}</p>
              <div className="source-badges">
                <Badge>{r.private ? "Private" : "Public"}</Badge>
                <Badge>{r.defaultBranch || "No default branch"}</Badge>
                {r.archived ? <Badge>Archived</Badge> : null}
                {r.connected ? <Badge color="green">Already connected</Badge> : r.tracked ? <Badge>Tracked · update access</Badge> : null}
                {r.disabled ? <Badge>Unavailable</Badge> : null}
              </div>
            </label>
          </div>
        )) : (
          <div className="empty">
            <h3>No accessible repositories</h3>
            <p>Check the connection’s organization name and repository permissions.</p>
          </div>
        )}
      </div>
      <div id="repository-no-match" className="card-body help" hidden={!!visible || !data.repositories.length}>No loaded repositories match this search.</div>
      {data.nextCursor ? (
        <div className="card-body section-space"><button className="secondary" disabled={busy} onClick={onMore}>Load more repositories</button></div>
      ) : null}
      <div className="selection-bar">
        <p><strong id="selection-count">{selected.size}</strong> selected · only selected repositories are fetched</p>
        <button className="primary" id="connect-selected" disabled={busy || !selected.size || selected.size > 50} onClick={onConnect}>Connect selected repositories</button>
      </div>
    </section>
  );
}
