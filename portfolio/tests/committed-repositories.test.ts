// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { RepositoryService } from "../src/repositories.ts";
import { normalizeLocation } from "../src/git-reader.ts";
import { auditLocation } from "../src/committed-audits.ts";
import { LOCAL_ADMIN } from "../src/store.ts";
import { gitFixture } from "./git-helpers.ts";
import { auditText, type FixtureEvent } from "./helpers.ts";

const services: RepositoryService[] = [];
afterEach(() => { for (const service of services.splice(0)) service.stop(); });
const path = "aidlc/spaces/default/intents/260929-checkout/audit/session.md";
const opened: FixtureEvent[] = [
  { type: "WORKFLOW_STARTED", second: 0, fields: { Scope: "service-build" } },
  { type: "PHASE_STARTED", second: 1, fields: { Phase: "construction", "Stage count": "7" } },
  { type: "SESSION_STARTED", second: 2, fields: { Session: "first" } },
  { type: "STAGE_STARTED", second: 3, fields: { Stage: "code-generation", Session: "first" } },
  { type: "STAGE_AWAITING_APPROVAL", second: 5, fields: { Stage: "code-generation" } },
  { type: "SESSION_ENDED", second: 6, fields: { Session: "first" } }
];
async function setup(options: { historyLimit?: number; objectFormat?: string } = {}) {
  const fixture = await gitFixture(options.objectFormat);
  const first = await fixture.commit("Publish audit checkpoint", { [path]: auditText(opened) }, "2026-09-30T12:00:00Z");
  const service = new RepositoryService(fixture.data); services.push(service);
  const record = await service.register({ location: fixture.repository, projectId: "payments", historyLimit: options.historyLimit }, LOCAL_ADMIN);
  return { ...fixture, first, service, id: record.repository.id };
}
test("committed audits drive progress; dirty files, messages, and code-only commits do not", async () => {
  const f = await setup({ historyLimit: 1 });
  const first = await f.service.sync(f.id);
  expect(first.status.state).toBe("ready"); expect(first.audit?.sources).toHaveLength(1);
  const a = f.service.store.overview(LOCAL_ADMIN).initiatives[0];
  expect(a.status).toBe("awaiting_approval"); expect(a.phase).toBe("construction");
  expect(a.sessionsEnded).toBe(1); expect(a.completedAt).toBeNull();
  writeFileSync(join(f.repository, path), auditText([...opened, { type: "WORKFLOW_COMPLETED", second: 10 }]));
  expect((await f.service.sync(f.id)).audit?.sources[0].snapshot.events).toHaveLength(opened.length);
  writeFileSync(join(f.repository, path), auditText(opened));
  const code = await f.commit("WORKFLOW_COMPLETED: ship checkout", { "src/checkout.ts": "export const complete = true;\n" }, "2026-10-05T12:00:00Z");
  await f.service.sync(f.id);
  const b = f.service.store.overview(LOCAL_ADMIN).initiatives[0];
  expect(b.id).toBe(a.id); expect(b.status).toBe("awaiting_approval");
  expect(b.publication).toEqual(a.publication); expect(b.publication.sha).toBe(f.first);
  expect(b.head).toBe(code); expect(b.eventCount).toBe(opened.length); expect(b.stale).toBe(a.stale);
  const receipt = f.service.store.publication();
  await f.service.sync(f.id); expect(f.service.store.publication()).toEqual(receipt);
  f.service.stop(); services.splice(services.indexOf(f.service), 1);
  const restarted = new RepositoryService(f.data); services.push(restarted);
  expect((await restarted.sync(f.id)).status.state).toBe("ready");
  expect(restarted.store.overview(LOCAL_ADMIN).initiatives[0].publication).toEqual(a.publication);
}, 30_000);
test("native shards, nested workspaces, and legacy audits produce distinct initiatives", async () => {
  const f = await setup();
  const shard = "aidlc/spaces/default/intents/260929-checkout/audit/second.md";
  const nested = "services/widgets/aidlc/spaces/team/intents/260929-widgets/audit/build.md";
  await f.commit("Publish several audits", {
    [shard]: auditText([{ type: "SESSION_STARTED", second: 20, fields: { Session: "second" } },
      { type: "GATE_APPROVED", second: 21, fields: { Stage: "code-generation" } },
      { type: "STAGE_COMPLETED", second: 22, fields: { Stage: "code-generation" } },
      { type: "WORKFLOW_COMPLETED", second: 23 }]),
    [nested]: auditText([{ type: "WORKFLOW_STARTED", second: 1 }, { type: "STAGE_STARTED", second: 2, fields: { Stage: "intent-capture" } }]),
    "aidlc-docs/audit.md": auditText([{ type: "WORKFLOW_STARTED", second: 1 }]),
    "aidlc/spaces/default/intents/260929-checkout/aidlc-state.md": "current stage: stale-design; status: not done",
    "docs/security/audit.md": auditText([{ type: "WORKFLOW_COMPLETED", second: 1 }])
  }, "2026-10-01T12:00:00Z");
  const result = await f.service.sync(f.id), overview = f.service.store.overview(LOCAL_ADMIN);
  expect(result.audit?.sources).toHaveLength(3);
  expect(overview.summary.initiatives).toBe(3); expect(overview.summary.completed).toBe(1);
  const checkout = overview.initiatives.find(i => i.title === "Checkout")!;
  expect(checkout.eventCount).toBe(10); expect(checkout.sessionsRecorded).toBe(2);
  expect(checkout.completedAt).not.toBeNull();
  expect(overview.initiatives.find(i => i.title === "Widgets")?.phase).toBe("ideation");
  expect(auditLocation("docs/security/audit.md")).toBeNull();
}, 30_000);
test("the tracked branch excludes feature work until its merge publishes the audit", async () => {
  const f = await setup(); await f.service.sync(f.id);
  await f.run(["checkout", "--quiet", "-b", "feature"]);
  const featurePath = "aidlc/spaces/default/intents/260930-search/audit/session.md";
  const feature = await f.commit("Publish feature audit", { [featurePath]: auditText(opened) }, "2026-10-01T12:00:00Z");
  await f.run(["checkout", "--quiet", "main"]);
  await f.service.sync(f.id); expect(f.service.store.overview(LOCAL_ADMIN).summary.initiatives).toBe(1);
  await f.run(["merge", "--no-ff", "--no-edit", "--no-gpg-sign", "feature"], { GIT_AUTHOR_DATE: "2026-10-03T12:00:00Z", GIT_COMMITTER_DATE: "2026-10-03T12:00:00Z" });
  const head = (await f.run(["rev-parse", "HEAD"])).trim();
  await f.service.sync(f.id);
  const item = f.service.store.overview(LOCAL_ADMIN).initiatives.find(i => i.title === "Search")!;
  expect(item.publication.sha).toBe(head); expect(item.publication.sha).not.toBe(feature);
  expect(item.publication.at).toBe("2026-10-03T12:00:00.000Z");
  expect(f.service.store.overview(LOCAL_ADMIN).summary.initiatives).toBe(2);
}, 30_000);
test("deleted audits leave the portfolio; rewrites follow the current tree while snapshots remain cached", async () => {
  const f = await setup(); await f.service.sync(f.id);
  const item = f.service.store.overview(LOCAL_ADMIN).initiatives[0];
  await f.run(["rm", "--", path]); await f.commit("Remove old audit", { "README.md": "No current audit\n" });
  await f.service.sync(f.id);
  expect(f.service.store.overview(LOCAL_ADMIN).summary.initiatives).toBe(0);
  expect(() => f.service.store.initiative(item.id, LOCAL_ADMIN)).toThrow("not found");
  expect((f.service.store.db.query("SELECT count(*) AS n FROM repository_audit_snapshots").get() as any).n).toBe(1);
  await f.run(["update-ref", "refs/heads/main", f.first]);
  expect((await f.service.sync(f.id)).status.historyRewritten).toBe(true);
  expect(f.service.store.overview(LOCAL_ADMIN).initiatives[0].id).toBe(item.id);
}, 30_000);
test("an unreadable intent retains its previous checkpoint while other intents update", async () => {
  const f = await setup(); await f.service.sync(f.id);
  const prior = f.service.store.overview(LOCAL_ADMIN).initiatives[0];
  await f.commit("Broken audit and a new valid intent", { [path]: "# Not an AIDLC audit\n",
    "aidlc/spaces/default/intents/260930-new-work/audit/session.md": auditText(opened) });
  const result = await f.service.sync(f.id), view = f.service.store.overview(LOCAL_ADMIN);
  expect(result.status.state).toBe("ready"); expect(result.audit?.issues).toHaveLength(1); expect(view.initiatives).toHaveLength(2);
  const retained = view.initiatives.find(i => i.id === prior.id)!;
  expect(retained.status).toBe("unknown"); expect(retained.retained).toBe(true);
  expect(retained.publication).toEqual(prior.publication); expect(retained.head).toBe(prior.head); expect(view.gaps[0].kind).toBe("format");
}, 30_000);
test("removing one audit shard publishes a new checkpoint even when the surviving shard is unchanged", async () => {
  const f = await setup(), extra = path.replace("session.md", "artifacts.md");
  await f.commit("Add an audit shard", { [extra]: auditText([
    { type: "ARTIFACT_CREATED", second: 20, fields: { File: "construction/notes.md" } }
  ]) }, "2026-10-01T12:00:00Z");
  await f.service.sync(f.id);
  await f.run(["rm", "--", extra]);
  const removed = await f.commit("Remove obsolete audit shard", {}, "2026-10-02T12:00:00Z");
  await f.service.sync(f.id);
  const i = f.service.store.overview(LOCAL_ADMIN).initiatives[0];
  expect(i.publication.sha).toBe(removed);
  expect(i.publication.at).toBe("2026-10-02T12:00:00.000Z");
  expect(i.eventCount).toBe(opened.length);
}, 30_000);
test("a partial write cannot turn an incomplete audit into a completed initiative", async () => {
  const f = await setup();
  await f.commit("Partial completion", { [path]: auditText(opened) + "\n## Completion\n**Timestamp**: 2026-10-01T00:00:00Z\n**Event**: WORKFLOW_COMPLETED\n" });
  await f.service.sync(f.id);
  const view = f.service.store.overview(LOCAL_ADMIN);
  expect(view.summary.completed).toBe(0); expect(view.initiatives[0].status).toBe("unknown"); expect(view.initiatives[0].eventCount).toBe(opened.length);
}, 30_000);
test("a failed fetch retains the accepted audit view and reports unavailable synchronization", async () => {
  const f = await setup(); const good = await f.service.sync(f.id), receipt = f.service.store.publication();
  renameSync(f.repository, f.repository + "-moved");
  const failed = await f.service.sync(f.id);
  expect(failed.status.state).toBe("error"); expect(failed.status.head).toBe(good.status.head);
  expect(f.service.store.publication()).toEqual(receipt);
  const view = f.service.store.overview(LOCAL_ADMIN);
  expect(view.initiatives[0].sourceUnavailable).toBe(true); expect(view.gaps[0].kind).toBe("sync");
}, 30_000);
test("SHA-256 and literal paths work; symlinks and invalid UTF-8 are reported", async () => {
  const f = await setup({ objectFormat: "sha256" });
  const literal = "aidlc/spaces/team/intents/260929-literal[a]/audit/session with\ttab.md";
  const linked = "aidlc/spaces/team/intents/260929-linked/audit/host.md";
  mkdirSync(dirname(join(f.repository, linked)), { recursive: true }); symlinkSync("/etc/hosts", join(f.repository, linked));
  await f.commit("Publish literal and unsupported audits", { [literal]: auditText(opened), "aidlc-docs/audit.md": new Uint8Array([0xff, 0xfe, 0x80]) });
  const result = await f.service.sync(f.id);
  expect(result.status.state).toBe("ready"); expect(result.status.head).toHaveLength(64); expect(result.audit?.sources).toHaveLength(2);
  expect(result.audit?.sources.some(s => s.files.some(f => f.path === literal))).toBe(true);
  expect(result.audit?.issues.map(i => i.code).sort()).toEqual(["audit_encoding", "audit_symlink"]);
}, 30_000);
test("project membership protects portfolio, sessions, and committed audit evidence", async () => {
  const f = await setup(); await f.service.sync(f.id);
  const item = f.service.store.overview(LOCAL_ADMIN).initiatives[0];
  const denied = { name: "Other project", role: "viewer" as const, projects: ["other"] };
  expect(f.service.store.list(denied).repositories).toHaveLength(0);
  expect(f.service.store.overview(denied).summary.initiatives).toBe(0); expect(f.service.store.overview(denied).gaps).toHaveLength(0);
  expect(f.service.store.sessions(denied).total).toBe(0); expect(() => f.service.store.initiative(item.id, denied)).toThrow("not found");
  const viewer = { ...denied, projects: ["payments"] }, evidence = f.service.store.initiative(item.id, viewer).evidence[0];
  expect(evidence.path).toBe(path); expect(evidence.commit).toBe(f.first); expect(evidence.ref.line).toBeGreaterThan(0);
  expect(f.service.store.list(viewer).repositories[0]).not.toHaveProperty("location");
}, 30_000);
test("concurrent sync requests publish one consistent audit view", async () => {
  const f = await setup(), [a, b] = await Promise.all([f.service.sync(f.id), f.service.sync(f.id)]);
  expect(a.status.state).toBe("ready"); expect(b.audit?.head).toBe(a.audit?.head); expect(f.service.store.publication().id).toBe(1);
}, 30_000);
test("repository addresses reject embedded credentials and arbitrary transport helpers", () => {
  expect(() => normalizeLocation("https://token@github.com/org/repo.git")).toThrow("without passwords");
  expect(() => normalizeLocation("ext::danger")).toThrow("Supported sources");
  expect(() => normalizeLocation("https://github.com/org/repo?token=secret")).toThrow("without passwords");
});
