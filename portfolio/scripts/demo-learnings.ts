// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { git } from "../src/git-reader.ts";

const root = "aidlc/spaces/default";
const rule = (text: string, stage: string, cid: string, date: string) =>
  `- ${text} (learned ${date}) <!-- cid:${stage}:${cid} -->`;
function projectMemory(practices: string[], forbidden: string[], rules: string[]) {
  return "# Project memory\n\n## Mandated practices\n" + practices.map(text => "- " + text).join("\n") +
    "\n\n## Forbidden practices\n" + forbidden.map(text => "- " + text).join("\n") +
    "\n\n---\n\n## Learnings\n" + rules.join("\n") + "\n";
}
function stageMemory(interpretation: string, tradeoff: string, question: string, deviation?: string) {
  return "# Stage memory\n\n## Interpretations\n- " + interpretation +
    (deviation ? "\n\n## Deviations\n- " + deviation : "") +
    "\n\n## Tradeoffs\n- " + tradeoff + "\n\n## Open questions\n- " + question + "\n";
}

/** Illustrative records in Engineering's native format, committed only to demo Git repositories. */
export async function seedDemoLearnings(repository: string, projectId: string) {
  const marker = ".learnings-demo-version", files: Record<string, string> = {};
  if (existsSync(join(repository, marker))) return;
  if (projectId === "demo-commerce") {
    files[`${root}/memory/project.md`] = projectMemory(
      ["Keep duplicate-payment tests with the payment adapter.", "Give each acceptance criterion one Given / When / Then."],
      ["Never retry a payment with a new idempotency key."],
      [
        rule("Ask for the settlement window before choosing retry timings.", "requirements-analysis", "c1", "2026-10-01"),
        rule("Keep the unit’s test report beside its code summary so reviewers can trace the result.", "code-generation", "c2", "2026-10-03"),
        rule("Name an approver for each money movement before the design gate.", "application-design", "c3", "2026-10-04")
      ]);
    files[`${root}/memory/team.md`] = projectMemory(
      ["Record the customer-visible recovery path before approving a payment change."],
      ["Do not treat an omitted test tier as a passing test."],
      [rule("Capture the operational owner alongside any retry or escalation decision.", "application-design", "c4", "2026-10-05")]);
    files[`${root}/intents/261001-checkout-modernization/construction/payment-adapter/code-generation/memory.md`] = stageMemory(
      "“Payment recovery” means retrying the original payment, not creating another charge.",
      "An asynchronous ledger write keeps checkout available, but the receipt may appear after the payment response.",
      "Who owns the daily recovery limit once the payment adapter goes live?",
      "Batch recovery moved to a later release; the current unit handles one payment at a time.");
    files[`${root}/intents/261002-payment-recovery/inception/application-design/memory.md`] = stageMemory(
      "“Wallets” means the two providers already named in the requirements.",
      "Three retries recover temporary provider failures, but increase the time before support can intervene.",
      "Should a failed recovery be surfaced to the customer immediately or after the retry window?");
    // A second native space in the same workspace demonstrates source-scoped
    // memory without inventing another workspace or duplicating shared entries.
    files["aidlc/spaces/payments-team/memory/project.md"] =
      "# Project memory\n\n## Learnings\n" + rule("Record the reconciliation owner when a new payment provider is introduced.", "scope-definition", "c1", "2026-10-06") + "\n";
  } else if (projectId === "demo-data") {
    files[`${root}/memory/project.md`] = projectMemory(
      ["Version the schema contract with the importer.", "Test an interrupted import before enabling scheduled runs."],
      ["Never replace a schema fixture solely to make a failing contract check pass."],
      [
        rule("Make the freshness window explicit when a stakeholder asks for a real-time export.", "requirements-analysis", "c1", "2026-10-02"),
        rule("Preserve the source record identifier through validation, retries, and error reports.", "functional-design", "c2", "2026-10-04")
      ]);
    files[`${root}/intents/260928-customer-data-import/construction/import-worker/build-and-test/memory.md`] = stageMemory(
      "The customer identifier is stable across retries; the import attempt identifier is not.",
      "Rejecting the entire batch preserves a consistent schema, but delays valid records alongside the failing ones.",
      "Which team approves a new schema version for existing customers?",
      "The contract fixture stayed on the previous schema until the owning team resolves the mismatch.");
    files[`${root}/intents/260915-analytics-export/inception/requirements-analysis/memory.md`] = stageMemory(
      "“Real time” means data available within fifteen minutes for the reporting use case.",
      "A fifteen-minute refresh reduces pipeline load, but cannot support an immediate post-purchase report.",
      "Does the freshness target also apply during a backfill?");
  } else if (projectId === "demo-experience") {
    files[`${root}/memory/project.md`] = projectMemory(
      ["Include a keyboard-only path in onboarding acceptance criteria."],
      ["Do not assume a signed-in customer already has a completed profile."],
      [
        rule("Ask which device contexts are in scope before producing onboarding mockups.", "scope-definition", "c1", "2026-10-03"),
        rule("Record where a support journey hands control back to a person.", "application-design", "c2", "2026-10-05")
      ]);
    files[`${root}/intents/261004-account-onboarding/ideation/rough-mockups/memory.md`] = stageMemory(
      "“One account” means one sign-in across products; each product can still keep its own profile.",
      "Progressive profile collection shortens the first visit, but adds follow-up prompts later.",
      "Which profile fields must be collected before the first purchase?");
    files[`${root}/intents/260930-self-service-support/inception/application-design/memory.md`] = stageMemory(
      "An escalation must retain the customer's original question and the troubleshooting steps already completed.",
      "Showing fewer suggested answers reduces choice overload, but may hide a useful less-common answer.",
      "Who maintains the escalation categories after launch?");
  }
  if (!Object.keys(files).length) return;
  const run = (args: string[]) => git(["-C", repository, "-c", "user.name=AIDLC demo",
    "-c", "user.email=demo@example.invalid", "-c", "commit.gpgsign=false", ...args]);
  if ((await run(["status", "--porcelain"])).trim()) throw new Error("Demo repository has working-tree changes. Memory examples were not written.");
  files[marker] = "1\n";
  for (const path of Object.keys(files)) if (existsSync(join(repository, path)))
    throw new Error("A demo memory output already exists; it was not overwritten.");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repository, path)), { recursive: true });
    writeFileSync(join(repository, path), text);
  }
  await run(["add", "--", ...Object.keys(files)]);
  await run(["commit", "--quiet", "--no-verify", "-m", "Publish illustrative saved rules, practices, and agent notes"]);
}
