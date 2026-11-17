#!/usr/bin/env bun
// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Make the seeded demo move: every ~4 s, append one complete audit entry to the demo's active intent (stage progress,
// an artifact write, a review verdict, a question asked then answered, a gate opened then approved), forever.
// Usage: bun scripts/demo-live.ts [dir]   (default .data-demo; `bun run demo:live [dir]`). Stop with Ctrl+C.
// DEMO_LIVE_MS changes the interval; DEMO_LIVE_STEPS=<n> stops after n entries (the screenshot script uses both).
import { existsSync } from "node:fs";
import { appendFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ACTIVE_INTENT, auditBlock, MARKER } from "./seed-demo";

const INTERVAL_MS = Number(process.env.DEMO_LIVE_MS ?? 4_000);
const MAX_STEPS = Number(process.env.DEMO_LIVE_STEPS ?? Infinity);
const iso = () => new Date().toISOString().replace(/\.\d+Z$/, "Z");

type Step = { event: string; f: Record<string, string>; say: string; before?: () => Promise<void> };

/** One cycle for `unit` at `stage`; `n` numbers the cycle so artifacts and review iterations differ. */
function cycle(rec: string, stage: string, unit: string, n: number): Step[] {
  const file = join(rec, "construction", unit, stage, stage === "code-generation" ? "code-summary.md" : "test-report.md");
  const directive = join(rec, ".aidlc-active-directive.json");
  const ask = stage === "code-generation"
    ? { decision: "How should failed ledger writes be retried?", options: "Exponential backoff,Fixed interval,Dead-letter after one try", answer: "Exponential backoff" }
    : { decision: "Run the contract tests against the sandbox ledger too?", options: "Yes,No (unit tests only)", answer: "Yes" };
  const S = { Stage: stage, Unit: unit };
  return [
    { event: "UNIT_STARTED", f: S, say: `${unit} · ${stage} started` },
    { event: "ARTIFACT_UPDATED", f: { ...S, File: file, Tool: "Edit" }, say: `wrote ${file.split("/").slice(-3).join("/")}`,
      before: async () => {
        await mkdir(join(file, ".."), { recursive: true });
        await writeFile(file, `# ${stage === "code-generation" ? "Code summary" : "Test report"}: ${unit}\n\n> Illustrative demo content. Not a real project.\n\nPass ${n}: ${stage === "code-generation" ? "the ledger client and its retries are generated" : "unit and contract suites pass"} (updated ${iso()}).\n`);
      } },
    { event: "REVIEW_COMPLETED", f: { ...S, Verdict: "READY", Reviewer: "aidlc-architecture-reviewer-agent", Iteration: String(n) }, say: "review READY" },
    { event: "DECISION_RECORDED", f: { ...S, Decision: ask.decision, Options: ask.options }, say: `question asked: ${ask.decision}`,
      before: () => writeFile(directive, JSON.stringify({ version: 1, stage, unit, kind: "ask" }, null, 2) + "\n") },
    { event: "QUESTION_ANSWERED", f: { ...S, Details: ask.answer }, say: `answered: ${ask.answer}`, before: () => rm(directive, { force: true }) },
    { event: "STAGE_AWAITING_APPROVAL", f: S, say: "gate opened, awaiting approval" },
    { event: "GATE_APPROVED", f: { ...S, "User Input": "Approve" }, say: "gate approved" },
    { event: "UNIT_COMPLETED", f: S, say: `${unit} · ${stage} complete` },
  ];
}

if (import.meta.main) {
  const dir = resolve(process.argv[2] ?? ".data-demo");
  const rec = join(dir, "workspaces", ACTIVE_INTENT.ws, "aidlc/spaces/default/intents", ACTIVE_INTENT.dir);
  const shard = join(rec, "audit", ACTIVE_INTENT.shard);
  if (!existsSync(join(dir, MARKER)) || !existsSync(shard)) {
    console.error(`demo:live: no seeded demo in ${dir}. Run \`bun run demo ${process.argv[2] ?? ".data-demo"}\` first.`);
    process.exit(1);
  }
  console.log(`Appending to ${ACTIVE_INTENT.ws} / ${ACTIVE_INTENT.dir} every ${INTERVAL_MS / 1000}s. Press Ctrl+C to stop.`);
  // Stopping mid-question must not leave the demo asking forever.
  const quit = async () => { await rm(join(rec, ".aidlc-active-directive.json"), { force: true }); process.exit(0); };
  process.on("SIGINT", quit); process.on("SIGTERM", quit);
  const plan: [string, string][] = [["code-generation", "ledger-sync"], ["build-and-test", "ledger-sync"]];
  let n = 0; let written = 0;
  for (;;) {
    const [stage, unit] = plan[n % plan.length]!; n++;
    for (const step of cycle(rec, stage, unit, n + 2)) {
      await Bun.sleep(INTERVAL_MS);
      await step.before?.();
      // One complete, `---`-terminated entry per write: a reader never sees half an entry.
      await appendFile(shard, auditBlock(iso(), step.event, step.f));
      console.log(`${new Date().toLocaleTimeString()}  ${step.event.padEnd(24)} ${step.say}`);
      if (++written >= MAX_STEPS) await quit();
    }
  }
}
