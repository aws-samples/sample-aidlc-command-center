// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { engineeringFacts } from "../check-engineering.ts";
import { portfolioFacts } from "../check-portfolio.ts";
import type { Ledger } from "../ledger.ts";

const ledger = { learning: { stage: "delivery-planning", text: "Keep one constant" }, sensor: { stage: "requirements-analysis", id: "required-sections", failedThenPassed: true } } as Ledger;
const ev = (event: string, stage: string) => ({ ts: "t", kind: event, stage, unit: null, text: "", raw: { ts: "t", event, heading: event, fields: { Stage: stage, "Sensor ID": "required-sections" }, shard: "s", seq: 0 } });

const cells = (over: Record<string, string>) => ({ "functional-design": "done", "nfr-requirements": "na", "nfr-design": "na", "infrastructure-design": "na", "code-generation": "done", "build-and-test": "done", "ci-pipeline": "na", ...over });

test("Engineering facts: units are complete only when every construction cell is done, na or inferred", () => {
  const model: any = {
    status: "complete", plannedCount: 17, doneCount: 17, skippedCount: 16, unparsed: 0, reviews: { ready: 16, notReady: 0 },
    units: [{ name: "a", cells: cells({ "build-and-test": "todo" }) }, { name: "b", cells: cells({ "functional-design": "inferred" }) }],
    events: [ev("GATE_REJECTED", "requirements-analysis"), ev("SENSOR_FAILED", "requirements-analysis")],
    hiddenCounts: { "requirements-analysis": { sensorPassed: 1, sensorFired: 2, humanTurns: 0 } },
    tokens: { recorded: true, value: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } },
  };
  const facts = engineeringFacts(model, ledger, { rulesLearned: 2, rules: [{ text: "Other rule" }, { text: "Keep one constant" }] });
  expect(facts.unitsTotal).toBe(2);
  expect(facts.unitsComplete).toBe(1);
  expect(facts.rejections).toBe(1);
  expect(facts.sensorFailedThenPassed).toBe(true);
  expect(facts.learningFound).toBe(true);
  expect(facts.questionsAnswered).toBeNull();
  const other: any = { ...model, events: [ev("GATE_REJECTED", "requirements-analysis"), { ...ev("SENSOR_FAILED", "requirements-analysis"), raw: { ...ev("SENSOR_FAILED", "requirements-analysis").raw, fields: { Stage: "requirements-analysis", "Sensor ID": "claim-sources" } } }] };
  expect(engineeringFacts(other, ledger, { rulesLearned: 1, rules: [] }).sensorFailedThenPassed).toBe(false);
  expect(engineeringFacts(model, ledger, { rulesLearned: 1, rules: [{ text: "Other rule" }] }).learningFound).toBe(false);
});

test("Portfolio facts map delivery fields and normalise completed to complete", () => {
  const intent = { status: "completed", stagesSkipped: 0, usage: { counts: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } },
    delivery: { stagesTotal: 17, stagesCompleted: 17, stagesSkipped: 16, unitsTotal: 2, unitsBuilt: 0, revisionCycles: 1, reviewPasses: 16, answeredQuestions: 0 } };
  const facts = portfolioFacts(intent, { entries: [{ text: "2026-10-21T00:00:00Z — Keep one constant" }] }, ledger);
  expect(facts.status).toBe("complete");
  expect(facts.skippedStages).toBe(16);
  expect(facts.unitsComplete).toBe(0);
  expect(facts.learningFound).toBe(true);
  expect(facts.sensorFailedThenPassed).toBeNull();
  expect(facts.tokens).toEqual({ input: 1, output: 2, cacheRead: 3, cacheWrite: 4 });
});
