// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ProviderAdapters, connectionInput, providerRequest, type ProviderRepositoryRef } from "../src/provider-adapters.ts";
import { ProviderVault, type ProviderId } from "../src/provider-vault.ts";
import { ProviderConnections } from "../src/provider-api.ts";
import { providerEvidenceUrl, providerGitAccess } from "../src/provider-git.ts";
import { git } from "../src/git-reader.ts";
import { RepositoryService } from "../src/repositories.ts";
import { startServer } from "../src/server.ts";
import { LOCAL_ADMIN } from "../src/store.ts";
import { AppError, atomicWrite, hash } from "../src/util.ts";
import { temp } from "./helpers.ts";

const token = "test-only-not-a-real-provider-token";
const ids: ProviderId[] = ["github", "gitlab", "bitbucket", "azure-devops"];
const azureId = "11111111-2222-3333-4444-555555555555";
const bodyFor = (provider: ProviderId, name = "checkout"): any => ({
  github: { name, owner: { login: "acme", type: "Organization" }, default_branch: "main", private: true },
  gitlab: { id: 41, name, path_with_namespace: `acme/platform/${name}`, default_branch: "main", visibility: "private" },
  bitbucket: { slug: name, name, full_name: `acme/${name}`, workspace: { slug: "acme" }, mainbranch: { name: "main" }, is_private: true, scm: "git" },
  "azure-devops": { id: azureId, name, project: { name: "Store Front", visibility: "private" }, defaultBranch: "refs/heads/main",
    remoteUrl: `https://acme@dev.azure.com/acme/Store%20Front/_git/${name}` }
}[provider]);
const inputFor = (provider: ProviderId) => ({ provider, namespace: "acme", token, email: "builder@example.invalid" });
const response = (body: any, headers: Record<string, string> = {}) => ({ body, headers: new Headers(headers) });
const listBody = (provider: ProviderId, rows: any[]) => provider === "bitbucket" ? { values: rows } : provider === "azure-devops" ? { value: rows } : rows;
const resources: Array<{ stop(): void }> = [];
afterEach(() => { for (const resource of resources.splice(0)) resource.stop(); });

test("provider input supports enterprise hosts and nested GitLab groups, without accepting credentials in host URLs", () => {
  expect(connectionInput({ ...inputFor("github"), host: "git.company.example/" }).connection.host).toBe("https://git.company.example");
  expect(connectionInput({ ...inputFor("gitlab"), namespace: "acme/platform" }).connection.namespace).toBe("acme/platform");
  for (const host of ["https://user:secret@host.example", "https://host.example/api/v4", "http://host.example", "https://host.example?token=x"]) {
    expect(() => connectionInput({ ...inputFor("gitlab"), host })).toThrow();
  }
  expect(() => connectionInput({ ...inputFor("github"), namespace: "acme/other" })).toThrow("organization name");
  expect(() => connectionInput({ ...inputFor("gitlab"), namespace: "acme/../other" })).toThrow();
  expect(() => connectionInput({ ...inputFor("bitbucket"), email: "" })).toThrow("Atlassian");
  expect(() => connectionInput({ ...inputFor("azure-devops"), host: "https://other.example" })).toThrow("Git URL");
  expect(() => connectionInput({ ...inputFor("gitlab"), authentication: "github-cli" })).toThrow();
  expect(() => connectionInput({ ...inputFor("github"), token: "header\ninjection" })).toThrow();
});

