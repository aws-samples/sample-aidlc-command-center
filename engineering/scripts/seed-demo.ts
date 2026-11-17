#!/usr/bin/env bun
// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Seed an illustrative Engineering-view demo: three AIDLC workspaces and 18 intents under `<dir>`, timestamped
// relative to now, plus a settings file that points at them. Every name, path and number is synthetic.
// Usage: bun scripts/seed-demo.ts [dir]   (default .data-demo; `bun run demo [dir]`)
import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

/** Present in every seeded demo folder; the seeder refuses to clear a non-empty folder without it. */
export const MARKER = ".aidlc-demo";
export const DEMO_WORKSPACES = ["payments-platform", "field-ops-app", "warehouse-pipelines"] as const;
/** The intent the live simulator appends to. */
export const ACTIVE_INTENT = { ws: "payments-platform", dir: "261007-refund-automation", shard: "devbox-3f9a1c2b7d4e.md" };

const STAGES: [slug: string, name: string, phase: string, lead: string][] = [
  ["workspace-scaffold", "Workspace Scaffold", "initialization", "orchestrator"],
  ["state-init", "State Initialization", "initialization", "orchestrator"],
  ["intent-capture", "Intent Capture & Framing", "ideation", "aidlc-product-agent"],
  ["market-research", "Market Research", "ideation", "aidlc-product-agent"],
  ["feasibility", "Feasibility & Constraints", "ideation", "aidlc-architect-agent"],
  ["scope-definition", "Scope Definition", "ideation", "aidlc-product-agent"],
  ["requirements-analysis", "Requirements Analysis", "inception", "aidlc-product-agent"],
  ["user-stories", "User Stories", "inception", "aidlc-design-agent"],
  ["application-design", "Application Design", "inception", "aidlc-architect-agent"],
  ["units-generation", "Units Generation", "inception", "aidlc-architect-agent"],
  ["delivery-planning", "Delivery Planning", "inception", "aidlc-delivery-agent"],
  ["functional-design", "Functional Design", "construction", "aidlc-architect-agent"],
  ["nfr-requirements", "NFR Requirements", "construction", "aidlc-architect-agent"],
  ["nfr-design", "NFR Design", "construction", "aidlc-architect-agent"],
  ["infrastructure-design", "Infrastructure Design", "construction", "aidlc-aws-platform-agent"],
  ["code-generation", "Code Generation", "construction", "aidlc-developer-agent"],
  ["build-and-test", "Build and Test", "construction", "aidlc-quality-agent"],
  ["ci-pipeline", "CI Pipeline", "construction", "aidlc-pipeline-deploy-agent"],
  ["deployment-execution", "Deployment Execution", "operation", "aidlc-pipeline-deploy-agent"],
  ["observability-setup", "Observability Setup", "operation", "aidlc-operations-agent"],
];
const SLUGS = STAGES.map((s) => s[0]);
const PHASE_DIR = Object.fromEntries(STAGES.map(([slug, , phase]) => [slug, phase]));
const LEAD = Object.fromEntries(STAGES.map(([slug, , , lead]) => [slug, lead]));
const GRAPH = STAGES.map(([slug, name, phase, lead], i) => ({ slug, name, phase, lead_agent: lead, number: i + 1 }));

const MIN = 60_000;
/** Hooks that write a heartbeat (sync-workflow-state is left out: its event rarely happens in a demo run). */
const HEARTBEATS = ["write-audit-log", "run-sensors", "record-human-turn", "rebuild-stage-graph", "plan-approval-guard", "review-freeze", "reviewer-scope", "session-start", "session-end", "validate-state", "log-subagent", "continue-workflow"];
const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d+Z$/, "Z");
const day = (ms: number) => iso(ms).slice(0, 10);
const hex = (s: string, n: number) => createHash("sha256").update(s).digest("hex").slice(0, n);
const uuidOf = (ws: string, slug: string) => `0199c0de-${hex(ws, 4)}-7000-8000-${hex(`${ws}/${slug}`, 12)}`;

/** One audit entry on an intent's own clock: `t` minutes after the intent's first event. */
type Ev = { t: number; event: string; f?: Record<string, string> };
/** `body` may be built from the intent's clock (`iso` of an intent-relative minute), for files that hold a timestamp. */
interface FileSpec { body: string | ((isoAt: (t: number) => string) => string); t: number }
interface Intent {
  ws: string; dir: string; slug: string; title: string; scope: string; depth: string;
  registry: "in-flight" | "complete" | "archived" | "parked";
  skip: string[]; done: string[]; current: string | null;
  events: Ev[];
  /** How long ago the last event was, in ms. */
  lastAgo: number;
  files: Record<string, FileSpec>;
  directive?: { body: object; t: number };
  /** Write a usage-ledger entry for this intent (the workspace must have a ledger). */
  ledger: boolean;
  reviewRecords?: Record<string, object>;
  /** Extra `- **Field**: value` lines under Current Status (e.g. the Construction autonomy mode). */
  stateExtra?: string[];
  /**
   * The workspace's active intent (its `active-intent` cursor). Only it carries hook heartbeats, as on the one machine
   * that runs it; `hookLag` minutes behind the last stage or gate entry makes them stale (a hard stop past 5).
   */
  active?: boolean; hookLag?: number;
}

function block(ts: string, event: string, fields: Record<string, string> = {}): string {
  const lines = [`## ${event}`, `**Timestamp**: ${ts}`, `**Event**: ${event}`, ...Object.entries(fields).map(([k, v]) => `**${k}**: ${v.replace(/\n/g, "\\n")}`)];
  return `\n${lines.join("\n")}\n\n---\n`;
}
export const auditBlock = block;

/** A plain stage run: start, an artifact, an optional review and gate, completion. Returns the end time. */
function stage(evs: Ev[], t: number, slug: string, o: { art?: string; review?: boolean; gate?: boolean; dur?: number; tokens?: [number, number] } = {}): number {
  const dur = o.dur ?? 20;
  evs.push({ t, event: "STAGE_STARTED", f: { Stage: slug, Agent: LEAD[slug]! } });
  if (o.art) evs.push({ t: t + Math.round(dur * 0.4), event: "ARTIFACT_CREATED", f: { Stage: slug, File: o.art, Tool: "Write" } });
  if (o.review) evs.push({ t: t + Math.round(dur * 0.8), event: "REVIEW_COMPLETED", f: { Stage: slug, Verdict: "READY", Reviewer: reviewerOf(slug), Iteration: "1" } });
  if (o.gate !== false) {
    evs.push({ t: t + Math.round(dur * 0.85), event: "STAGE_AWAITING_APPROVAL", f: { Stage: slug } });
    evs.push({ t: t + dur, event: "GATE_APPROVED", f: { Stage: slug, "User Input": "Approve" } });
  }
  evs.push({ t: t + dur, event: "STAGE_COMPLETED", f: { Stage: slug, ...(o.tokens ? { "Tokens In": String(o.tokens[0]), "Tokens Out": String(o.tokens[1]) } : {}) } });
  return t + dur + 2;
}
const reviewerOf = (slug: string) => (["intent-capture", "scope-definition", "requirements-analysis", "user-stories"].includes(slug) ? "aidlc-product-lead-agent" : "aidlc-architecture-reviewer-agent");
const unitStep = (evs: Ev[], t: number, stageSlug: string, unit: string, dur = 18, art?: string): number => {
  evs.push({ t, event: "UNIT_STARTED", f: { Stage: stageSlug, Unit: unit } });
  if (art) evs.push({ t: t + Math.round(dur / 2), event: "ARTIFACT_CREATED", f: { Stage: stageSlug, Unit: unit, File: art, Tool: "Write" } });
  evs.push({ t: t + dur, event: "UNIT_COMPLETED", f: { Stage: stageSlug, Unit: unit } });
  return t + dur + 2;
};
/** A record-relative path for an artifact: `<phase>/<stage>/<name>` or `construction/<unit>/<stage>/<name>`. */
const art = (slug: string, name: string, unit?: string) => (unit ? `construction/${unit}/${slug}/${name}` : `${PHASE_DIR[slug]}/${slug}/${name}`);

function stateMd(i: Intent, startIso: string): string {
  const rows = SLUGS.map((s) => (i.skip.includes(s) ? `- [ ] ${s} — SKIP` : `- [${i.done.includes(s) ? "x" : s === i.current ? "-" : " "}] ${s} — EXECUTE`));
  return `# AI-DLC State Tracking

## Project Information
- **Project**: ${i.title}
- **Scope**: ${i.scope}
- **Start Date**: ${startIso}

## Scope Configuration
- **Depth**: ${i.depth}
- **Test Strategy**: Standard

## Stage Progress
${rows.join("\n")}

## Current Status
- **Current Stage**: ${i.current ?? "complete"}
- **Status**: ${i.registry === "complete" || i.registry === "archived" ? "Complete" : "In progress"}
${(i.stateExtra ?? []).map((l) => `${l}\n`).join("")}`;
}

