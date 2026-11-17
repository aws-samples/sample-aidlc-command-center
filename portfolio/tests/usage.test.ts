// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { derive } from "../src/derive.ts";
import { runUsage, tokenCount, portfolioUsage } from "../src/usage.ts";
import { fixture, type FixtureEvent } from "./helpers.ts";

const counts = (input: number, output = 10, cacheRead = 20, cacheWrite = 0) => ({
  "Tokens In": String(input), "Tokens Out": String(output), "Cache Read": String(cacheRead), "Cache Write": String(cacheWrite)
});
const stage = (second: number, name: string, input: number, extra: Record<string, string> = {}): FixtureEvent => ({
  type: "STAGE_COMPLETED", second, fields: { Stage: name, ...counts(input), ...extra }
});
const usage = (events: FixtureEvent[]) => runUsage(derive(fixture([
  { type: "WORKFLOW_STARTED", second: 0 }, ...events
])).at(-1)!, name => name === "intent-capture" ? "ideation" : name ? "construction" : null);

test("native cumulative stage rollups replace repeated unit and retry receipts", () => {
  const u = usage([
    stage(1, "code-generation", 100, { Unit: "api" }),
    stage(2, "code-generation", 240, { Unit: "web", "Attempt Generation": "2" }),
    stage(3, "build-and-test", 50)
  ]);
  expect(u.basis).toBe("stage_rollups");
  expect(u.counts).toEqual({ input: 290, output: 20, cacheRead: 40, cacheWrite: 0 });
  expect(u.stagesRecorded).toBe(2);
  expect(u.phases[0].counts.input).toBe(290);
  expect(u.evidence).toHaveLength(2);
});

test("workflow totals include stages and preserve an unattributed remainder", () => {
  const u = usage([stage(1, "code-generation", 200),
    { type: "WORKFLOW_COMPLETED", second: 2, fields: counts(1000, 100, 300, 50) }]);
  expect(u.basis).toBe("workflow_rollup");
  expect(u.counts.input).toBe(1000);
  expect(u.evidence).toHaveLength(1);
  expect(u.stages.find(s => s.key === "unattributed")?.counts).toEqual({ input: 800, output: 90, cacheRead: 280, cacheWrite: 50 });
  expect(u.phases.reduce((sum, row) => sum + row.counts.input!, 0)).toBe(1000);
});

test("a workflow-only rollup does not invent a phase or unit allocation", () => {
  const u = usage([{ type: "WORKFLOW_COMPLETED", second: 2, fields: counts(1000) }]);
  expect(u.stagesRecorded).toBe(0);
  expect(u.phases).toHaveLength(1);
  expect(u.phases[0].key).toBe("unattributed");
  expect(u.phases[0].counts).toEqual(u.counts);
});

test("a later stage receipt does not get added to an older workflow total", () => {
  const u = usage([stage(1, "code-generation", 100),
    { type: "WORKFLOW_COMPLETED", second: 2, fields: counts(500) },
    stage(3, "code-generation", 150)]);
  expect(u.basis).toBe("stage_rollups");
  expect(u.counts.input).toBe(150);
});

test("missing counters remain unknown while explicit zero is preserved", () => {
  const u = usage([stage(1, "intent-capture", 10),
    { type: "STAGE_COMPLETED", second: 2, fields: { Stage: "code-generation", "Tokens In": "20", "Tokens Out": "0" } }]);
  expect(u.counts).toEqual({ input: 30, output: 10, cacheRead: null, cacheWrite: null });
  const zero = usage([stage(1, "code-generation", 0, counts(0, 0, 0, 0))]);
  expect(zero.recorded).toBe(true); expect(zero.counts.cacheWrite).toBe(0);
  const absent = usage([{ type: "STAGE_COMPLETED", second: 1, fields: { Stage: "code-generation" } }]);
  expect(absent.recorded).toBe(false);
  expect(absent.counts).toEqual({ input: null, output: null, cacheRead: null, cacheWrite: null });
});

