// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import type { CommittedAudit } from "../src/committed-audits.ts";
import { parseQuestions, parseStagePlan, parseUnitPlan, type CommittedDelivery } from "../src/committed-delivery.ts";
import { checkpointChanges, deliveryCell, deliveryMilestones, deliveryProgress } from "../src/delivery.ts";
import { derive } from "../src/derive.ts";
import { at, fixture, type FixtureEvent } from "./helpers.ts";

const directory = "aidlc/spaces/default/intents/261007-checkout";
const questionsPath = directory + "/inception/application-design/application-design-questions.md";
const unitPath = directory + "/inception/units-generation/unit-of-work-dependency.md";
const plan = "# Units\n\n```yaml\nunits:\n  - name: api\n    kind: service\n    depends_on: []\n  - name: web\n    kind: ui\n    depends_on: [api]\n  - name: worker\n    depends_on: []\n```\n";
const questions = `# Design questions

## Q1. Which retry policy should we use?
The recovery design needs an agreed retry policy.
Owner: Payments product owner
Impact: Implementation is waiting on the selected policy.
A) Retry automatically, with duplicate-charge protection.
B) Ask the customer before retrying.
[Answer]:

## Q2 — How long should we retain a failed payment?
A. Seven days.
B. Thirty days.
[Answer]: B

## Q3. Who receives the failure notification?
Decision owner: Customer experience
A: Account owner.
B: Billing administrator.
[Answer]:
Next step: Choose who receives the notification.
`;
const started: FixtureEvent = { type: "WORKFLOW_STARTED", second: 0 };
const stageEvent = (type: string, second: number, stage = "code-generation", unit?: string): FixtureEvent =>
  ({ type, second, fields: { Stage: stage, ...(unit ? { Unit: unit } : {}) } });
function projection(events: FixtureEvent[], changes: Partial<CommittedDelivery> = {}) {
  const snapshot = fixture(events), run = derive(snapshot).at(-1)!;
  const delivery: CommittedDelivery = {
    workflowStart: run.events.find(event => event.type === "WORKFLOW_STARTED")?.id ?? null,
    unitPlan: null, stagePlan: null, questions: [], reviews: [], documents: [], publication: null, issues: [], ...changes
  };
  const source: CommittedAudit = { id: "source", directory, workspace: ".", slug: "checkout", head: "a".repeat(40),
    digest: "b".repeat(64), retained: false, publication: { sha: "a".repeat(40), at: at(1000), subject: "Checkpoint" },
    files: [], snapshot, delivery };
  return { source, run, delivery, view: () => deliveryProgress(source, run, Date.parse(at(86405))) };
}
const review = (verdict: string, iteration: number, second: number): FixtureEvent[] => {
  const fields = { Stage: "application-design", Reviewer: "Design reviewer", Iteration: String(iteration),
    "Artifact Fingerprint": "sha256:" + String(iteration).repeat(64), "Request Id": "review-" + iteration };
  return [{ type: "REVIEW_REQUESTED", second, fields }, { type: "REVIEW_COMPLETED", second: second + 1, fields: { ...fields, Verdict: verdict } }];
};

test("unit totals come only from one valid committed unit DAG", () => {
  const parsed = parseUnitPlan(plan, unitPath, "a".repeat(40))!;
  expect(parsed.units).toHaveLength(3);
  expect(parsed.units[1]).toMatchObject({ id: "web", kind: "ui", dependencies: ["api"] });
  expect(parsed.plan.recordedAt).toBeNull();
  expect(parseUnitPlan(plan + plan, unitPath, "a")).toBeNull();
  expect(parseUnitPlan(plan.replace("name: worker", "name: api"), unitPath, "a")).toBeNull();
  expect(parseUnitPlan(plan.replace("depends_on: [api]", "depends_on: [missing]"), unitPath, "a")).toBeNull();
  expect(parseUnitPlan(plan.replace("depends_on: []", "depends_on: [web]"), unitPath, "a")).toBeNull();
  expect(parseUnitPlan("We expect about 18 units.", unitPath, "a")).toBeNull();
});

