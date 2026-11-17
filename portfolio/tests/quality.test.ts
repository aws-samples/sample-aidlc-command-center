// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { iso } from "../src/util.ts";
import { derive } from "../src/derive.ts";
import { sealSnapshot, validateSnapshot } from "../src/contract.ts";
import { basic, fixture } from "./helpers.ts";

test("impossible calendar dates and 24-hour rollover are unusable clocks", () => {
  expect(iso("2026-02-30T10:00:00Z")).toBeNull();
  expect(iso("2026-09-30T24:00:00Z")).toBeNull();
  expect(iso("2024-02-29T10:00:00Z")).toBe("2024-02-29T10:00:00.000Z");
});
test("unattributed gates cannot become a zero wait total", () => {
  const r = derive(fixture([basic[0], { type: "STAGE_AWAITING_APPROVAL", second: 5 }, { type: "GATE_APPROVED", second: 10 }, basic[5]]))[0];
  expect(r.gateWaitMs).toBeNull(); expect(r.coverage.gates).toBe("partial");
});
test("a sensor with no registered check identity cannot be a verified pass", () => {
  const fields = { "Fire id": "12345678", "Stage slug": "code-generation", "Output path": "out.md" };
  const r = derive(fixture([basic[0], { type: "SENSOR_FIRED", second: 1, fields }, { type: "SENSOR_PASSED", second: 2, fields }, basic[5]]))[0];
  expect(r.sensors[0].status).toBe("unverified");
});
test("unsupported and restricted empty families remain explicitly unavailable", () => {
  const s = fixture(basic);
  s.coverage.sensors = "unsupported"; s.coverage.artifacts = "restricted";
  const r = derive(sealSnapshot(s))[0];
  expect(r.coverage.sensors).toBe("unsupported"); expect(r.coverage.artifacts).toBe("restricted");
});
test("declaring restriction cannot conceal included evidence", () => {
  const s = fixture(basic); s.coverage.stages = "restricted";
  expect(() => validateSnapshot(s)).toThrow("Restricted evidence");
});
