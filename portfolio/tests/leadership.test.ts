// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { derive } from "../src/derive.ts";
import { currentInitiatives, initiativeSummary, leadershipOverview, phaseProgress, sessionRows } from "../src/leadership.ts";
import type { CommittedAudit } from "../src/committed-audits.ts";
import type { RepositoryRecord } from "../src/repositories.ts";
import { at, fixture, type FixtureEvent } from "./helpers.ts";

function record(events: FixtureEvent[]) {
  const snapshot = fixture(events);
  const source: CommittedAudit = { id: "source", directory: "audit", workspace: "default", slug: "initiative",
    head: "a".repeat(40), digest: "b".repeat(64), retained: false,
    publication: { sha: "a".repeat(40), at: snapshot.capturedAt, subject: "Audit update" }, files: [], snapshot };
  const record: RepositoryRecord = {
    repository: { id: "repo-test", projectId: "test-project", name: "Repository", kind: "local", location: "/unused",
      branch: "main", intervalSeconds: 60, historyLimit: 1, enabled: true, demo: true, createdAt: at(0) },
    status: { state: "ready", head: source.head, lastAttempt: at(7300), lastSynced: at(7300), error: null,
      totalCommits: 1, analyzedCommits: 0, truncated: false, shallow: false, historyRewritten: false, historyRewrittenAt: null,
      newCommits: 0, processed: 1, toProcess: 1, auditsRead: 1, auditFiles: 1 },
    audit: { version: "committed-audit/1", head: source.head, readAt: at(7300), sources: [source], issues: [] }
  };
  return { record, source, run: derive(snapshot).at(-1)! };
}
test("phase progress uses native events without assuming that earlier phases completed", () => {
  const f = record([{ type: "WORKFLOW_STARTED", second: 0 },
    { type: "UNIT_STARTED", second: 1, fields: { Unit: "api", Stage: "code-generation" } }]);
  const p = phaseProgress(f.run);
  expect(p.current).toBe("construction"); expect(p.phases[0].status).toBe("not_recorded");
  const custom = record([{ type: "WORKFLOW_STARTED", second: 0 },
    { type: "PHASE_STARTED", second: 1, fields: { Phase: "inception" } },
    { type: "STAGE_STARTED", second: 2, fields: { Stage: "custom-future-stage" } }]);
  expect(phaseProgress(custom.run).current).toBeNull();
});
test("a failed blocking check survives an unverified retry and clears only with usable pass evidence", () => {
  const fields = { Stage: "build-and-test", Unit: "api", "Sensor ID": "contract", "Output path": "checks/contract.json", "Gate effect": "blocking" };
  const events: FixtureEvent[] = [{ type: "WORKFLOW_STARTED", second: 0 },
    { type: "STAGE_STARTED", second: 1, fields: { Stage: "build-and-test", Unit: "api" } },
    { type: "SENSOR_FIRED", second: 2, fields: { ...fields, "Fire id": "first" } },
    { type: "SENSOR_FAILED", second: 3, fields: { ...fields, "Fire id": "first" } },
    { type: "SENSOR_PASSED", second: 4, fields: { ...fields, "Fire id": "unmatched" } }];
  const failed = record(events);
  expect(initiativeSummary(failed.record, failed.source, failed.run).status).toBe("blocked");
  const passed = record([...events,
    { type: "SENSOR_FIRED", second: 5, fields: { ...fields, "Fire id": "second" } },
    { type: "SENSOR_PASSED", second: 6, fields: { ...fields, "Fire id": "second" } }]);
  expect(initiativeSummary(passed.record, passed.source, passed.run).status).toBe("in_progress");
});
test("portfolio counts the current workflow once and sessions do not imply current live activity", () => {
  const f = record([{ type: "WORKFLOW_STARTED", second: 0 }, { type: "WORKFLOW_COMPLETED", second: 10 },
    { type: "WORKFLOW_STARTED", second: 20 }, { type: "SESSION_STARTED", second: 21, fields: { Session: "resumed-work" } }]);
  expect(currentInitiatives([f.record])).toHaveLength(1);
  expect(leadershipOverview([f.record]).summary.completed).toBe(0);
  expect(sessionRows(f.run, f.source)[0].status).toBe("end_not_recorded");
  expect(derive(f.source.snapshot)).toHaveLength(2);
});
test("staleness uses the audit commit clock; terminal work does not age into a stale open initiative", () => {
  const f = record([{ type: "WORKFLOW_STARTED", second: 0 }]), later = Date.parse(f.source.publication.at) + 9 * 86400_000;
  expect(initiativeSummary(f.record, f.source, f.run, later).stale).toBe(true);
  f.record.status.lastSynced = new Date(later).toISOString();
  expect(initiativeSummary(f.record, f.source, f.run, later).stale).toBe(true);
  const done = record([{ type: "WORKFLOW_STARTED", second: 0 }, { type: "WORKFLOW_COMPLETED", second: 1 }]);
  expect(initiativeSummary(done.record, done.source, done.run, later).stale).toBe(false);
});

