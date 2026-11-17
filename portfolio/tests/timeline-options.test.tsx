// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { test, expect } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { timelineMilestones, timelineSpans } from "../ui/src/views/TimelineOptions";
import { TokenOverview, tokenOverviewState } from "../ui/src/views/UsageOverview";

// Ported from the vanilla modules' test: the pure helpers keep their names,
// and the overview renders through React instead of returning a string.
const renderTokenOverview = (data: any, params: URLSearchParams) =>
  renderToStaticMarkup(<TokenOverview data={data} params={params}
    onOpenModal={() => {}} onCloseModal={() => {}} onUpdate={() => {}} />);

const event = (type: string, hour: number, fields: Record<string, string> = {}, extra: Record<string, unknown> = {}) => ({
  id: `${type}-${hour}`, type, at: `2026-10-08T${String(hour).padStart(2, "0")}:00:00.000Z`, fields, ...extra
});

test("timeline milestones distinguish captured decisions, approvals, and explicitly blocking checks", () => {
  const intent = { evidence: [
    event("DECISION_RECORDED", 1, { Decision: "An option was discussed" }),
    event("STAGE_AWAITING_APPROVAL", 2),
    event("GATE_APPROVED", 3),
    event("SENSOR_FAILED", 4, { "Gate effect": "non-blocking" }),
    event("SENSOR_FAILED", 5, { "Gate effect": "blocking" }),
    event("WORKFLOW_COMPLETED", 6, { Workflow: "single-stage:review" }),
    event("REVIEW_COMPLETED", 7, { Verdict: "UNKNOWN" })
  ] };
  expect(timelineMilestones(intent).map(e => [e.type, e.label])).toEqual([
    ["STAGE_AWAITING_APPROVAL", "Approval requested"],
    ["GATE_APPROVED", "Gate approved"],
    ["SENSOR_FAILED", "Blocking check failed"]
  ]);
});

test("phase visits stay separate on re-entry and stop at observed events, including incomplete boundaries", () => {
  const intent = { evidence: [
    event("PHASE_STARTED", 1, { Phase: "inception" }),
    event("PHASE_COMPLETED", 2, { "From phase": "inception" }),
    event("PHASE_STARTED", 4, { Phase: "inception" }),
    event("STAGE_STARTED", 5, {}, { stage: "application-design" }),
    event("STAGE_STARTED", 6, {}, { stage: "unknown-stage" }),
    event("PHASE_COMPLETED", 7, { "From phase": "ideation", Workflow: "single-stage:review" })
  ] };
  const spans = timelineSpans(intent);
  expect(spans).toHaveLength(2);
  expect(spans[0]).toMatchObject({ start: intent.evidence[0].at, end: intent.evidence[1].at, completed: true });
  expect(spans[1]).toMatchObject({ start: intent.evidence[2].at, end: intent.evidence[3].at });
  expect(spans[1].completed).not.toBe(true);
});

test("workspace heatmap sums distinct child-space intents once and preserves missing token counts", () => {
  const workspace = { id: "workspace-one", name: "Commerce", directory: ".", repositoryId: "repo-one", repositoryName: "Commerce" };
  const intent = (space: string, value: number | null) => ({
    intentId: space, workspaceId: workspace.id, workspaceContext: workspace, spaceId: space,
    repositoryId: "repo-one", repositoryName: "Commerce",
    usage: { counts: { input: value, output: null, cacheRead: null, cacheWrite: null },
      phases: [{ key: "construction", counts: { input: value } }] }
  });
  const html = renderTokenOverview({
    workspaces: [workspace], intents: [intent("default", 100), intent("team", 250), intent("unknown", null)],
    tokenWindow: { period: "all", label: "All time" }, scope: { workspaceIds: [workspace.id] }
  }, new URLSearchParams());
  expect(html.match(/data-token-workspace=/g)).toHaveLength(1);
  expect(html).toContain("350 tokens · 2 contributing intents");
  expect(html).toContain("2 of 3 intents report input tokens");
  expect(html).toContain('scope="col">Workspace</th>');
  expect(html).toContain("0 of 3 intents report output tokens");
  expect(html).not.toContain('data-token-space=');
});

// A custom token range is forwarded to the server, which rejects anything but
// two real dates in order and so errored the whole portfolio view. A broken or
// hand-edited link now falls back to all time instead.
test("a custom token range without two valid, ordered dates falls back to all time", () => {
  const state = (search: string) => tokenOverviewState(new URLSearchParams(search));
  expect(state("tokenPeriod=custom")).toMatchObject({ tokenPeriod: "all", tokenFrom: "", tokenTo: "" });
  expect(state("tokenPeriod=custom&tokenFrom=2026-10-01")).toMatchObject({ tokenPeriod: "all" });
  expect(state("tokenPeriod=custom&tokenFrom=2026-02-30&tokenTo=2026-03-02")).toMatchObject({ tokenPeriod: "all" });
  expect(state("tokenPeriod=custom&tokenFrom=2026-10-09&tokenTo=2026-10-01")).toMatchObject({ tokenPeriod: "all" });
  expect(state("tokenPeriod=custom&tokenFrom=10/01/2026&tokenTo=2026-10-09")).toMatchObject({ tokenPeriod: "all" });
});

test("a valid custom token range is kept as given", () => {
  expect(tokenOverviewState(new URLSearchParams("tokenPeriod=custom&tokenFrom=2026-10-01&tokenTo=2026-10-09")))
    .toMatchObject({ tokenPeriod: "custom", tokenFrom: "2026-10-01", tokenTo: "2026-10-09" });
  expect(tokenOverviewState(new URLSearchParams("tokenPeriod=custom&tokenFrom=2026-10-01&tokenTo=2026-10-01")))
    .toMatchObject({ tokenPeriod: "custom" });
});
