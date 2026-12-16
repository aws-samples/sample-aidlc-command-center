// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { settingCommands } from "../ui/src/intent/settingCommands";

test("on/off levers offer the other value", () => {
  expect(settingCommands("Plan Approval", "on")).toEqual(["/aidlc --plan-approval off"]);
  expect(settingCommands("Sensors", "off")).toEqual(["/aidlc --sensors on"]);
});
test("multi-value levers offer every value but the current one, case-insensitively", () => {
  expect(settingCommands("Depth", "Standard")).toEqual(["/aidlc --depth minimal", "/aidlc --depth comprehensive"]);
  expect(settingCommands("Guard Policy", "off")).toEqual(["/aidlc --guard-policy strict", "/aidlc --guard-policy relaxed"]);
  expect(settingCommands("Review Override", "")).toEqual(["/aidlc --review none", "/aidlc --review advisory", "/aidlc --review adversarial"]);
});
test("scope takes a plan name; settings without an /aidlc flag have no command", () => {
  expect(settingCommands("Scope", "poc")).toEqual(["/aidlc --scope <plan>"]);
  expect(settingCommands("Project Type", "Greenfield")).toBeNull();
  expect(settingCommands("Construction Verification Command", "make check")).toBeNull();
});
