// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ProviderAdapters, connectionInput, providerRequest, type ProviderRepositoryRef } from "../src/provider-adapters.ts";
import { ProviderCredentials, githubAppJwt, type AuthTransport } from "../src/provider-auth.ts";
import { ProviderConnections } from "../src/provider-api.ts";
import { gitAuthorization, providerGitAccess } from "../src/provider-git.ts";
import { ProviderVault, type ProviderId } from "../src/provider-vault.ts";
import { startServer } from "../src/server.ts";
import { AppError, atomicWrite, hash } from "../src/util.ts";
import { temp } from "./helpers.ts";

const clientSecret = "test-only-oauth-client-secret";
const access = "test-only-oauth-access-token", refresh = "test-only-oauth-refresh-token";
const redirect = "http://127.0.0.1:4380/api/provider-oauth/callback";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = privateKey.export({ type: "pkcs1", format: "pem" }).toString();
const resources: Array<{ stop(): void }> = [];
afterEach(() => { for (const resource of resources.splice(0)) resource.stop(); });

type Call = { url: URL; method: string; headers: Record<string, string>; body: string };
function recorder(reply: (call: Call) => { status: number; body: any }) {
  const calls: Call[] = [];
  const transport: AuthTransport = async (url, init) => {
    const call = { url: new URL(url), method: init.method, headers: init.headers, body: init.body ?? "" };
    calls.push(call); return reply(call);
  };
  return { calls, transport };
}
const tokenReply = (extra: Record<string, unknown> = {}) => ({ status: 200, body: { access_token: access, refresh_token: refresh, expires_in: 7200, token_type: "bearer", ...extra } });
const oauthApp = (vault: ProviderVault, provider: ProviderId, host: string, tenant?: string) =>
  vault.saveApp({ provider, host, kind: "oauth", clientId: "client-" + provider, ...(tenant ? { tenant } : {}) }, { clientSecret });
const githubRepo = (name = "checkout") => ({ name, owner: { login: "acme", type: "Organization" }, default_branch: "main", private: true });

test("provider applications are encrypted at rest and expose only public metadata", () => {
  const data = temp(), providers = new ProviderConnections(data);
  const app = providers.saveApp({ provider: "github", kind: "oauth", host: "github.company.example", clientId: "Iv1.abc", clientSecret });
  expect(app.host).toBe("https://github.company.example");
  const gh = providers.saveApp({ provider: "github", kind: "github-app", appId: "1234", slug: "aidlc-portfolio", privateKey: pem });
  const files = readdirSync(join(data, "provider-apps")).map(f => readFileSync(join(data, "provider-apps", f), "utf8")).join("");
  expect(files).not.toContain(clientSecret); expect(files).not.toContain("PRIVATE KEY");
  const catalog = JSON.stringify(providers.catalog(redirect));
  expect(catalog).not.toContain(clientSecret); expect(catalog).not.toContain("PRIVATE KEY");
  expect(catalog).toContain("https://github.com/apps/aidlc-portfolio/installations/new");
  expect(providers.vault.appSecret(gh.id).privateKey).toBe(pem);
  expect(() => providers.saveApp({ provider: "gitlab", kind: "github-app", appId: "1", slug: "x", privateKey: pem })).toThrow("only available for GitHub");
  expect(() => providers.saveApp({ provider: "github", kind: "github-app", appId: "1", slug: "x", privateKey: "not a key" })).toThrow("PEM");
  expect(() => providers.saveApp({ provider: "gitlab", kind: "oauth", clientId: "id", clientSecret: "has space" })).toThrow("client secret");
  expect(() => providers.saveApp({ provider: "bitbucket", kind: "oauth", host: "https://other.example", clientId: "id", clientSecret })).toThrow("Git URL");
});

