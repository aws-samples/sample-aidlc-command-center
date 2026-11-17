// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { createHash, createPrivateKey, createSign, randomBytes } from "node:crypto";
import { normalizeHost, type ConnectionInput } from "./provider-adapters.ts";
import { ProviderVault, type ProviderApp, type ProviderId, type ProviderSecret } from "./provider-vault.ts";
import { AppError, fail } from "./util.ts";

// Provider sign-in for organization connections, ported from the tested
// sample-collaborative-ai-dlc provider contracts (lambda/shared/git-providers,
// git-token.js) and adapted to read-only access and self-managed hosts. OAuth
// lets an administrator authorize through the provider's own login, including
// enterprise SAML/OIDC SSO enforced by GitHub, GitLab, Atlassian, or Entra ID. GitHub App installations mint short-lived,
// read-only installation tokens without a personal identity.

export const OAUTH_CALLBACK_PATH = "/api/provider-oauth/callback";
const FLOW_TTL_MS = 10 * 60 * 1000;
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const AZURE_DEVOPS_SCOPE = "499b84ac-1321-427f-aa17-267ca6975798/vso.code offline_access";

interface OAuthDefinition {
  authorize(host: string, app: ProviderApp): string;
  token(host: string, app: ProviderApp): string;
  identity(host: string): string;
  account(body: any): unknown;
  scope: string | null;
  pkce: boolean;
  // GitLab rejects refresh grants without the original redirect URI; Bitbucket rejects unknown parameters.
  refreshRedirect: boolean;
  scopeOnToken: boolean;
  // Token endpoint encoding, as used by the sample's tested providers (GitHub and GitLab JSON, Bitbucket form).
  body: "json" | "form";
  // Each entry lists scopes that satisfy one requirement; checked when the provider reports granted scopes.
  requiredScopes: string[][];
  setup: string;
}
const githubApi = (host: string) => host === "https://github.com" ? "https://api.github.com" : host + "/api/v3";
const tenantOf = (app: ProviderApp) => encodeURIComponent(app.tenant || "organizations");
export const OAUTH: Record<ProviderId, OAuthDefinition> = {
  github: {
    authorize: host => host + "/login/oauth/authorize", token: host => host + "/login/oauth/access_token",
    identity: host => githubApi(host) + "/user", account: b => b?.login,
    // OAuth Apps have no read-only private-repository scope; use a GitHub App for read-only access.
    scope: "repo", pkce: false, refreshRedirect: false, scopeOnToken: false, body: "json", requiredScopes: [["repo"]],
    setup: "https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app"
  },
  gitlab: {
    authorize: host => host + "/oauth/authorize", token: host => host + "/oauth/token",
    identity: host => host + "/api/v4/user", account: b => b?.username,
    scope: "read_api read_repository", pkce: false, refreshRedirect: true, scopeOnToken: false, body: "json",
    requiredScopes: [["read_api", "api"], ["read_repository", "api"]],
    setup: "https://docs.gitlab.com/integration/oauth_provider/"
  },
  bitbucket: {
    authorize: () => "https://bitbucket.org/site/oauth2/authorize", token: () => "https://bitbucket.org/site/oauth2/access_token",
    identity: () => "https://api.bitbucket.org/2.0/user", account: b => b?.username || b?.nickname,
    // `account` covers the identity lookup; the consumer must also enable Repositories: Read.
    scope: "account repository", pkce: false, refreshRedirect: false, scopeOnToken: false, body: "form",
    requiredScopes: [["repository", "repository:write", "repository:admin"]],
    setup: "https://support.atlassian.com/bitbucket-cloud/docs/use-oauth-on-bitbucket-cloud/"
  },
  "azure-devops": {
    authorize: (_, app) => `https://login.microsoftonline.com/${tenantOf(app)}/oauth2/v2.0/authorize`,
    token: (_, app) => `https://login.microsoftonline.com/${tenantOf(app)}/oauth2/v2.0/token`,
    identity: () => "https://app.vssps.visualstudio.com/_apis/profile/profiles/me?api-version=7.1", account: b => b?.emailAddress || b?.displayName,
    // Entra ID reports resource-qualified scopes; access is verified by listing repositories instead.
    // Not covered by the sample: Entra ID requires form encoding and recommends PKCE for confidential clients.
    scope: AZURE_DEVOPS_SCOPE, pkce: true, refreshRedirect: false, scopeOnToken: true, body: "form", requiredScopes: [],
    setup: "https://learn.microsoft.com/en-us/azure/devops/integrate/get-started/authentication/entra-oauth?view=azure-devops"
  }
};
export function missingScopes(provider: ProviderId, granted: string | undefined) {
  if (granted === undefined) return [];
  const scopes = new Set(granted.split(/[\s,]+/).filter(Boolean));
  return OAUTH[provider].requiredScopes.filter(any => !any.some(scope => scopes.has(scope))).map(any => any[0]);
}
export const GITHUB_APP_SETUP = "https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app";
export function githubAppInstallUrl(app: ProviderApp) {
  const slug = encodeURIComponent(app.slug || "");
  return app.host === "https://github.com" ? `https://github.com/apps/${slug}/installations/new` : `${app.host}/github-apps/${slug}/installations/new`;
}

