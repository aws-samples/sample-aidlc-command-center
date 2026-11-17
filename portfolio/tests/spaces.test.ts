// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RepositoryService } from "../src/repositories.ts";
import { LOCAL_ADMIN, type Principal } from "../src/store.ts";
import { repositoryRequest } from "../src/repository-api.ts";
import { gitFixture } from "./git-helpers.ts";
import { auditText } from "./helpers.ts";
import { hash } from "../src/util.ts";

const services: RepositoryService[] = [];
afterEach(() => { for (const service of services.splice(0)) service.stop(); });
const root = "aidlc/spaces/default", dir = "260929-checkout";
const audit = `${root}/intents/${dir}/audit/session.md`, registry = `${root}/intents/intents.json`;
const uuid = "0199542c-b680-7000-8000-000000000001";
const otherUuid = "0199542c-b680-7000-8000-000000000002";
const events = auditText([
  { type: "WORKFLOW_STARTED", second: 0, fields: { Scope: "service-build" } },
  { type: "SESSION_STARTED", second: 1, fields: { Session: "session-one" } },
  { type: "STAGE_STARTED", second: 2, fields: { Stage: "code-generation" } }
]);
const row = (extra = {}) => ({ uuid, slug: "checkout", dirName: dir, status: "in-flight", repos: ["checkout-api", "checkout-web"], ...extra });
async function setup(files: Record<string, string> = { [audit]: events, [registry]: JSON.stringify([row()]) }) {
  const f = await gitFixture(), service = new RepositoryService(f.data);
  services.push(service);
  const first = await f.commit("Commit workflow records", files, "2026-09-30T12:00:00Z");
  const r = await service.register({ location: f.repository, name: "Workspace records", projectId: "allowed" }, LOCAL_ADMIN);
  await service.sync(r.repository.id);
  return { ...f, service, id: r.repository.id, first };
}
function restart(f: Awaited<ReturnType<typeof setup>>) {
  f.service.stop(); services.splice(services.indexOf(f.service), 1);
  f.service = new RepositoryService(f.data); services.push(f.service);
}
async function get(f: Awaited<ReturnType<typeof setup>>, path: string, principal = LOCAL_ADMIN) {
  const url = new URL("http://localhost" + path);
  return repositoryRequest(new Request(url), url, principal, f.service);
}