// Token-endpoint encodings and PKCE follow the sample's tested provider contracts; Entra ID is new here.
const expectations: Record<ProviderId, { host: string; authorize: string; token: string; pkce: boolean; scope: string | null; json: boolean }> = {
  github: { host: "https://github.company.example", authorize: "https://github.company.example/login/oauth/authorize",
    token: "https://github.company.example/login/oauth/access_token", pkce: false, scope: "repo", json: true },
  gitlab: { host: "https://gitlab.company.example", authorize: "https://gitlab.company.example/oauth/authorize",
    token: "https://gitlab.company.example/oauth/token", pkce: false, scope: "read_api read_repository", json: true },
  bitbucket: { host: "https://bitbucket.org", authorize: "https://bitbucket.org/site/oauth2/authorize",
    token: "https://bitbucket.org/site/oauth2/access_token", pkce: false, scope: "account repository", json: false },
  "azure-devops": { host: "https://dev.azure.com", authorize: "https://login.microsoftonline.com/contoso.example/oauth2/v2.0/authorize",
    token: "https://login.microsoftonline.com/contoso.example/oauth2/v2.0/token", pkce: true, scope: "499b84ac-1321-427f-aa17-267ca6975798/vso.code offline_access", json: false }
};
for (const provider of Object.keys(expectations) as ProviderId[]) {
  test(`${provider} OAuth sign-in uses the provider host, its token encoding, and a single-use state`, async () => {
    const e = expectations[provider], vault = new ProviderVault(temp());
    oauthApp(vault, provider, e.host, provider === "azure-devops" ? "contoso.example" : undefined);
    const { calls, transport } = recorder(call => call.method === "POST" ? tokenReply({ scope: e.scope ?? "", scopes: e.scope ?? "" }) : { status: 200, body: { login: "builder", username: "builder", emailAddress: "builder" } });
    const credentials = new ProviderCredentials(vault, transport);
    const { connection } = connectionInput({ provider, host: e.host, namespace: "acme", authentication: "oauth" });
    const start = new URL(credentials.start(connection, redirect).authorizeUrl);
    expect(start.origin + start.pathname).toBe(e.authorize);
    expect(start.searchParams.get("client_id")).toBe("client-" + provider);
    expect(start.searchParams.get("redirect_uri")).toBe(redirect);
    expect(start.searchParams.get("scope")).toBe(e.scope);
    expect(start.searchParams.get("code_challenge_method")).toBe(e.pkce ? "S256" : null);
    expect(start.href).not.toContain(clientSecret);
    const state = start.searchParams.get("state")!;
    const flow = credentials.take(state);
    expect(() => credentials.take(state)).toThrow("already used");
    const result = await credentials.complete(flow, "authorization-code");
    const grant = calls.find(c => c.method === "POST")!;
    const body = e.json ? JSON.parse(grant.body) : Object.fromEntries(new URLSearchParams(grant.body));
    expect(grant.headers["Content-Type"]).toBe(e.json ? "application/json" : "application/x-www-form-urlencoded");
    expect(grant.url.href).toBe(e.token);
    expect(body.grant_type).toBe("authorization_code"); expect(body.redirect_uri).toBe(redirect);
    expect(body.client_secret).toBe(clientSecret); expect(!!body.code_verifier).toBe(e.pkce);
    expect(result.connection.authentication).toBe("oauth"); expect(result.connection.account).toBe("builder");
    expect(result.secret.token).toBe(access); expect(result.secret.refreshToken).toBe(refresh); expect(result.secret.expiresAt).toBeGreaterThan(Date.now());
  });
}
test("OAuth sign-in requires a configured application and expires abandoned states", () => {
  let clock = Date.now();
  const vault = new ProviderVault(temp()), credentials = new ProviderCredentials(vault, recorder(() => tokenReply()).transport, () => clock);
  const { connection } = connectionInput({ provider: "gitlab", namespace: "acme", authentication: "oauth" });
  expect(() => credentials.start(connection, redirect)).toThrow("Set up an OAuth application");
  oauthApp(vault, "gitlab", "https://gitlab.com");
  const state = new URL(credentials.start(connection, redirect).authorizeUrl).searchParams.get("state")!;
  clock += 11 * 60 * 1000;
  expect(() => credentials.take(state)).toThrow("expired");
  expect(() => credentials.take("forged")).toThrow();
});

