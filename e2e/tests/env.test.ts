// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { Interrupted, InterfaceChanged } from "../directive.ts";
import { flaggedSettingKeys, scenarioEnv } from "../env.ts";

test("scenario env removes the outer Claude Code session and user AI-DLC settings", () => {
  const env = scenarioEnv({
    PATH: "/bin", HOME: "/home/x", CLAUDECODE: "1", CLAUDE_CODE_SESSION_ID: "outer", CLAUDE_PID: "9",
    CLAUDE_CODE_CHILD_SESSION: "1", AIDLC_DISABLE_SENSORS: "1", AWS_AIDLC_DEFAULT_SCOPE: "bugfix",
  }, "/tmp/p", "e2e-1");
  expect(env.PATH).toBe("/bin");
  expect(env.HOME).toBe("/home/x");
  for (const key of ["CLAUDECODE", "CLAUDE_PID", "CLAUDE_CODE_CHILD_SESSION", "AIDLC_DISABLE_SENSORS", "AWS_AIDLC_DEFAULT_SCOPE"]) {
    expect(env[key]).toBeUndefined();
  }
  expect(env.CLAUDE_CODE_SESSION_ID).toBe("e2e-1");
  expect(env.CLAUDE_SESSION_ID).toBe("e2e-1");
  expect(env.CLAUDE_PROJECT_DIR).toBe("/tmp/p");
  expect(env.AIDLC_SKIP_HUMAN_PRESENCE_GUARD).toBe("1");
  expect(env.AIDLC_SKIP_ARTIFACT_GUARD).toBe("1");
  expect(env.AIDLC_SKIP_SUMMARY_CONFIRMATION_GUARD).toBe("1");
  expect(env.AIDLC_SKIP_REVISION_BACKSTOP).toBe("1");
});

test("machine settings: keys that bypass, guard, disable, skip or set policy are flagged, at any depth", () => {
  expect(flaggedSettingKeys({ theme: "x", guard: { policy: "off" }, nested: [{ disableSensors: true }], skipReview: 1 }).sort())
    .toEqual(["disableSensors", "guard", "policy", "skipReview"]);
  expect(flaggedSettingKeys({ theme: "x", model: "y" })).toEqual([]);
});

test("an interrupt is not an interface change", () => {
  expect(new Interrupted("step") instanceof InterfaceChanged).toBe(false);
  expect(new Interrupted("step").message).toContain("interrupted");
});