const md = (title: string, ...paras: string[]) => `# ${title}\n\n> Illustrative demo content. Not a real project.\n\n${paras.join("\n\n")}\n`;
const memory = (o: { interpretations?: string[]; deviations?: string[]; tradeoffs?: string[]; open?: string[] }) =>
  `# Stage memory\n\n## Interpretations\n${(o.interpretations ?? []).map((x) => `- ${x}`).join("\n")}\n\n## Deviations\n${(o.deviations ?? []).map((x) => `- ${x}`).join("\n")}\n\n## Tradeoffs\n${(o.tradeoffs ?? []).map((x) => `- ${x}`).join("\n")}\n\n## Open questions\n${(o.open ?? []).map((x) => `- ${x}`).join("\n")}\n`;

// ─── The six rich intents ────────────────────────────────────────────────────────────────────────

/** Active, in Construction: units (one inferred), reviews with findings, a redo, an overnight park, every decision shape. */
function refundAutomation(): Intent {
  const e: Ev[] = []; const files: Record<string, FileSpec> = {};
  const put = (path: string, t: number, body: string) => { files[path] = { body, t }; };
  e.push({ t: 0, event: "SESSION_STARTED", f: { Session: "s-01" } }, { t: 1, event: "WORKFLOW_STARTED", f: { Scope: "feature" } });
  let t = stage(e, 2, "workspace-scaffold", { gate: false, dur: 4 });
  t = stage(e, t, "state-init", { gate: false, dur: 2 });
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "intent-capture", Agent: LEAD["intent-capture"]! } });
  const intentArt = art("intent-capture", "intent-statement.md");
  e.push({ t: t + 8, event: "ARTIFACT_CREATED", f: { Stage: "intent-capture", File: intentArt, Tool: "Write" } });
  e.push({ t: t + 20, event: "ARTIFACT_UPDATED", f: { Stage: "intent-capture", File: intentArt, Tool: "Edit" } });
  e.push({ t: t + 24, event: "REVIEW_COMPLETED", f: { Stage: "intent-capture", Verdict: "READY", Reviewer: "aidlc-product-lead-agent", Iteration: "1" } });
  e.push({ t: t + 25, event: "STAGE_AWAITING_APPROVAL", f: { Stage: "intent-capture" } });
  e.push({ t: t + 31, event: "GATE_APPROVED", f: { Stage: "intent-capture", "User Input": "Approve" } });
  e.push({ t: t + 31, event: "STAGE_COMPLETED", f: { Stage: "intent-capture" } });
  put(intentArt, t + 20, md("Intent: refund automation", "Support agents issue card and wallet refunds by hand today. Automate the common cases so a customer's refund starts within minutes, and route the rest to a reviewer.", "**Success measure:** 90% of eligible refunds start without manual work within 5 minutes of the request."));
  t += 32;
  // Feasibility: a plain agent ask, a questions file (multi-select, Other), then a batched ask.
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "feasibility", Agent: LEAD.feasibility! } });
  e.push({ t: t + 1, event: "DECISION_RECORDED", f: { Stage: "feasibility", Decision: "How would you like to answer the feasibility questions?", Options: "Guide me,I'll edit the file,Chat" } });
  e.push({ t: t + 2, event: "QUESTION_ANSWERED", f: { Stage: "feasibility", Details: "I'll edit the file" } });
  const fq = art("feasibility", "feasibility-questions.md");
  e.push({ t: t + 3, event: "ARTIFACT_CREATED", f: { Stage: "feasibility", File: fq, Tool: "Write" } });
  put(fq, t + 18, `# Feasibility questions

## Context
- **Intent**: Automate card and wallet refunds [from intent capture]
- **Constraint**: Refunds must start within the payment network's dispute window

## Question 1 — Which refund channels are in scope for V1? (select all that apply)
These decide which payment adapters the refund service has to call.

A. Bank transfer
B. Store credit
C. Card networks
D. Digital wallets
X. Other (please specify)

[Answer]: C, D

## Question 2 — Who approves partial refunds?

A. Nobody, they are automatic
B. The support agent who raised the request
C. A finance reviewer
X. Other (please specify)

[Answer]: X Finance lead approves anything over the daily limit; smaller ones are automatic

## Question 3 — Where does the refund ledger live?

A. In the payments database
B. In a separate ledger service
X. Other (please specify)

[Answer]: B
`);
  e.push({ t: t + 22, event: "DECISION_RECORDED", f: { Stage: "feasibility", Decision: "Questions 4-5: retry policy, idempotency key", Options: "Q4: Retry three times / Retry until cancelled; Q5: Order ID / Client-generated key" } });
  e.push({ t: t + 24, event: "QUESTION_ANSWERED", f: { Stage: "feasibility", Details: "Q4: Retry three times; Q5: Client-generated key" } });
  const fa = art("feasibility", "feasibility-assessment.md");
  e.push({ t: t + 28, event: "ARTIFACT_CREATED", f: { Stage: "feasibility", File: fa, Tool: "Write" } });
  put(fa, t + 28, md("Feasibility assessment", "**Verdict:** feasible for card networks and digital wallets in V1. Bank transfers need a partner contract and move to V2.", "| Risk | Likelihood | Mitigation |\n|---|---|---|\n| Network timeouts during refund | Medium | Retry three times with a client-generated idempotency key |\n| Partial refunds over the daily limit | Low | Route to the finance lead for approval |"));
  put(art("feasibility", "memory.md"), t + 30, memory({
    interpretations: ["\"Wallets\" means the two wallet providers the checkout already supports, not every wallet."],
    deviations: ["Bank transfers were moved to V2 after the partner contract question came back open."],
    tradeoffs: ["Three retries keep the refund inside the dispute window; unlimited retries risk double refunds."],
    open: ["Who owns the daily refund limit value?"],
  }));
  e.push({ t: t + 34, event: "REVIEW_COMPLETED", f: { Stage: "feasibility", Verdict: "READY", Reviewer: "aidlc-architecture-reviewer-agent", Iteration: "1" } });
  e.push({ t: t + 35, event: "STAGE_AWAITING_APPROVAL", f: { Stage: "feasibility" } });
  e.push({ t: t + 41, event: "GATE_APPROVED", f: { Stage: "feasibility", "User Input": "Approve" } });
  e.push({ t: t + 41, event: "STAGE_COMPLETED", f: { Stage: "feasibility" } });
  e.push({ t: t + 42, event: "RULE_LEARNED", f: { Stage: "feasibility", Heading: "Name the approver for every money movement", Destination: "project.md" } });
  t += 44;
  const scope = art("scope-definition", "scope.md");
  t = stage(e, t, "scope-definition", { art: scope, review: true, dur: 22 });
  put(scope, t - 10, md("Scope", "**In:** card-network and wallet refunds, partial refunds, an approval queue for the finance lead.", "**Out:** bank transfers, store credit, chargebacks."));
  const req = art("requirements-analysis", "requirements.md");
  t = stage(e, t, "requirements-analysis", { art: req, review: true, dur: 36 });
  put(req, t - 20, md("Requirements", "- **FR-1** A refund request for an eligible card or wallet payment starts within 5 minutes.\n- **FR-2** A partial refund over the daily limit waits for the finance lead's approval.\n- **FR-3** Every refund records who approved it.\n- **NFR-1** A refund is never issued twice for the same idempotency key."));
  // User stories: NOT-READY, then fixed.
  const us = art("user-stories", "stories.md");
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "user-stories", Agent: LEAD["user-stories"]! } });
  e.push({ t: t + 14, event: "ARTIFACT_CREATED", f: { Stage: "user-stories", File: us, Tool: "Write" } });
  e.push({ t: t + 34, event: "REVIEW_COMPLETED", f: { Stage: "user-stories", Verdict: "NOT-READY", Reviewer: "aidlc-product-lead-agent", Iteration: "1" } });
  e.push({ t: t + 44, event: "ARTIFACT_UPDATED", f: { Stage: "user-stories", File: us, Tool: "Edit" } });
  e.push({ t: t + 54, event: "REVIEW_COMPLETED", f: { Stage: "user-stories", Verdict: "READY", Reviewer: "aidlc-product-lead-agent", Iteration: "2" } });
  e.push({ t: t + 55, event: "STAGE_AWAITING_APPROVAL", f: { Stage: "user-stories" } });
  e.push({ t: t + 58, event: "GATE_APPROVED", f: { Stage: "user-stories", "User Input": "Approve" } });
  e.push({ t: t + 58, event: "STAGE_COMPLETED", f: { Stage: "user-stories" } });
  put(us, t + 44, md("User stories", "**US-1** As a support agent, I want an eligible refund to start automatically, so that the customer is not left waiting.\n\n- *Given* a captured card payment *When* the agent requests a full refund *Then* the refund starts within 5 minutes.", "**US-2** As the finance lead, I want to approve large partial refunds, so that the daily limit is respected."));
  t += 60;
  e.push({ t, event: "SESSION_ENDED", f: { Session: "s-01" } });
  // Day 2: application design (an unmatched answer), units generation, a redo, delivery planning, functional design.
  t += 780;
  e.push({ t, event: "SESSION_STARTED", f: { Session: "s-02" } });
  t += 1;
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "application-design", Agent: LEAD["application-design"]! } });
  e.push({ t: t + 2, event: "DECISION_RECORDED", f: { Stage: "application-design", Decision: "Which transport should carry refund events?", Options: "Managed queue,Event bus,Stream" } });
  e.push({ t: t + 9, event: "QUESTION_ANSWERED", f: { Stage: "application-design", Details: "Neither yet: prototype two of them behind a flag and decide after the load test" } });
  const ad = art("application-design", "application-design.md");
  e.push({ t: t + 29, event: "ARTIFACT_CREATED", f: { Stage: "application-design", File: ad, Tool: "Write" } });
  e.push({ t: t + 49, event: "REVIEW_COMPLETED", f: { Stage: "application-design", Verdict: "READY", Reviewer: "aidlc-architecture-reviewer-agent", Iteration: "1" } });
  e.push({ t: t + 51, event: "STAGE_AWAITING_APPROVAL", f: { Stage: "application-design" } });
  e.push({ t: t + 59, event: "GATE_APPROVED", f: { Stage: "application-design", "User Input": "Approve" } });
  e.push({ t: t + 59, event: "STAGE_COMPLETED", f: { Stage: "application-design" } });
  t += 61;
  const uow = art("units-generation", "unit-of-work.md");
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "units-generation", Agent: LEAD["units-generation"]! } });
  e.push({ t: t + 8, event: "ARTIFACT_CREATED", f: { Stage: "units-generation", File: uow, Tool: "Write" } });
  e.push({ t: t + 18, event: "STAGE_JUMPED", f: { Stage: "units-generation", Direction: "backward", Source: "units-generation", Target: "application-design", Details: "Ledger writes need their own unit; revisit the component split before generating units." } });
  t += 18;
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "application-design", Agent: LEAD["application-design"]! } });
  e.push({ t: t + 15, event: "ARTIFACT_UPDATED", f: { Stage: "application-design", File: ad, Tool: "Edit" } });
  e.push({ t: t + 20, event: "REVIEW_COMPLETED", f: { Stage: "application-design", Verdict: "READY", Reviewer: "aidlc-architecture-reviewer-agent", Iteration: "2" } });
  e.push({ t: t + 21, event: "STAGE_AWAITING_APPROVAL", f: { Stage: "application-design" } });
  e.push({ t: t + 24, event: "GATE_APPROVED", f: { Stage: "application-design", "User Input": "Approve, with the ledger split out" } });
  e.push({ t: t + 24, event: "STAGE_COMPLETED", f: { Stage: "application-design" } });
  put(ad, t + 15, md("Application design", "Three components: a **refund API** that accepts and validates requests, a **ledger sync** worker that writes each refund to the ledger service, and a **notification worker** that tells the customer.", "```mermaid\nflowchart LR\n  API[Refund API] --> Q[(Refund events)]\n  Q --> L[Ledger sync]\n  Q --> N[Notification worker]\n```", `## Review
**Verdict**: READY
**Reviewer**: aidlc-architecture-reviewer-agent
**Iteration**: 2

| # | Severity | Location | Finding |
|---|---|---|---|
| 1 | Major | Component diagram | Ledger writes shared the refund API's transaction; a ledger outage could block refunds |
| 2 | Minor | Section 4 | Name the owner of the refund events topic |`));
  put(art("application-design", "memory.md"), t + 22, memory({
    interpretations: ["\"Real time\" in the requirements means minutes, not seconds."],
    deviations: ["Redone once: the ledger writes moved out of the refund API into their own unit."],
    tradeoffs: ["An asynchronous ledger write delays the ledger by seconds but keeps refunds available during a ledger outage."],
    open: ["Which transport carries refund events: decided after the load test."],
  }));
  t += 26;
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "units-generation", Agent: LEAD["units-generation"]! } });
  e.push({ t: t + 7, event: "ARTIFACT_UPDATED", f: { Stage: "units-generation", File: uow, Tool: "Edit" } });
  e.push({ t: t + 12, event: "STAGE_AWAITING_APPROVAL", f: { Stage: "units-generation" } });
  e.push({ t: t + 13, event: "GATE_APPROVED", f: { Stage: "units-generation", "User Input": "Approve" } });
  e.push({ t: t + 13, event: "STAGE_COMPLETED", f: { Stage: "units-generation" } });
  put(uow, t + 7, md("Units of work", "| Unit ID | Kind | Depends on | Purpose |\n|---|---|---|---|\n| refund-api | service | — | Accept, validate and start refunds |\n| ledger-sync | service | refund-api | Write each refund to the ledger service |\n| notification-worker | service | refund-api | Tell the customer their refund has started |"));
  t += 15;
  const dp = art("delivery-planning", "delivery-plan.md");
  t = stage(e, t, "delivery-planning", { art: dp, dur: 14 });
  put(dp, t - 8, md("Delivery plan", "1. **refund-api** first, as the walking skeleton.\n2. **ledger-sync** and **notification-worker** in parallel once the refund API is approved."));
  // Functional design: two units with events, one inferred from its READY review alone.
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "functional-design", Agent: LEAD["functional-design"]! } });
  const fdA = art("functional-design", "business-logic-model.md", "refund-api");
  e.push({ t: t + 1, event: "UNIT_STARTED", f: { Stage: "functional-design", Unit: "refund-api" } });
  e.push({ t: t + 12, event: "ARTIFACT_CREATED", f: { Stage: "functional-design", Unit: "refund-api", File: fdA, Tool: "Write" } });
  e.push({ t: t + 22, event: "REVIEW_COMPLETED", f: { Stage: "functional-design", Unit: "refund-api", Verdict: "READY", Reviewer: "aidlc-architecture-reviewer-agent", Iteration: "1" } });
  e.push({ t: t + 23, event: "UNIT_COMPLETED", f: { Stage: "functional-design", Unit: "refund-api" } });
  put(fdA, t + 12, md("Business logic model: refund-api", "A refund moves through `requested → validated → started → settled`, or `requested → awaiting-approval` when a partial refund is over the daily limit.", `## Review
**Verdict**: READY
**Reviewer**: aidlc-architecture-reviewer-agent
**Iteration**: 1

| # | Severity | Location | Finding |
|---|---|---|---|
| 1 | Major | State machine | No transition out of awaiting-approval when the finance lead rejects |
| 2 | Minor | Validation rules | State the currency rounding rule explicitly |`));
  t = unitStep(e, t + 26, "functional-design", "ledger-sync", 20, art("functional-design", "business-logic-model.md", "ledger-sync"));
  put(art("functional-design", "business-logic-model.md", "ledger-sync"), t - 10, md("Business logic model: ledger-sync", "Consumes refund events and writes one ledger entry per refund, keyed by the idempotency key."));
  e.push({ t, event: "REVIEW_COMPLETED", f: { Stage: "functional-design", Unit: "notification-worker", Verdict: "READY", Reviewer: "aidlc-architecture-reviewer-agent", Iteration: "1" } });
  put(art("functional-design", "business-logic-model.md", "notification-worker"), t - 4, md("Business logic model: notification-worker", "Sends one message per refund state change; never more than one message per state."));
  e.push({ t: t + 2, event: "STAGE_COMPLETED", f: { Stage: "functional-design" } });
  // Parked overnight.
  e.push({ t: t + 4, event: "WORKFLOW_PARKED", f: { Stage: "nfr-requirements", Reason: "End of day; resume tomorrow" } });
  e.push({ t: t + 5, event: "SESSION_ENDED", f: { Session: "s-02" } });
  t += 5 + 840;
  e.push({ t, event: "SESSION_STARTED", f: { Session: "s-03" } });
  e.push({ t: t + 1, event: "WORKFLOW_UNPARKED", f: {} });
  t += 2;
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "nfr-requirements", Agent: LEAD["nfr-requirements"]! } });
  const nfr = art("nfr-requirements", "nfr-requirements.md", "refund-api");
  t = unitStep(e, t + 1, "nfr-requirements", "refund-api", 20, nfr);
  put(nfr, t - 10, md("NFR requirements: refund-api", "- p95 request latency under 300 ms\n- 99.9% of refund starts within 5 minutes over 30 days\n- No card or wallet token in logs"));
  e.push({ t, event: "UNIT_STARTED", f: { Stage: "nfr-requirements", Unit: "notification-worker" } });
  e.push({ t: t + 6, event: "UNIT_PAUSED", f: { Stage: "nfr-requirements", Unit: "notification-worker", Reason: "Waiting on the support team to sign off the message templates", "Next Action": "Resume once the templates are approved; ledger-sync goes first" } });
  t += 8;
  e.push({ t, event: "STAGE_COMPLETED", f: { Stage: "nfr-requirements" } });
  t += 2;
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "nfr-design", Agent: LEAD["nfr-design"]! } });
  const nd = art("nfr-design", "nfr-design.md", "refund-api");
  t = unitStep(e, t + 1, "nfr-design", "refund-api", 16, nd);
  put(nd, t - 8, md("NFR design: refund-api", "Idempotency keys live for 30 days. Retries back off at 1 s, 4 s and 16 s."));
  e.push({ t, event: "STAGE_COMPLETED", f: { Stage: "nfr-design" } });
  t += 2;
  // Code generation: refund-api reviewed NOT-READY, fixed, READY; build and test; then ledger-sync running now.
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "code-generation", Agent: LEAD["code-generation"]! } });
  const cgPlanA = art("code-generation", "code-generation-plan.md", "refund-api");
  const cgSumA = art("code-generation", "code-summary.md", "refund-api");
  e.push({ t: t + 1, event: "UNIT_STARTED", f: { Stage: "code-generation", Unit: "refund-api" } });
  e.push({ t: t + 6, event: "ARTIFACT_CREATED", f: { Stage: "code-generation", Unit: "refund-api", File: cgPlanA, Tool: "Write" } });
  e.push({ t: t + 10, event: "PLAN_APPROVAL_RECORDED", f: { Stage: "code-generation", Unit: "refund-api", "Plan Target": "code-generation-plan.md" } });
  e.push({ t: t + 40, event: "ARTIFACT_CREATED", f: { Stage: "code-generation", Unit: "refund-api", File: cgSumA, Tool: "Write" } });
  e.push({ t: t + 52, event: "REVIEW_COMPLETED", f: { Stage: "code-generation", Unit: "refund-api", Verdict: "NOT-READY", Reviewer: "aidlc-architecture-reviewer-agent", Iteration: "1" } });
  e.push({ t: t + 75, event: "ARTIFACT_UPDATED", f: { Stage: "code-generation", Unit: "refund-api", File: cgSumA, Tool: "Edit" } });
  e.push({ t: t + 84, event: "REVIEW_COMPLETED", f: { Stage: "code-generation", Unit: "refund-api", Verdict: "READY", Reviewer: "aidlc-architecture-reviewer-agent", Iteration: "2" } });
  e.push({ t: t + 85, event: "UNIT_COMPLETED", f: { Stage: "code-generation", Unit: "refund-api" } });
  put(cgPlanA, t + 6, md("Code generation plan: refund-api", "- [x] Step 1: request model and validation\n- [x] Step 2: refund state machine\n- [x] Step 3: payment adapter calls with idempotency keys\n- [x] Step 4: unit tests"));
  put(cgSumA, t + 75, md("Code summary: refund-api", "Generated the request handler, state machine and two payment adapters, with 41 unit tests (line coverage 87%).", `## Review
**Verdict**: READY
**Reviewer**: aidlc-architecture-reviewer-agent
**Iteration**: 2

| # | Severity | Status | Finding |
|---|---|---|---|
| 1 | Critical | RESOLVED | The refund amount was not checked against the original capture |
| 2 | Major | RESOLVED | Retries reused one idempotency key across currencies |
| 3 | Minor | NOT-RESOLVED | Error messages are not localized yet; tracked as a follow-up |`));
  t += 87;
  e.push({ t, event: "UNIT_STARTED", f: { Stage: "build-and-test", Unit: "refund-api" } });
  for (let k = 0; k < 4; k++) e.push({ t: t + 3 + k, event: "SENSOR_PASSED", f: { Stage: "build-and-test", Unit: "refund-api", "Sensor ID": ["linter", "type-check", "traceability", "required-sections"][k]!, "Output path": "construction/refund-api/build-and-test/test-report.md" } });
  const tr = art("build-and-test", "test-report.md", "refund-api");
  e.push({ t: t + 14, event: "ARTIFACT_CREATED", f: { Stage: "build-and-test", Unit: "refund-api", File: tr, Tool: "Write" } });
  e.push({ t: t + 18, event: "UNIT_COMPLETED", f: { Stage: "build-and-test", Unit: "refund-api" } });
  put(tr, t + 14, md("Test report: refund-api", "| Suite | Tests | Passed | Line coverage |\n|---|---:|---:|---:|\n| unit | 41 | 41 | 87% |\n| contract | 6 | 6 | — |"));
  t += 20;
  const cgPlanL = art("code-generation", "code-generation-plan.md", "ledger-sync");
  e.push({ t, event: "UNIT_STARTED", f: { Stage: "code-generation", Unit: "ledger-sync" } });
  e.push({ t: t + 4, event: "ARTIFACT_CREATED", f: { Stage: "code-generation", Unit: "ledger-sync", File: cgPlanL, Tool: "Write" } });
  e.push({ t: t + 7, event: "PLAN_APPROVAL_RECORDED", f: { Stage: "code-generation", Unit: "ledger-sync", "Plan Target": "code-generation-plan.md" } });
  const cgSumL = art("code-generation", "code-summary.md", "ledger-sync");
  e.push({ t: t + 14, event: "ARTIFACT_CREATED", f: { Stage: "code-generation", Unit: "ledger-sync", File: cgSumL, Tool: "Write" } });
  put(cgPlanL, t + 4, md("Code generation plan: ledger-sync", "- [x] Step 1: event consumer\n- [ ] Step 2: ledger client with retries\n- [ ] Step 3: unit tests"));
  put(cgSumL, t + 14, md("Code summary: ledger-sync", "Work in progress: the event consumer is generated; the ledger client is next."));
  put(art("code-generation", "code-generation-questions.md", "ledger-sync"), t + 3, "# Code generation questions\n\n## Q1. Generate the ledger client in one pass?\n- A. Yes, in one pass\n- B. No, step by step\n\n[Answer]: B\n");
  put(art("code-generation", "memory.md", "ledger-sync"), t + 14, memory({
    interpretations: ["\"Exactly once\" is met with an idempotency key on the ledger write, not a distributed transaction."],
    tradeoffs: ["Step-by-step generation takes longer but gives a review point after the consumer."],
  }));
  return {
    ws: "payments-platform", dir: ACTIVE_INTENT.dir, slug: "refund-automation", title: "Refund automation for card and wallet payments", scope: "feature", depth: "Standard",
    registry: "in-flight", skip: ["market-research", "infrastructure-design", "ci-pipeline", "observability-setup"],
    done: ["workspace-scaffold", "state-init", "intent-capture", "feasibility", "scope-definition", "requirements-analysis", "user-stories", "application-design", "units-generation", "delivery-planning", "functional-design", "nfr-requirements", "nfr-design"],
    current: "code-generation", events: e, lastAgo: 20_000, files, ledger: true,
  };
}

