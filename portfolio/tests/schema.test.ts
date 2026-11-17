// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import schema from "../schema/aidlc-evidence.v1.schema.json";
import { basic, fixture } from "./helpers.ts";

test("portable reports validate with an independent JSON Schema 2020-12 reader", () => {
  const ajv = new Ajv2020({ allErrors: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  const report = fixture(basic);
  expect(validate(report), JSON.stringify(validate.errors)).toBe(true);
  const invalid = structuredClone(report) as any;
  invalid.events[0].fields.Request = "excluded conversation";
  expect(validate(invalid)).toBe(false);
  const followUp = fixture([{ type: "WORKFLOW_STARTED", second: 0 }, { type: "STAGE_AWAITING_APPROVAL", second: 1,
    fields: { Stage: "application-design", Reason: "Policy approval needed.", "Decision needed": "Choose a retry policy.", Owner: "Product" } },
    { type: "GATE_REJECTED", second: 2, fields: { Stage: "application-design", Feedback: "Clarify the retry policy." } }]);
  expect(validate(followUp), JSON.stringify(validate.errors)).toBe(true);
});
