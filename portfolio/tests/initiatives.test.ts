// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { RepositoryStore, type Repository } from "../src/repositories.ts";
import { LOCAL_ADMIN, type Principal } from "../src/store.ts";
import { startServer } from "../src/server.ts";
import { atomicWrite, hash, now } from "../src/util.ts";
import { fixture, temp, type FixtureEvent } from "./helpers.ts";
import type { CommittedAudit } from "../src/committed-audits.ts";

const stores: RepositoryStore[] = [], apps: ReturnType<typeof startServer>[] = [];
afterEach(() => {
  for (const app of apps.splice(0)) app.stop();
  for (const store of stores.splice(0)) { try { store.close(); } catch {} }
});
const open: FixtureEvent[] = [{ type: "WORKFLOW_STARTED", second: 0 },
  { type: "STAGE_STARTED", second: 1, fields: { Stage: "code-generation" } }];
const completed: FixtureEvent[] = [...open, { type: "WORKFLOW_COMPLETED", second: 10 }];
function setup() {
  const data = temp(), store = new RepositoryStore(data); stores.push(store);
  const add = (id: string, events = open, slug = "shared-name") => {
    const repository: Repository = { id: "repo-" + id, name: id, projectId: id, location: "/unused/" + id,
      branch: "main", kind: "local", enabled: true, intervalSeconds: 60, historyLimit: 100, demo: false, createdAt: now() };
    store.add(repository);
    const source = publish(repository.id, events, slug);
    return { repository, source };
  };
  const publish = (id: string, events: FixtureEvent[], slug = "shared-name") => {
    const directory = `aidlc/spaces/default/intents/${slug}`, snapshot = fixture(events, slug, id);
    const source: CommittedAudit = { id: hash(id + "\0" + directory), directory, workspace: "default", slug,
      head: hash(JSON.stringify(events)).slice(0, 40), digest: hash(JSON.stringify(snapshot)), retained: false,
      publication: { sha: hash(JSON.stringify(events)).slice(0, 40), at: now(), subject: "Publish audit" },
      files: [{ id: snapshot.files[0].id, path: directory + "/audit/session.md", oid: "c".repeat(40), bytes: snapshot.files[0].bytes }], snapshot };
    store.publish(id, { version: "committed-audit/3", sources: [source], issues: [], head: source.head, readAt: now() }, { head: source.head });
    return source;
  };
  const alpha = add("alpha"), beta = add("beta", completed);
  return { data, store, alpha, beta, add, publish,
    input: { name: "Customer onboarding", description: "One customer journey across services.", intentIds: [alpha.source.id, beta.source.id] } };
}
const reviewer: Principal = { name: "Leader", role: "reviewer", projects: ["alpha", "beta"] };

test("initiatives group stable intents across repositories without conflating matching names or changing their audits", () => {
  const f = setup(), before = f.store.all();
  const group = f.store.groups.create({ ...f.input, intentIds: [...f.input.intentIds, f.alpha.source.id] }, reviewer);
  expect(group.id).toStartWith("initiative-"); expect(group.version).toBe(1);
  expect(group.summary.intents).toBe(2); expect(group.summary.repositories).toBe(2);
  expect(group.summary.completed).toBe(1); expect(group.status).toBe("in_progress");
  expect(group.intents.map(i => i.title)).toEqual(["shared-name", "shared-name"]);
  expect(new Set(group.intents.map(i => i.intentId)).size).toBe(2);
  expect("phase" in group).toBe(false); expect("percentComplete" in group).toBe(false);
  expect(f.store.all()).toEqual(before);
  const overview = f.store.overview(reviewer);
  expect(overview.summary.intents).toBe(2);
  expect(overview.initiativeGroups).toHaveLength(1);
  expect(f.store.intent(f.alpha.source.id, reviewer).initiatives).toEqual([{ id: group.id, name: group.name }]);
});

test("an intent may belong to several initiatives while portfolio counts remain unique", () => {
  const f = setup(), one = f.store.groups.create(f.input, reviewer);
  const two = f.store.groups.create({ name: "Shared platform", intentIds: [f.alpha.source.id] }, reviewer);
  expect(f.store.groups.list(reviewer).initiatives).toHaveLength(2);
  expect(f.store.overview(reviewer).summary.intents).toBe(2);
  expect(f.store.intent(f.alpha.source.id, reviewer).initiatives).toHaveLength(2);
  expect(f.store.overview(reviewer, { initiative: one.id }).summary.intents).toBe(2);
  expect(f.store.overview(reviewer, { initiative: two.id }).summary.intents).toBe(1);
  expect(f.store.overview(reviewer, { initiative: two.id, repository: f.beta.repository.id }).summary.intents).toBe(0);
});