/** An open gate in Inception, presented 40 minutes ago. */
function cardTokenization(): Intent {
  const e: Ev[] = []; const files: Record<string, FileSpec> = {};
  e.push({ t: 0, event: "SESSION_STARTED", f: { Session: "s-01" } });
  let t = stage(e, 1, "workspace-scaffold", { gate: false, dur: 3 });
  t = stage(e, t, "state-init", { gate: false, dur: 2 });
  for (const [s, name] of [["intent-capture", "intent-statement.md"], ["feasibility", "feasibility-assessment.md"], ["requirements-analysis", "requirements.md"], ["user-stories", "stories.md"]] as const) {
    const p = art(s, name); t = stage(e, t, s, { art: p, review: true, dur: 26 });
    files[p] = { body: md(`${name.replace(/\.md$/, "").replace(/-/g, " ")}: card tokenization`, "Replace stored card numbers with network tokens so the payments database holds no card data."), t: t - 12 };
  }
  const ad = art("application-design", "application-design.md");
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "application-design", Agent: LEAD["application-design"]! } });
  e.push({ t: t + 18, event: "ARTIFACT_CREATED", f: { Stage: "application-design", File: ad, Tool: "Write" } });
  e.push({ t: t + 30, event: "REVIEW_COMPLETED", f: { Stage: "application-design", Verdict: "READY", Reviewer: "aidlc-architecture-reviewer-agent", Iteration: "1" } });
  e.push({ t: t + 31, event: "STAGE_AWAITING_APPROVAL", f: { Stage: "application-design" } });
  files[ad] = { body: md("Application design: card tokenization", "A **token vault adapter** exchanges card numbers for network tokens at checkout; a one-off **migration job** tokenizes stored cards in batches."), t: t + 18 };
  return {
    ws: "payments-platform", dir: "261003-card-tokenization", slug: "card-tokenization", title: "Card tokenization", scope: "feature", depth: "Standard",
    registry: "in-flight", skip: ["market-research", "scope-definition"], done: ["workspace-scaffold", "state-init", "intent-capture", "feasibility", "requirements-analysis", "user-stories"],
    current: "application-design", events: e, lastAgo: 40 * MIN, files, ledger: true,
    directive: { body: { version: 1, stage: "application-design", kind: "present-gate" }, t: t + 31 },
  };
}

