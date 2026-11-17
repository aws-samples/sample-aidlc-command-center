// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { discover } from "../engineering/server/discovery.ts";
import { buildHome } from "../engineering/server/model/home.ts";
import { buildIntent, recordDirOf } from "../engineering/server/model/intent.ts";
import { CONSTRUCTION } from "../engineering/server/model/units.ts";
import { learningsLens, lensCtx } from "../engineering/server/lenses.ts";
import { listIntents } from "../engineering/server/parse/registry.ts";
import { loadCatalog } from "../engineering/server/parse/stage-graph.ts";
import { cachedHealth } from "../engineering/server/health.ts";
import type { CellState, IntentModel } from "../engineering/server/types.ts";
import { compareFacts, expectedFacts, type CheckResult, type Facts, type Ledger } from "./ledger.ts";

/** A unit is complete when every Construction cell is done, not applicable, or inferred from the audit (CellState, engineering/server/types.ts). */
const COMPLETE: CellState[] = ["done", "na", "inferred"];

/** Facts the Engineering model does not expose; a null here is by design, any other null is a missing field. */
export const ENGINEERING_NULL_BY_DESIGN: (keyof Facts)[] = ["questionsAnswered"];

export function engineeringFacts(model: IntentModel, ledger: Ledger, rules: { rulesLearned: number; rules: { text: string }[] }): Facts {
  // The failure is matched to the designed sensor id through the raw audit fields. The pass can only be counted per
  // stage (hiddenCounts.sensorPassed does not record which sensor passed), so it is checked at stage level.
  const stageEvents = (event: string) => model.events.filter(e => e.raw.event === event && e.stage === ledger.sensor.stage
    && e.raw.fields["Sensor ID"] === ledger.sensor.id).length;
  const passed = model.hiddenCounts[ledger.sensor.stage]?.sensorPassed ?? 0;
  return {
    status: model.status, plannedStages: model.plannedCount, doneStages: model.doneCount, skippedStages: model.skippedCount,
    unitsTotal: model.units.length,
    unitsComplete: model.units.filter(u => CONSTRUCTION.every(stage => COMPLETE.includes(u.cells[stage] as CellState))).length,
    rejections: model.events.filter(e => e.raw.event === "GATE_REJECTED").length,
    sensorFailedThenPassed: stageEvents("SENSOR_FAILED") > 0 && passed > 0,
    reviewsReady: model.reviews.ready, questionsAnswered: null,
    learningFound: rules.rules.some(rule => rule.text.includes(ledger.learning.text)),
    tokens: model.tokens.recorded ? model.tokens.value : null, unparsed: model.unparsed,
  };
}

export async function checkEngineering(ledger: Ledger): Promise<CheckResult> {
  const found = await discover({ version: 1, roots: [], pins: [ledger.project], hidden: [], repos: [], theme: "auto" });
  const home = await buildHome(found);
  const workspace = home.workspaces[0];
  const ref = (await listIntents(ledger.project)).find(r => r.dir === ledger.intentDir);
  if (!workspace || !ref) return { name: "engineering", mismatches: [{ check: "engineering", field: "intent", expected: ledger.intentDir, actual: null }], notChecked: [], info: {} };
  const model = await buildIntent(ledger.project, ref, (await loadCatalog(ledger.project)).stages);
  const lens = await learningsLens(await lensCtx(ledger.project, ref, recordDirOf(ledger.project, ref), (await loadCatalog(ledger.project)).stages));
  const rules = { rulesLearned: lens.rules.length, rules: lens.rules };
  const result = compareFacts("engineering", expectedFacts(ledger), engineeringFacts(model, ledger, rules), ENGINEERING_NULL_BY_DESIGN);
  const health = await cachedHealth(found, new Date());
  const hardStops = health.issues.filter(issue => issue.group === "hard-stop" && !issue.resolved);
  if (hardStops.length) result.mismatches.push({ check: "engineering", field: "health.hardStops", expected: 0, actual: hardStops.map(i => i.message) });
  if (model.tokens.recorded === false) for (const m of result.mismatches) if (m.field === "tokens") m.actual = model.tokens.reason;
  return { name: "engineering", ...result, info: {
    units: model.units, rulesLearned: rules.rulesLearned, workspaceRulesLearned: workspace.rulesLearned,
    unitsCompleteStrict: model.units.filter(u => CONSTRUCTION.every(stage => u.cells[stage] === "done")).length,
    todoCells: model.units.map(u => ({ unit: u.name, todo: CONSTRUCTION.filter(stage => u.cells[stage] === "todo") })), issueGroups: health.issues.map(i => i.group), liveness: model.liveness } };
}
