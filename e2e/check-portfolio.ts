// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RepositoryService } from "../portfolio/src/repositories.ts";
import { LOCAL_ADMIN } from "../portfolio/src/store.ts";
import { compareFacts, expectedFacts, type CheckResult, type Facts, type Ledger, type Mismatch } from "./ledger.ts";

/** The Portfolio summary has no sensor ids or unparsed counts; every other null is a missing field. */
export const PORTFOLIO_NULL_BY_DESIGN: (keyof Facts)[] = ["sensorFailedThenPassed", "unparsed"];

export function portfolioFacts(intent: any, learnings: { entries: { text: string }[] }, ledger: Ledger): Facts {
  const d = intent.delivery ?? {}; const counts = intent.usage?.counts;
  return {
    status: intent.status === "completed" ? "complete" : intent.status, plannedStages: d.stagesTotal ?? null,
    doneStages: d.stagesCompleted ?? null, skippedStages: d.stagesSkipped ?? null,
    unitsTotal: d.unitsTotal ?? null, unitsComplete: d.unitsBuilt ?? null, rejections: d.revisionCycles ?? null,
    sensorFailedThenPassed: null, reviewsReady: d.reviewPasses ?? null, questionsAnswered: d.answeredQuestions ?? null,
    learningFound: learnings.entries.some(entry => entry.text.includes(ledger.learning.text)),
    tokens: counts && counts.input !== null ? { input: counts.input, output: counts.output, cacheRead: counts.cacheRead, cacheWrite: counts.cacheWrite } : null,
    unparsed: null,
  };
}

/** Connect the committed scenario repository to a fresh Portfolio data folder and sync it. */
export async function checkPortfolio(ledger: Ledger, data = mkdtempSync(join(tmpdir(), "aidlc-e2e-portfolio-"))): Promise<CheckResult & { consistency: Mismatch[]; data: string }> {
  const service = new RepositoryService(data);
  try {
    const record = await service.register({ location: ledger.project, branch: "main" }, LOCAL_ADMIN);
    const synced = await service.sync(record.repository.id);
    const intents = service.store.intents(LOCAL_ADMIN) as any[];
    const intent = intents.find(i => i.directory?.endsWith(ledger.intentDir) || i.nativeIntentId === ledger.intentDir);
    if (!intent) return { name: "portfolio", mismatches: [{ check: "portfolio", field: "intent", expected: ledger.intentDir, actual: null }], notChecked: [], info: { status: synced.status }, consistency: [], data };
    const learnings = service.store.learnings(LOCAL_ADMIN) as any;
    const result = compareFacts("portfolio", expectedFacts(ledger), portfolioFacts(intent, learnings, ledger), PORTFOLIO_NULL_BY_DESIGN);
    const consistency: Mismatch[] = [];
    const summarySkipped = intent.stagesSkipped; const deliverySkipped = intent.delivery?.stagesSkipped;
    if (typeof summarySkipped !== "number" || typeof deliverySkipped !== "number" || summarySkipped !== deliverySkipped) consistency.push({ check: "portfolio", field: "stagesSkipped (summary vs delivery)", expected: deliverySkipped ?? "missing", actual: summarySkipped ?? "missing" });
    // RepositoryRecord { status: { state, error }, audit: { issues } } (portfolio/src/repositories.ts:26-33, committed-audits.ts:28-32).
    if (synced.status.state !== "ready" || synced.status.error || synced.audit === null || synced.audit.issues.length)
      consistency.push({ check: "portfolio", field: "sync", expected: "ready without audit issues", actual: { state: synced.status.state, error: synced.status.error, issues: synced.audit?.issues ?? null } });
    return { name: "portfolio", ...result, mismatches: [...result.mismatches, ...consistency], consistency, info: { intentId: intent.id, delivery: intent.delivery, readiness: intent.readiness }, data };
  } finally { service.stop(); }
}