/** Waiting on you: two unanswered questions in Requirements Analysis. */
function offlineSync(): Intent {
  const e: Ev[] = []; const files: Record<string, FileSpec> = {};
  e.push({ t: 0, event: "SESSION_STARTED", f: { Session: "s-01" } });
  let t = stage(e, 1, "workspace-scaffold", { gate: false, dur: 3 });
  t = stage(e, t, "state-init", { gate: false, dur: 2 });
  for (const [s, name] of [["intent-capture", "intent-statement.md"], ["market-research", "market-notes.md"], ["feasibility", "feasibility-assessment.md"], ["scope-definition", "scope.md"]] as const) {
    const p = art(s, name); t = stage(e, t, s, { art: p, review: s !== "market-research", dur: 24 });
    files[p] = { body: md(`${name.replace(/\.md$/, "").replace(/-/g, " ")}: offline sync`, "Field technicians lose signal in basements and plant rooms. Let the app keep working offline and sync when it reconnects."), t: t - 10 };
  }
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "requirements-analysis", Agent: LEAD["requirements-analysis"]! } });
  const q = art("requirements-analysis", "requirements-analysis-questions.md");
  e.push({ t: t + 6, event: "ARTIFACT_CREATED", f: { Stage: "requirements-analysis", File: q, Tool: "Write" } });
  files[q] = { t: t + 6, body: `# Requirements questions

## Q1. Which devices must work offline?
- A. Company phones only
- B. Phones and tablets
- X. Other (please specify)

[Answer]: B

## Q2. How long can a technician stay offline?
- A. Up to one shift (12 hours)
- B. Up to three days
- X. Other (please specify)

[Answer]:

## Q3. Which conflicts may the app resolve without asking?
- A. Last write wins for job notes
- B. None; always ask the dispatcher
- X. Other (please specify)

[Answer]:
` };
  return {
    ws: "field-ops-app", dir: "261006-offline-sync", slug: "offline-sync", title: "Offline mode for field technicians", scope: "feature", depth: "Standard",
    registry: "in-flight", skip: [], done: ["workspace-scaffold", "state-init", "intent-capture", "market-research", "feasibility", "scope-definition"],
    current: "requirements-analysis", events: e, lastAgo: 25 * MIN, files, ledger: true,
    directive: { body: { version: 1, stage: "requirements-analysis", kind: "ask" }, t: t + 6 },
  };
}