function savedOAuth(provider: ProviderId, expiresAt: number) {
  const data = temp(), vault = new ProviderVault(data), app = oauthApp(vault, provider, provider === "gitlab" ? "https://gitlab.com" : "https://bitbucket.org");
  const { connection } = connectionInput({ provider, namespace: "acme", authentication: "oauth" });
  const saved = vault.save(connection, { token: "expired-access", refreshToken: refresh, expiresAt, appId: app.id, redirectUri: redirect });
  return { data, vault, saved };
}
test("expiring OAuth tokens refresh once for concurrent syncs and persist rotated refresh tokens", async () => {
  const { vault, saved } = savedOAuth("gitlab", Date.now() + 60_000);
  let n = 0;
  const { calls, transport } = recorder(() => ({ status: 200, body: { access_token: "fresh-" + ++n, refresh_token: "rotated-" + n, expires_in: 7200 } }));
  const credentials = new ProviderCredentials(vault, transport);
  const results = await Promise.all([credentials.resolve(saved.id), credentials.resolve(saved.id), credentials.resolve(saved.id)]);
  expect(calls).toHaveLength(1); expect(results.map(r => r?.token)).toEqual(["fresh-1", "fresh-1", "fresh-1"]);
  const body = JSON.parse(calls[0].body);
  // GitLab rejects a refresh grant without the original redirect URI.
  expect(body.grant_type).toBe("refresh_token"); expect(body.refresh_token).toBe(refresh);
  expect(body.redirect_uri).toBe(redirect);
  expect(vault.secret(saved.id)?.refreshToken).toBe("rotated-1");
  expect((await credentials.resolve(saved.id))?.token).toBe("fresh-1"); expect(calls).toHaveLength(1);
});
test("Bitbucket refresh omits the redirect URI and keeps the refresh token when none is rotated", async () => {
  const { vault, saved } = savedOAuth("bitbucket", Date.now() - 1);
  const { calls, transport } = recorder(() => ({ status: 200, body: { access_token: "fresh", expires_in: 7200, scopes: "repository" } }));
  expect((await new ProviderCredentials(vault, transport).resolve(saved.id))?.token).toBe("fresh");
  expect(new URLSearchParams(calls[0].body).has("redirect_uri")).toBe(false);
  expect(vault.secret(saved.id)?.refreshToken).toBe(refresh);
});
test("a revoked refresh grant asks for sign-in again without retrying the provider", async () => {
  const { vault, saved } = savedOAuth("gitlab", Date.now() - 1);
  const { calls, transport } = recorder(() => ({ status: 400, body: { error: "invalid_grant", error_description: "revoked " + refresh } }));
  const credentials = new ProviderCredentials(vault, transport);
  const error = await credentials.resolve(saved.id).catch(e => e);
  expect(error).toBeInstanceOf(AppError); expect(error.code).toBe("provider_reauthorize"); expect(error.message).not.toContain(refresh);
  expect(vault.get(saved.id).status).toBe("reauthorize");
  await expect(credentials.resolve(saved.id)).rejects.toThrow("Sign in to this organization again");
  expect(calls).toHaveLength(1);
});
test("a transient provider outage during refresh keeps the connection active", async () => {
  const { vault, saved } = savedOAuth("gitlab", Date.now() - 1);
  await expect(new ProviderCredentials(vault, recorder(() => ({ status: 503, body: null })).transport).resolve(saved.id)).rejects.toThrow("unavailable");
  expect(vault.get(saved.id).status).toBe("active");
});

