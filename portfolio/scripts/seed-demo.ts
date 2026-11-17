// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { join, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import { auditText, baseTime, type FixtureEvent } from "../tests/helpers.ts";
import { exportSource, registerSource } from "../src/exporter.ts";
import { Store } from "../src/store.ts";
import { atomicWrite } from "../src/util.ts";
import { additionalScenarios, type DemoScenario } from "./demo-scenarios.ts";

const data = resolve(process.env.AIDLC_DASHBOARD_DATA ?? ".data");
const samples = join(data, "examples");
mkdirSync(samples, { recursive: true });
const f = (fire: string, id = "type-check") => ({ "Fire id": fire, "Sensor ID": id, "Stage slug": "code-generation", "Output path": "src/api.ts" });
const events: FixtureEvent[] = [
  { type: "SESSION_STARTED", second: 0, fields: { Session: "session-one" } },
  { type: "WORKFLOW_STARTED", second: 0, fields: { Scope: "service-build" } },
  { type: "STAGE_STARTED", second: 10, fields: { Stage: "domain-design" } },
  { type: "STAGE_COMPLETED", second: 600, fields: { Stage: "domain-design" } },
  { type: "STAGE_STARTED", second: 610, fields: { Stage: "code-generation" } },
  { type: "UNIT_STARTED", second: 620, fields: { Stage: "code-generation", Unit: "api", "Attempt Generation": "1" } },
  { type: "ARTIFACT_CREATED", second: 700, fields: { Stage: "code-generation", File: "construction/code-generation/api-design.md" } },
  { type: "SENSOR_FIRED", second: 800, fields: { ...f("a1111111"), "Configured severity": "blocking" } },
  { type: "SENSOR_PASSED", second: 802, fields: { ...f("a1111111"), "Duration ms": "210", "Gate effect": "satisfied" } },
  { type: "SENSOR_FIRED", second: 810, fields: f("a2222222", "dependency-scan") },
  { type: "SENSOR_FAILED", second: 815, fields: { ...f("a2222222", "dependency-scan"), "Findings count": "2", "Gate effect": "advisory" } },
  { type: "SENSOR_FIRED", second: 820, fields: f("a3333333", "security-scan") },
  { type: "SENSOR_PASSED", second: 821, fields: { ...f("a3333333", "security-scan"), Note: "tool-unavailable", "Duration ms": "1" } },
  { type: "SENSOR_FIRED", second: 830, fields: f("a4444444", "load-check") },
  { type: "SENSOR_BUDGET_OVERRIDE", second: 840, fields: { ...f("a4444444", "load-check"), "Cap layer": "binding", "Cap value": "10" } },
  { type: "REVIEW_REQUESTED", second: 900, fields: { Stage: "code-generation", Reviewer: "Code reviewer", Iteration: "1", "Artifact Fingerprint": "sha256:" + "a".repeat(64), "Request Id": "review:11111111111111111111111111111111" } },
  { type: "REVIEW_COMPLETED", second: 950, fields: { Stage: "code-generation", Reviewer: "Code reviewer", Iteration: "1", "Artifact Fingerprint": "sha256:" + "a".repeat(64), "Request Id": "review:11111111111111111111111111111111", Verdict: "READY" } },
  { type: "ARTIFACT_UPDATED", second: 960, fields: { Stage: "code-generation", File: "construction/code-generation/api-design.md" } },
  { type: "UNIT_COMPLETED", second: 980, fields: { Stage: "code-generation", Unit: "api", "Attempt Generation": "1" } },
  { type: "STAGE_AWAITING_APPROVAL", second: 1000, fields: { Stage: "code-generation" } }
];
const variants: Array<[string, string, FixtureEvent[]]> = [
  ["checkout-api", "Checkout API · synthetic example", events],
  ["catalog-search", "Catalog search · synthetic example", [
    ...events.slice(0, 4), { type: "STAGE_STARTED", second: 610, fields: { Stage: "code-generation" } },
    { type: "WORKFLOW_PARKED", second: 1200, fields: { Stage: "code-generation" } },
    { type: "SESSION_ENDED", second: 1201, fields: { Session: "session-one" } }
  ]],
  ["notification-worker", "Notification worker · synthetic example", [
    ...events.slice(0, 4), { type: "STAGE_STARTED", second: 610, fields: { Stage: "code-generation" } },
    { type: "SESSION_ENDED", second: 1300, fields: { Session: "session-one" } },
    { type: "SESSION_RESUMED", second: 1600, fields: { Session: "session-two" } },
    { type: "STAGE_COMPLETED", second: 2000, fields: { Stage: "code-generation" } },
    { type: "STAGE_STARTED", second: 2001, fields: { Stage: "build-and-test" } },
    { type: "STAGE_COMPLETED", second: 2290, fields: { Stage: "build-and-test" } },
    { type: "WORKFLOW_COMPLETED", second: 2300 },
    { type: "SESSION_ENDED", second: 2301, fields: { Session: "session-two" } }
  ]]
];
const scenarios: DemoScenario[] = [
  ...variants.map(([id, title, events]) => ({
    id, title, events, projectId: "synthetic-examples", projectName: "Example workspace (synthetic)",
    units: [
      { id: "api", name: "API service", bolt: "Foundation", dependencies: [] },
      { id: "client", name: "Client integration", bolt: "Integration", dependencies: ["api"] },
      { id: "tests", name: "Contract tests", bolt: "Integration", dependencies: ["api", "client"] }
    ]
  })),
  ...additionalScenarios
];
for (const { id, title, events: es, projectId, projectName, units } of scenarios) {
  const path = join(samples, id + ".md");
  atomicWrite(path, auditText(es));
  const planPath = units ? join(samples, id + ".plan.json") : undefined;
  if (planPath) atomicWrite(planPath, JSON.stringify({ schema: "aidlc-plan/v1", id: "delivery-plan", recordedAt: baseTime, units }, null, 2));
  const s = registerSource(data, { input: path, projectId, projectName,
    intentId: id, title, version: "synthetic/native-2.9.0", plan: planPath });
  console.log(JSON.stringify(exportSource(data, s)));
}
const store = new Store(data);
console.log(JSON.stringify(store.collect(join(data, "outbox"))));
store.close();