/** Idle for hours in Construction, with a paused unit and review records. */
function technicianScheduling(): Intent {
  const e: Ev[] = []; const files: Record<string, FileSpec> = {};
  e.push({ t: 0, event: "SESSION_STARTED", f: { Session: "s-01" } });
  let t = stage(e, 1, "workspace-scaffold", { gate: false, dur: 3 });
  t = stage(e, t, "state-init", { gate: false, dur: 2 });
  const tok = (s: string): [number, number] => [800_000 + Number.parseInt(hex(s, 4), 16) * 30, 9_000 + Number.parseInt(hex(s, 3), 16)];
  for (const [s, name] of [["intent-capture", "intent-statement.md"], ["feasibility", "feasibility-assessment.md"], ["requirements-analysis", "requirements.md"], ["user-stories", "stories.md"], ["application-design", "application-design.md"], ["units-generation", "unit-of-work.md"]] as const) {
    const p = art(s, name); t = stage(e, t, s, { art: p, review: true, dur: 30, tokens: tok(s) });
    files[p] = { body: s === "units-generation"
      ? md("Units of work", "| Unit ID | Kind | Purpose |\n|---|---|---|\n| dispatch-api | service | Assign jobs to technicians |\n| route-planner | service | Order a technician's jobs by drive time |")
      : md(`${name.replace(/\.md$/, "").replace(/-/g, " ")}: technician scheduling`, "Assign each day's jobs to technicians by skill and location, and order each route by drive time."), t: t - 12 };
  }
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "functional-design", Agent: LEAD["functional-design"]! } });
  t = unitStep(e, t + 1, "functional-design", "dispatch-api", 22, art("functional-design", "business-logic-model.md", "dispatch-api"));
  t = unitStep(e, t, "functional-design", "route-planner", 22, art("functional-design", "business-logic-model.md", "route-planner"));
  files[art("functional-design", "business-logic-model.md", "dispatch-api")] = { body: md("Business logic model: dispatch-api", "Jobs are matched to technicians by required skill first, then by distance."), t: t - 30 };
  files[art("functional-design", "business-logic-model.md", "route-planner")] = { body: md("Business logic model: route-planner", "Orders a day's jobs by estimated drive time, keeping fixed appointments in place."), t: t - 8 };
  e.push({ t, event: "STAGE_COMPLETED", f: { Stage: "functional-design", "Tokens In": "1840000", "Tokens Out": "21400" } });
  t += 2;
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "code-generation", Agent: LEAD["code-generation"]! } });
  t = unitStep(e, t + 1, "code-generation", "dispatch-api", 60, art("code-generation", "code-summary.md", "dispatch-api"));
  files[art("code-generation", "code-summary.md", "dispatch-api")] = { body: md("Code summary: dispatch-api", "Generated the assignment service and 28 unit tests."), t: t - 30 };
  e.push({ t: t - 1, event: "REVIEW_COMPLETED", f: { Stage: "code-generation", Unit: "dispatch-api", Verdict: "READY", Reviewer: "aidlc-architecture-reviewer-agent", Iteration: "1" } });
  e.push({ t, event: "UNIT_STARTED", f: { Stage: "code-generation", Unit: "route-planner" } });
  e.push({ t: t + 25, event: "UNIT_PAUSED", f: { Stage: "code-generation", Unit: "route-planner", Reason: "Waiting on the mapping provider's request quota", "Next Action": "Confirm the quota tier with the platform team, then resume code generation" } });
  t += 27;
  e.push({ t, event: "UNIT_STARTED", f: { Stage: "build-and-test", Unit: "dispatch-api" } });
  e.push({ t: t + 3, event: "SENSOR_PASSED", f: { Stage: "build-and-test", Unit: "dispatch-api", "Sensor ID": "linter" } });
  e.push({ t: t + 4, event: "SENSOR_FAILED", f: { Stage: "build-and-test", Unit: "dispatch-api", "Sensor ID": "type-check", "Fire id": "7e1f0c2a", "Output path": "src/dispatch/assign.ts", "Findings count": "3", "Detail path": ".aidlc-engine/sensors/build-and-test/type-check-7e1f0c2a.md" } });
  files[".aidlc-engine/sensors/build-and-test/type-check-7e1f0c2a.md"] = { t: t + 4, body: (at) => ["# type-check finding — build-and-test", "", `**Timestamp**: ${at(t + 4)}`, "**Fire id**: 7e1f0c2a", "**Output path**: src/dispatch/assign.ts", "**Pass**: false", "", "## Findings", "", "```json",
    JSON.stringify({ pass: false, errors: [
      { file: "src/dispatch/assign.ts", line: 42, column: 18, message: "Property 'skillLevel' does not exist on type 'Technician'." },
      { file: "src/dispatch/assign.ts", line: 57, column: 9, message: "Argument of type 'string | undefined' is not assignable to parameter of type 'string'." },
      { file: "src/dispatch/assign.ts", line: 88, column: 3, message: "Not all code paths return a value." }], findings_count: 3 }, null, 2), "```", ""].join("\n") };
  return {
    ws: "field-ops-app", dir: "261001-technician-scheduling", slug: "technician-scheduling", title: "Technician scheduling and route order", scope: "feature", depth: "Standard",
    registry: "in-flight", skip: ["market-research", "scope-definition", "nfr-design", "infrastructure-design"],
    done: ["workspace-scaffold", "state-init", "intent-capture", "feasibility", "requirements-analysis", "user-stories", "application-design", "units-generation", "functional-design"],
    current: "build-and-test", events: e, lastAgo: 5 * 60 * MIN, files, ledger: false,
    directive: { body: { version: 1, stage: "build-and-test", unit: "dispatch-api" }, t },
    reviewRecords: {
      "dispatch-api/code-generation-1.json": { stage: "code-generation", unit: "dispatch-api", iteration: 1, reviewer: "aidlc-architecture-reviewer-agent", verdict: "READY", findings: [
        { severity: "Major", location: "assign.py", finding: "Ties between equally close technicians are broken by list order; use skill level first", status: "RESOLVED" },
        { severity: "Minor", location: "tests/test_assign.py", finding: "Add a test for a job no technician can take", status: "RESOLVED" },
      ] },
    },
  };
}