test("workspace initiative lists preserve the full group and all-initiatives view", () => {
  const f = setup(), shared = f.store.groups.create(f.input, reviewer);
  const betaOnly = f.store.groups.create({ name: "Beta outcome", intentIds: [f.beta.source.id] }, reviewer);
  const alpha = shared.workspaces.find(w => w.repositoryId === f.alpha.repository.id)!;
  const beta = shared.workspaces.find(w => w.repositoryId === f.beta.repository.id)!;
  expect(alpha.intentIds).toEqual([f.alpha.source.id]);
  expect(beta.intentIds).toEqual([f.beta.source.id]);
  const scoped = f.store.groups.list(reviewer, { workspace: alpha.id }).initiatives;
  expect(scoped.map(group => group.id)).toEqual([shared.id]);
  expect(scoped[0].summary.intents).toBe(2);
  expect(scoped[0].summary.completed).toBe(1);
  expect(scoped[0].workspaces).toHaveLength(2);
  expect(scoped[0].intentIds).toEqual(expect.arrayContaining(f.input.intentIds));
  expect(f.store.groups.list(reviewer).initiatives.map(group => group.id)).toEqual(expect.arrayContaining([shared.id, betaOnly.id]));
  const restricted: Principal = { name: "Alpha viewer", role: "viewer", projects: ["alpha"] };
  expect(f.store.groups.list(restricted, { workspace: alpha.id }).initiatives).toHaveLength(0);
});

test("membership survives restart and follows new workflow runs; older run evidence remains addressable", () => {
  const f = setup(), group = f.store.groups.create(f.input, LOCAL_ADMIN);
  const first = f.store.intent(f.alpha.source.id, LOCAL_ADMIN);
  f.publish(f.alpha.repository.id, [...completed, { type: "WORKFLOW_STARTED", second: 20 },
    { type: "SESSION_STARTED", second: 21, fields: { Session: "new-work" } }]);
  const second = f.store.intent(f.alpha.source.id, LOCAL_ADMIN);
  expect(second.intentId).toBe(first.intentId); expect(second.workflowId).not.toBe(first.workflowId);
  expect(second.history).toHaveLength(1);
  expect(f.store.intent(f.alpha.source.id, LOCAL_ADMIN, first.workflowId).status).toBe("completed");
  const reopened = new RepositoryStore(f.data); stores.push(reopened);
  const same = reopened.groups.detail(group.id, LOCAL_ADMIN);
  expect(same.version).toBe(1); expect(same.summary.intents).toBe(2); expect(same.summary.sessionsRecorded).toBe(1);
  expect(same.intents.find(i => i.intentId === first.intentId)?.checkpoint?.workflowId).toBe(second.workflowId);
  expect(same.summary.completed).toBe(1); expect(same.status).not.toBe("completed");
});

test("missing audits stay in initiatives with an unavailable checkpoint and cannot turn a partially observed group into completed", () => {
  const f = setup(), group = f.store.groups.create(f.input, LOCAL_ADMIN);
  f.store.publish(f.alpha.repository.id, { version: "committed-audit/3", sources: [], issues: [], head: "d".repeat(40), readAt: now() }, {});
  const missing = f.store.groups.detail(group.id, LOCAL_ADMIN);
  expect(missing.summary.intents).toBe(2); expect(missing.summary.missing).toBe(1);
  expect(missing.summary.needsVerification).toBe(1); expect(missing.status).toBe("attention");
  expect(missing.intents.find(i => i.intentId === f.alpha.source.id)?.checkpoint).toBeNull();
  const overview = f.store.overview(LOCAL_ADMIN, { initiative: group.id });
  expect(overview.summary.intents).toBe(1); expect(overview.selectedInitiative?.summary.intents).toBe(2);
  const updated = f.store.groups.update(group.id, { ...f.input, version: 1, description: "Keep the missing member." }, LOCAL_ADMIN);
  expect(updated.summary.missing).toBe(1);
  const removed = f.store.groups.update(group.id, { ...f.input, version: 2, intentIds: [f.beta.source.id] }, LOCAL_ADMIN);
  expect(removed.status).toBe("completed"); expect(removed.summary.intents).toBe(1);
});

