// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { learningsDownload, learningsMarkdown, type LearningsExport } from "../shared/learnings-export.ts";

test("Markdown preserves source wording without allowing it to close a text block or become markup", () => {
  const text = "Recorded text\n```text\n# A source heading\n````\n<script>source()</script>";
  const data: LearningsExport = {
    schemaVersion: 1, view: "engineering", basis: "local-files", generatedAt: "2026-11-17T12:00:00Z",
    scope: "All intents", filters: {}, issues: [], repositories: [],
    entries: [{
      id: "one", kind: "note", category: "tradeoff", scope: "stage", text, redacted: false, shortened: false,
      workspace: { id: "workspace", name: "<script>workspace</script>", directory: "." },
      space: { id: "space", name: "default" }, intent: { id: "intent", name: "One" },
      repository: null, stage: "design", unit: null, cid: null, learnedOn: null,
      source: { path: "aidlc/memory.md", line: 2, commit: null },
    }],
  };
  const md = learningsMarkdown(data);
  expect(md).toContain("`````text\n" + text + "\n`````");
  expect(md).toContain("Workspace: \\<script\\>workspace\\</script\\>");
  expect(md).toContain("Source: aidlc/memory.md:2");
});

test("empty downloads retain scope, collection issues and safe distinct filenames", async () => {
  const data: LearningsExport = {
    schemaVersion: 1, view: "portfolio", basis: "committed-memory", generatedAt: "2026-11-17T12:00:00.000Z",
    scope: "Search with no matches", filters: { q: "missing" }, entries: [],
    issues: [{ source: "workspace/memory.md", message: "Source unavailable." }], repositories: [],
  };
  const response = learningsDownload(data, "markdown");
  expect(response.headers.get("X-Export-Entries")).toBe("0");
  expect(response.headers.get("X-Export-Issues")).toBe("1");
  expect(response.headers.get("Content-Disposition")).toContain("portfolio-filtered-2026-11-17T12-00-00-000Z.md");
  const text = await response.text();
  expect(text).toContain("No learnings were found");
  expect(text).toContain("This export may be incomplete");
  expect(learningsDownload({ ...data, filters: {} }, "json").headers.get("Content-Disposition")).toContain("all-workspaces");
  expect(learningsDownload({ ...data, generatedAt: "2026-11-17T12:00:01.000Z" }, "markdown").headers.get("Content-Disposition"))
    .not.toBe(response.headers.get("Content-Disposition"));
});