test("open approvals expose the recorded question, reason, owner and next step without importing conversation", () => {
  const f = record([{ type: "WORKFLOW_STARTED", second: 0 },
    { type: "STAGE_AWAITING_APPROVAL", second: 1, fields: { Stage: "application-design",
      Reason: "The retry policy needs approval.", "Decision needed": "Automatic retries or customer confirmation?",
      Owner: "Payments product owner", "Next step": "Choose a retry policy.", Prompt: "Private conversation" } }]);
  const item = initiativeSummary(f.record, f.source, f.run, Date.parse(f.source.publication.at)).attention[0];
  expect(item.kind).toBe("decision"); expect(item.reason).toBe("The retry policy needs approval.");
  expect(item.decision).toBe("Automatic retries or customer confirmation?");
  expect(item.owner).toBe("Payments product owner"); expect(item.nextStepRecorded).toBe(true);
  expect(item.reasonRecorded).toBe(true); expect(JSON.stringify(f.source.snapshot)).not.toContain("Private conversation");
});

test("missing reasons and owners stay explicit; a reviewer is not assigned as the decision owner", () => {
  const f = record([{ type: "WORKFLOW_STARTED", second: 0 },
    { type: "STAGE_AWAITING_APPROVAL", second: 1, fields: { Stage: "application-design", Reviewer: "Technical reviewer" } }]);
  const item = initiativeSummary(f.record, f.source, f.run, Date.parse(f.source.publication.at)).attention[0];
  expect(item.reasonRecorded).toBe(false); expect(item.reason).toContain("No approval or rejection");
  expect(item.owner).toBeNull(); expect(item.decision).toBeNull(); expect(item.nextStepRecorded).toBe(false);
});

test("revision details retain the rejected gate's reason when the later revision event only records status", () => {
  const f = record([{ type: "WORKFLOW_STARTED", second: 0 },
    { type: "STAGE_AWAITING_APPROVAL", second: 1, fields: { Stage: "application-design" } },
    { type: "GATE_REJECTED", second: 2, fields: { Stage: "application-design", Reason: "Escalation path is missing.",
      "Requested change": "Add the human handoff.", Owner: "Experience team" } },
    { type: "STAGE_REVISING", second: 3, fields: { Stage: "application-design" } }]);
  const item = initiativeSummary(f.record, f.source, f.run, Date.parse(f.source.publication.at)).attention[0];
  expect(item.kind).toBe("revision"); expect(item.reason).toBe("Escalation path is missing.");
  expect(item.requestedChange).toBe("Add the human handoff."); expect(item.since).toBe(at(2));
  expect(item.evidence).toHaveLength(3);
});

test("native rejection feedback explains revisions without importing feedback from conversation records", () => {
  const f = record([{ type: "WORKFLOW_STARTED", second: 0 },
    { type: "STAGE_AWAITING_APPROVAL", second: 1, fields: { Stage: "application-design" } },
    { type: "GATE_REJECTED", second: 2, fields: { Stage: "application-design",
      Feedback: "Add a staffed escalation path before approval." } },
    { type: "STAGE_REVISING", second: 3, fields: { Stage: "application-design", "Revision count": "1" } },
    { type: "HUMAN_TURN", second: 4, fields: { Feedback: "Unrelated private conversation" } }]);
  const item = initiativeSummary(f.record, f.source, f.run, Date.parse(f.source.publication.at)).attention.find(a => a.kind === "revision")!;
  expect(item.reason).toBe("Add a staffed escalation path before approval.");
  expect(item.reasonRecorded).toBe(true); expect(item.requestedChange).toBe(item.reason);
  expect(JSON.stringify(f.source.snapshot)).not.toContain("Unrelated private conversation");
});

test("a blocked plan links its causal check while keeping plan ownership and requested action independent", () => {
  const check = { Stage: "build-and-test", Unit: "import", "Sensor ID": "schema", "Fire id": "first",
    "Output path": "checks/schema.json", "Gate effect": "blocking" };
  const f = record([{ type: "WORKFLOW_STARTED", second: 0 },
    { type: "SENSOR_FIRED", second: 1, fields: check },
    { type: "SENSOR_FAILED", second: 2, fields: { ...check, Reason: "Identifier missing.", Owner: "Check owner", "Findings count": "2" } },
    { type: "PLAN_APPROVAL_BLOCKED", second: 3, fields: { Stage: "build-and-test", "Plan Target": "plan", "Blocking Sensor IDs": "schema" } }]);
  const items = initiativeSummary(f.record, f.source, f.run, Date.parse(f.source.publication.at)).attention;
  expect(items).toHaveLength(2);
  expect(items[0].reason).toBe("Identifier missing.");
  expect(items[1].evidence).toHaveLength(3);
  expect(items[1].owner).toBeNull(); expect(items[1].reasonRecorded).toBe(false);
  expect(items[0].id).not.toBe(items[1].id);
});

test("sensitive values are redacted in reasons and sync failures also have a follow-up item", () => {
  const f = record([{ type: "WORKFLOW_STARTED", second: 0 },
    { type: "STAGE_AWAITING_APPROVAL", second: 1, fields: { Stage: "application-design",
      Reason: "Contact private@example.invalid with token=demo-secret-value" } }]);
  f.record.status.state = "error"; f.record.status.error = "Read access denied";
  const items = initiativeSummary(f.record, f.source, f.run, Date.parse(f.source.publication.at)).attention;
  expect(items).toHaveLength(2);
  expect(items[0].reason).not.toContain("private@example.invalid"); expect(items[0].reason).not.toContain("demo-secret-value");
  expect(items[1].kind).toBe("sync"); expect(items[1].reason).toBe("Read access denied");
});