export interface AuthResponse { status: number; body: any }
export type AuthTransport = (url: string, init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string }) => Promise<AuthResponse>;
export const authTransport: AuthTransport = async (url, init) => {
  let response: Response;
  try {
    response = await fetch(url, { method: init.method, headers: { Accept: "application/json", ...init.headers }, body: init.body,
      redirect: "error", signal: AbortSignal.timeout(30_000) });
  } catch { fail("provider_unavailable", "The provider sign-in service could not be reached. Check the host and try again.", 503); }
  const text = await response.text();
  if (text.length > 1024 * 1024) fail("provider_response_limit", "The provider sign-in response is too large.", 503);
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  return { status: response.status, body };
};

const b64url = (value: Buffer | string) => Buffer.from(value).toString("base64url");
interface PendingFlow { expires: number; verifier: string; appId: string; redirectUri: string; connection: ConnectionInput }
interface TokenSet { token: string; refreshToken?: string; expiresAt?: number; scope?: string }

export function githubAppJwt(appId: string, privateKey: string, at = Date.now()) {
  const issued = Math.floor(at / 1000) - 60;
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ iat: issued, exp: issued + 540, iss: appId }));
  const signature = createSign("RSA-SHA256").update(`${head}.${body}`).sign(privateKey);
  return `${head}.${body}.${b64url(signature)}`;
}
export function validateAppInput(input: any): { app: Omit<ProviderApp, "id" | "createdAt" | "updatedAt">; secret: { clientSecret?: string; privateKey?: string } } {
  const provider = input?.provider as ProviderId;
  if (!OAUTH[provider]) fail("invalid_provider", "Choose GitHub, GitLab, Bitbucket, or Azure DevOps.");
  const kind = input.kind === "github-app" ? "github-app" : "oauth";
  if (kind === "github-app" && provider !== "github") fail("invalid_authentication", "GitHub App installation is only available for GitHub.");
  const host = normalizeHost(provider, input.host);
  const text = (value: unknown, pattern: RegExp, message: string) => {
    if (typeof value !== "string" || !pattern.test(value.trim())) fail("invalid_provider_app", message);
    return value.trim();
  };
  if (kind === "github-app") {
    const appId = text(input.appId, /^\d{1,12}$/, "Enter the numeric GitHub App ID.");
    const slug = text(input.slug, /^[a-z0-9][a-z0-9-]{0,99}$/i, "Enter the GitHub App's URL name (slug).");
    if (typeof input.privateKey !== "string" || input.privateKey.length > 16_384) fail("invalid_provider_app", "Paste the GitHub App private key in PEM format.");
    try {
      const key = createPrivateKey(input.privateKey);
      if (key.asymmetricKeyType !== "rsa") throw new Error("Not RSA");
    } catch { fail("invalid_provider_app", "Paste the GitHub App private key in PEM format."); }
    return { app: { provider, host, kind, appId, slug }, secret: { privateKey: input.privateKey } };
  }
  const clientId = text(input.clientId, /^[A-Za-z0-9._~:-]{1,256}$/, "Enter the OAuth application's client ID.");
  if (typeof input.clientSecret !== "string" || !input.clientSecret || input.clientSecret.length > 1024 || /[\u0000- \u007f]/.test(input.clientSecret)) {
    fail("invalid_provider_app", "Enter the OAuth application's client secret.");
  }
  const tenant = provider === "azure-devops" && input.tenant ? text(input.tenant, /^(?:[a-f0-9-]{36}|organizations|[a-z0-9.-]{1,253})$/i, "Enter the Microsoft Entra tenant ID or domain.") : undefined;
  return { app: { provider, host, kind, clientId, ...(tenant ? { tenant } : {}) }, secret: { clientSecret: input.clientSecret } };
}

