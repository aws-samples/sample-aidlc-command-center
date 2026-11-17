// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import type { AuditEvent, Run } from "./model.ts";
import { hash, safeText } from "./util.ts";

export interface AttentionSeed {
  kind: "decision" | "question" | "review" | "check" | "plan" | "revision" | "freshness" | "quality" | "sync";
  label: string; since: string | null; evidence: string[];
  key?: string;
  explanation?: string;
  relatedEvidence?: string[];
  context?: {
    reason?: string; decision?: string; requestedChange?: string; owner?: string | null;
    impact?: string | null; nextStep?: string | null; stage?: string | null; unit?: string | null;
    options?: Array<{ key: string; text: string }>; file?: { path: string; line: number };
  };
}

const names = (value: string | null | undefined) => value?.replace(/[-_]/g, " ") || "this stage";

/** Describe only the open item's own evidence. Ownership and requested decisions are never inferred. */
export function explainAttention(run: Run, seeds: AttentionSeed[], sourceId: string) {
  const events = new Map(run.events.map(e => [e.id, e]));
  return seeds.map(seed => {
    const records = [...new Set(seed.evidence)].map(id => events.get(id)).filter((e): e is AuditEvent => !!e);
    const latest = records.at(-1);
    const field = (...keys: string[]) => {
      for (const event of [...records].reverse()) for (const key of keys) if (event.fields[key]?.trim()) return event.fields[key];
      return null;
    };
    const stage = seed.context?.stage ?? latest?.stage ?? null, unit = seed.context?.unit ?? latest?.unit ?? null;
    const sensor = field("Sensor ID"), findings = field("Findings count"), blockers = field("Blocking Sensor IDs");
    const reason = seed.explanation ?? ({
      decision: `The ${names(stage)} stage is awaiting approval. No approval or rejection is recorded for this open gate.`,
      question: "This question has no saved answer in the committed questions file.",
      review: "The latest review still requests changes. No later passing review or stage completion has cleared it.",
      check: `${sensor || "A check"} recorded a failing result${findings ? ` with ${findings} finding${findings === "1" ? "" : "s"}` : ""} and is configured to block progress${unit ? ` for ${unit}` : ""}. No verified passing result or later stage completion has cleared it.`,
      plan: `Plan approval was blocked${blockers ? ` by ${blockers}` : ""}. No later approval or override is recorded for this plan.`,
      revision: "The workflow is revising after requested changes. The reason for those changes was not included in the available structured audit fields.",
      freshness: `${seed.label}. The latest committed checkpoint may no longer describe where the work stands.`,
      quality: "The latest audit could not establish a reliable lifecycle state. Review the recorded findings before relying on this checkpoint.",
      sync: "The repository could not be synchronized. The dashboard is showing the last successfully read checkpoint."
    })[seed.kind];
    const actions = {
      decision: `Review the ${names(stage)} approval gate and record approval or requested changes in the workflow.`,
      question: "Review the question and its options, then record the answer in the workflow.",
      review: "Address the review findings and request another review of the updated work.",
      check: "Review the check findings, resolve the failures, and commit a verified passing check result.",
      plan: "Review the blocking conditions and record plan approval or an explicit override in the workflow.",
      revision: "Address the requested changes, then submit the updated work for approval.",
      freshness: "Ask the team to commit its latest AIDLC audit, or confirm whether the intent is still paused.",
      quality: "Review the audit findings, commit a complete audit, and synchronize the repository.",
      sync: "Review the repository connection and sync error, restore access, then synchronize again."
    };
    const feedback = seed.kind === "revision" ? field("Feedback") : null;
    const recordedReason = seed.context?.reason || field("Reason", "Blocked reason") || feedback;
    const nextStep = seed.context?.nextStep ?? field("Next step", "Requested action", "Next Action");
    const { explanation: _explanation, relatedEvidence: _related, context: _context, ...base } = seed;
    return {
      ...base, id: hash([sourceId, seed.kind, seed.key ?? "", seed.evidence.join("|"), seed.since ?? ""].join("\0")),
      evidence: [...new Set([...(seed.relatedEvidence ?? []), ...records.map(e => e.id)])].filter(id => events.has(id)), stage, unit, sensor,
      reason: recordedReason ?? safeText(reason, 1200), reasonRecorded: !!recordedReason,
      decision: seed.context?.decision ?? field("Decision needed", "Question"),
      requestedChange: seed.context?.requestedChange ?? field("Requested change") ?? feedback,
      impact: seed.context?.impact ?? field("Impact"),
      owner: seed.context?.owner ?? field("Owner", "Decision owner"),
      nextStep: nextStep ?? actions[seed.kind], nextStepRecorded: !!nextStep,
      options: seed.context?.options ?? [],
      sourceFiles: seed.context?.file ? [seed.context.file] : [],
    };
  });
}
export type Attention = ReturnType<typeof explainAttention>[number];