test("a committed baseline discovers an empty default space without inventing intents", async () => {
  const f = await setup({ [`${root}/memory/org.md`]: "# Framework baseline\n" });
  const data = f.service.store.spaces(LOCAL_ADMIN), s = data.spaces[0];
  expect(data.spaces).toHaveLength(1); expect(s.name).toBe("default"); expect(s.workspace.directory).toBe(".");
  expect(s.summary.intents).toBe(0); expect(s.summary.reportingIntents).toBe(0); expect(s.registry.state).toBe("missing");
  expect(f.service.store.overview(LOCAL_ADMIN).summary.intents).toBe(0);
  expect(f.service.store.list(LOCAL_ADMIN).repositories[0].spaceCount).toBe(1);
});
test("local files, runtime state and committed navigation cursors never limit or invent spaces", async () => {
  const f = await setup({
    "README.md": "Repository\n", "aidlc/active-space": "secret",
    "aidlc/spaces/secret/intents/active-intent": "current",
    "aidlc/spaces/secret/intents/current/runtime-graph.json": "{}",
    "aidlc/spaces/secret/intents/current/.aidlc-session": "local"
  });
  expect(f.service.store.spaces(LOCAL_ADMIN).spaces).toHaveLength(0);
  const pending = "aidlc/spaces/payments-team/memory/project.md";
  mkdirSync(dirname(join(f.repository, pending)), { recursive: true }); writeFileSync(join(f.repository, pending), "# Project practices\n");
  await f.service.sync(f.id);
  expect(f.service.store.spaces(LOCAL_ADMIN).spaces).toHaveLength(0);
  await f.commit("Commit a new space", { [pending]: "# Project practices\n", [`${root}/memory/org.md`]: "# Baseline\n" });
  await f.service.sync(f.id);
  expect(f.service.store.spaces(LOCAL_ADMIN).spaces.map(s => s.name).sort()).toEqual(["default", "payments-team"]);
});
test("spaces committed on another branch appear only when merged onto the tracked branch", async () => {
  const f = await setup({ "README.md": "Repository\n" });
  await f.run(["checkout", "--quiet", "-b", "new-space"]);
  await f.commit("Create space", { [`${root}/memory/org.md`]: "# Baseline\n" });
  await f.run(["checkout", "--quiet", "main"]); await f.service.sync(f.id);
  expect(f.service.store.spaces(LOCAL_ADMIN).spaces).toHaveLength(0);
  await f.run(["merge", "--no-ff", "--no-edit", "--no-gpg-sign", "new-space"]);
  await f.service.sync(f.id);
  expect(f.service.store.spaces(LOCAL_ADMIN).spaces).toHaveLength(1);
});
test("nested workspaces with identical space names and UUIDs remain separate", async () => {
  const f = await setup({
    [audit]: events, [registry]: JSON.stringify([row()]),
    ["services/a/" + audit]: events, ["services/a/" + registry]: JSON.stringify([row()])
  });
  const spaces = f.service.store.spaces(LOCAL_ADMIN).spaces;
  expect(spaces).toHaveLength(2); expect(new Set(spaces.map(s => s.id)).size).toBe(2);
  expect(new Set(spaces.map(s => s.workspace.id)).size).toBe(2);
  const intents = f.service.store.intents(LOCAL_ADMIN);
  expect(intents).toHaveLength(2); expect(new Set(intents.map(i => i.intentId)).size).toBe(2);
  for (const s of spaces) {
    const scoped = f.service.store.overview(LOCAL_ADMIN, { space: s.id });
    expect(scoped.summary.intents).toBe(1); expect(scoped.intents[0].spaceId).toBe(s.id);
  }
});
test("registry scope can name several repositories without duplicating progress or overriding the audit", async () => {
  const f = await setup({ [audit]: events, [registry]: JSON.stringify([row({ status: "complete" })]) });
  const data = f.service.store.overview(LOCAL_ADMIN), i = data.intents[0];
  expect(data.summary.intents).toBe(1); expect(data.summary.completed).toBe(0);
  expect(i.status).toBe("in_progress"); expect(i.registryStatus).toBe("complete");
  expect(i.repositoriesInScope).toEqual(["checkout-api", "checkout-web"]); expect(i.nativeIntentId).toBe(uuid);
  expect(i.repositoryId).toBe(f.id); expect(f.service.store.all()).toHaveLength(1);
  const registryCommit = await f.commit("Update scope only", { [registry]: JSON.stringify([row({ repos: ["checkout-api", "billing", "checkout-web"] })]) });
  await f.service.sync(f.id);
  const updated = f.service.store.intents(LOCAL_ADMIN)[0];
  expect(updated.intentId).toBe(i.intentId); expect(updated.publication).toEqual(i.publication);
  expect(updated.head).toBe(registryCommit); expect(updated.repositoriesInScope).toHaveLength(3);
  expect(updated.eventCount).toBe(i.eventCount);
});
test("adopting the native registry preserves existing IDs, memberships and runs", async () => {
  const f = await setup({ [audit]: auditText([{ type: "WORKFLOW_STARTED", second: 0 }]) });
  const before = f.service.store.intents(LOCAL_ADMIN)[0];
  const group = f.service.store.groups.create({ name: "Launch", intentIds: [before.intentId] }, LOCAL_ADMIN);
  // Simulate the persisted shape from reader v3, without separated space context.
  const record = f.service.store.get(f.id).audit!;
  record.version = "committed-audit/3"; delete record.spaces;
  for (const source of record.sources) { delete source.space; delete source.nativeIntentId; delete source.registry; }
  f.service.store.db.query("UPDATE repository_audit_views SET payload=? WHERE repository_id=?").run(JSON.stringify(record), f.id);
  await f.commit("Add native registry", { [registry]: JSON.stringify([row()]) });
  await f.service.sync(f.id);
  const after = f.service.store.intents(LOCAL_ADMIN)[0];
  expect(after.intentId).toBe(before.intentId); expect(after.workflowId).toBe(before.workflowId);
  expect(after.nativeIntentId).toBe(uuid);
  expect(f.service.store.groups.detail(group.id, LOCAL_ADMIN).intents[0].checkpoint?.intentId).toBe(before.intentId);
});
test("native directory renames retain initiative membership and evidence identity", async () => {
  const f = await setup(), before = f.service.store.intents(LOCAL_ADMIN)[0];
  const group = f.service.store.groups.create({ name: "Launch", intentIds: [before.intentId] }, LOCAL_ADMIN);
  const next = "261006-checkout-renamed";
  await f.run(["mv", `${root}/intents/${dir}`, `${root}/intents/${next}`]);
  await f.commit("Rename native intent", { [registry]: JSON.stringify([row({ dirName: next })]) });
  await f.service.sync(f.id); restart(f);
  const after = f.service.store.intents(LOCAL_ADMIN)[0];
  expect(after.intentId).toBe(before.intentId); expect(after.workflowId).toBe(before.workflowId);
  expect(after.directory).toEndWith(next);
  expect(f.service.store.groups.detail(group.id, LOCAL_ADMIN).summary.missing).toBe(0);
  expect(f.service.store.intent(before.intentId, LOCAL_ADMIN).evidence[0].path).toContain(next);
});
test("persisted native bindings survive removal, restart and restoration under a different directory", async () => {
  const f = await setup({ [audit]: events });
  const before = f.service.store.intents(LOCAL_ADMIN)[0];
  await f.commit("Adopt UUID", { [registry]: JSON.stringify([row()]) }); await f.service.sync(f.id);
  const group = f.service.store.groups.create({ name: "Launch", intentIds: [before.intentId] }, LOCAL_ADMIN);
  await f.run(["rm", "-r", "--", root]); await f.commit("Remove workflow records", { "README.md": "Workspace\n" });
  await f.service.sync(f.id); restart(f);
  expect(f.service.store.groups.detail(group.id, LOCAL_ADMIN).summary.missing).toBe(1);
  await f.commit("Restore intent elsewhere", {
    [audit.replace(dir, "restored-checkout")]: events, [registry]: JSON.stringify([row({ dirName: "restored-checkout" })])
  });
  await f.service.sync(f.id);
  expect(f.service.store.intents(LOCAL_ADMIN)[0].intentId).toBe(before.intentId);
  expect(f.service.store.groups.detail(group.id, LOCAL_ADMIN).summary.missing).toBe(0);
});
test("reusing a directory with a different native UUID cannot inherit an initiative membership", async () => {
  const f = await setup(), before = f.service.store.intents(LOCAL_ADMIN)[0];
  const group = f.service.store.groups.create({ name: "Launch", intentIds: [before.intentId] }, LOCAL_ADMIN);
  await f.commit("Replace record identity", { [registry]: JSON.stringify([row({ uuid: otherUuid })]) }); await f.service.sync(f.id);
  expect(f.service.store.intents(LOCAL_ADMIN)[0].intentId).not.toBe(before.intentId);
  expect(f.service.store.groups.detail(group.id, LOCAL_ADMIN).summary.missing).toBe(1);
});
test("registry-only intents are visible and groupable without claiming a completed audit", async () => {
  const f = await setup({ [registry]: JSON.stringify([row({ status: "complete" })]) });
  const space = f.service.store.spaces(LOCAL_ADMIN).spaces[0];
  expect(space.summary.registeredIntents).toBe(1); expect(space.summary.awaitingAudit).toBe(1);
  expect(f.service.store.overview(LOCAL_ADMIN).summary.completed).toBe(0);
  const item = f.service.store.catalogue(LOCAL_ADMIN).intents[0];
  expect(item.statusLabel).toBe("Awaiting committed audit");
  const group = f.service.store.groups.create({ name: "Upcoming", intentIds: [item.intentId] }, LOCAL_ADMIN);
  expect(group.summary.missing).toBe(1); expect(group.summary.completed).toBe(0);
  expect(group.intents[0].availabilityLabel).toContain("awaiting committed audit");
  await f.commit("Publish first audit", { [audit]: events }); await f.service.sync(f.id);
  expect(f.service.store.groups.detail(group.id, LOCAL_ADMIN).summary.missing).toBe(0);
  expect(f.service.store.intents(LOCAL_ADMIN)[0].intentId).toBe(item.intentId);
});
test("malformed and duplicate registry claims never merge unrelated audit streams", async () => {
  const other = audit.replace("/default/", "/payments/");
  const f = await setup({
    [audit]: events, [registry]: JSON.stringify([row()]),
    [other]: events, [registry.replace("/default/", "/payments/")]: JSON.stringify([row()])
  });
  const record = f.service.store.get(f.id);
  expect(record.status.state).toBe("ready"); expect(record.audit?.spaceIssues).toHaveLength(2);
  const intents = f.service.store.intents(LOCAL_ADMIN);
  expect(intents).toHaveLength(2); expect(new Set(intents.map(i => i.intentId)).size).toBe(2);
  expect(intents.every(i => i.nativeIntentId === null && i.repositoriesInScope.length === 0)).toBe(true);
  await f.commit("Malformed registry", { [registry]: "{broken" }); await f.service.sync(f.id);
  expect(f.service.store.get(f.id).audit?.spaceIssues?.some(i => i.message.includes("valid UTF-8 JSON"))).toBe(true);
  expect(f.service.store.intents(LOCAL_ADMIN)).toHaveLength(2);
});
test("symlink registries and unsafe directory names are rejected without following paths", async () => {
  const f = await setup({ [audit]: events });
  symlinkSync("/etc/hosts", join(f.repository, registry));
  await f.commit("Unsupported registry", {}); await f.service.sync(f.id);
  expect(f.service.store.get(f.id).audit?.spaceIssues?.[0].message).toContain("Symbolic links");
  expect(f.service.store.intents(LOCAL_ADMIN)[0].nativeIntentId).toBeNull();
  await f.run(["rm", "--", registry]);
  await f.commit("Unsafe entry", { [registry]: JSON.stringify([row({ dirName: "../other" })]) }); await f.service.sync(f.id);
  expect(f.service.store.get(f.id).audit?.spaceIssues?.[0].code).toBe("space_registry");
  expect(f.service.store.intents(LOCAL_ADMIN)[0].repositoriesInScope).toEqual([]);
});
test("legacy UUID-suffix directories join exactly; date-prefixed names require dirName", async () => {
  const f = await setup({ [audit.replace(dir, "checkout-00000001")]: events,
    [registry]: JSON.stringify([row({ dirName: undefined })]) });
  expect(f.service.store.intents(LOCAL_ADMIN)[0].nativeIntentId).toBe(uuid);
  await f.run(["mv", `${root}/intents/checkout-00000001`, `${root}/intents/${dir}`]);
  await f.commit("Date directory without registry update", {}); await f.service.sync(f.id);
  expect(f.service.store.spaces(LOCAL_ADMIN).spaces[0].summary.awaitingAudit).toBe(1);
  expect(f.service.store.intents(LOCAL_ADMIN)[0].nativeIntentId).toBeNull();
});
test("legacy audit layouts keep reporting without an invented default space", async () => {
  const f = await setup({ "aidlc-docs/audit.md": events });
  expect(f.service.store.spaces(LOCAL_ADMIN).spaces).toHaveLength(0);
  expect(f.service.store.intents(LOCAL_ADMIN)).toHaveLength(1);
  expect(f.service.store.intents(LOCAL_ADMIN)[0].space).toBeNull();
});
test("space scope intersects initiatives and exports; names and metadata honor repository access", async () => {
  const f = await setup({
    [audit]: events, [registry]: JSON.stringify([row()]),
    [audit.replace("/default/", "/payments/")]: events,
    [registry.replace("/default/", "/payments/")]: JSON.stringify([row({ uuid: otherUuid })])
  });
  const rows = f.service.store.intents(LOCAL_ADMIN);
  const group = f.service.store.groups.create({ name: "Launch", intentIds: rows.map(i => i.intentId) }, LOCAL_ADMIN);
  const selected = rows[0].spaceId!;
  expect(f.service.store.overview(LOCAL_ADMIN, { initiative: group.id, space: selected }).summary.intents).toBe(1);
  expect(f.service.store.sessions(LOCAL_ADMIN, { space: selected }).total).toBe(1);
  const exported = await get(f, `/api/leadership/export.csv?initiative=${group.id}&space=${selected}`);
  const csv = await exported!.text(); expect(csv).toContain("space_id"); expect(csv).toContain(selected);
  expect(csv).not.toContain(rows[1].spaceId!);
  const denied: Principal = { role: "viewer", name: "Other team", projects: ["other"] };
  expect(f.service.store.spaces(denied).spaces).toHaveLength(0);
  expect(f.service.store.catalogue(denied).intents).toHaveLength(0);
  await expect(get(f, `/api/leadership/spaces/${selected}`, denied)).rejects.toThrow("Space not found");
  await expect(get(f, `/api/leadership?space=${selected}`, denied)).rejects.toThrow("Space not found");
  await expect(get(f, `/api/leadership/export.csv?space=${selected}`, denied)).rejects.toThrow();
  expect(f.service.store.groups.list(denied).initiatives).toHaveLength(0);
});