test("group completion requires every member's explicit completion and valid synchronization", () => {
  const f = setup(), group = f.store.groups.create(f.input, LOCAL_ADMIN);
  f.publish(f.alpha.repository.id, completed);
  expect(f.store.groups.detail(group.id, LOCAL_ADMIN).status).toBe("completed");
  f.store.status(f.alpha.repository.id, { state: "error", error: "Fetch failed." });
  expect(f.store.groups.detail(group.id, LOCAL_ADMIN).status).toBe("attention");
  f.store.status(f.alpha.repository.id, { state: "ready", error: null });
  f.store.updateSettings(f.alpha.repository.id, { enabled: false });
  expect(f.store.groups.detail(group.id, LOCAL_ADMIN).status).toBe("attention");
  expect(f.store.groups.detail(group.id, LOCAL_ADMIN).summary.completed).toBe(2);
});

test("shared initiatives require access to every member repository, including counts, selection filters, and reverse links", () => {
  const f = setup(), group = f.store.groups.create(f.input, LOCAL_ADMIN);
  const scoped: Principal = { name: "Limited leader", role: "reviewer", projects: ["alpha"] };
  expect(f.store.groups.list(scoped).initiatives).toHaveLength(0);
  expect(() => f.store.groups.detail(group.id, scoped)).toThrow("not found");
  expect(() => f.store.overview(scoped, { initiative: group.id })).toThrow("not found");
  expect(f.store.overview(scoped).initiativeGroups).toHaveLength(0);
  expect(f.store.intent(f.alpha.source.id, scoped).initiatives).toHaveLength(0);
  expect(() => f.store.groups.update(group.id, { ...f.input, version: 1 }, scoped)).toThrow("not found");
  expect(() => f.store.groups.remove(group.id, 1, scoped)).toThrow("not found");
  expect(() => f.store.groups.create(f.input, scoped)).toThrow("unavailable");
  const allowed = f.store.groups.create({ name: "Alpha only", intentIds: [f.alpha.source.id] }, scoped);
  expect(f.store.groups.list(scoped).initiatives.map(g => g.id)).toEqual([allowed.id]);
});

test("viewers may read shared initiatives but cannot create, edit, or remove them", () => {
  const f = setup(), group = f.store.groups.create(f.input, reviewer);
  const viewer: Principal = { ...reviewer, role: "viewer" };
  expect(f.store.groups.detail(group.id, viewer).canManage).toBe(false);
  expect(() => f.store.groups.create(f.input, viewer)).toThrow("Admin or reviewer");
  expect(() => f.store.groups.update(group.id, { ...f.input, version: 1 }, viewer)).toThrow("Admin or reviewer");
  expect(() => f.store.groups.remove(group.id, 1, viewer)).toThrow("Admin or reviewer");
});

test("edits and removal use optimistic versions; invalid memberships and empty names fail atomically", () => {
  const f = setup(), group = f.store.groups.create(f.input, LOCAL_ADMIN);
  for (const name of ["", "  ", "\u0000", "a".repeat(121)]) expect(() => f.store.groups.create({ ...f.input, name }, LOCAL_ADMIN)).toThrow();
  expect(() => f.store.groups.create({ ...f.input, intentIds: [] }, LOCAL_ADMIN)).toThrow("Select between");
  expect(() => f.store.groups.update(group.id, { ...f.input, version: 1, name: "Wrong change", intentIds: ["e".repeat(64)] }, LOCAL_ADMIN)).toThrow("unavailable");
  expect(f.store.groups.detail(group.id, LOCAL_ADMIN).name).toBe(group.name);
  expect(f.store.groups.detail(group.id, LOCAL_ADMIN).version).toBe(1);
  const other = new RepositoryStore(f.data); stores.push(other);
  const saved = other.groups.update(group.id, { ...f.input, version: 1, name: "Updated initiative" }, reviewer);
  expect(saved.version).toBe(2);
  expect(() => f.store.groups.update(group.id, { ...f.input, version: 1 }, LOCAL_ADMIN)).toThrow("changed");
  expect(() => f.store.groups.remove(group.id, 1, LOCAL_ADMIN)).toThrow("changed");
  expect(f.store.groups.detail(group.id, LOCAL_ADMIN).name).toBe("Updated initiative");
});