for (const provider of ids) {
  test(`${provider} lists scoped repositories and revalidates a selection with the provider`, async () => {
    const requests: Array<{ url: URL; headers: Record<string, string> }> = [];
    const { connection, secret } = connectionInput(inputFor(provider));
    let list = true;
    const adapter = new ProviderAdapters(async (url, headers) => {
      requests.push({ url: new URL(url), headers });
      return response(list ? listBody(provider, [bodyFor(provider)]) : bodyFor(provider));
    });
    const page = await adapter.repositories(connection, secret);
    expect(page.repositories).toHaveLength(1); expect(page.nextCursor).toBeNull();
    const row = page.repositories[0]; expect(row.private).toBe(true); expect(row.defaultBranch).toBe("main");
    expect(new URL(row.cloneUrl).username).toBe("");
    expect(row.cloneUrl).not.toContain(token);
    list = false;
    expect((await adapter.repository(connection, secret, row.key)).cloneUrl).toBe(row.cloneUrl);
    expect(requests).toHaveLength(2);
    if (provider === "github") {
      expect(requests[0].url.pathname).toBe("/orgs/acme/repos");
      expect(requests[1].url.pathname).toBe("/repos/acme/checkout");
      expect(requests[0].headers.Authorization).toBe("Bearer " + token);
    } else if (provider === "gitlab") {
      expect(requests[0].url.pathname).toBe("/api/v4/groups/acme/projects");
      expect(requests[0].url.searchParams.get("include_subgroups")).toBe("true");
      expect(requests[0].url.searchParams.get("with_shared")).toBe("false");
      expect(requests[1].url.pathname).toBe("/api/v4/projects/41");
      expect(requests[0].headers["PRIVATE-TOKEN"]).toBe(token);
    } else if (provider === "bitbucket") {
      expect(requests[0].url.pathname).toBe("/2.0/repositories/acme");
      expect(requests[1].url.pathname).toBe("/2.0/repositories/acme/checkout");
      expect(Buffer.from(requests[0].headers.Authorization.slice(6), "base64").toString()).toBe("builder@example.invalid:" + token);
    } else {
      expect(requests[0].url.pathname).toBe("/acme/_apis/git/repositories");
      expect(requests[1].url.pathname).toBe("/acme/_apis/git/repositories/" + azureId);
      expect(requests[0].url.searchParams.get("api-version")).toBe("7.1");
      expect(row.cloneUrl).toBe("https://dev.azure.com/acme/Store%20Front/_git/checkout");
    }
  });
}
test("GitHub Enterprise and CLI requests stay on the configured host", async () => {
  const { connection, secret } = connectionInput({ ...inputFor("github"), host: "https://github.company.example" });
  const calls: string[] = [];
  const adapter = new ProviderAdapters(async url => { calls.push(url); return response([bodyFor("github")]); },
    async (host, path) => { calls.push(host + "/" + path); return [bodyFor("github")]; });
  expect((await adapter.repositories(connection, secret)).repositories[0].webUrl).toBe("https://github.company.example/acme/checkout");
  expect(calls[0]).toStartWith("https://github.company.example/api/v3/orgs/acme/repos?");
  await adapter.repositories({ ...connection, authentication: "github-cli" }, null);
  expect(calls[1]).toStartWith("https://github.company.example/orgs/acme/repos?");
});
test("GitLab nested group URLs are encoded and repositories in adjacent groups cannot be selected", async () => {
  const { connection, secret } = connectionInput({ ...inputFor("gitlab"), namespace: "acme/platform" });
  let path = "", row = bodyFor("gitlab");
  const adapter = new ProviderAdapters(async url => { path = new URL(url).pathname; return response(path.includes("/groups/") ? [row] : row); });
  await adapter.repositories(connection, secret);
  expect(path).toBe("/api/v4/groups/acme%2Fplatform/projects");
  row = { ...row, path_with_namespace: "acme/platform-other/checkout" };
  await expect(adapter.repository(connection, secret, "41")).rejects.toThrow("selected organization");
});
test("organization selection rejects moved repositories, changed identities, and missing branches", async () => {
  const { connection, secret } = connectionInput(inputFor("github"));
  let row = bodyFor("github");
  const adapter = new ProviderAdapters(async () => response(row));
  row.owner.login = "other";
  await expect(adapter.repository(connection, secret, "checkout")).rejects.toThrow("selected organization");
  row = bodyFor("github", "renamed");
  await expect(adapter.repository(connection, secret, "checkout")).rejects.toThrow("identity changed");
  row = { ...bodyFor("github"), default_branch: null };
  await expect(adapter.repository(connection, secret, "checkout")).rejects.toThrow("no readable default branch");
  await expect(adapter.repository(connection, secret, "../secret")).rejects.toThrow("Invalid repository selection");
});
test("provider pagination includes GitLab headers, GitHub pages, and Azure repositories across projects", async () => {
  const gh = connectionInput(inputFor("github")), gl = connectionInput(inputFor("gitlab")), az = connectionInput(inputFor("azure-devops"));
  let mode: ProviderId = "github", requested = "";
  const adapter = new ProviderAdapters(async url => {
    requested = url;
    if (mode === "github") return response(Array.from({ length: 50 }, (_, n) => bodyFor(mode, "repo-" + n)));
    if (mode === "gitlab") return response([bodyFor(mode)], { "x-next-page": "" });
    return response({ value: Array.from({ length: 53 }, (_, n) => ({ ...bodyFor(mode), id: `11111111-2222-3333-4444-${String(n).padStart(12, "0")}`, name: "repo-" + String(n).padStart(2, "0") })) });
  });
  expect((await adapter.repositories(gh.connection, gh.secret)).nextCursor).toBe("2");
  await adapter.repositories(gh.connection, gh.secret, "2"); expect(new URL(requested).searchParams.get("page")).toBe("2");
  mode = "gitlab"; expect((await adapter.repositories(gl.connection, gl.secret)).nextCursor).toBeNull();
  mode = "azure-devops";
  const first = await adapter.repositories(az.connection, az.secret), second = await adapter.repositories(az.connection, az.secret, "2");
  expect(first.repositories).toHaveLength(50); expect(first.nextCursor).toBe("2");
  expect(second.repositories).toHaveLength(3); expect(second.nextCursor).toBeNull();
  expect(new Set([...first.repositories, ...second.repositories].map(r => r.key)).size).toBe(53);
});
test("Bitbucket pagination cannot send authorization to another host or workspace", async () => {
  const { connection, secret } = connectionInput(inputFor("bitbucket"));
  let next: string | null = "https://api.bitbucket.org/2.0/repositories/acme?page=2", requests = 0;
  const adapter = new ProviderAdapters(async () => { requests++; return response({ values: [bodyFor("bitbucket")], next }); });
  const first = await adapter.repositories(connection, secret);
  next = null; expect((await adapter.repositories(connection, secret, first.nextCursor)).nextCursor).toBeNull();
  for (const invalid of ["https://other.example/repos", "https://api.bitbucket.org/2.0/repositories/other?page=2", "not a URL"]) {
    const before = requests;
    await expect(adapter.repositories(connection, secret, Buffer.from(invalid).toString("base64url"))).rejects.toThrow("Reload");
    expect(requests).toBe(before);
    next = invalid;
    await expect(adapter.repositories(connection, secret)).rejects.toThrow("pagination link");
  }
});
test("Azure metadata rejects an unrelated organization and malformed remote URLs", async () => {
  const { connection, secret } = connectionInput(inputFor("azure-devops"));
  let remoteUrl = "https://dev.azure.com/other/project/_git/checkout";
  const adapter = new ProviderAdapters(async () => response({ ...bodyFor("azure-devops"), remoteUrl }));
  await expect(adapter.repository(connection, secret, azureId)).rejects.toThrow("outside this organization");
  remoteUrl = "not a URL"; await expect(adapter.repository(connection, secret, azureId)).rejects.toThrow("invalid repository URL");
});
test("saved credentials are encrypted, restricted, and rotated without breaking repository references", () => {
  const data = temp(), vault = new ProviderVault(data), { connection, secret } = connectionInput(inputFor("bitbucket"));
  const first = vault.save(connection, secret), path = join(data, "provider-connections", first.id + ".json");
  expect(vault.secret(first.id)).toEqual(secret);
  expect(readFileSync(path, "utf8")).not.toContain(token); expect(readFileSync(path, "utf8")).not.toContain(secret!.email!);
  expect(statSync(path).mode & 0o777).toBe(0o600); expect(statSync(join(data, "provider-secrets.key")).mode & 0o777).toBe(0o600);
  expect(JSON.stringify(vault.list())).not.toContain("sealed"); expect(JSON.stringify(vault.get(first.id))).not.toContain(token);
  const rotated = vault.save(connection, { ...secret!, token: "rotated-test-token" });
  expect(rotated.id).toBe(first.id); expect(vault.list()).toHaveLength(1); expect(vault.secret(first.id)?.token).toBe("rotated-test-token");
  const record = JSON.parse(readFileSync(path, "utf8")); record.namespace = "other"; writeFileSync(path, JSON.stringify(record));
  expect(() => vault.secret(first.id)).toThrow("could not be opened");
});
test("losing the vault key fails closed without silently generating a replacement key", () => {
  const data = temp(), vault = new ProviderVault(data), { connection, secret } = connectionInput(inputFor("github"));
  const saved = vault.save(connection, secret); renameSync(join(data, "provider-secrets.key"), join(data, "key-backup"));
  expect(() => vault.secret(saved.id)).toThrow("Restore the connection key");
  expect(() => vault.save(connection, secret)).toThrow("backup before reconnecting");
  renameSync(join(data, "key-backup"), join(data, "provider-secrets.key"));
  expect(vault.secret(saved.id)?.token).toBe(token);
});
for (const provider of ids) {
  test(`${provider} Git credentials use repository-scoped environment configuration, never token URLs or arguments`, async () => {
    const data = temp(), vault = new ProviderVault(data), { connection, secret } = connectionInput(inputFor(provider));
    const saved = vault.save(connection, secret), adapter = new ProviderAdapters(async () => response(bodyFor(provider)));
    const key = provider === "gitlab" ? "41" : provider === "azure-devops" ? azureId : "checkout";
    const repository = await adapter.repository(connection, secret, key);
    const ref: ProviderRepositoryRef = { connectionId: saved.id, provider, host: connection.host, namespace: connection.namespace,
      key, cloneUrl: repository.cloneUrl, webUrl: repository.webUrl };
    const access = await providerGitAccess(data, ref, repository.cloneUrl);
    expect(JSON.stringify(access.args)).not.toContain(token);
    const config = await git(["config", "--get-urlmatch", "http", repository.cloneUrl + "/info/refs"], { env: access.env });
    expect(config).toContain("extraheader Authorization: Basic");
    expect(config).toContain("followredirects false");
    const other = await git(["config", "--get-urlmatch", "http", connection.host + "/other/repository.git"], { env: access.env });
    expect(other).not.toContain("extraheader");
    const user = provider === "github" ? "x-access-token" : provider === "gitlab" ? "oauth2" : provider === "bitbucket" ? "x-bitbucket-api-token-auth" : "";
    expect(Buffer.from(access.env.GIT_CONFIG_VALUE_0.split(" ").at(-1)!, "base64").toString()).toBe(`${user}:${token}`);
    await expect(providerGitAccess(data, ref, connection.host + "/other.git")).rejects.toThrow("does not match");
  });
}
test("every provider links evidence to the exact committed audit file and line", () => {
  for (const provider of ids) {
    const ref = { provider, webUrl: "https://git.example/acme/repo" } as ProviderRepositoryRef;
    const url = new URL(providerEvidenceUrl(ref, "abc123", "audit/session one.md", 12));
    expect(provider === "azure-devops" ? url.searchParams.get("path") : decodeURIComponent(url.pathname)).toContain("audit/session one.md");
    expect(url.href).toContain("abc123");
    expect(provider === "azure-devops" ? url.searchParams.get("line") : url.hash).toContain("12");
  }
});
test("generic repository registration cannot supply a provider credential reference; trusted selection upgrades an existing repository", async () => {
  const data = temp(), service = new RepositoryService(data); resources.push(service);
  const { connection, secret } = connectionInput(inputFor("github"));
  const saved = new ProviderVault(data).save(connection, secret);
  const ref: ProviderRepositoryRef = { connectionId: saved.id, provider: "github", host: connection.host, namespace: "acme", key: "checkout",
    cloneUrl: "https://github.com/acme/checkout.git", webUrl: "https://github.com/acme/checkout" };
  const original = await service.register({ location: ref.cloneUrl, branch: "main", provider: ref }, LOCAL_ADMIN);
  expect(original.repository.provider).toBeUndefined();
  const attached = await service.register({ location: ref.cloneUrl, branch: "main" }, LOCAL_ADMIN, ref);
  expect(attached.repository.id).toBe(original.repository.id); expect(attached.repository.provider?.connectionId).toBe(saved.id);
  expect(service.store.all()).toHaveLength(1);
});
test("connecting repositories reads only selected metadata, deduplicates selection, and retains partial failures", async () => {
  const data = temp(), requests: string[] = [], registered: any[] = [];
  const adapter = new ProviderAdapters(async url => {
    requests.push(new URL(url).pathname);
    if (url.includes("/blocked")) throw new AppError("denied", "Repository is unavailable.");
    return response(bodyFor("github"));
  });
  const providers = new ProviderConnections(data, adapter), { connection, secret } = connectionInput(inputFor("github"));
  const saved = providers.vault.save(connection, secret);
  const service = { register: async (...args: any[]) => { registered.push(args); return { repository: { id: "repo-test" } }; }, sync: async () => ({}) } as any;
  const result = await providers.connect(saved.id, { repositories: ["checkout", "blocked", "checkout"] }, LOCAL_ADMIN, service);
  expect(requests).toEqual(["/repos/acme/checkout", "/repos/acme/blocked"]); expect(registered).toHaveLength(1);
  expect(registered[0][0].branch).toBe("main"); expect(registered[0][2].connectionId).toBe(saved.id);
  expect(result.results[0].repositoryId).toBe("repo-test"); expect(result.results[1].error).toBe("Repository is unavailable.");
  expect(JSON.stringify(result)).not.toContain(token);
});
test("unverified connection credentials are not saved", async () => {
  const providers = new ProviderConnections(temp(), new ProviderAdapters(async () => { throw new AppError("denied", "Access denied."); }));
  await expect(providers.create(inputFor("github"), {} as any)).rejects.toThrow("Access denied");
  expect(providers.vault.list()).toEqual([]);
});
test("provider HTTP endpoints enforce scope, persist multiple providers, protect credentials, and revalidate selection", async () => {
  const data = temp(), authFile = join(data, "users.json");
  atomicWrite(authFile, JSON.stringify({ users: [
    { id: "admin", name: "Admin", role: "admin", projects: ["*"], tokenSha256: hash("admin-fixture") },
    { id: "viewer", name: "Viewer", role: "viewer", projects: ["*"], tokenSha256: hash("viewer-fixture") },
    { id: "scoped", name: "Scoped admin", role: "admin", projects: ["checkout"], tokenSha256: hash("scoped-fixture") }
  ] }));
  const adapters = new ProviderAdapters(async url => {
    const u = new URL(url), provider = u.hostname === "api.github.com" ? "github" : u.hostname === "gitlab.com" ? "gitlab" :
      u.hostname === "api.bitbucket.org" ? "bitbucket" : "azure-devops";
    const list = u.pathname.endsWith("/repos") || u.pathname.endsWith("/projects") || u.pathname.endsWith("/repositories/acme") || u.pathname.endsWith("/repositories");
    return response(list ? listBody(provider, [bodyFor(provider)]) : bodyFor(provider));
  });
  const app = startServer({ data, port: 0, background: false, authFile, providerAdapters: adapters }); resources.push(app);
  // Adapter/API integration is exercised; actual provider-network Git fetches are
  // excluded from this fixture. Local Git audit transport is tested separately.
  app.repositories.sync = async id => app.repositories.store.get(id);
  const call = (path: string, who = "admin", body?: any) => fetch(new URL(path, app.server.url), {
    method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${who}-fixture`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined
  });
  expect((await call("/api/providers", "viewer")).status).toBe(403);
  expect((await call("/api/provider-connections", "scoped")).status).toBe(403);
  expect((await call("/api/provider-connections", "viewer", inputFor("github"))).status).toBe(403);
  for (const provider of ids) {
    const created = await call("/api/provider-connections", "admin", inputFor(provider));
    expect(created.status).toBe(201);
    const page = await created.json() as any, id = page.connection.id;
    expect(JSON.stringify(page)).not.toContain(token); expect(JSON.stringify(page)).not.toContain("builder@example.invalid");
    const connected = await call(`/api/provider-connections/${id}/connect`, "admin", { repositories: [page.repositories[0].key] });
    expect(connected.status).toBe(202); expect((await connected.json() as any).results[0].repositoryId).toStartWith("repo-");
    const refreshed = await (await call(`/api/provider-connections/${id}/repositories`)).json() as any;
    expect(refreshed.repositories[0].connected).toBe(true);
    expect((await call(`/api/provider-connections/${id}/repositories`, "scoped")).status).toBe(403);
  }
  const catalog = await (await call("/api/providers")).json() as any;
  expect(catalog.providers).toHaveLength(4); expect(catalog.connections).toHaveLength(4);
  const repositories = await (await call("/api/repositories")).json() as any;
  expect(repositories.repositories).toHaveLength(4);
  expect(new Set(repositories.repositories.map((r: any) => r.provider.provider)).size).toBe(4);
  expect(JSON.stringify(repositories)).not.toContain(token);
}, 15_000);
test("provider connection creation requires the dashboard CSRF token for browser sessions", async () => {
  const app = startServer({ data: temp(), port: 0, background: false, providerAdapters: new ProviderAdapters(async () => response([])) }); resources.push(app);
  const result = await fetch(new URL("/api/provider-connections", app.server.url), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(inputFor("github")) });
  expect(result.status).toBe(403); expect((await result.json() as any).error).toBe("csrf");
  expect(app.providers.vault.list()).toEqual([]);
});
test("provider transport refuses redirects and sanitizes upstream failures", async () => {
  const requests: string[] = [];
  const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
    const path = new URL(req.url).pathname; requests.push(path);
    if (path === "/redirect") return new Response(null, { status: 302, headers: { Location: "/secret" } });
    if (path === "/denied") return new Response(token, { status: 403 });
    if (path === "/limited") return new Response("slow down", { status: 429 });
    return new Response("not json");
  } }); resources.push({ stop: () => upstream.stop(true) });
  for (const [path, code] of [["/redirect", "provider_unavailable"], ["/denied", "provider_access_denied"], ["/limited", "provider_rate_limit"], ["/bad-json", "provider_response"]]) {
    try { await providerRequest(new URL(path, upstream.url).href, { Authorization: "Bearer " + token }); throw new Error("Must reject"); }
    catch (e) { expect(e).toBeInstanceOf(AppError); expect((e as AppError).code).toBe(code); expect((e as Error).message).not.toContain(token); }
  }
  expect(requests).not.toContain("/secret");
});