test("workspace inventory combines native spaces and legacy audits at the project root without duplicating intents", async () => {
  const f = await setup({
    [audit]: events, [registry]: JSON.stringify([row()]),
    [audit.replace("/default/", "/payments/")]: events,
    [registry.replace("/default/", "/payments/")]: JSON.stringify([row({ uuid: otherUuid })]),
    "aidlc-docs/audit.md": events,
    ["services/nested/" + audit]: events,
    ["services/nested/" + registry]: JSON.stringify([row()]),
    "aidlc/spaces/planning/intents/intents.json": JSON.stringify([row({ uuid: "0199542c-b680-7000-8000-000000000003", slug: "next-intent", dirName: "261001-next-intent" })])
  });
  const data = f.service.store.workspaces(LOCAL_ADMIN);
  expect(data.workspaces).toHaveLength(2);
  const root = data.workspaces.find(w => w.directory === ".")!;
  expect(root.name).toBe("Workspace records");
  expect(root.summary).toMatchObject({ spaces: 3, intents: 4, reportingIntents: 3, awaitingAudit: 1, sessions: 3 });
  const detail = f.service.store.workspace(root.id, LOCAL_ADMIN);
  expect(new Set(detail.intents.map(i => i.intentId)).size).toBe(4);
  expect(detail.intents.filter(i => !i.space)).toHaveLength(1);
  expect(data.workspaces.find(w => w.directory === "services/nested")?.summary.intents).toBe(1);
  expect(f.service.store.list(LOCAL_ADMIN).repositories[0].workspaceCount).toBe(2);
  expect(f.service.store.overview(LOCAL_ADMIN).summary.workspaces).toBe(2);
});

