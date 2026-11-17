// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Nav } from "../ui/src/chrome/Shell";
import { phaseLabel, stateLabel } from "../ui/src/format";
import { attentionFilePath } from "../ui/src/views/AttentionView";
import { deliveryFilePath, resolveFileByPath } from "../ui/src/views/DeliveryView";
import { learningEntryPath } from "../ui/src/views/LearningsView";
import { PreviewPageNav } from "../ui/src/views/NavigationPreview";

const files = [
  { id: "1", path: "aidlc/a/questions.md" },
  { id: "2", path: "aidlc/b/questions.md" },
  { id: "3", path: "aidlc/a/plan.md" },
  { id: "4", path: "questions.md" },
];

test("an exact path match wins over suffix matches", () => {
  expect(resolveFileByPath(files, "questions.md")?.id).toBe("4");
});

test("a suffix shared by several files leaves the reference unresolved", () => {
  expect(resolveFileByPath(files.slice(0, 3), "questions.md")).toBeUndefined();
});

test("a suffix matched by exactly one file resolves to it", () => {
  expect(resolveFileByPath(files, "plan.md")?.id).toBe("3");
  expect(resolveFileByPath(files, "b/questions.md")?.id).toBe("2");
  expect(resolveFileByPath(files, "missing.md")).toBeUndefined();
});

test("a suffix must start at a path segment boundary", () => {
  expect(resolveFileByPath([{ id: "x", path: "aidlc/myplan.md" }], "plan.md")).toBeUndefined();
});

test("unknown states and phases fall back to a readable label, never undefined", () => {
  expect(stateLabel("awaiting_approval")).toBe("Awaiting decision");
  expect(stateLabel("on_hold")).toBe("On Hold");
  expect(phaseLabel("construction")).toBe("Construction");
  expect(phaseLabel("post-launch")).toBe("Post Launch");
  expect(phaseLabel("post-launch")).not.toContain("undefined");
});

test("ids with path and query characters are encoded as single path segments", () => {
  const id = "a/b?c#d";
  const encoded = "a%2Fb%3Fc%23d";
  expect(deliveryFilePath(id, id)).toBe(`/api/leadership/intents/${encoded}/files/${encoded}`);
  expect(attentionFilePath(id, id)).toBe(`/api/leadership/intents/${encoded}/attention-files/${encoded}`);
  expect(learningEntryPath(id)).toBe(`/api/leadership/learnings/${encoded}`);
  const url = new URL(deliveryFilePath(id, "f") + "?checkpoint=x", "http://localhost");
  expect(url.pathname).toBe(`/api/leadership/intents/${encoded}/files/f`);
  expect(url.hash).toBe("");
});

test("on the attention view the Workspaces nav link stays active but is not the current page", () => {
  for (const markup of [
    renderToStaticMarkup(<PreviewPageNav view="attention" portfolioHref="#view=portfolio" />),
    renderToStaticMarkup(<Nav view="attention" portfolioHref="#view=portfolio" />),
  ]) {
    expect(markup).toContain(`class="nav-item active"`);
    expect(markup).not.toContain("aria-current");
  }
  const workspaces = renderToStaticMarkup(<PreviewPageNav view="workspaces" portfolioHref="#view=portfolio" />);
  expect(workspaces).toMatch(/class="nav-item active" aria-current="page"/);
});
