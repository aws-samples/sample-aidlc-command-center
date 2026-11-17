// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { derive } from "../src/derive.ts";
import { runUsage, tokenWindow, portfolioUsage } from "../src/usage.ts";
import { fixture, type FixtureEvent } from "./helpers.ts";

const counts = (input: number) => ({ "Tokens In": String(input), "Tokens Out": String(input / 10), "Cache Read": String(input * 2), "Cache Write": "0" });
const stage = (at: string, input: number, name = "code-generation", fields = {}): FixtureEvent => ({
  type: "STAGE_COMPLETED", at, second: 0, fields: { Stage: name, ...counts(input), ...fields }
});
function result(events: FixtureEvent[], from = "2026-09-30", to = "2026-10-02") {
  const snapshot = fixture([{ type: "WORKFLOW_STARTED", at: "2026-09-20T00:00:00.000Z", second: 0 }, ...events]);
  snapshot.capturedAt = "2026-10-06T00:00:00.000Z";
  return runUsage(derive(snapshot).at(-1)!, stage => stage === "intent-capture" ? "ideation" : stage ? "construction" : null,
    tokenWindow({ tokenPeriod: "custom", tokenFrom: from, tokenTo: to }));
}

test("a time range subtracts earlier cumulative receipts and excludes later updates", () => {
  const u = result([
    stage("2026-09-29T12:00:00.000Z", 1000),
    stage("2026-09-30T10:00:00.000Z", 1300),
    stage("2026-10-01T10:00:00.000Z", 1500),
    stage("2026-10-02T23:59:59.999Z", 200, "build-and-test"),
    stage("2026-10-03T00:00:00.000Z", 3000)
  ]);
  expect(u.counts.input).toBe(3200);
  expect(u.window?.counts).toEqual({ input: 700, output: 70, cacheRead: 1400, cacheWrite: 0 });
  expect(u.window?.updates).toBe(3);
  expect(u.window?.baselineAt).toBe("2026-09-29T12:00:00.000Z");
  expect(u.window?.phases[0].counts.input).toBe(700);
});

test("the first usage receipt reports its count on its audit date, including the start boundary", () => {
  const u = result([stage("2026-09-30T00:00:00.000Z", 400, "intent-capture")]);
  expect(u.window?.counts.input).toBe(400);
  expect(u.window?.baselineAt).toBeNull();
  expect(u.window?.phases[0].key).toBe("ideation");
});

test("workflow totals and repeated workflow receipts are not added to their stages", () => {
  const events: FixtureEvent[] = [
    stage("2026-09-29T12:00:00.000Z", 1000),
    stage("2026-09-30T12:00:00.000Z", 1500),
    { type: "WORKFLOW_COMPLETED", second: 0, at: "2026-10-01T12:00:00.000Z", fields: counts(1800) },
    { type: "WORKFLOW_COMPLETED", second: 0, at: "2026-10-02T12:00:00.000Z", fields: counts(2000) }
  ];
  const u = result(events);
  expect(u.window?.counts.input).toBe(1000);
  expect(u.window?.phases.find(row => row.key === "construction")?.counts.input).toBe(500);
  expect(u.window?.phases.find(row => row.key === "unattributed")?.counts.input).toBe(500);
});

test("an unchanged receipt establishes zero newly reported tokens; no receipt remains unavailable", () => {
  const before = stage("2026-09-29T12:00:00.000Z", 1000);
  const none = result([before]);
  expect(none.window?.recorded).toBe(false);
  expect(none.window?.counts.input).toBeNull();
  expect(none.window?.updates).toBe(0);
  const zero = result([before, stage("2026-10-01T12:00:00.000Z", 1000)]);
  expect(zero.window?.recorded).toBe(true);
  expect(zero.window?.counts.input).toBe(0);
  expect(portfolioUsage([{ usage: none }, { usage: zero }]).coverage.input).toBe(1);
  expect(portfolioUsage([{ usage: none }, { usage: zero }]).counts.input).toBe(0);
});

test("missing starting counters and counter resets cannot become invented period usage", () => {
  const missing = result([
    stage("2026-09-29T12:00:00.000Z", 1000, "code-generation", { "Tokens In": "invalid" }),
    stage("2026-10-01T12:00:00.000Z", 1500)
  ]);
  expect(missing.window?.counts.input).toBeNull();
  expect(missing.window?.counts.output).toBe(50);
  const reset = result([
    stage("2026-09-29T12:00:00.000Z", 1000),
    stage("2026-09-30T12:00:00.000Z", 100),
    stage("2026-10-01T12:00:00.000Z", 2000)
  ]);
  expect(reset.window?.counts.input).toBeNull();
  expect(reset.window?.comparisonUnavailable).toContain("input");
});

test("later phase allocation cannot be mistaken for additional usage", () => {
  const u = result([
    { type: "WORKFLOW_COMPLETED", second: 0, at: "2026-09-29T12:00:00.000Z", fields: counts(1000) },
    stage("2026-10-01T12:00:00.000Z", 1000)
  ]);
  expect(u.window?.counts.input).toBe(0);
  expect(u.window?.phases.filter(row => row.counts.input !== null)).toHaveLength(1);
  expect(u.window?.phases.find(row => row.key === "unattributed")?.counts.input).toBe(0);
});

test("presets and custom windows use inclusive UTC dates with an exclusive next-day boundary", () => {
  const clock = Date.parse("2026-10-07T00:30:00.000Z");
  const week = tokenWindow({ tokenPeriod: "7d" }, clock);
  expect(week.from).toBe("2026-10-01T00:00:00.000Z");
  expect(week.to).toBe("2026-10-08T00:00:00.000Z");
  expect(week.endDate).toBe("2026-10-07");
  expect(tokenWindow({ tokenPeriod: "30d" }, clock).startDate).toBe("2026-09-08");
  expect(tokenWindow({ tokenPeriod: "90d" }, clock).startDate).toBe("2026-07-10");
  expect(tokenWindow().from).toBeNull();
  for (const input of [
    { tokenPeriod: "invalid" }, { tokenPeriod: "custom" },
    { tokenPeriod: "custom", tokenFrom: "2026-02-30", tokenTo: "2026-03-01" },
    { tokenPeriod: "custom", tokenFrom: "2026-10-03", tokenTo: "2026-10-02" }
  ]) expect(() => tokenWindow(input)).toThrow();
});