test("workspace scope intersects initiative and native-space filters and is applied to sessions and exports", async () => {
  const f = await setup({
    [audit]: events, [registry]: JSON.stringify([row()]),
    [audit.replace("/default/", "/payments/")]: events,
    [registry.replace("/default/", "/payments/")]: JSON.stringify([row({ uuid: otherUuid })]),
    ["other-project/" + audit]: events, ["other-project/" + registry]: JSON.stringify([row()])
  });
  const rows = f.service.store.intents(LOCAL_ADMIN);
  const rootRows = rows.filter(i => i.workspaceContext.directory === ".");
  const other = rows.find(i => i.workspaceContext.directory === "other-project")!;
  const workspace = rootRows[0].workspaceId;
  const group = f.service.store.groups.create({ name: "Launch", intentIds: [rootRows[0].intentId, other.intentId] }, LOCAL_ADMIN);
  expect(group.summary.workspaces).toBe(2);
  const scoped = f.service.store.overview(LOCAL_ADMIN, { workspace });
  expect(scoped.summary.intents).toBe(2);
  expect(scoped.summary.workspaces).toBe(1);
  expect(scoped.scope.workspaceIds).toEqual([workspace]);
  expect(scoped.selectedWorkspace?.id).toBe(workspace);
  expect(f.service.store.overview(LOCAL_ADMIN, { workspace, initiative: group.id }).intents.map(i => i.intentId)).toEqual([rootRows[0].intentId]);
  expect(f.service.store.overview(LOCAL_ADMIN, { workspace, space: other.spaceId! }).summary.intents).toBe(0);
  expect(f.service.store.sessions(LOCAL_ADMIN, { workspace }).total).toBe(2);
  const response = await get(f, `/api/leadership/export.csv?workspace=${workspace}`);
  const csv = await response!.text();
  expect(csv).toContain("workspace_id");
  expect(csv).toContain(rootRows[0].intentId);
  expect(csv).toContain(rootRows[1].intentId);
  expect(csv).not.toContain(other.intentId);
  expect((await (await get(f, `/api/leadership/workspaces/${workspace}`))!.json()).intents).toHaveLength(2);
});