/** Done: every planned stage through Operation, then WORKFLOW_COMPLETED two days ago. */
function workOrderPhotos(): Intent {
  const e: Ev[] = []; const files: Record<string, FileSpec> = {};
  e.push({ t: 0, event: "SESSION_STARTED", f: { Session: "s-01" } });
  const skip = ["market-research", "nfr-design", "infrastructure-design", "observability-setup"];
  let t = 1;
  for (const s of SLUGS.filter((x) => !skip.includes(x))) {
    const init = PHASE_DIR[s] === "initialization";
    const p = init ? undefined : art(s, `${s}.md`);
    t = stage(e, t, s, { art: p, review: !init, gate: !init, dur: init ? 3 : 24 });
    if (p) files[p] = { body: md(`${s.replace(/-/g, " ")}: work order photos`, "Technicians attach before-and-after photos to a work order; photos upload in the background and are shrunk on the device first."), t: t - 10 };
  }
  e.push({ t, event: "WORKFLOW_COMPLETED", f: { Scope: "feature" } });
  return {
    ws: "field-ops-app", dir: "260924-work-order-photos", slug: "work-order-photos", title: "Photos on work orders", scope: "feature", depth: "Minimal",
    registry: "complete", skip, done: SLUGS.filter((x) => !skip.includes(x)), current: null, events: e, lastAgo: 2 * 24 * 60 * MIN, files, ledger: true,
  };
}

/** Ended: the session ended yesterday mid-Inception; this harness records no token ledger. */
function usageMetricsExport(): Intent {
  const e: Ev[] = []; const files: Record<string, FileSpec> = {};
  e.push({ t: 0, event: "SESSION_STARTED", f: { Session: "s-01" } });
  let t = stage(e, 1, "workspace-scaffold", { gate: false, dur: 3 });
  t = stage(e, t, "state-init", { gate: false, dur: 2 });
  for (const [s, name] of [["intent-capture", "intent-statement.md"], ["feasibility", "feasibility-assessment.md"], ["requirements-analysis", "requirements.md"]] as const) {
    const p = art(s, name); t = stage(e, t, s, { art: p, review: true, dur: 28 });
    files[p] = { body: md(`${name.replace(/\.md$/, "").replace(/-/g, " ")}: usage metrics export`, "Export daily usage metrics per customer account to the analytics warehouse, with late-arriving data corrected the next day."), t: t - 12 };
  }
  e.push({ t, event: "STAGE_STARTED", f: { Stage: "user-stories", Agent: LEAD["user-stories"]! } });
  e.push({ t: t + 12, event: "ARTIFACT_CREATED", f: { Stage: "user-stories", File: art("user-stories", "stories.md"), Tool: "Write" } });
  files[art("user-stories", "stories.md")] = { body: md("User stories (draft)", "**US-1** As an analyst, I want yesterday's usage by account by 06:00 UTC, so that the morning report is complete."), t: t + 12 };
  e.push({ t: t + 20, event: "SESSION_ENDED", f: { Session: "s-01" } });
  return {
    ws: "warehouse-pipelines", dir: "260929-usage-metrics-export", slug: "usage-metrics-export", title: "Usage metrics export", scope: "feature", depth: "Standard",
    registry: "in-flight", skip: ["market-research", "scope-definition"], done: ["workspace-scaffold", "state-init", "intent-capture", "feasibility", "requirements-analysis"],
    current: "user-stories", events: e, lastAgo: 26 * 60 * MIN, files, ledger: false,
  };
}

/** Lightweight but valid intents that push Home past 15, so the compact list engages. */
function extras(now: number): Intent[] {
  const specs: [slug: string, title: string, done: number, live: "idle" | "ended", agoMin: number, registry?: Intent["registry"]][] = [
    ["ingest-retry-policy", "Ingest retry policy", 7, "idle", 95],
    ["schema-registry", "Schema registry for event payloads", 9, "idle", 180],
    ["late-data-handling", "Late-arriving data handling", 5, "ended", 300],
    ["cost-allocation-tags", "Cost allocation tags", 16, "ended", 3 * 1440, "complete"],
    ["partition-pruning", "Partition pruning for daily jobs", 11, "idle", 420],
    ["pii-redaction", "PII redaction in staging tables", 8, "ended", 1600],
    ["backfill-tooling", "Backfill tooling", 16, "ended", 6 * 1440, "archived"],
    ["freshness-alerts", "Freshness alerts", 6, "idle", 700, "parked"],
    ["sql-model-migration", "SQL model migration", 12, "idle", 1100],
    ["lineage-graph", "Column lineage graph", 4, "ended", 2200],
    ["warehouse-quotas", "Warehouse query quotas", 3, "idle", 1500],
    ["csv-export-cleanup", "CSV export clean-up", 16, "ended", 9 * 1440, "complete"],
  ];
  const skip = ["market-research", "scope-definition", "infrastructure-design", "observability-setup"];
  const plan = SLUGS.filter((s) => !skip.includes(s));
  return specs.map(([slug, title, n, live, agoMin, registry], ix) => {
    const e: Ev[] = [{ t: 0, event: "SESSION_STARTED", f: { Session: "s-01" } }];
    let t = 1; const done = plan.slice(0, Math.min(n, plan.length));
    for (const s of done) t = stage(e, t, s, { gate: PHASE_DIR[s] !== "initialization", dur: 20 + (ix % 4) * 5 });
    const finished = done.length === plan.length;
    const current = finished ? null : plan[done.length]!;
    if (current) e.push({ t, event: "STAGE_STARTED", f: { Stage: current, Agent: LEAD[current]! } });
    if (registry === "parked" && current) e.push({ t: t + 5, event: "WORKFLOW_PARKED", f: { Stage: current, Reason: "Waiting on the platform team" } });
    if (finished) e.push({ t: t + 1, event: "WORKFLOW_COMPLETED", f: {} });
    if (live === "ended") e.push({ t: t + 8, event: "SESSION_ENDED", f: { Session: "s-01" } });
    const stamp = day(now - agoMin * MIN - t * MIN).slice(2).replace(/-/g, "");
    return {
      ws: "warehouse-pipelines", dir: `${stamp}-${slug}`, slug, title, scope: "feature", depth: "Minimal", registry: registry ?? "in-flight",
      skip, done, current, events: e, lastAgo: agoMin * MIN, files: {}, ledger: false,
    } satisfies Intent;
  });
}

// ─── Things that need fixing ────────────────────────────────────────────────────────────────────────

const lastT = (i: Intent) => Math.max(...i.events.map((x) => x.t));
/** A sensor detail file as AIDLC's dispatcher writes it (aidlc-sensor.ts buildDetailBody): a header, then the sensor's JSON under `## Findings`. */
const sensorDetail = (t: number, id: string, stage: string, output: string, fire: string, out: object): FileSpec => ({ t, body: (at) =>
  [`# ${id} finding — ${stage}`, "", `**Timestamp**: ${at(t)}`, `**Fire id**: ${fire}`, `**Output path**: ${output}`, "**Pass**: false", "", "## Findings", "", "```json", JSON.stringify(out, null, 2), "```", ""].join("\n") });
/** Where AIDLC keeps the guard-refusal record of a stage (and unit): `.aidlc-engine/guard-refusals/<sha256(stage\0unit)>.json`. */
const refusalFile = (stage: string, unit = "") => `.aidlc-engine/guard-refusals/${createHash("sha256").update(`${stage}\0${unit}`, "utf-8").digest("hex")}.json`;
const drops = (lines: [t: number, reason: string][]): FileSpec => ({ t: Math.max(...lines.map((l) => l[0])), body: (at) => lines.map(([t, r]) => `${at(t)}\t${r}`).join("\n") + "\n" });
/**
 * Adds the "Needs fixing" demo: hook drops of several kinds, an internal error, checks that failed (one later passed)
 * and one that did not run, a recovered invalid compaction and guard stand-asides (refund-automation); a terminal guard
 * refusal (card-tokenization); a stalled unattended run, a crashed checkpoint and a disabled guard
 * (technician-scheduling); hooks that stopped firing (usage-metrics-export). All synthetic.
 */
