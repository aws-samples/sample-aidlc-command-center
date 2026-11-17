// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { InterfaceChanged } from "../directive.ts";
import { compareFacts, deriveUnits, expectedFacts, type Ledger } from "../ledger.ts";

const ledger: Ledger = {
  aidlcVersion: "2.11.1", project: "/tmp/p", intentDir: "261021-greeting", scope: "classic",
  plannedStages: 17, totalStages: 33, doneStages: 17, skippedStages: 16, completed: [], units: ["greeting-api", "greeting-ui"],
  rejected: [{ stage: "requirements-analysis", reason: "Add error handling" }],
  sensor: { stage: "requirements-analysis", id: "required-sections", failedThenPassed: true },
  questionsAnswered: 4, reviewsReady: 16, learning: { stage: "delivery-planning", text: "Keep one greeting constant" },
  tokens: { input: 14000, output: 1400, cacheRead: 28000, cacheWrite: 700 }, commit: "abc",
};

test("expected facts follow the ledger", () => {
  const facts = expectedFacts(ledger);
  expect(facts.status).toBe("complete");
  expect(facts.doneStages).toBe(17);
  expect(facts.skippedStages).toBe(16);
  expect(facts.unitsComplete).toBe(2);
  expect(facts.rejections).toBe(1);
});

test("a view that disagrees produces one mismatch per field; only by-design nulls are unchecked", () => {
  const actual = { ...expectedFacts(ledger), unitsComplete: 0, questionsAnswered: 0, sensorFailedThenPassed: null, unparsed: null };
  const { mismatches, notChecked } = compareFacts("portfolio", expectedFacts(ledger), actual, ["sensorFailedThenPassed", "unparsed"]);
  expect(mismatches.map(m => m.field).sort()).toEqual(["questionsAnswered", "unitsComplete"]);
  expect(notChecked).toEqual(["sensorFailedThenPassed", "unparsed"]);
});

test("a null that is not declared by design is a missing mismatch", () => {
  const actual = { ...expectedFacts(ledger), tokens: null, reviewsReady: null };
  const { mismatches, notChecked } = compareFacts("portfolio", expectedFacts(ledger), actual, []);
  expect(notChecked).toEqual([]);
  expect(mismatches.map(m => [m.field, m.actual])).toEqual([["reviewsReady", "missing"], ["tokens", "missing"]]);
  expect(mismatches[1]!.expected).toEqual(ledger.tokens);
});

test("identical facts produce no mismatches", () => {
  expect(compareFacts("engineering", expectedFacts(ledger), expectedFacts(ledger), ["questionsAnswered"]).mismatches).toEqual([]);
});

test("units are derived from the @unit suffixes of completed stages", () => {
  const completed = ["requirements-analysis", "code-generation@greeting-api", "code-generation@greeting-ui", "build-and-test@greeting-api"];
  expect(deriveUnits(completed, ["greeting-api", "greeting-ui"])).toEqual(["greeting-api", "greeting-ui"]);
});

test("units that differ from the designed ones throw InterfaceChanged", () => {
  expect(() => deriveUnits(["code-generation@greeting-api"], ["greeting-api", "greeting-ui"])).toThrow(InterfaceChanged);
  expect(() => deriveUnits(["code-generation@a", "code-generation@b", "x@c"], ["a", "b"])).toThrow(InterfaceChanged);
});
