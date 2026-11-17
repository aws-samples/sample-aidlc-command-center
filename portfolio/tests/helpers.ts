// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAudit } from "../src/audit.ts";
import { ADAPTER, CONTRACT, FAMILIES, type Snapshot } from "../src/model.ts";
import { hash } from "../src/util.ts";
import { sealSnapshot } from "../src/contract.ts";

export type FixtureEvent = { type: string; second: number; fields?: Record<string, string>; at?: string };
export const baseTime = "2026-09-29T09:00:00.000Z";
export const at = (second: number) => new Date(Date.parse(baseTime) + second * 1000).toISOString();
export function auditText(events: FixtureEvent[]) {
  return "# AI-DLC Audit Log\n\n" + events.map(e =>
    `## ${e.type}\n**Timestamp**: ${e.at ?? at(e.second)}\n**Event**: ${e.type}\n${Object.entries(e.fields ?? {}).map(([k, v]) => `**${k}**: ${v}`).join("\n")}\n\n---\n\n`
  ).join("");
}
export function fixture(events: FixtureEvent[], intent = "test-intent", project = "test-project"): Snapshot {
  const text = auditText(events), shard = hash("fixture.md"), parsed = parseAudit(text, shard, intent);
  return sealSnapshot({
    schema: CONTRACT, project: { id: project, name: project }, intent: { id: intent, title: intent },
    source: { id: "fixture-source", adapter: ADAPTER, version: "synthetic/native-2.9.0", label: "Synthetic test fixture" },
    capturedAt: at(7200), files: [{ id: shard, sha256: hash(text), bytes: Buffer.byteLength(text), complete: parsed.complete }],
    events: parsed.events, plans: [], coverage: Object.fromEntries(FAMILIES.map(k => [k, k === "events" ? "available" : "not_recorded"])) as Snapshot["coverage"],
    findings: parsed.findings, measurements: []
  });
}
export const basic: FixtureEvent[] = [
  { type: "WORKFLOW_STARTED", second: 0, fields: { Scope: "service-build" } },
  { type: "STAGE_STARTED", second: 0, fields: { Stage: "code-generation" } },
  { type: "STAGE_AWAITING_APPROVAL", second: 50, fields: { Stage: "code-generation" } },
  { type: "GATE_APPROVED", second: 80, fields: { Stage: "code-generation" } },
  { type: "STAGE_COMPLETED", second: 90, fields: { Stage: "code-generation" } },
  { type: "WORKFLOW_COMPLETED", second: 100 }
];
export const temp = () => realpathSync(mkdtempSync(join(tmpdir(), "aidlc-dashboard-test-")));