function withHealth(i: Intent): Intent {
  const T = lastT(i); const e = i.events; const f = i.files;
  if (i.slug === "refund-automation") {
    const ev = (t: number, event: string, fields: Record<string, string>) => e.push({ t, event, f: fields });
    // Build and test of refund-api: traceability failed first, then passed (resolved). The four passes are already there.
    const bt = e.find((x) => x.event === "UNIT_STARTED" && x.f?.Stage === "build-and-test")!.t;
    ev(bt + 1, "SENSOR_FAILED", { "Stage slug": "build-and-test", Unit: "refund-api", "Sensor ID": "traceability", "Fire id": "1a2b3c4d", "Output path": "construction/refund-api/build-and-test/test-report.md", "Findings count": "2", "Detail path": ".aidlc-engine/sensors/build-and-test/traceability-1a2b3c4d.md" });
    f[".aidlc-engine/sensors/build-and-test/traceability-1a2b3c4d.md"] = sensorDetail(bt + 1, "traceability", "build-and-test", "construction/refund-api/build-and-test/test-report.md", "1a2b3c4d",
      { pass: false, gaps: ["FR-3: no test covers who approved the refund"], orphans: [], missing_from_table: ["NFR-1"], missing_from_upstream_ids: [], invalid_entries: [], invalid_targets: [], findings_count: 2 });
    // A verification run of refund-api that aborted part-way, with what it printed last.
    f[".aidlc-construction-checkpoints/refund-api/unit.json"] = { t: bt + 2, body: (at) => JSON.stringify({ version: 4, id: "demo-cp-2", kind: "unit", unit: "refund-api", command_label: "bun test", started_at: at(bt + 1), finished_at: at(bt + 2),
      exit_code: 134, signal: "SIGABRT", error: null, verified: false, stdout_tail: "refund-api › issues a card refund ✓\nrefund-api › waits for approval over the daily limit ✓\nrefund-api › never refunds twice for one key …",
      stderr_tail: "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n 1: 0x10a2b3c node::Abort() [bun]\nAbort trap: 6" }, null, 2) + "\n" };
    // Code generation of ledger-sync (running now): the linter could not run, a command crashed, one was misused.
    ev(T - 9, "SENSOR_PASSED", { "Stage slug": "code-generation", Unit: "ledger-sync", "Sensor ID": "linter", Note: "tool-unavailable" });
    ev(T - 8, "ERROR_LOGGED", { Tool: "Bash", Command: "aidlc state get --unit ledger-sync", Error: "ENOENT: no such file or directory, open 'construction/ledger-sync/code-generation/code-generation-plan.lock'" });
    ev(T - 7, "ERROR_LOGGED", { Tool: "Bash", Command: "aidlc report", Error: "Usage: aidlc report --stage <slug> [--unit <name>]" });
    // A compaction found the state file invalid; recovery on resume repaired it.
    const cg = e.find((x) => x.event === "STAGE_STARTED" && x.f?.Stage === "code-generation")!.t;
    ev(cg + 20, "SESSION_COMPACTED", { "Current Stage": "code-generation", "State Validity": "invalid" });
    ev(cg + 21, "RECOVERY_COMPLETED", { Stage: "code-generation" });
    for (const k of [0, 1, 2]) ev(cg + 30 + k * 9, "GUARD_STOOD_ASIDE", { Guard: "review-freeze", Authority: "instruction", Grant: "none", Actor: "subagent", Tool: "Edit", Stage: "code-generation", Details: "A reviewer subagent edited its own review file while the review was frozen" });
    f[".aidlc-engine/hooks-health/review-freeze.drops"] = drops([[T - 40, "audit lock contended; REVIEW_FREEZE_BLOCKED row dropped (block still enforced)"], [T - 12, "audit lock contended; REVIEW_FREEZE_BLOCKED row dropped (block still enforced)"]]);
    f[".aidlc-engine/hooks-health/run-sensors.drops"] = drops([[T - 9, "type-check: dispatcher exit 2: tsc: command not found"]]);
    f[".aidlc-engine/hooks-health/reviewer-scope.drops"] = drops([[T - 60, "ignoring an orphaned reviewer dispatch record (older than the freshness window); cleaned it up"]]);
    f[".aidlc-engine/hooks-health/continue-workflow.drops"] = drops([[T - 30, "active stage code-generation has an unanswered question; allowing the stop (pending-question carve-out)"]]);
  }
  if (i.slug === "card-tokenization") {
    const ask = { kind: "ask", ask_type: "guard-recovery", response_route: "execute-remedy", question: "The review budget for application-design is spent. How should we proceed?", stage: "application-design", reason_codes: ["REVIEW_BUDGET_SPENT"], remedies: [], state_signature: "demo-3b1f" };
    e.push({ t: T - 2, event: "ERROR_LOGGED", f: { Tool: "Bash", Command: "aidlc review record --stage application-design", Error: `Refusing to record another review: the budget of 3 is spent.\n${JSON.stringify(ask)}` } });
    f[refusalFile("application-design")] = { t: T - 2, body: (at) => JSON.stringify({ version: 1, stateSignature: "demo-3b1f", signature: "demo-sig", count: 3, codes: ["REVIEW_BUDGET_SPENT"], resetToken: "", updatedAt: at(T - 2),
      refusal: { code: "REVIEW_BUDGET_SPENT", blockedAction: "record a review verdict", stage: "application-design", state: "review-budget-spent", invariant: "at most 3 reviews per stage",
        userMessage: "The review budget for application-design is spent (3 of 3). Another review needs your decision.", remedies: [{ op: "ask-human", action: "Ask the person to approve the design as it stands or to grant one more review", requiresHuman: true, executableNow: false }] } }, null, 2) + "\n" };
  }
  if (i.slug === "technician-scheduling") {
    i.stateExtra = ["- **Construction Autonomy Mode**: autonomous"];
    const bt = e.find((x) => x.event === "UNIT_STARTED" && x.f?.Stage === "build-and-test")!.t;
    e.push({ t: bt + 1, event: "GUARD_DISABLED", f: { Guard: "review-freeze", Tool: "Edit" } });
    f[".aidlc-engine/stop-hook/block-count.json"] = { t: T, body: JSON.stringify({ signature: "demo-stop-7c2e", count: 8 }) + "\n" };
    f[".aidlc-construction-checkpoints/dispatch-api/unit.json"] = { t: T, body: (at) => JSON.stringify({ version: 4, id: "demo-cp-1", kind: "unit", unit: "dispatch-api", command_label: "bun run smoke", started_at: at(T - 1), finished_at: null,
      exit_code: null, signal: null, error: null, verified: false, stdout_tail: "", stderr_tail: "" }, null, 2) + "\n" };
    f[".aidlc-engine/hooks-health/continue-workflow.drops"] = drops([[T, "recursion guard released the stop (no-progress block cap 8 reached; stop_hook_active=true)"]]);
  }
  if (i.slug === "usage-metrics-export") i.hookLag = 35;
  // One active intent per workspace: the only ones whose hooks can stop AIDLC (the others show no heartbeats here).
  if (["refund-automation", "technician-scheduling", "usage-metrics-export"].includes(i.slug)) i.active = true;
  return i;
}

// ─── Writing ─────────────────────────────────────────────────────────────────────────────────────

const WS_META: Record<string, { harness: string; rules: (now: number) => string; team: string }> = {
  "payments-platform": { harness: ".claude", team: "# Team-Level Rules\n\n## Mandated\n- ALWAYS record who approved a money movement. (affirmed 2026-09-14)\n- ALWAYS give each service its own least-privilege role. (affirmed 2026-09-14)\n\n## Forbidden\n- NEVER log a full card number or wallet token. (affirmed 2026-09-14)\n",
    rules: (now) => `# Project-Level Rules\n\n## Corrections\n- Name the approver for every money movement before writing requirements (learned ${day(now - 2 * 1440 * MIN)}) <!-- cid:feasibility:a41c9e -->\n- Ask for the settlement window before choosing retry timings (learned ${day(now - 2 * 1440 * MIN)}) <!-- cid:feasibility:b7d210 -->\n- Split ledger writes from the request path when an outage must not block refunds (learned ${day(now - 1440 * MIN)}) <!-- cid:application-design:c90f3a -->\n- Keep each unit's test report next to its code summary (learned ${day(now)}) <!-- cid:build-and-test:d1e2f3 -->\n- Write user stories with one Given/When/Then per acceptance criterion (learned ${day(now - 2 * 1440 * MIN)}) <!-- cid:user-stories:e5a6b7 -->\n` },
  "field-ops-app": { harness: ".kiro", team: "# Team-Level Rules\n\n## Mandated\n- ALWAYS test offline behaviour on a throttled network profile. (affirmed 2026-09-20)\n",
    rules: (now) => `# Project-Level Rules\n\n## Corrections\n- Ask which devices are in scope before designing any offline behaviour (learned ${day(now - 3 * 1440 * MIN)}) <!-- cid:requirements-analysis:f0a1b2 -->\n- State the drive-time source when ordering routes (learned ${day(now - 1440 * MIN)}) <!-- cid:functional-design:a9b8c7 -->\n` },
  "warehouse-pipelines": { harness: ".codex", team: "# Team-Level Rules\n\n## Forbidden\n- NEVER copy production rows into a development table. (affirmed 2026-09-02)\n",
    rules: (now) => `# Project-Level Rules\n\n## Corrections\n- Give every export a stated freshness target in hours (learned ${day(now - 4 * 1440 * MIN)}) <!-- cid:requirements-analysis:c3d4e5 -->\n` },
  "legacy-reporting": { harness: ".claude", team: "# Team-Level Rules\n", rules: () => "# Project-Level Rules\n" },
};

async function put(path: string, body: string, mtimeMs: number): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body);
  const s = new Date(Math.min(mtimeMs, Date.now())); await utimes(path, s, s);
}

/** Absolute times for an intent: its last event lands `lastAgo` before `now`. */
function clockOf(i: Intent, now: number) {
  const maxT = Math.max(...i.events.map((x) => x.t));
  return (t: number) => now - i.lastAgo - (maxT - t) * MIN;
}

