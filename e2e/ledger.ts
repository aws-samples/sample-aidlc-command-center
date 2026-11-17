// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { InterfaceChanged } from "./directive.ts";
import type { Tokens } from "./env.ts";

export interface Ledger {
  aidlcVersion: string; project: string; intentDir: string; scope: string;
  plannedStages: number; totalStages: number;
  /** Stages the engine counted done / skipped at the end of the run (its own "(n/m overall)" and the state file's SKIP rows). */
  doneStages: number; skippedStages: number;
  /** Gate-approved stages from the audit log, in completion order: "stage", or "stage@unit" when the audit block names a Unit. */
  completed: string[];
  units: string[];
  rejected: { stage: string; reason: string }[];
  sensor: { stage: string; id: string; failedThenPassed: boolean };
  questionsAnswered: number; reviewsReady: number;
  learning: { stage: string; text: string };
  tokens: Tokens; commit: string;
}

/** What a view shows, in one shape. null means the view does not expose the value. */
export interface Facts {
  status: string | null; plannedStages: number | null; doneStages: number | null; skippedStages: number | null;
  unitsTotal: number | null; unitsComplete: number | null; rejections: number | null;
  sensorFailedThenPassed: boolean | null; reviewsReady: number | null; questionsAnswered: number | null;
  learningFound: boolean | null; tokens: Tokens | null; unparsed: number | null;
}
export type Mismatch = { check: string; field: string; expected: unknown; actual: unknown };

export function expectedFacts(l: Ledger): Facts {
  return {
    status: "complete", plannedStages: l.plannedStages, doneStages: l.doneStages, skippedStages: l.skippedStages,
    unitsTotal: l.units.length, unitsComplete: l.units.length, rejections: l.rejected.length,
    sensorFailedThenPassed: l.sensor.failedThenPassed, reviewsReady: l.reviewsReady, questionsAnswered: l.questionsAnswered,
    learningFound: true, tokens: l.tokens, unparsed: 0,
  };
}

/** Units named by the `@unit` suffixes of completed stages, in order of first appearance; they must be the units the scenario designed. */
export function deriveUnits(completed: string[], designed: readonly string[]): string[] {
  const units = [...new Set(completed.map(entry => entry.split("@")[1]).filter((unit): unit is string => Boolean(unit)))];
  if (units.length !== designed.length || !designed.every(unit => units.includes(unit)))
    throw new InterfaceChanged("units", `the audit log completed stages for units [${units.join(", ")}], but the scenario designed [${designed.join(", ")}]`);
  return units;
}

/**
 * Compare a view against the ledger. A null the view returns is "not exposed" only for the fields the caller
 * declares null by design; any other null (for example a renamed field) is a mismatch against "missing".
 */
export function compareFacts(check: string, expected: Facts, actual: Facts, nullByDesign: readonly (keyof Facts)[]) {
  const mismatches: Mismatch[] = []; const notChecked: string[] = [];
  for (const field of Object.keys(expected) as (keyof Facts)[]) {
    if (actual[field] === null) {
      if (nullByDesign.includes(field)) notChecked.push(field);
      else mismatches.push({ check, field, expected: expected[field], actual: "missing" });
      continue;
    }
    if (JSON.stringify(actual[field]) !== JSON.stringify(expected[field])) mismatches.push({ check, field, expected: expected[field], actual: actual[field] });
  }
  return { mismatches, notChecked };
}

export type CheckResult = { name: string; mismatches: Mismatch[]; notChecked: string[]; info: Record<string, unknown> };
