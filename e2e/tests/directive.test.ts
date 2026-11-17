// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { tokenize } from "../directive.ts";

test("tokenize drops the aidlc engine prefix and keeps quoted words together", () => {
  expect(tokenize("aidlc engine orchestrate report --stage s --result rejected --reason 'Add error handling'"))
    .toEqual(["orchestrate", "report", "--stage", "s", "--result", "rejected", "--reason", "Add error handling"]);
  expect(tokenize(`aidlc engine log decision --decision "Use this?" --options "Approve,Request Changes"`))
    .toEqual(["log", "decision", "--decision", "Use this?", "--options", "Approve,Request Changes"]);
});

test("tokenize keeps commands that do not start with aidlc engine intact", () => {
  expect(tokenize("intent switch 261021-x")).toEqual(["intent", "switch", "261021-x"]);
});