test("stage scope reads EXECUTE and SKIP, without using state checkboxes as completion", () => {
  const text = "# State\n\n## Stage Progress\n### Construction\n- [x] code-generation — EXECUTE\n- [x] build-and-test — EXECUTE\n- [S] ci-pipeline — SKIP: scope\n\n## Unit Progress\n- [x] other-stage — EXECUTE\n";
  const stagePlan = parseStagePlan(text, directory + "/aidlc-state.md")!;
  expect(stagePlan.stages).toEqual([
    { stage: "code-generation", execute: true }, { stage: "build-and-test", execute: true }, { stage: "ci-pipeline", execute: false }
  ]);
  const f = projection([started, stageEvent("STAGE_STARTED", 1)], { stagePlan });
  expect(f.view().summary).toMatchObject({ stagesTotal: 2, stagesCompleted: 0, stagesSkipped: 1 });
  expect(f.view().readiness.find(row => row.stage === "ci-pipeline")?.status).toBe("skipped");
  expect(parseStagePlan("stage: completed", "state.md")).toBeNull();
});

test("native question files retain actual options, explicit owners, blank answers and source lines", () => {
  const f = projection([started, stageEvent("STAGE_STARTED", 1, "application-design"),
    { type: "DECISION_RECORDED", second: 5, fields: { Stage: "application-design", Decision: "Q1. Choose the retry policy.", "Question Id": "Q1" } }]);
  const parsed = parseQuestions(questions, questionsPath, directory, f.run.events);
  expect(parsed).toHaveLength(3);
  expect(parsed[0]).toMatchObject({ key: "Q1", title: "Which retry policy should we use?", owner: "Payments product owner",
    answer: null, stage: "application-design", unit: null, since: at(5), line: 3 });
  expect(parsed[0].options.map(option => option.key)).toEqual(["A", "B"]);
  expect(parsed[0].context).toBe("The recovery design needs an agreed retry policy.");
  expect(parsed[1].answer).toBe("B"); expect(parsed[1].since).toBeNull();
  expect(parsed[2]).toMatchObject({ answer: null, owner: "Customer experience", nextStep: "Choose who receives the notification." });
});

test("question examples, comments and ambiguous identifiers do not become live decisions", () => {
  const sample = "```markdown\n" + questions + "\n```\n<!--\n" + questions + "\n-->\n" + questions;
  expect(parseQuestions(sample, questionsPath, directory, [])).toHaveLength(3);
  expect(parseQuestions(questions + "\n## Q1. Duplicate?\n[Answer]:\n", questionsPath, directory, [])).toEqual([]);
  expect(parseQuestions("## Q1. Missing answer slot\nA) Example\n", questionsPath, directory, [])).toEqual([]);
});

test("built units require code-generation completion and testing stays separate", () => {
  const f = projection([started,
    stageEvent("UNIT_COMPLETED", 1, "functional-design", "web"),
    stageEvent("UNIT_COMPLETED", 2, "code-generation", "api"),
    stageEvent("UNIT_STARTED", 3, "build-and-test", "api"),
    stageEvent("UNIT_COMPLETED", 4, "code-generation", "extra"),
    { type: "ARTIFACT_CREATED", second: 5, fields: { Unit: "worker", Stage: "code-generation", File: "src/worker.ts" } }
  ], { unitPlan: parseUnitPlan(plan, unitPath, "a".repeat(40)) });
  expect(f.view().summary).toMatchObject({ unitsTotal: 3, unitsBuilt: 1, unitsInProgress: 1, unitsRemaining: 1, additionalUnits: 1 });
  expect(f.view().units.find(unit => unit.id === "api")?.cells.find(cell => cell.stage === "build-and-test")?.status).toBe("in_progress");
  expect(f.view().units.find(unit => unit.id === "worker")?.built).toBe(false);
  expect(f.view().readiness.find(row => row.stage === "ci-pipeline")?.status).toBe("not_recorded");
});