export class ProviderCredentials {
  private flows = new Map<string, PendingFlow>();
  private refreshes = new Map<string, Promise<ProviderSecret>>();
  private installationTokens = new Map<string, { token: string; expiresAt: number }>();
  constructor(readonly vault: ProviderVault, private transport: AuthTransport = authTransport, private clock = () => Date.now()) {}

  private oauthApp(provider: ProviderId, host: string) {
    const app = this.vault.findApp(provider, host, "oauth");
    if (!app) fail("oauth_not_configured", "Set up an OAuth application for this provider host before signing in.", 409);
    return app;
  }
  start(connection: ConnectionInput, redirectUri: string) {
    const app = this.oauthApp(connection.provider, connection.host), definition = OAUTH[connection.provider];
    for (const [key, flow] of this.flows) if (flow.expires < this.clock()) this.flows.delete(key);
    if (this.flows.size >= 100) fail("oauth_busy", "Too many sign-ins are in progress. Try again in a few minutes.", 429);
    const state = b64url(randomBytes(32)), verifier = b64url(randomBytes(32));
    this.flows.set(state, { expires: this.clock() + FLOW_TTL_MS, verifier, appId: app.id, redirectUri, connection: { ...connection, authentication: "oauth" } });
    const params = new URLSearchParams({ client_id: app.clientId!, redirect_uri: redirectUri, response_type: "code", state });
    if (definition.scope) params.set("scope", definition.scope);
    if (definition.pkce) { params.set("code_challenge", b64url(createHash("sha256").update(verifier).digest())); params.set("code_challenge_method", "S256"); }
    return { authorizeUrl: definition.authorize(connection.host, app) + "?" + params, provider: connection.provider };
  }
  // The state is single-use and bound server-side to the administrator's request.
  take(state: unknown) {
    if (typeof state !== "string" || state.length > 128) fail("oauth_state", "This sign-in link is invalid. Start again from Connect your repositories.");
    const flow = this.flows.get(state);
    this.flows.delete(state);
    if (!flow || flow.expires < this.clock()) fail("oauth_state", "This sign-in expired or was already used. Start again from Connect your repositories.");
    return flow;
  }
  async complete(flow: PendingFlow, code: unknown): Promise<{ connection: ConnectionInput; secret: ProviderSecret }> {
    if (typeof code !== "string" || !code || code.length > 4096) fail("oauth_code", "The provider did not return an authorization code.");
    const app = this.vault.getApp(flow.appId), definition = OAUTH[flow.connection.provider];
    const params: Record<string, string> = { grant_type: "authorization_code", code, redirect_uri: flow.redirectUri };
    if (definition.pkce) params.code_verifier = flow.verifier;
    const tokens = await this.tokenGrant(app, params);
    const missing = missingScopes(app.provider, tokens.scope);
    if (missing.length) fail("oauth_missing_scopes", `The sign-in did not grant the required access (${missing.join(", ")}). Update the OAuth application's scopes, then sign in again.`, 403);
    const secret: ProviderSecret = { ...tokens, appId: app.id, redirectUri: flow.redirectUri };
    return { connection: { ...flow.connection, ...(await this.account(flow.connection, tokens.token)) }, secret };
  }
  private async account(connection: ConnectionInput, token: string) {
    try {
      const { status, body } = await this.transport(OAUTH[connection.provider].identity(connection.host), { method: "GET", headers: { Authorization: "Bearer " + token } });
      const account = status === 200 ? OAUTH[connection.provider].account(body) : null;
      return typeof account === "string" && account.length <= 200 ? { account } : {};
    } catch { return {}; }
  }
  private async tokenGrant(app: ProviderApp, params: Record<string, string>): Promise<TokenSet> {
    const definition = OAUTH[app.provider], secret = this.vault.appSecret(app.id);
    const fields: Record<string, string> = { ...params, client_id: app.clientId!, client_secret: secret.clientSecret! };
    if (definition.scopeOnToken && definition.scope) fields.scope = definition.scope;
    const { status, body: data } = await this.transport(definition.token(app.host, app), definition.body === "json" ?
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fields) } :
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
    if (status >= 500 || status === 429) fail("provider_unavailable", "The provider sign-in service is unavailable. Try again later.", 503);
    if (status !== 200 || !data || data.error || typeof data.access_token !== "string" || !data.access_token) {
      fail(data?.error === "invalid_grant" || data?.error === "bad_verification_code" || status === 400 || status === 401 ? "oauth_grant_rejected" : "oauth_failed",
        "The provider did not accept this sign-in. Sign in again, and check the OAuth application's callback URL and permissions.", 401);
    }
    const seconds = Number(data.expires_in);
    return { token: data.access_token, ...(typeof data.refresh_token === "string" ? { refreshToken: data.refresh_token } : {}),
      ...(Number.isFinite(seconds) && seconds > 0 ? { expiresAt: this.clock() + seconds * 1000 } : {}),
      ...(typeof (data.scopes ?? data.scope) === "string" ? { scope: data.scopes ?? data.scope } : {}) };
  }

  // Returns the stored secret with an access token valid for at least the refresh margin.
  // `staleToken` is a token the provider just rejected: it is replaced unless a
  // concurrent refresh already rotated it. `repository` narrows a GitHub App
  // token to one repository's contents; without it the token is metadata-only.
  async resolve(connectionId: string, options: { staleToken?: string; repository?: string } = {}): Promise<ProviderSecret | null> {
    const connection = this.vault.get(connectionId);
    if (connection.authentication === "github-cli") return null;
    const secret = this.vault.secret(connectionId)!;
    if (connection.authentication === "github-app") return { ...secret, token: await this.installationToken(connectionId, secret, options) };
    if (connection.authentication === "token") return secret;
    if (connection.status === "reauthorize") fail("provider_reauthorize", "Sign in to this organization again to restore access.", 401);
    if (options.staleToken && options.staleToken !== secret.token) return secret;
    // Like the sample, a refreshable token with no recorded expiry is treated as stale.
    if (!options.staleToken && (secret.expiresAt ? secret.expiresAt - this.clock() > REFRESH_MARGIN_MS : !secret.refreshToken)) return secret;
    if (!secret.refreshToken) {
      if (!options.staleToken && (!secret.expiresAt || secret.expiresAt > this.clock())) return secret;
      this.vault.markReauthorize(connectionId);
      fail("provider_reauthorize", "This organization's sign-in expired. Sign in again to restore access.", 401);
    }
    // Single flight: GitLab refresh tokens are one-time-use, so concurrent
    // repository syncs on one connection must share a refresh.
    const pending = this.refreshes.get(connectionId);
    if (pending) return pending;
    const refresh = this.refresh(connectionId, secret).finally(() => this.refreshes.delete(connectionId));
    this.refreshes.set(connectionId, refresh);
    return refresh;
  }
  private async refresh(connectionId: string, secret: ProviderSecret): Promise<ProviderSecret> {
    const app = this.vault.getApp(secret.appId!), definition = OAUTH[app.provider];
    const params: Record<string, string> = { grant_type: "refresh_token", refresh_token: secret.refreshToken! };
    if (definition.refreshRedirect && secret.redirectUri) params.redirect_uri = secret.redirectUri;
    try {
      const tokens = await this.tokenGrant(app, params);
      const next: ProviderSecret = { ...secret, ...tokens, refreshToken: tokens.refreshToken ?? secret.refreshToken };
      this.vault.updateSecret(connectionId, next);
      return next;
    } catch (error) {
      if (error instanceof AppError && error.code === "oauth_grant_rejected") {
        // A refresh persisted by another writer burns ours; use its rotated pair before declaring the grant lost.
        const stored = this.vault.secret(connectionId);
        if (stored?.refreshToken && stored.refreshToken !== secret.refreshToken && stored.token) return stored;
        this.vault.markReauthorize(connectionId);
        fail("provider_reauthorize", "The provider revoked or expired this organization's sign-in. Sign in again to restore access.", 401);
      }
      throw error;
    }
  }

  private appCredentials(appId: string) {
    const app = this.vault.getApp(appId);
    if (app.kind !== "github-app") fail("provider_app_not_found", "GitHub App not found.", 404);
    return { app, privateKey: this.vault.appSecret(appId).privateKey! };
  }
  private async appRequest(appId: string, method: "GET" | "POST", path: string, body?: unknown) {
    const { app, privateKey } = this.appCredentials(appId);
    const response = await this.transport(githubApi(app.host) + path, { method, body: body === undefined ? undefined : JSON.stringify(body),
      headers: { Authorization: "Bearer " + githubAppJwt(app.appId!, privateKey, this.clock()), Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }) } });
    if (response.status >= 500 || response.status === 429) fail("provider_unavailable", "GitHub is unavailable. Try again later.", 503);
    return response;
  }
  async findInstallation(host: string, namespace: string): Promise<ProviderSecret> {
    const app = this.vault.findApp("github", host, "github-app");
    if (!app) fail("github_app_not_configured", "Set up a GitHub App for this host before connecting with it.", 409);
    const { status, body } = await this.appRequest(app.id, "GET", `/orgs/${encodeURIComponent(namespace)}/installation`);
    if (status === 401) fail("github_app_rejected", "GitHub rejected the App credentials. Check the App ID and private key.", 401);
    if (status !== 200 || !Number.isSafeInteger(body?.id)) fail("github_app_not_installed", `Install the GitHub App on ${namespace}, then try again.`, 404);
    if (String(body.account?.login).toLowerCase() !== namespace.toLowerCase()) fail("organization_mismatch", "The GitHub App installation belongs to another organization.");
    if (!["read", "write"].includes(body.permissions?.contents)) fail("github_app_permissions", "The GitHub App installation needs Contents: Read permission. Update the App's permissions and accept them on the organization.", 403);
    return { appId: app.id, installationId: body.id };
  }
  // Installation tokens are least-privilege: metadata-only for repository
  // discovery, and contents:read narrowed to one repository for Git fetches.
  // A null connection ID mints an uncached token to verify an installation before it is saved.
  async installationToken(connectionId: string | null, secret: ProviderSecret, options: { staleToken?: string; repository?: string } = {}) {
    const key = connectionId ? connectionId + "|" + (options.repository?.toLowerCase() ?? "*") : null;
    const cached = key ? this.installationTokens.get(key) : undefined;
    if (cached && cached.token !== options.staleToken && cached.expiresAt - this.clock() > REFRESH_MARGIN_MS) return cached.token;
    const request = options.repository ? { repositories: [options.repository], permissions: { contents: "read", metadata: "read" } } : { permissions: { metadata: "read" } };
    const { status, body } = await this.appRequest(secret.appId!, "POST", `/app/installations/${secret.installationId}/access_tokens`, request);
    if (status !== 201 || typeof body?.token !== "string") {
      if (key) this.installationTokens.delete(key);
      fail("github_app_not_installed", options.repository && status === 422 ?
        "The GitHub App is not installed on this repository or lacks Contents: Read. Add the repository to the App installation." :
        "The GitHub App installation is unavailable. Reinstall the App on this organization.", 403);
    }
    const expiresAt = Date.parse(body.expires_at) || this.clock() + 55 * 60 * 1000;
    if (key) this.installationTokens.set(key, { token: body.token, expiresAt });
    return body.token as string;
  }
}

// One broker per data directory, so the API and repository synchronization
// share refresh coordination and installation-token caches.
const brokers = new Map<string, ProviderCredentials>();
export function registerCredentials(data: string, credentials: ProviderCredentials) { brokers.set(data, credentials); return credentials; }
export function credentialsFor(data: string) {
  return brokers.get(data) ?? registerCredentials(data, new ProviderCredentials(new ProviderVault(data)));
}
