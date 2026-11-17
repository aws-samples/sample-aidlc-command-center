// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { describe, expect, test } from "bun:test";
import { parseAudit } from "../src/audit.ts";
import { derive } from "../src/derive.ts";
import { validateSnapshot } from "../src/contract.ts";
import { hash } from "../src/util.ts";
import { at, auditText, basic, fixture, type FixtureEvent } from "./helpers.ts";

describe("audit interpretation", () => {
  test("uses workflow boundaries, never later session end", () => {
    const run = derive(fixture([...basic, { type: "SESSION_ENDED", second: 110 }]))[0];
    expect(run.elapsedMs).toBe(100_000); expect(run.gateWaitMs).toBe(30_000);
    expect(run.stages[0].durationMs).toBe(90_000); expect(run.sessions[0].start).toBeNull();
    expect(run.coverage.sessions).toBe("partial"); expect(run.eligible).toBe(true);
  });
  test("a session ending neither parks nor completes a running workflow", () => {
    const r = derive(fixture([...basic.slice(0, 2), { type: "SESSION_ENDED", second: 100 }]))[0];
    expect(r.status).toBe("in_progress"); expect(r.completedAt).toBeNull(); expect(r.parks).toHaveLength(0);
  });
  test("revalidation preserves gate opening, rejection opens a separate cycle", () => {
    const r = derive(fixture([
      ...basic.slice(0, 3), { type: "STAGE_AWAITING_APPROVAL", second: 60, fields: { Stage: "code-generation", Revalidated: "true" } },
      { type: "GATE_REJECTED", second: 70, fields: { Stage: "code-generation" } },
      { type: "STAGE_AWAITING_APPROVAL", second: 80, fields: { Stage: "code-generation" } },
      { type: "GATE_APPROVED", second: 90, fields: { Stage: "code-generation" } },
      { ...basic[4], second: 95 }, basic[5]
    ]))[0];
    expect(r.gates).toHaveLength(2); expect(r.gates[0].durationMs).toBe(20_000); expect(r.gateWaitMs).toBe(30_000);
  });
  test("parallel gates use an interval union; stages do not inflate workflow total", () => {
    const events: FixtureEvent[] = [
      basic[0], { type: "STAGE_STARTED", second: 0, fields: { Stage: "a", Unit: "one" } },
      { type: "STAGE_STARTED", second: 10, fields: { Stage: "a", Unit: "two" } },
      { type: "STAGE_AWAITING_APPROVAL", second: 20, fields: { Stage: "a", Unit: "one" } },
      { type: "STAGE_AWAITING_APPROVAL", second: 30, fields: { Stage: "a", Unit: "two" } },
      { type: "GATE_APPROVED", second: 50, fields: { Stage: "a", Unit: "one" } },
      { type: "GATE_APPROVED", second: 60, fields: { Stage: "a", Unit: "two" } },
      { type: "STAGE_COMPLETED", second: 80, fields: { Stage: "a", Unit: "one" } },
      { type: "STAGE_COMPLETED", second: 90, fields: { Stage: "a", Unit: "two" } }, basic[5]
    ];
    const r = derive(fixture(events))[0];
    expect(r.gateWaitMs).toBe(40_000); expect(r.elapsedMs).toBe(100_000);
    expect(r.stages.reduce((n, s) => n + s.durationMs!, 0)).toBe(160_000);
  });
  test("repeated stages preserve attempts", () => {
    const r = derive(fixture([
      ...basic.slice(0, 5), { type: "STAGE_STARTED", second: 95, fields: { Stage: "code-generation" } },
      { type: "STAGE_COMPLETED", second: 110, fields: { Stage: "code-generation" } }, { ...basic[5], second: 120 }
    ]))[0];
    expect(r.stages).toHaveLength(2); expect(r.stages[1].durationMs).toBe(15_000);
  });
  test("history preserves two workflow runs and repeated session contexts", () => {
    const a = fixture([...basic, ...basic.map(e => ({ ...e, second: e.second + 1000 }))]);
    const r = derive(a); expect(r).toHaveLength(2); expect(r[0].id).not.toBe(r[1].id);
    expect(r.map(x => x.elapsedMs)).toEqual([100_000, 100_000]);
  });
  test("sensor invocation matching handles interleaved results and exceptions", () => {
    const f = (id: string) => ({ "Fire id": id, "Sensor ID": "typecheck", "Stage slug": "code-generation", "Output path": "src/index.ts" });
    const r = derive(fixture([
      ...basic.slice(0, 2),
      { type: "SENSOR_FIRED", second: 1, fields: f("11111111") },
      { type: "SENSOR_FIRED", second: 2, fields: f("22222222") },
      { type: "SENSOR_PASSED", second: 3, fields: { ...f("22222222"), "Duration ms": "8", Note: "tool-unavailable" } },
      { type: "SENSOR_PASSED", second: 4, fields: { ...f("11111111"), "Duration ms": "9" } },
      { type: "SENSOR_FIRED", second: 5, fields: f("33333333") },
      { type: "SENSOR_BUDGET_OVERRIDE", second: 6, fields: { ...f("33333333"), "Cap value": "10" } },
      ...basic.slice(2)
    ]))[0];
    expect(r.sensors.map(s => s.status)).toEqual(["verified_pass", "unverified", "budget_exceeded"]);
    expect(r.sensors[0].durationMs).toBe(9); expect(r.sensors[0].gateEffect).toBe("not_recorded");
  });
  test("orphan sensor results stay unverified and no chronology pairing is invented", () => {
    const r = derive(fixture([basic[0], { type: "SENSOR_PASSED", second: 1, fields: { "Sensor ID": "lint", "Duration ms": "1" } }, basic[5]]))[0];
    expect(r.sensors[0].status).toBe("unverified"); expect(r.sensors[0].start).toBeNull();
  });
  test("separates workflow park and unit pause; missing resume is not zero", () => {
    const r = derive(fixture([
      ...basic.slice(0, 2), { type: "WORKFLOW_PARKED", second: 5, fields: { Stage: "code-generation" } },
      { type: "UNIT_PAUSED", second: 8, fields: { Stage: "code-generation", Unit: "api" } },
      { type: "WORKFLOW_UNPARKED", second: 15 }, ...basic.slice(2)
    ]))[0];
    expect(r.parkMs).toBe(10_000); expect(r.parks).toHaveLength(2); expect(r.parks[1].durationMs).toBeNull();
  });
  test("invalid clocks remain inspectable and exclude timing aggregates", () => {
    const r = derive(fixture([basic[0], { type: "STAGE_STARTED", second: 2, at: "not-a-date", fields: { Stage: "build" } }, basic[5]]))[0];
    expect(r.events).toHaveLength(3); expect(r.eligible).toBe(false); expect(r.findings.some(f => f.code === "invalid_clock")).toBe(true);
  });
  test("partial append cannot fabricate a completed workflow", () => {
    const text = auditText(basic.slice(0, 2)) + `## Completion\n**Timestamp**: ${at(100)}\n**Event**: WORKFLOW_COMPLETED`;
    const result = parseAudit(text, hash("audit"), "test");
    expect(result.complete).toBe(false); expect(result.events).toHaveLength(2); expect(result.findings.at(-1)?.code).toBe("partial_write");
  });
  test("raw narrative and credentials are excluded before export", () => {
    const f = fixture([basic[0], { type: "SENSOR_PASSED", second: 1, fields: {
      "Sensor ID": "lint", Note: "script-error: secret narrative", "User Input": "private approval",
      Request: "private prompt", Command: "private command", "AI Response": "private response",
      "Output path": "/Users/customer/private/source.ts"
    } }]);
    const out = JSON.stringify(f);
    expect(out).not.toContain("private"); expect(out).not.toContain("/Users/customer"); expect(out).toContain("script-error");
    expect(() => validateSnapshot(f)).not.toThrow();
  });
  test("review freshness follows recorded artifact changes", () => {
    const fields = { Stage: "code-generation", Reviewer: "reviewer", Iteration: "1", "Artifact Fingerprint": "sha256:" + "a".repeat(64) };
    const r = derive(fixture([
      ...basic.slice(0, 2), { type: "REVIEW_REQUESTED", second: 2, fields },
      { type: "REVIEW_COMPLETED", second: 3, fields: { ...fields, Verdict: "READY" } },
      { type: "ARTIFACT_UPDATED", second: 4, fields: { File: "construction/code-generation/plan.md", Stage: "code-generation" } },
      ...basic.slice(2)
    ]))[0];
    expect(r.reviews[0].freshness).toBe("stale");
  });
});