test("workspace identity remains repository-qualified and workspace APIs never expose unauthorized roots", async () => {
  const f = await setup();
  const other = await gitFixture();
  await other.commit("A different workspace with the same label", { [audit]: events, [registry]: JSON.stringify([row()]) });
  const repo = await f.service.register({ location: other.repository, name: "Workspace records", projectId: "other" }, LOCAL_ADMIN);
  await f.service.sync(repo.repository.id);
  const all = f.service.store.workspaces(LOCAL_ADMIN).workspaces;
  expect(all).toHaveLength(2);
  expect(new Set(all.map(w => w.id)).size).toBe(2);
  const viewer: Principal = { role: "viewer", name: "One team", projects: ["allowed"] };
  const hidden = all.find(w => w.repositoryId === repo.repository.id)!;
  expect(f.service.store.workspaces(viewer).workspaces).toHaveLength(1);
  expect(f.service.store.catalogue(viewer).workspaces).toHaveLength(1);
  await expect(get(f, `/api/leadership/workspaces/${hidden.id}`, viewer)).rejects.toThrow("Workspace not found");
  await expect(get(f, `/api/leadership?workspace=${hidden.id}`, viewer)).rejects.toThrow("Workspace not found");
  await expect(get(f, `/api/leadership/sessions?workspace=${hidden.id}`, viewer)).rejects.toThrow("Workspace not found");
  await expect(get(f, `/api/leadership/export.csv?workspace=${hidden.id}`, viewer)).rejects.toThrow("Workspace not found");
});

test("committed navigation cursors alone do not create a workspace", async () => {
  const f = await setup({ "aidlc/active-space": "default", "aidlc/spaces/default/intents/active-intent": "current" });
  expect(f.service.store.workspaces(LOCAL_ADMIN).workspaces).toHaveLength(0);
  expect(f.service.store.overview(LOCAL_ADMIN).summary.workspaces).toBe(0);
});