test("GitHub App JWTs are RS256-signed for the App and expire within ten minutes", () => {
  const at = Date.parse("2026-10-26T12:00:00Z"), [head, body, signature] = githubAppJwt("1234", pem, at).split(".");
  expect(JSON.parse(Buffer.from(head, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
  const claims = JSON.parse(Buffer.from(body, "base64url").toString());
  expect(claims.iss).toBe("1234"); expect(claims.exp - claims.iat).toBeLessThanOrEqual(600); expect(claims.iat * 1000).toBeLessThan(at);
  expect(createVerify("RSA-SHA256").update(`${head}.${body}`).verify(publicKey, Buffer.from(signature, "base64url"))).toBe(true);
});
test("GitHub App connections list only installation repositories and mint cached read-only tokens", async () => {
  const data = temp(), apiCalls: URL[] = [];
  const { calls, transport } = recorder(call => {
    if (call.url.pathname === "/orgs/acme/installation") return { status: 200, body: { id: 77, account: { login: "acme" }, permissions: { contents: "read", metadata: "read" } } };
    if (call.url.pathname === "/app/installations/77/access_tokens") return { status: 201, body: { token: "ghs_test-installation", expires_at: new Date(Date.now() + 3600_000).toISOString() } };
    return { status: 404, body: null };
  });
  const adapters = new ProviderAdapters(async (url, headers) => {
    apiCalls.push(new URL(url)); expect(headers.Authorization).toBe("Bearer ghs_test-installation");
    return { body: { total_count: 2, repositories: [githubRepo(), { ...githubRepo("elsewhere"), owner: { login: "other", type: "Organization" } }] }, headers: new Headers() };
  });
  const providers = new ProviderConnections(data, adapters, transport);
  providers.saveApp({ provider: "github", kind: "github-app", appId: "1234", slug: "aidlc-portfolio", privateKey: pem });
  const service = { store: { all: () => [] } } as any;
  const page = await providers.create({ provider: "github", namespace: "acme", authentication: "github-app" }, service);
  expect(page.connection.authentication).toBe("github-app");
  expect(page.repositories.map((r: any) => r.fullName)).toEqual(["acme/checkout"]);
  expect(apiCalls[0].pathname).toBe("/installation/repositories");
  const grant = calls.find(c => c.url.pathname.endsWith("/access_tokens"))!;
  // Discovery tokens are metadata-only, as in the sample's App repository picker.
  expect(JSON.parse(grant.body)).toEqual({ permissions: { metadata: "read" } });
  expect(grant.headers.Authorization).toStartWith("Bearer ey"); expect(grant.headers["X-GitHub-Api-Version"]).toBe("2022-11-28");
  expect(JSON.stringify(providers.vault.secret(page.connection.id))).not.toContain("ghs_");
  await providers.repositories(page.connection.id, null, service);
  await providers.repositories(page.connection.id, null, service);
  expect(calls.filter(c => c.url.pathname.endsWith("/access_tokens"))).toHaveLength(2);
  const ref: ProviderRepositoryRef = { connectionId: page.connection.id, provider: "github", host: "https://github.com", namespace: "acme", key: "checkout",
    cloneUrl: "https://github.com/acme/checkout.git", webUrl: "https://github.com/acme/checkout" };
  const git = await providerGitAccess(data, ref, ref.cloneUrl);
  expect(git.env.GIT_CONFIG_VALUE_0).toBe(gitAuthorization("github", "github-app", "ghs_test-installation"));
  // Git fetches use a separate token narrowed to the one repository's contents (fail-closed scoping from the sample).
  const mints = calls.filter(c => c.url.pathname.endsWith("/access_tokens"));
  expect(mints).toHaveLength(3);
  expect(JSON.parse(mints[2].body)).toEqual({ repositories: ["checkout"], permissions: { contents: "read", metadata: "read" } });
  await providerGitAccess(data, ref, ref.cloneUrl);
  expect(calls.filter(c => c.url.pathname.endsWith("/access_tokens"))).toHaveLength(3);
});
test("GitHub App connection reports a missing installation", async () => {
  const providers = new ProviderConnections(temp(), new ProviderAdapters(async () => { throw new Error("unreachable"); }), recorder(() => ({ status: 404, body: {} })).transport);
  providers.saveApp({ provider: "github", kind: "github-app", appId: "1234", slug: "aidlc-portfolio", privateKey: pem });
  await expect(providers.create({ provider: "github", namespace: "acme", authentication: "github-app" }, {} as any)).rejects.toThrow("Install the GitHub App on acme");
  expect(providers.vault.list()).toEqual([]);
});
test("Git over HTTPS uses each provider's documented scheme for OAuth tokens", () => {
  const decode = (value: string) => Buffer.from(value.split(" ").at(-1)!, "base64").toString();
  expect(decode(gitAuthorization("github", "oauth", access))).toBe("x-access-token:" + access);
  expect(decode(gitAuthorization("gitlab", "oauth", access))).toBe("oauth2:" + access);
  expect(decode(gitAuthorization("bitbucket", "oauth", access))).toBe("x-token-auth:" + access);
  expect(decode(gitAuthorization("bitbucket", "token", access))).toBe("x-bitbucket-api-token-auth:" + access);
  expect(gitAuthorization("azure-devops", "oauth", access)).toBe("Authorization: Bearer " + access);
  expect(decode(gitAuthorization("azure-devops", "token", access))).toBe(":" + access);
});
test("provider APIs report GitHub SAML SSO authorization requirements", async () => {
  const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("{}", { status: 403, headers: { "X-GitHub-SSO": "required; url=https://github.com/orgs/acme/sso" } }) });
  resources.push({ stop: () => upstream.stop(true) });
  const error = await providerRequest(upstream.url.href, {}).catch(e => e);
  expect(error.code).toBe("provider_sso_required");
});

test("OAuth over HTTP: administrators start sign-in, the callback needs only its state, and secrets never reach the browser", async () => {
  const data = temp(), authFile = join(data, "users.json");
  atomicWrite(authFile, JSON.stringify({ users: [
    { id: "admin", name: "Admin", role: "admin", projects: ["*"], tokenSha256: hash("admin-fixture") },
    { id: "viewer", name: "Viewer", role: "viewer", projects: ["*"], tokenSha256: hash("viewer-fixture") }
  ] }));
  const { calls, transport } = recorder(call => call.method === "POST" ? tokenReply() : { status: 200, body: { username: "builder" } });
  const adapters = new ProviderAdapters(async (url, headers) => {
    expect(headers.Authorization).toBe("Bearer " + access);
    return { body: [{ id: 41, name: "checkout", path_with_namespace: "acme/checkout", default_branch: "main", visibility: "private" }], headers: new Headers() };
  });
  const app = startServer({ data, port: 0, background: false, authFile, providerAdapters: adapters, providerAuthTransport: transport }); resources.push(app);
  const call = (path: string, who = "admin", body?: any) => fetch(new URL(path, app.server.url), { redirect: "manual",
    method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${who}-fixture`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  expect((await call("/api/provider-apps", "viewer", { provider: "gitlab", clientId: "id", clientSecret })).status).toBe(403);
  expect((await call("/api/provider-apps", "admin", { provider: "gitlab", clientId: "client-gitlab", clientSecret })).status).toBe(201);
  const csrfless = await fetch(new URL("/api/provider-oauth/start", app.server.url), { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
  expect(csrfless.status).toBe(403);
  expect((await call("/api/provider-oauth/start", "viewer", { provider: "gitlab", namespace: "acme" })).status).toBe(403);
  const started = await (await call("/api/provider-oauth/start", "admin", { provider: "gitlab", namespace: "acme" })).json() as any;
  const authorize = new URL(started.authorizeUrl);
  expect(authorize.searchParams.get("redirect_uri")).toBe(new URL("/api/provider-oauth/callback", app.server.url).href);
  const state = authorize.searchParams.get("state")!;
  // The provider redirect carries no dashboard session or bearer token.
  const callback = await fetch(new URL(`/api/provider-oauth/callback?code=abc&state=${state}`, app.server.url), { redirect: "manual" });
  expect(callback.status).toBe(303);
  const location = new URLSearchParams(callback.headers.get("Location")!.split("#")[1]);
  expect(location.get("view")).toBe("connect"); expect(location.get("connection")).toStartWith("connection-");
  const replay = await fetch(new URL(`/api/provider-oauth/callback?code=abc&state=${state}`, app.server.url), { redirect: "manual" });
  expect(new URLSearchParams(replay.headers.get("Location")!.split("#")[1]).get("oauthError")).toContain("already used");
  const denied = await fetch(new URL(`/api/provider-oauth/callback?error=access_denied&state=nope`, app.server.url), { redirect: "manual" });
  expect(denied.headers.get("Location")).toContain("oauthError");
  const catalog = await (await call("/api/providers")).json() as any;
  expect(catalog.connections[0]).toMatchObject({ provider: "gitlab", authentication: "oauth", account: "builder", status: "active" });
  const page = await (await call(`/api/provider-connections/${location.get("connection")}/repositories`)).json() as any;
  expect(page.repositories[0].fullName).toBe("acme/checkout");
  for (const text of [JSON.stringify(catalog), JSON.stringify(page), callback.headers.get("Location")!]) {
    expect(text).not.toContain(access); expect(text).not.toContain(refresh); expect(text).not.toContain(clientSecret);
  }
  expect(calls.filter(c => c.method === "POST")).toHaveLength(1);
});

// Cases ported from sample-collaborative-ai-dlc lambda/shared/test/git-token.test.js and git-providers.test.js.
test("a refreshable token with no recorded expiry is refreshed (sample: legacy row)", async () => {
  const { vault, saved } = savedOAuth("gitlab", 0);
  vault.updateSecret(saved.id, { ...vault.secret(saved.id)!, expiresAt: undefined });
  const { calls, transport } = recorder(() => tokenReply());
  expect((await new ProviderCredentials(vault, transport).resolve(saved.id))?.token).toBe(access);
  expect(calls).toHaveLength(1);
});
test("a stale token forces a refresh even before its recorded expiry (sample: staleToken)", async () => {
  const { vault, saved } = savedOAuth("gitlab", Date.now() + 3600_000);
  const { calls, transport } = recorder(() => tokenReply());
  const credentials = new ProviderCredentials(vault, transport);
  expect((await credentials.resolve(saved.id))?.token).toBe("expired-access"); expect(calls).toHaveLength(0);
  expect((await credentials.resolve(saved.id, { staleToken: "expired-access" }))?.token).toBe(access); expect(calls).toHaveLength(1);
  // A late 401 for the replaced token reuses the rotated token instead of burning another refresh.
  expect((await credentials.resolve(saved.id, { staleToken: "expired-access" }))?.token).toBe(access); expect(calls).toHaveLength(1);
});
test("a lost refresh race uses the pair another writer already rotated (sample: cross-container race)", async () => {
  const { vault, saved } = savedOAuth("gitlab", Date.now() - 1);
  const { transport } = recorder(() => {
    vault.updateSecret(saved.id, { ...vault.secret(saved.id)!, token: "winner-access", refreshToken: "winner-refresh", expiresAt: Date.now() + 7200_000 });
    return { status: 400, body: { error: "invalid_grant" } };
  });
  expect((await new ProviderCredentials(vault, transport).resolve(saved.id))?.token).toBe("winner-access");
  expect(vault.get(saved.id).status).toBe("active");
});
test("Bitbucket refresh is form-encoded and granted scopes are read from the plural field (sample)", async () => {
  const { vault, saved } = savedOAuth("bitbucket", Date.now() - 1);
  const { calls, transport } = recorder(() => ({ status: 200, body: { access_token: "fresh", expires_in: 7200, scopes: "account repository" } }));
  await new ProviderCredentials(vault, transport).resolve(saved.id);
  expect(calls[0].headers["Content-Type"]).toBe("application/x-www-form-urlencoded");
  expect(vault.secret(saved.id)?.scope).toBe("account repository");
});
test("sign-in is refused when the provider grants fewer scopes than required (sample: missingScopes)", async () => {
  const vault = new ProviderVault(temp()); oauthApp(vault, "gitlab", "https://gitlab.com");
  const credentials = new ProviderCredentials(vault, recorder(() => tokenReply({ scope: "read_api" })).transport);
  const { connection } = connectionInput({ provider: "gitlab", namespace: "acme", authentication: "oauth" });
  const flow = credentials.take(new URL(credentials.start(connection, redirect).authorizeUrl).searchParams.get("state"));
  await expect(credentials.complete(flow, "code")).rejects.toThrow("read_repository");
});
test("API calls retry once with a replacement token after a 401 (sample: glFetch/bbFetch refresh on 401)", async () => {
  const data = temp(), vault = new ProviderVault(data), app = oauthApp(vault, "gitlab", "https://gitlab.com");
  const { connection } = connectionInput({ provider: "gitlab", namespace: "acme", authentication: "oauth" });
  const saved = vault.save(connection, { token: "revoked-early", refreshToken: refresh, expiresAt: Date.now() + 3600_000, appId: app.id, redirectUri: redirect });
  const seen: string[] = [];
  const adapters = new ProviderAdapters(async (_, headers) => {
    seen.push(headers.Authorization);
    if (headers.Authorization === "Bearer revoked-early") throw new AppError("provider_token_rejected", "Access was denied.", 403);
    return { headers: new Headers(), body: [{ id: 41, name: "checkout", path_with_namespace: "acme/checkout", default_branch: "main", visibility: "private" }] };
  });
  const providers = new ProviderConnections(data, adapters, recorder(() => tokenReply()).transport);
  const page = await providers.repositories(saved.id, null, { store: { all: () => [] } } as any);
  expect(page.repositories).toHaveLength(1); expect(seen).toEqual(["Bearer revoked-early", "Bearer " + access]);
});
test("GitHub App connections require Contents: Read on the installation (sample: permission shortfalls)", async () => {
  const providers = new ProviderConnections(temp(), new ProviderAdapters(async () => { throw new Error("unreachable"); }),
    recorder(() => ({ status: 200, body: { id: 77, account: { login: "acme" }, permissions: { metadata: "read" } } })).transport);
  providers.saveApp({ provider: "github", kind: "github-app", appId: "1234", slug: "aidlc-portfolio", privateKey: pem });
  await expect(providers.create({ provider: "github", namespace: "acme", authentication: "github-app" }, {} as any)).rejects.toThrow("Contents: Read");
});
test("GitHub App installations that belong to another account are rejected (sample: owner mismatch)", async () => {
  const providers = new ProviderConnections(temp(), new ProviderAdapters(async () => { throw new Error("unreachable"); }),
    recorder(() => ({ status: 200, body: { id: 77, account: { login: "other" }, permissions: { contents: "read" } } })).transport);
  providers.saveApp({ provider: "github", kind: "github-app", appId: "1234", slug: "aidlc-portfolio", privateKey: pem });
  await expect(providers.create({ provider: "github", namespace: "acme", authentication: "github-app" }, {} as any)).rejects.toThrow("another organization");
});