test("removing a grouping preserves its intents, other initiative memberships, and committed evidence", () => {
  const f = setup(), group = f.store.groups.create(f.input, LOCAL_ADMIN);
  const other = f.store.groups.create({ name: "Another outcome", intentIds: [f.alpha.source.id] }, LOCAL_ADMIN);
  const before = f.store.intent(f.alpha.source.id, LOCAL_ADMIN).evidence;
  f.store.groups.remove(group.id, group.version, LOCAL_ADMIN);
  expect(f.store.groups.list(LOCAL_ADMIN).initiatives.map(g => g.id)).toEqual([other.id]);
  expect(f.store.overview(LOCAL_ADMIN).summary.intents).toBe(2);
  expect(f.store.intent(f.alpha.source.id, LOCAL_ADMIN).evidence).toEqual(before);
  expect(f.store.db.query("SELECT COUNT(*) AS n FROM leadership_initiative_members WHERE initiative_id=?").get(group.id)).toEqual({ n: 0 });
});

test("initiative HTTP endpoints enforce authentication, editor roles, version conflicts, source scope, and CSRF", async () => {
  const f = setup(), authFile = join(f.data, "users.json");
  atomicWrite(authFile, JSON.stringify({ users: [
    { id: "leader", ...reviewer, tokenSha256: hash("leader-token") },
    { id: "reader", name: "Reader", role: "viewer", projects: ["alpha", "beta"], tokenSha256: hash("reader-token") },
    { id: "partial", name: "Partial", role: "reviewer", projects: ["alpha"], tokenSha256: hash("partial-token") }
  ] }));
  const app = startServer({ data: f.data, port: 0, background: false, authFile }); apps.push(app);
  const call = (path: string, token = "leader-token", method = "GET", body?: unknown) => fetch(new URL(path, app.server.url), {
    method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  expect((await fetch(new URL("/api/leadership/initiatives", app.server.url))).status).toBe(401);
  const created = await call("/api/leadership/initiatives", "leader-token", "POST", f.input);
  expect(created.status).toBe(201);
  const group = await created.json() as any, path = "/api/leadership/initiatives/" + group.id;
  const alphaWorkspace = group.workspaces.find((workspace: any) => workspace.repositoryId === f.alpha.repository.id);
  const scoped = await (await call("/api/leadership/initiatives?workspace=" + alphaWorkspace.id)).json() as any;
  expect(scoped.initiatives).toHaveLength(1);
  expect(scoped.initiatives[0].summary.intents).toBe(2);
  expect(scoped.initiatives[0].workspaces).toHaveLength(2);
  expect((await (await call("/api/leadership/initiatives?workspace=missing")).json() as any).initiatives).toHaveLength(0);
  expect((await call(path, "reader-token")).status).toBe(200);
  expect((await call(path, "partial-token")).status).toBe(404);
  expect((await (await call("/api/leadership/initiatives", "partial-token")).json() as any).initiatives).toHaveLength(0);
  expect((await call(path, "reader-token", "PATCH", { ...f.input, version: 1 })).status).toBe(403);
  expect((await call(path, "leader-token", "PATCH", { ...f.input, version: 0 })).status).toBe(409);
  expect((await call(path, "leader-token", "PATCH", { ...f.input, version: 1, name: "Updated via API" })).status).toBe(200);
  expect((await call("/api/leadership?initiative=" + group.id, "partial-token")).status).toBe(404);
  expect((await call("/api/leadership/export.csv?initiative=" + group.id, "partial-token")).status).toBe(404);
  const csv = await (await call("/api/leadership/export.csv?initiative=" + group.id)).text();
  expect(csv).toContain("intent_id"); expect(csv).toContain("Updated via API");
  expect(await (await call("/api/leadership/export.csv", "partial-token")).text()).not.toContain("Updated via API");
  const intent = await (await call("/api/leadership/intents/" + f.alpha.source.id)).json() as any;
  expect(intent.intentId).toBe(f.alpha.source.id);
  expect((await call("/api/leadership/initiatives/" + intent.workflowId)).status).toBe(200);
  const session = await (await fetch(new URL("/api/session", app.server.url))).json() as any;
  const login = await fetch(new URL("/api/session", app.server.url), { method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrf }, body: JSON.stringify({ token: "leader-token" }) });
  const cookie = login.headers.get("Set-Cookie")!.split(";")[0];
  const remove = (csrf?: string) => fetch(new URL(path, app.server.url), { method: "DELETE",
    headers: { Cookie: cookie, "Content-Type": "application/json", ...(csrf ? { "X-CSRF-Token": csrf } : {}) }, body: JSON.stringify({ version: 2 }) });
  expect((await remove()).status).toBe(403);
  expect((await remove(session.csrf)).status).toBe(200);
  expect((await call(path)).status).toBe(404);
  expect(f.store.overview(LOCAL_ADMIN).summary.intents).toBe(2);
});
