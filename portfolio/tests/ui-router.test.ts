// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { resolveView } from "../ui/src/App";
import { href, paramsOf } from "../ui/src/router";
import { inWorkspaceArea } from "../ui/src/chrome/Shell";

const view = (search: Record<string, string>) => resolveView(new URLSearchParams(search));

// These aliases are live bookmark targets carried over from the vanilla
// router. Dropping one silently sends a saved link to the wrong view, which no
// other test would notice: the first React port of this function kept two of
// the nine and still passed the whole suite.
test("every legacy view alias still resolves", () => {
  expect(view({ view: "github" })).toBe("connect");
  expect(view({ view: "sources" })).toBe("repositories");
  expect(view({ view: "work" })).toBe("intents");
  expect(view({ view: "workflow" })).toBe("intent");
  expect(view({ view: "reports" })).toBe("portfolio");
  expect(view({ view: "activity" })).toBe("sessions");
  expect(view({ view: "spaces" })).toBe("workspaces");
  expect(view({ view: "visual-options" })).toBe("portfolio");
  expect(view({ view: "intent-options" })).toBe("intents");
});

test("an absent view falls back to the portfolio home", () => {
  expect(view({})).toBe("portfolio");
  expect(view({ view: "" })).toBe("portfolio");
});

test("a canonical view name passes through untouched", () => {
  for (const name of ["portfolio", "intents", "intent", "learnings", "attention", "connect", "sessions", "workspace", "space", "guide"]) {
    expect(view({ view: name })).toBe(name);
  }
});

test("initiative resolves by the shape of its id", () => {
  // A 64-char digest is an old bookmark for a workflow; namespaced group ids
  // are genuine initiatives.
  expect(view({ view: "initiative", id: "a".repeat(64) })).toBe("intent");
  expect(view({ view: "initiative", id: "grp-1" })).toBe("initiative");
  expect(view({ view: "initiative" })).toBe("initiative");
  expect(view({ view: "initiative", id: "A".repeat(64) })).toBe("initiative"); // digests are lowercase
});

// The workspace area decides two things: whether the sidebar renders, and
// whether the top nav shows Workspaces as active. "intent" was missing from
// the first React version of this set, which quietly stripped the sidebar from
// the intent checkpoint page.
test("the workspace area covers every view the vanilla set did", () => {
  for (const name of ["workspaces", "workspace", "space", "intents", "intent", "sessions", "initiatives", "initiative", "attention"]) {
    expect(inWorkspaceArea(name)).toBe(true);
  }
});

test("views outside the workspace area stay outside it", () => {
  for (const name of ["portfolio", "learnings", "learning-options", "repositories", "connect", "guide", "timeline-options"]) {
    expect(inWorkspaceArea(name)).toBe(false);
  }
});

test("href drops empty values and round-trips through paramsOf", () => {
  expect(href("intents", { q: "pay", page: 2 })).toBe("#view=intents&q=pay&page=2");
  expect(href("intents", { q: "", page: null, limit: undefined })).toBe("#view=intents");
  const params = paramsOf(href("intent", { id: "abc" }));
  expect(params.get("view")).toBe("intent");
  expect(params.get("id")).toBe("abc");
});

// Every anchor in the UI takes its href from href(). Semgrep's react-href-var
// rule flags those anchors because a javascript: URI in a variable href runs
// script. href() rules that out: it always returns a same-page fragment, and
// hostile ids from repository data stay encoded inside it.
test("href() only ever produces a same-page fragment, even for hostile values", () => {
  for (const hostile of ["javascript:alert(1)", " javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "//evil.example", "#x\"><script>"]) {
    const link = href(hostile, { id: hostile, initiative: hostile });
    expect(link.startsWith("#view=")).toBe(true);
    expect(link).not.toContain(":");
    expect(new URL(link, "http://127.0.0.1:4380/").origin).toBe("http://127.0.0.1:4380");
    expect(paramsOf(link).get("id")).toBe(hostile);
  }
});
