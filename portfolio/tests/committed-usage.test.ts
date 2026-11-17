// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { RepositoryService } from "../src/repositories.ts";
import { repositoryRequest } from "../src/repository-api.ts";
import { LOCAL_ADMIN, type Principal } from "../src/store.ts";
import { auditText, type FixtureEvent } from "./helpers.ts";
import { gitFixture } from "./git-helpers.ts";

const services: RepositoryService[] = [];
afterEach(() => { for (const service of services.splice(0)) service.stop(); });
const path = "aidlc/spaces/default/intents/261005-checkout/audit/session.md";
const events: FixtureEvent[] = [
  { type: "WORKFLOW_STARTED", second: 0 },
  { type: "STAGE_STARTED", second: 1, fields: { Stage: "code-generation" } },
  { type: "STAGE_COMPLETED", second: 2, fields: { Stage: "code-generation",
    "Tokens In": "12345", "Tokens Out": "1000", "Cache Read": "20000", "Cache Write": "0",
    "Tokens By Model": "model=12.3k/1k/20k/0", "Tokens By Agent": "main=12.3k/1k/20k/0" } }
];
async function setup() {
  const f = await gitFixture();
  const commit = await f.commit("Publish recorded usage", { [path]: auditText(events) });
  const service = new RepositoryService(f.data); services.push(service);
  const record = await service.register({ location: f.repository, projectId: "payments" }, LOCAL_ADMIN);
  await service.sync(record.repository.id);
  const get = (path: string, principal: Principal = LOCAL_ADMIN) => {
    const url = new URL(path, "http://localhost");
    return repositoryRequest(new Request(url), url, principal, service);
  };
  return { ...f, commitSha: commit, service, id: record.repository.id, get };
}
test("tokens are read from committed audit objects and update only when published", async () => {
  const f = await setup();
  const before = f.service.store.intents(LOCAL_ADMIN)[0];
  expect(before.usage.counts.input).toBe(12345);
  expect(before.usage.phases[0].key).toBe("construction");
  const changed = auditText([...events, { type: "WORKFLOW_COMPLETED", second: 3, fields: {
    "Tokens In": "22000", "Tokens Out": "1800", "Cache Read": "35000", "Cache Write": "900"
  } }]);
  writeFileSync(join(f.repository, path), changed);
  await f.service.sync(f.id);
  expect(f.service.store.intents(LOCAL_ADMIN)[0].usage.counts.input).toBe(12345);
  await f.commit("Publish completed workflow", { [path]: changed });
  await f.service.sync(f.id);
  const after = f.service.store.intents(LOCAL_ADMIN)[0];
  expect(after.usage.counts.input).toBe(22000); expect(after.usage.basis).toBe("workflow_rollup");
  expect(after.intentId).toBe(before.intentId);
  expect(f.service.store.overview(LOCAL_ADMIN).summary.tokenUsage.counts.input).toBe(22000);
}, 30_000);

test("token receipts, file previews, downloads and CSV stay tied to the authorized intent", async () => {
  const f = await setup(), intent = f.service.store.intents(LOCAL_ADMIN)[0];
  const detail = f.service.store.intent(intent.intentId, LOCAL_ADMIN);
  const receipt = detail.evidence.find(event => intent.usage.evidence.includes(event.id))!;
  expect(receipt.fields["Cache Write"]).toBe("0");
  expect(receipt.commit).toBe(f.commitSha); expect(receipt.path).toBe(path);
  const file = detail.deliveryDetail.files.find(file => file.path === path)!;
  const query = `/api/leadership/intents/${intent.intentId}/files/${file.id}?checkpoint=${f.commitSha}`;
  const preview = await f.get(query);
  expect(preview!.status).toBe(200);
  expect(JSON.stringify(await preview!.json())).toContain("**Tokens In**: 12345");
  const download = await f.get(query + "&download=true");
  expect(download!.headers.get("Content-Disposition")).toContain("attachment");
  expect(await download!.text()).toContain("**Cache Write**: 0");
  const exported = await f.get("/api/leadership/export.csv");
  const csv = await exported!.text();
  expect(csv).toContain("tokens_input"); expect(csv).toContain("12345");
  const denied: Principal = { role: "viewer", name: "Other", projects: ["other"] };
  expect(f.service.store.overview(denied).summary.tokenUsage.counts.input).toBeNull();
  await expect(f.get(query, denied)).rejects.toThrow("File not found");
  await expect(f.get(`/api/leadership/intents/${intent.intentId}`, denied)).rejects.toThrow("Intent not found");
}, 30_000);

test("audit-only repositories have empty memory learnings without repurposing token receipts", async () => {
  const f = await setup();
  const learnings = await (await f.get("/api/leadership/learnings"))!.json() as any;
  expect(learnings.entries).toEqual([]);
  expect(learnings.summary.rules).toBe(0);
  expect(await f.get("/api/leadership/learning-sources/" + "a".repeat(64))).toBeNull();
  const names = f.service.store.db.query("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>;
  expect(names.some(row => row.name.startsWith("repository_learning"))).toBe(false);
  expect(f.service.store.intents(LOCAL_ADMIN)[0].usage.counts.input).toBe(12345);
});

test("overview and CSV time windows use committed receipt increases within the viewer's scope", async () => {
  const f = await setup();
  await f.commit("Publish final counters", { [path]: auditText([...events, {
    type: "WORKFLOW_COMPLETED", second: 3, at: "2026-09-30T12:00:00.000Z",
    fields: { "Tokens In": "22000", "Tokens Out": "1800", "Cache Read": "35000", "Cache Write": "900" }
  }]) });
  await f.service.sync(f.id);
  const query = "?tokenPeriod=custom&tokenFrom=2026-09-30&tokenTo=2026-09-30";
  const overview = await (await f.get("/api/leadership" + query))!.json() as any;
  expect(overview.summary.tokenUsage.counts.input).toBe(9655);
  expect(overview.intents[0].usage.counts.input).toBe(22000);
  expect(overview.intents[0].usage.window.counts.input).toBe(9655);
  expect(overview.scope.spaceIds).toContain(overview.intents[0].spaceId);
  expect(overview.tokenWindow.to).toBe("2026-10-01T00:00:00.000Z");
  const exported = await (await f.get("/api/leadership/export.csv" + query))!.text();
  expect(exported).toContain('"9655","800","15000","900","recorded_change"');
  expect(exported).toContain("tokens_from_inclusive_utc");
  const denied: Principal = { role: "viewer", name: "Other", projects: ["other"] };
  const hidden = await (await f.get("/api/leadership" + query, denied))!.json() as any;
  expect(hidden.summary.tokenUsage.counts.input).toBeNull();
  expect(hidden.intents).toEqual([]);
  await expect(f.get("/api/leadership?tokenPeriod=custom&tokenFrom=invalid&tokenTo=2026-09-30")).rejects.toThrow("valid start and end dates");
}, 30_000);
