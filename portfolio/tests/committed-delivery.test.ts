// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../src/server.ts";
import { LOCAL_ADMIN } from "../src/store.ts";
import { atomicWrite, hash } from "../src/util.ts";
import { gitFixture } from "./git-helpers.ts";
import { auditText, type FixtureEvent } from "./helpers.ts";

const apps: ReturnType<typeof startServer>[] = [];
afterEach(() => { for (const app of apps.splice(0)) app.stop(); });
const directory = "aidlc/spaces/default/intents/261007-checkout";
const audit = directory + "/audit/session.md";
const unitPath = directory + "/inception/units-generation/unit-of-work-dependency.md";
const questionPath = directory + "/inception/application-design/application-design-questions.md";
const reviewPath = directory + "/.aidlc-engine/reviews/application-design/1.json";
const unitPlan = "```yaml\nunits:\n  - name: api\n    kind: service\n    depends_on: []\n  - name: web\n    kind: ui\n    depends_on: [api]\n```\n";
const question = "# Design\n\n## Q1. Which retry policy?\nOwner: Product owner\nA) Automatic retries.\nB) Customer confirmation.\n[Answer]:\n";
const reviewFields = { Stage: "application-design", Reviewer: "Design reviewer", Iteration: "1",
  "Request Id": "design-01", "Artifact Fingerprint": "sha256:" + "a".repeat(64) };
const reviewRecord = JSON.stringify({ version: 1, stage: "application-design", unit: null, workflow: null, attempt: 1, iteration: 1,
  reviewer: "Design reviewer", verdict: "NOT-READY", request_id: "design-01", artifact_fingerprint: reviewFields["Artifact Fingerprint"],
  findings: [{ id: "R1", severity: "major", location: "Escalation", finding: "A handoff owner is missing.",
    required_action: "Name the team that handles escalation.", status: "Open" }], body: "Needs an escalation owner." }, null, 2) + "\n";
const events: FixtureEvent[] = [
  { type: "WORKFLOW_STARTED", second: 0 },
  { type: "STAGE_STARTED", second: 1, fields: { Stage: "application-design" } },
  { type: "DECISION_RECORDED", second: 2, fields: { Stage: "application-design", Decision: "Q1. Which retry policy?", "Question Id": "Q1", "Questions File": "inception/application-design/application-design-questions.md" } },
  { type: "REVIEW_REQUESTED", second: 3, fields: reviewFields },
  { type: "REVIEW_COMPLETED", second: 4, fields: { ...reviewFields, Verdict: "NOT-READY",
    "Review Record": ".aidlc-engine/reviews/application-design/1.json", "Review Record Digest": "sha256:" + hash(reviewRecord) } }
];
async function setup() {
  const f = await gitFixture();
  const head = await f.commit("Publish the delivery artifacts", { [audit]: auditText(events),
    [unitPath]: unitPlan, [questionPath]: question, [reviewPath]: reviewRecord,
    [directory + "/aidlc-state.md"]: "## Stage Progress\n- [x] application-design — EXECUTE\n- [x] code-generation — EXECUTE\n- [x] build-and-test — EXECUTE\n- [S] ci-pipeline — SKIP: scope\n",
    "private.txt": "not part of an intent document"
  }, "2026-09-30T12:00:00Z");
  const authFile = join(f.data, "users.json");
  atomicWrite(authFile, JSON.stringify({ users: [
    { id: "reader", name: "Reader", role: "viewer", projects: ["payments"], tokenSha256: hash("reader") },
    { id: "other", name: "Other", role: "viewer", projects: ["other"], tokenSha256: hash("other") }
  ] }));
  const app = startServer({ data: f.data, port: 0, background: false, authFile }); apps.push(app);
  const record = await app.repositories.register({ location: f.repository, projectId: "payments" }, LOCAL_ADMIN);
  const synced = await app.repositories.sync(record.repository.id);
  expect({ state: synced.status.state, error: synced.status.error, issues: synced.audit?.issues }).toEqual({ state: "ready", error: null, issues: [] });
  const item = app.repositories.store.intents(LOCAL_ADMIN)[0];
  const detail = () => app.repositories.store.intent(item.intentId, LOCAL_ADMIN);
  const call = (path: string, token = "reader") => fetch(new URL(path, app.server.url), { headers: { Authorization: "Bearer " + token } });
  return { ...f, app, head, record, item, detail, call };
}

test("committed plans, questions, review findings and raw files appear in the authorized intent", async () => {
  const f = await setup(), detail = f.detail();
  expect(detail.delivery).toMatchObject({ unitsTotal: 2, unitsBuilt: 0, stagesTotal: 3, stagesCompleted: 0,
    openQuestions: 1, reviewsNeedingChanges: 1, unresolvedFindings: 1 });
  expect(detail.deliveryDetail.openQuestions[0]).toMatchObject({ owner: "Product owner", title: "Which retry policy?" });
  expect(detail.deliveryDetail.reviews[0].record?.findings[0].action).toBe("Name the team that handles escalation.");
  expect(detail.attention.find(item => item.kind === "question")?.sourceFiles[0].path).toBe(questionPath);
  const file = detail.deliveryDetail.files.find(file => file.path === unitPath)!;
  const path = `/api/leadership/intents/${detail.intentId}/files/${file.id}?checkpoint=${f.head}`;
  writeFileSync(join(f.repository, unitPath), "Uncommitted replacement");
  expect((await f.call(path)).status).toBe(200);
  const body = await (await f.call(path)).json() as any;
  expect(body.lines.map((line: any) => line.text).join("\n")).toContain("name: web");
  expect(body.lines.map((line: any) => line.text).join("\n")).not.toContain("Uncommitted");
  expect(await (await f.call(path + "&download=true")).text()).toBe(unitPlan);
  expect((await f.call(path, "other")).status).toBe(404);
  expect((await f.call(path.replace(file.id, "f".repeat(64)))).status).toBe(404);
  expect((await f.call(path.replace(f.head, "f".repeat(40)))).status).toBe(409);
}, 30_000);

