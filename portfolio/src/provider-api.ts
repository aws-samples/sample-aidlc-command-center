// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { ProviderVault, type ProviderApp, type ProviderConnection } from "./provider-vault.ts";
import { PROVIDERS, ProviderAdapters, connectionInput, type ConnectionInput, type RepositoryPage } from "./provider-adapters.ts";
import { GITHUB_APP_SETUP, OAUTH, OAUTH_CALLBACK_PATH, ProviderCredentials, authTransport, githubAppInstallUrl, registerCredentials,
  validateAppInput, type AuthTransport } from "./provider-auth.ts";
import type { RepositoryService } from "./repositories.ts";
import type { Principal } from "./store.ts";
import { AppError, fail } from "./util.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
});
export class ProviderConnections {
  readonly vault: ProviderVault;
  readonly credentials: ProviderCredentials;
  constructor(data: string, private adapters = new ProviderAdapters(), transport: AuthTransport = authTransport) {
    this.vault = new ProviderVault(data);
    this.credentials = registerCredentials(data, new ProviderCredentials(this.vault, transport));
  }
  private page(connection: ProviderConnection, page: RepositoryPage, service: RepositoryService) {
    const registered = service.store.all();
    return { connection, nextCursor: page.nextCursor, repositories: page.repositories.map(r => {
      const existing = registered.find(row => row.repository.location === r.cloneUrl && row.repository.branch === r.defaultBranch);
      const { cloneUrl: _, ...publicRepository } = r;
      return { ...publicRepository, connected: existing?.repository.provider?.connectionId === connection.id,
        tracked: !!existing, repositoryId: existing?.repository.id ?? null };
    }) };
  }
  private publicApp(app: ProviderApp) { return { ...app, ...(app.kind === "github-app" ? { installUrl: githubAppInstallUrl(app) } : {}) }; }
  catalog(redirectUri: string) {
    const apps = this.vault.listApps().map(app => this.publicApp(app));
    return { providers: PROVIDERS.map(p => ({ ...p, oauthSetup: OAUTH[p.id].setup, ...(p.id === "github" ? { githubAppSetup: GITHUB_APP_SETUP } : {}) })),
      connections: this.vault.list(), apps, oauthCallbackUrl: redirectUri };
  }
  // Verification happens before anything is saved: an unusable grant leaves no connection behind.
  private async verifyAndSave(connection: ConnectionInput, secret: any, service: RepositoryService) {
    const firstPage = await this.adapters.repositories(connection, secret);
    const saved = this.vault.save(connection, secret);
    return this.page(saved, firstPage, service);
  }
  async create(input: any, service: RepositoryService) {
    const { connection, secret } = connectionInput(input);
    if (connection.authentication === "oauth") fail("oauth_redirect_required", "Use Sign in to connect with OAuth.");
    if (connection.authentication === "github-app") {
      const installation = await this.credentials.findInstallation(connection.host, connection.namespace);
      const token = await this.credentials.installationToken(null, installation);
      const firstPage = await this.adapters.repositories(connection, { ...installation, token });
      return this.page(this.vault.save(connection, installation), firstPage, service);
    }
    return this.verifyAndSave(connection, secret, service);
  }
  startOAuth(input: any, redirectUri: string) {
    const { connection } = connectionInput({ ...input, authentication: "oauth" });
    return this.credentials.start(connection, redirectUri);
  }
  async completeOAuth(state: unknown, code: unknown, service: RepositoryService) {
    const flow = this.credentials.take(state);
    const { connection, secret } = await this.credentials.complete(flow, code);
    return this.verifyAndSave(connection, secret, service);
  }
  // A provider can reject a token before its recorded expiry (revocation, clock skew).
  // OAuth and GitHub App connections then obtain one replacement and retry once.
  private async withCredential<T>(id: string, call: (secret: any) => Promise<T>): Promise<T> {
    const connection = this.vault.get(id), secret = await this.credentials.resolve(id);
    try { return await call(secret); }
    catch (error) {
      if (!(error instanceof AppError && error.code === "provider_token_rejected") || !["oauth", "github-app"].includes(connection.authentication)) throw error;
      return call(await this.credentials.resolve(id, { staleToken: secret?.token }));
    }
  }
  async repositories(id: string, cursor: string | null, service: RepositoryService) {
    const connection = this.vault.get(id);
    const page = await this.withCredential(id, secret => this.adapters.repositories(connection, secret, cursor));
    return this.page(this.vault.get(id), page, service);
  }
  async connect(id: string, input: any, principal: Principal, service: RepositoryService) {
    const connection = this.vault.get(id);
    if (!Array.isArray(input.repositories) || !input.repositories.length || input.repositories.length > 50 ||
        input.repositories.some((key: unknown) => typeof key !== "string")) fail("select_repositories", "Select between 1 and 50 repositories.");
    const keys = [...new Set(input.repositories as string[])];
    const results: Array<{ key: string; name?: string; repositoryId?: string; error?: string }> = [];
    for (const key of keys) {
      try {
        const repository = await this.withCredential(id, secret => this.adapters.repository(connection, secret, key));
        const record = await service.register({ location: repository.cloneUrl, branch: repository.defaultBranch,
          name: repository.fullName, intervalSeconds: 60, historyLimit: 500 }, principal, {
          connectionId: id, provider: connection.provider, host: connection.host, namespace: connection.namespace,
          key: repository.key, cloneUrl: repository.cloneUrl, webUrl: repository.webUrl
        });
        void service.sync(record.repository.id).catch(() => {});
        results.push({ key, name: repository.fullName, repositoryId: record.repository.id });
      } catch (error) {
        results.push({ key, error: error instanceof AppError ? error.message : "This repository could not be connected." });
      }
    }
    return { connection: this.vault.get(id), results };
  }
  saveApp(input: any) {
    const { app, secret } = validateAppInput(input);
    return this.publicApp(this.vault.saveApp(app, secret));
  }
}
export async function providerApi(req: Request, url: URL, principal: Principal, service: RepositoryService, providers: ProviderConnections, redirectUri: string) {
  if (url.pathname !== "/api/providers" && !url.pathname.startsWith("/api/provider-connections") &&
      !url.pathname.startsWith("/api/provider-apps") && url.pathname !== "/api/provider-oauth/start") return null;
  if (principal.role !== "admin" || !principal.projects.includes("*")) fail("forbidden", "Workspace administrator access is required to connect organizations.", 403);
  if (req.method === "GET" && ["/api/providers", "/api/provider-connections", "/api/provider-apps"].includes(url.pathname)) {
    return json(providers.catalog(redirectUri));
  }
  if (req.method === "POST" && url.pathname === "/api/provider-connections") return json(await providers.create(await req.json(), service), 201);
  if (req.method === "POST" && url.pathname === "/api/provider-oauth/start") return json(providers.startOAuth(await req.json(), redirectUri));
  if (req.method === "POST" && url.pathname === "/api/provider-apps") return json(providers.saveApp(await req.json()), 201);
  const app = /^\/api\/provider-apps\/(app-[a-f0-9-]{36})$/.exec(url.pathname);
  if (app && req.method === "DELETE") { providers.vault.removeApp(app[1]); return json({ ok: true }); }
  const match = /^\/api\/provider-connections\/(connection-[a-f0-9-]{36})\/(repositories|connect)$/.exec(url.pathname);
  if (match?.[2] === "repositories" && req.method === "GET") return json(await providers.repositories(match[1], url.searchParams.get("cursor"), service));
  if (match?.[2] === "connect" && req.method === "POST") return json(await providers.connect(match[1], await req.json(), principal, service), 202);
  return json({ error: "not_found", message: "Provider endpoint not found." }, 404);
}
// The provider redirects the administrator's browser here. SameSite=Strict
// session cookies are not sent on this cross-site navigation, so the request is
// authorized by the single-use state that an authenticated administrator created.
export async function providerOAuthCallback(url: URL, providers: ProviderConnections, service: RepositoryService, headers: Record<string, string>) {
  if (url.pathname !== OAUTH_CALLBACK_PATH) return null;
  const redirect = (values: Record<string, string>) => new Response(null, { status: 303, headers: {
    ...headers, "Cache-Control": "no-store", Location: "/#view=connect&" + new URLSearchParams(values)
  } });
  const state = url.searchParams.get("state");
  try {
    if (url.searchParams.get("error")) {
      providers.credentials.take(state);
      fail("oauth_denied", "Sign-in was cancelled or the provider denied access.");
    }
    const page = await providers.completeOAuth(state, url.searchParams.get("code"), service);
    return redirect({ provider: page.connection.provider, connection: page.connection.id });
  } catch (error) {
    return redirect({ oauthError: error instanceof AppError ? error.message : "Sign-in could not be completed. Try again." });
  }
}
export { OAUTH_CALLBACK_PATH };