test("invalid and unsafe counters cannot become plausible usage", () => {
  for (const value of ["", "-1", "NaN", "Infinity", "3.14", "3e6", "1k", "9007199254740992"]) expect(tokenCount(value)).toBeNull();
  expect(tokenCount("0")).toBe(0); expect(tokenCount(" 2048 ")).toBe(2048);
  const u = usage([stage(1, "code-generation", 100),
    stage(2, "code-generation", 100, { "Tokens In": "-1", "Tokens Out": "NaN", "Cache Read": "bad", "Cache Write": "Infinity" })]);
  expect(u.recorded).toBe(false);
  expect(u.counts.input).toBeNull();
});

test("model and agent quads keep their native ordering and rounding", () => {
  const u = usage([stage(1, "code-generation", 12345, {
    "Tokens By Model": "opus=12.3k/4.1k/2k/79.6k",
    "Tokens By Agent": "main=12000/4000/2000/79000; developer=345/100/0/600"
  })]);
  expect(u.counts.input).toBe(12345);
  expect(u.models[0].counts).toEqual({ input: 12300, output: 4100, cacheRead: 2000, cacheWrite: 79600 });
  expect(u.models[0].approximate).toBe(true);
  expect(u.agents[1].counts).toEqual({ input: 345, output: 100, cacheRead: 0, cacheWrite: 600 });
  expect(u.agents[1].approximate).toBe(false);
  expect(u.modelsPartial).toBe(false);
});

test("legacy triples and truncated or malformed breakdowns remain partial", () => {
  const u = usage([stage(1, "code-generation", 300, {
    "Tokens By Model": "model=300/10/20; invalid=-2/0/0/0; cut=2k/",
    "Tokens By Agent": "main=200/5/10/0; main=100/5/10/0"
  })]);
  expect(u.models).toHaveLength(1); expect(u.models[0].counts.cacheWrite).toBeNull();
  expect(u.modelsPartial).toBe(true); expect(u.agentsPartial).toBe(true);
  expect(u.agents).toHaveLength(1);
});

test("usage is not inferred from messages, duration, single-stage work or earlier runs", () => {
  const snapshot = fixture([{ type: "WORKFLOW_STARTED", second: 0 }, stage(1, "code-generation", 100),
    { type: "WORKFLOW_COMPLETED", second: 2, fields: counts(200) },
    { type: "WORKFLOW_STARTED", second: 3 },
    stage(4, "code-generation", 900, { Workflow: "single-stage:code-generation" }),
    { type: "SESSION_ENDED", second: 5, fields: { "Duration ms": "123000", ...counts(9000) } }]);
  const runs = derive(snapshot);
  expect(runUsage(runs[0]).counts.input).toBe(200);
  expect(runUsage(runs[1]).recorded).toBe(false);
});

test("only latest stage breakdowns are combined; a final workflow breakdown replaces them", () => {
  const events = [stage(1, "code-generation", 100, { "Tokens By Model": "model=100/10/20/0" }),
    stage(2, "code-generation", 200, { "Tokens By Model": "model=200/20/40/0" }),
    stage(3, "build-and-test", 50, { "Tokens By Model": "model=50/5/10/0" })];
  expect(usage(events).models[0].counts.input).toBe(250);
  expect(usage([...events, { type: "WORKFLOW_COMPLETED", second: 4,
    fields: { ...counts(300), "Tokens By Model": "model=300/30/60/0" } }]).models[0].counts.input).toBe(300);
});

test("portfolio counters include a separate recorded-intent count for each metric", () => {
  const intents = [{ usage: usage([stage(1, "code-generation", 100)]) }, { usage: usage([]) },
    { usage: usage([{ type: "WORKFLOW_COMPLETED", second: 1, fields: { "Tokens In": "200", "Tokens Out": "20" } }]) }];
  const p = portfolioUsage(intents);
  expect(p.counts).toEqual({ input: 300, output: 30, cacheRead: 20, cacheWrite: 0 });
  expect(p.coverage).toEqual({ input: 2, output: 2, cacheRead: 1, cacheWrite: 1 });
  expect(p.recordedIntents).toBe(2); expect(p.intents).toBe(3);
  expect(portfolioUsage([]).counts.input).toBeNull();
});