test("unplanned activity has no invented denominator and a session ending does not complete a unit", () => {
  const f = projection([started, stageEvent("UNIT_STARTED", 1, "code-generation", "api"),
    { type: "SESSION_ENDED", second: 2, fields: { Session: "first" } }]);
  expect(f.view().summary).toMatchObject({ unitsTotal: null, unitsBuilt: 0, stagesTotal: null });
  expect(deliveryCell(f.run, "code-generation", "api").status).toBe("in_progress");
});

test("failed readiness checks persist through an unbound retry and clear after a verified pass", () => {
  const fields = { Stage: "build-and-test", Unit: "api", "Sensor ID": "contract", "Output path": "check.json", "Gate effect": "blocking" };
  const events: FixtureEvent[] = [started, stageEvent("STAGE_STARTED", 1, "build-and-test"),
    stageEvent("UNIT_STARTED", 1, "build-and-test", "api"),
    { type: "SENSOR_FIRED", second: 2, fields: { ...fields, "Fire id": "one" } },
    { type: "SENSOR_FAILED", second: 3, fields: { ...fields, "Fire id": "one" } },
    { type: "SENSOR_PASSED", second: 4, fields: { ...fields, "Fire id": "unmatched" } }];
  expect(deliveryCell(projection(events).run, "build-and-test", "api").status).toBe("blocked");
  expect(projection(events).view().readiness.find(row => row.stage === "build-and-test")?.status).toBe("blocked");
  const passed = projection([...events, { type: "SENSOR_FIRED", second: 5, fields: { ...fields, "Fire id": "two" } },
    { type: "SENSOR_PASSED", second: 6, fields: { ...fields, "Fire id": "two" } }]);
  expect(deliveryCell(passed.run, "build-and-test", "api").status).toBe("in_progress");
  const completed = projection([...events, stageEvent("UNIT_COMPLETED", 5, "build-and-test", "api"),
    stageEvent("UNIT_STARTED", 6, "build-and-test", "api")]);
  expect(deliveryCell(completed.run, "build-and-test", "api").status).toBe("in_progress");
  const globalComplete = projection([...events, stageEvent("STAGE_COMPLETED", 5, "build-and-test")]);
  expect(globalComplete.view().readiness.find(row => row.stage === "build-and-test")?.status).toBe("completed");
  const reopened = projection([...events, stageEvent("STAGE_COMPLETED", 5, "build-and-test"),
    { type: "SENSOR_FIRED", second: 6, fields: { ...fields, "Fire id": "later" } },
    { type: "SENSOR_FAILED", second: 7, fields: { ...fields, "Fire id": "later" } }]);
  expect(reopened.view().readiness.find(row => row.stage === "build-and-test")?.status).toBe("blocked");
});

test("open questions count separately from approvals and close when their stage closes", () => {
  const events = [started, stageEvent("STAGE_STARTED", 1, "application-design"),
    stageEvent("STAGE_AWAITING_APPROVAL", 7, "application-design")];
  const f = projection(events);
  f.delivery.questions = parseQuestions(questions, questionsPath, directory, f.run.events);
  expect(f.view().summary).toMatchObject({ openQuestions: 2, answeredQuestions: 1, openApprovals: 1, oldestQuestionAt: null, oldestWaitAt: at(7) });
  const closed = projection([...events, stageEvent("GATE_APPROVED", 8, "application-design"),
    stageEvent("STAGE_COMPLETED", 9, "application-design")], { questions: f.delivery.questions });
  expect(closed.view().summary).toMatchObject({ openQuestions: 0, openApprovals: 0, oldestWaitAt: null });
  const future = projection([started, stageEvent("STAGE_STARTED", 1, "intent-capture")], { questions: f.delivery.questions });
  expect(future.view().summary.openQuestions).toBe(0);
});

