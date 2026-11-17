// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { checkDrift } from "../drift.ts";

const state = "- **Current Stage**: build-and-test\n- **Scope**: classic\n- **Depth**: Standard\n- **Start Date**: 2026-10-21T00:00:00Z\n- [x] requirements-analysis — EXECUTE\n- [ ] market-research — SKIP\n";
const block = (event: string, fields = "") => `## ${event}\n**Event**: ${event}\n**Timestamp**: 2026-10-21T00:00:00Z\n${fields}---\n`;
const audit = block("STAGE_COMPLETED", "**Stage**: requirements-analysis\n**Tokens In**: 10\n") + block("WORKFLOW_COMPLETED");
const known = new Set(["STAGE_COMPLETED", "WORKFLOW_COMPLETED"]);

test("known events and complete state produce no drift", () => {
  expect(checkDrift(audit, state, 2, known)).toEqual({ warnings: [], failures: [] });
});

test("an unknown lifecycle event fails; an unknown other event warns", () => {
  const drift = checkDrift(audit + block("STAGE_PAUSED") + block("TELEMETRY_SENT"), state, 2, known);
  expect(drift.failures).toEqual(["Unknown lifecycle event STAGE_PAUSED"]);
  expect(drift.warnings).toEqual(["Unknown event TELEMETRY_SENT"]);
});

test("a missing state field, changed plan rows, or missing token fields fail", () => {
  const drift = checkDrift(block("STAGE_COMPLETED", "**Stage**: x\n"), state.replace("- **Depth**: Standard\n", ""), 33, known);
  expect(drift.failures).toEqual([
    "State field Depth is missing",
    "Plan rows: found 2, expected 33",
    "No STAGE_COMPLETED carries Tokens In",
  ]);
});

test("event names containing digits are read whole", () => {
  const drift = checkDrift(audit + block("STAGE_V2_PAUSED") + block("TELEMETRY_V2"), state, 2, known);
  expect(drift.failures).toEqual(["Unknown lifecycle event STAGE_V2_PAUSED"]);
  expect(drift.warnings).toEqual(["Unknown event TELEMETRY_V2"]);
});

test("STAGE_COMPLETED is matched by exact type", () => {
  const withoutStage = checkDrift(block("STAGE_COMPLETED", "**Tokens In**: 1\n"), state, 2, known);
  expect(withoutStage.failures).toEqual(["A STAGE_COMPLETED has no Stage field"]);
  const lookalike = checkDrift(audit + block("STAGE_COMPLETED_LATE"), state, 2, new Set([...known, "STAGE_COMPLETED_LATE"]));
  expect(lookalike.failures).toEqual([]);
});