async function writeIntent(wsRoot: string, i: Intent, now: number): Promise<{ uuid: string; ledger: object | null }> {
  const at = clockOf(i, now); const uuid = uuidOf(i.ws, i.slug);
  const rec = join(wsRoot, "aidlc/spaces/default/intents", i.dir);
  const abs = (rel: string) => join(rec, rel);
  const evs = [...i.events].sort((a, b) => a.t - b.t);
  const audit = "# AI-DLC Audit Log\n" + evs.map((x) => {
    const f = { ...x.f };
    if (f.File) f.File = abs(f.File); // AIDLC records absolute paths; the dashboard maps them back into the record
    if (f["Detail path"]) f["Detail path"] = abs(f["Detail path"]);
    return block(iso(at(x.t)), x.event, f);
  }).join("");
  const last = at(evs.at(-1)!.t);
  const shard = i.dir === ACTIVE_INTENT.dir ? ACTIVE_INTENT.shard : `devbox-${hex(i.dir, 12)}.md`;
  await put(join(rec, "audit", shard), audit, last);
  await put(join(rec, "aidlc-state.md"), stateMd(i, iso(at(0))), last);
  for (const [rel, f] of Object.entries(i.files)) await put(abs(rel), typeof f.body === "function" ? f.body((t) => iso(at(t))) : f.body, at(f.t));
  // Hook heartbeats on the active intent, as a working install leaves them: every heartbeat hook fired at the last
  // entry (or `hookLag` minutes before the last stage or gate entry, when the demo shows hooks that stopped firing).
  if (i.active) {
    const lastStage = Math.max(...evs.filter((x) => /^(STAGE|GATE)_/.test(x.event)).map((x) => x.t));
    const beat = i.hookLag ? lastStage - i.hookLag : evs.at(-1)!.t;
    for (const h of HEARTBEATS) await put(join(rec, ".aidlc-engine/hooks-health", `${h}.last`), `${iso(at(beat))}\n`, at(beat));
    await put(join(wsRoot, "aidlc/spaces/default/intents/active-intent"), `${i.dir}\n`, last);
  }
  if (i.directive) await put(join(rec, ".aidlc-active-directive.json"), JSON.stringify(i.directive.body, null, 2) + "\n", at(i.directive.t));
  for (const [rel, r] of Object.entries(i.reviewRecords ?? {})) await put(join(rec, ".aidlc-engine/reviews", rel), JSON.stringify({ ...r, recorded_at: iso(last - 30 * MIN) }, null, 2) + "\n", last);
  if (!i.ledger) return { uuid, ledger: null };
  // Token counts per completed (or current) stage; deterministic per intent and stage.
  const counted = [...i.done.filter((s) => PHASE_DIR[s] !== "initialization"), ...(i.current ? [i.current] : [])];
  const tk = (seed: string) => {
    const n = Number.parseInt(hex(seed, 6), 16) / 0xffffff;
    const input = Math.round(400_000 + n * 3_600_000); const cacheRead = Math.round(input * (6 + n * 8));
    return { tokens: { input, output: Math.round(input * (0.008 + n * 0.01)), cacheRead, cacheCreate5m: Math.round(input * 0.35), cacheCreate1h: Math.round(input * 0.05) }, usd: 0 };
  };
  const sum = (xs: ReturnType<typeof tk>[]) => xs.reduce((a, x) => ({ tokens: {
    input: a.tokens.input + x.tokens.input, output: a.tokens.output + x.tokens.output, cacheRead: a.tokens.cacheRead + x.tokens.cacheRead,
    cacheCreate5m: a.tokens.cacheCreate5m + x.tokens.cacheCreate5m, cacheCreate1h: a.tokens.cacheCreate1h + x.tokens.cacheCreate1h }, usd: 0 }),
  { tokens: { input: 0, output: 0, cacheRead: 0, cacheCreate5m: 0, cacheCreate1h: 0 }, usd: 0 });
  const byStage = Object.fromEntries(counted.map((s) => [s, { totals: tk(`${i.dir}/${s}`) }]));
  const stageTotals = Object.values(byStage).map((x) => x.totals);
  const totals = sum(stageTotals);
  const split = (share: number) => ({ tokens: Object.fromEntries(Object.entries(totals.tokens).map(([k, v]) => [k, Math.round(v * share)])), usd: 0 });
  const agents: Record<string, ReturnType<typeof tk>> = {};
  for (const s of counted) { const a = LEAD[s]!; agents[a] = sum([agents[a] ?? sum([]), byStage[s]!.totals]); }
  return { uuid, ledger: { totals, byStage, byModel: { "large-model": split(0.82), "fast-model": split(0.18) }, byAgent: agents } };
}

async function writeWorkspace(root: string, name: string, intents: Intent[], now: number): Promise<void> {
  const meta = WS_META[name]!; const ws = join(root, name);
  await put(join(ws, meta.harness, "tools/data/stage-graph.json"), JSON.stringify(GRAPH, null, 2) + "\n", now - 7 * 1440 * MIN);
  await put(join(ws, "aidlc/active-space"), "default\n", now - 7 * 1440 * MIN);
  await put(join(ws, "README.md"), `# ${name}\n\nIllustrative AIDLC workspace created by the Engineering view's demo seeder. Not a real project.\n`, now - 7 * 1440 * MIN);
  await put(join(ws, "aidlc/spaces/default/memory/org.md"), "# Org-Level Rules\n\n> Illustrative demo baseline.\n", now - 7 * 1440 * MIN);
  await put(join(ws, "aidlc/spaces/default/memory/team.md"), meta.team, now - 5 * 1440 * MIN);
  await put(join(ws, "aidlc/spaces/default/memory/project.md"), meta.rules(now), now - 60 * MIN);
  const registry: object[] = []; const workflows: Record<string, object> = {};
  for (const i of intents) {
    const { uuid, ledger } = await writeIntent(ws, i, now);
    registry.push({ uuid, slug: i.slug, dirName: i.dir, scope: i.scope, status: i.registry });
    if (ledger) workflows[`intent:${uuid}`] = ledger;
  }
  await put(join(ws, "aidlc/spaces/default/intents/intents.json"), JSON.stringify(registry, null, 2) + "\n", now - MIN);
  if (Object.keys(workflows).length) await put(join(ws, "aidlc/.aidlc-sessions/usage-ledger.json"), JSON.stringify({ schemaVersion: 3, workflows }, null, 2) + "\n", now - MIN);
}

export interface SeedResult { dir: string; config: string; workspaces: string; intents: number }

/** Writes the demo under `dir` (replacing an earlier demo there) and returns where the settings file is. */
export async function seedDemo(dirArg: string, now = Date.now()): Promise<SeedResult> {
  const dir = resolve(dirArg);
  if (existsSync(dir) && readdirSync(dir).length && !existsSync(join(dir, MARKER))) {
    throw new Error(`${dir} is not empty and is not a demo folder (no ${MARKER}); choose an empty or new folder`);
  }
  const workspaces = join(dir, "workspaces"); const sandbox = join(dir, "sandbox");
  await rm(workspaces, { recursive: true, force: true });
  await rm(sandbox, { recursive: true, force: true });
  await mkdir(sandbox, { recursive: true });
  await writeFile(join(dir, MARKER), "Illustrative AIDLC Engineering-view demo. Safe to delete; `bun run demo` recreates it.\n");
  const rich = [refundAutomation(), cardTokenization(), offlineSync(), technicianScheduling(), workOrderPhotos(), usageMetricsExport()].map(withHealth);
  const all = [...rich, ...extras(now)];
  for (const name of DEMO_WORKSPACES) await writeWorkspace(workspaces, name, all.filter((i) => i.ws === name), now);
  // A project the settings hide: present on disk, not shown on Home.
  const legacy = extras(now)[0]!;
  await writeWorkspace(workspaces, "legacy-reporting", [{ ...legacy, ws: "legacy-reporting", slug: "monthly-report", title: "Monthly report rebuild", dir: "260801-monthly-report", lastAgo: 30 * 1440 * MIN, registry: "archived" }], now);
  const config = join(dir, "dashboard.json");
  await writeFile(config, JSON.stringify({
    version: 1,
    roots: [workspaces, sandbox],
    pins: [join(dir, "archive/retired-billing")],
    hidden: [join(workspaces, "legacy-reporting")],
    repos: ["https://github.com/example-org/payments-platform", "git@gitlab.example.com:team/field-ops-app.git"],
    theme: "auto",
  }, null, 2) + "\n");
  return { dir, config, workspaces, intents: all.length };
}

if (import.meta.main) {
  const dir = process.argv[2] ?? ".data-demo";
  try {
    const r = await seedDemo(dir);
    console.log(`Seeded an illustrative demo: ${DEMO_WORKSPACES.length} workspaces, ${r.intents} intents under ${r.workspaces}`);
    console.log(`Next: bun bin/dashboard.ts --config ${r.config}`);
    console.log(`Then, to watch it update live in a second terminal: bun run demo:live ${dir}`);
  } catch (e) {
    console.error(`demo: ${(e as Error).message}`);
    process.exit(1);
  }
}