test("an old failed review does not count after the same review scope passes", () => {
  const f = projection([started, ...review("NOT-READY", 1, 1), ...review("READY", 2, 4)]);
  expect(f.view().summary).toMatchObject({ reviewsNeedingChanges: 0, reviewPasses: 2 });
  expect(f.view().reviews.map(row => [row.verdict, row.current])).toEqual([["NOT-READY", false], ["READY", true]]);
  expect(f.view().reviews).toHaveLength(2);
});

test("a pending recheck does not hide unresolved review findings", () => {
  const f = projection([started, ...review("NOT-READY", 1, 1), review("READY", 2, 4)[0]]);
  expect(f.view().summary.reviewsNeedingChanges).toBe(1);
  expect(f.view().reviews[0]).toMatchObject({ current: true, pendingRecheck: true });
  const done = projection([started, ...review("NOT-READY", 1, 1), stageEvent("STAGE_COMPLETED", 5, "application-design")]);
  expect(done.view().summary.reviewsNeedingChanges).toBe(0);
});

test("current findings exclude changes already resolved or explicitly accepted", () => {
  const f = projection([started, ...review("NOT-READY", 1, 1)]);
  f.delivery.reviews = [{ eventId: f.run.events.at(-1)!.id, path: "review.json", line: 1, body: "",
    findings: ["Open", "Resolved", "Accepted risk", "Rejected: duplicate"].map((status, i) => ({
      id: String(i), severity: "major", location: "Design", description: "Finding " + i, action: "Action " + i, status
    })) }];
  expect(f.view().summary.unresolvedFindings).toBe(1);
  expect(f.view().reviews[0].openFindings.map(finding => finding.id)).toEqual(["0"]);
});

test("milestones and checkpoint changes exclude session churn and preserve the last change across code-only syncs", () => {
  const initial = projection([started, stageEvent("UNIT_STARTED", 1, "code-generation", "api")]);
  const next = projection([...initial.run.events.map(event => ({ type: event.type, at: event.at!, second: 0, fields: event.fields })),
    stageEvent("UNIT_COMPLETED", 2, "code-generation", "api"),
    { type: "SESSION_ENDED", second: 3, fields: { Session: "first" } }]);
  next.source.digest = "c".repeat(64);
  const changes = checkpointChanges(next.source, next.run, initial.source);
  expect(changes.kind).toBe("updated"); expect(changes.events).toHaveLength(1);
  expect(changes.events[0].kind).toBe("built");
  expect(deliveryMilestones(next.run)).toHaveLength(1);
  next.source.changes = changes;
  expect(checkpointChanges({ ...next.source, head: "d".repeat(40) }, next.run, next.source)).toEqual(changes);
});

test("current plans and answers do not leak into a previous workflow", () => {
  const f = projection([started, { type: "WORKFLOW_COMPLETED", second: 2 },
    { type: "WORKFLOW_STARTED", second: 4 }, stageEvent("STAGE_STARTED", 5, "application-design")],
  { unitPlan: parseUnitPlan(plan, unitPath, "a".repeat(40)) });
  f.delivery.questions = parseQuestions(questions, questionsPath, directory, f.run.events);
  const previous = deliveryProgress(f.source, derive(f.source.snapshot)[0]);
  expect(previous.summary.unitsTotal).toBeNull();
  expect(previous.questions).toEqual([]);
  expect(previous.documents).toEqual([]);
});

test("checkpoint comparison uses the latest workflow by event time across audit shards", () => {
  const events: FixtureEvent[] = [started, { type: "WORKFLOW_COMPLETED", second: 2 },
    { type: "WORKFLOW_STARTED", second: 4 }, stageEvent("STAGE_STARTED", 5, "application-design")];
  const previous = projection(events), next = projection([...events, stageEvent("STAGE_COMPLETED", 6, "application-design")]);
  previous.source.snapshot.events.reverse();
  next.source.digest = "d".repeat(64);
  expect(checkpointChanges(next.source, next.run, previous.source)).toMatchObject({ kind: "updated", questionsAnswered: 0 });
});