test("answers committed without an audit edit refresh the counts and checkpoint changes", async () => {
  const f = await setup(), initial = f.detail();
  const head = await f.commit("Record the product decision", { [questionPath]: question.replace("[Answer]:", "[Answer]: B") },
    "2026-10-01T12:00:00Z");
  await f.app.repositories.sync(f.record.repository.id);
  const answered = f.detail();
  expect(answered.head).toBe(head); expect(answered.publication).toEqual(initial.publication);
  expect(answered.delivery.openQuestions).toBe(0); expect(answered.delivery.answeredQuestions).toBe(1);
  expect(answered.changes).toMatchObject({ kind: "updated", questionsAnswered: 1, from: { commit: f.head } });
  expect(answered.attention.some(item => item.kind === "question")).toBe(false);
  const code = await f.commit("Finish everything in a commit message", { "src/index.ts": "export const ready = true;\n" }, "2026-10-02T12:00:00Z");
  await f.app.repositories.sync(f.record.repository.id);
  expect(f.detail().head).toBe(code); expect(f.detail().changes).toEqual(answered.changes);
  expect(f.detail().delivery.unitsBuilt).toBe(0);
}, 30_000);

test("review findings must match the exact audited receipt, even if another valid JSON file is committed", async () => {
  const f = await setup();
  await f.commit("Replace review content without a new receipt", { [reviewPath]: reviewRecord.replace("A handoff owner is missing.", "All good now.") });
  await f.app.repositories.sync(f.record.repository.id);
  const detail = f.detail();
  expect(detail.delivery.reviewsNeedingChanges).toBe(1);
  expect(detail.deliveryDetail.reviews[0].record).toBeNull();
  expect(JSON.stringify(detail.deliveryDetail.reviews)).not.toContain("All good now.");
  const altered = reviewRecord.replace('"request_id": "design-01"', '"request_id": "another-request"');
  await f.commit("Mismatch the request binding", { [reviewPath]: altered,
    [audit]: auditText(events.map(event => event.type === "REVIEW_COMPLETED" ? { ...event,
      fields: { ...event.fields, "Review Record Digest": "sha256:" + hash(altered) } } : event)) });
  await f.app.repositories.sync(f.record.repository.id);
  expect(f.detail().deliveryDetail.reviews[0].record).toBeNull();
}, 30_000);

test("a later successful review clears attention but preserves earlier findings in history", async () => {
  const f = await setup();
  const nextFields = { ...reviewFields, Iteration: "2", "Request Id": "design-02" };
  await f.commit("Record the successful design recheck", { [audit]: auditText([...events,
    { type: "REVIEW_REQUESTED", second: 8, fields: nextFields },
    { type: "REVIEW_COMPLETED", second: 9, fields: { ...nextFields, Verdict: "READY" } }]) });
  await f.app.repositories.sync(f.record.repository.id);
  const detail = f.detail();
  expect(detail.delivery.reviewsNeedingChanges).toBe(0);
  expect(detail.deliveryDetail.reviews[0]).toMatchObject({ current: false, verdict: "NOT-READY" });
  expect(detail.deliveryDetail.reviews[0].record?.findings[0].description).toBe("A handoff owner is missing.");
  expect(detail.attention.some(item => item.kind === "review")).toBe(false);
  expect(detail.changes?.events).toHaveLength(1);
  expect(detail.changes?.events[0].title).toContain("READY");
}, 30_000);

test("older review files remain readable when a structured findings record is unavailable", async () => {
  const f = await setup(), path = "inception/application-design/review.md";
  await f.commit("Publish a legacy review document", {
    [directory + "/" + path]: "# Design review\n\n## Required changes\n\nName the escalation owner before proceeding.\n",
    [audit]: auditText(events.map(event => event.type === "REVIEW_REQUESTED" ? {
      ...event, fields: { ...event.fields, "Review File": path }
    } : event.type === "REVIEW_COMPLETED" ? { ...event, fields: { ...reviewFields, Verdict: "NOT-READY" } } : event))
  });
  await f.app.repositories.sync(f.record.repository.id);
  const detail = f.detail();
  expect(detail.deliveryDetail.reviews[0].sourcePath).toBe(path);
  expect(detail.deliveryDetail.reviews[0].record).toBeNull();
  const file = detail.deliveryDetail.files.find(file => file.path === path)!;
  const response = await f.call(`/api/leadership/intents/${detail.intentId}/files/${file.id}?checkpoint=${detail.head}&download=true`);
  expect(response.status).toBe(200);
  expect(await response.text()).toContain("Name the escalation owner");
}, 30_000);
