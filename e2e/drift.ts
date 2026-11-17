// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { NATIVE_EVENTS } from "../portfolio/src/native-events.ts";

export type Drift = { warnings: string[]; failures: string[] };
const LIFECYCLE = /^(STAGE|GATE|PHASE|UNIT|BOLT|WORKFLOW)_/;
const STATE_FIELDS = ["Current Stage", "Scope", "Depth", "Start Date"];
const PLAN_ROW = /^- \[(.)\] ([a-z0-9-]+)\s+—\s+(EXECUTE|SKIP)\b/;

export function checkDrift(auditText: string, stateText: string, totalStages: number, known: ReadonlySet<string> = NATIVE_EVENTS): Drift {
  const drift: Drift = { warnings: [], failures: [] };
  const blocks = auditText.split(/\n---\n?/).filter(block => block.includes("**Event**:"));
  const typeOf = (block: string) => block.match(/\*\*Event\*\*: ([A-Z0-9_]+)/)?.[1];
  const types = [...new Set(blocks.map(typeOf).filter(Boolean) as string[])].sort();
  for (const type of types) {
    if (known.has(type)) continue;
    if (LIFECYCLE.test(type)) drift.failures.push(`Unknown lifecycle event ${type}`); else drift.warnings.push(`Unknown event ${type}`);
  }
  for (const field of STATE_FIELDS) if (!new RegExp(`^- \\*\\*${field}\\*\\*:`, "m").test(stateText)) drift.failures.push(`State field ${field} is missing`);
  const rows = stateText.split("\n").filter(line => PLAN_ROW.test(line)).length;
  if (rows !== totalStages) drift.failures.push(`Plan rows: found ${rows}, expected ${totalStages}`);
  const completed = blocks.filter(block => typeOf(block) === "STAGE_COMPLETED");
  if (completed.some(block => !/\*\*Stage\*\*:/.test(block))) drift.failures.push("A STAGE_COMPLETED has no Stage field");
  if (!completed.some(block => /\*\*Tokens In\*\*:/.test(block))) drift.failures.push("No STAGE_COMPLETED carries Tokens In");
  return drift;
}
