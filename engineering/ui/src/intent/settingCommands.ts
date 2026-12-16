// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0

/** The `/aidlc` flag that changes each setting for the active intent, and the values the engine accepts. */
const LEVERS: Record<string, { flag: string; values: string[] | null }> = {
  Scope: { flag: "--scope", values: null },
  Depth: { flag: "--depth", values: ["minimal", "standard", "comprehensive"] },
  "Test Strategy": { flag: "--test-strategy", values: ["minimal", "standard", "comprehensive"] },
  "Review Override": { flag: "--review", values: ["none", "advisory", "adversarial"] },
  "Guard Policy": { flag: "--guard-policy", values: ["strict", "relaxed", "off"] },
  "Plan Approval": { flag: "--plan-approval", values: ["on", "off"] },
  "Summary Confirmation": { flag: "--summary-confirmation", values: ["on", "off"] },
  Sensors: { flag: "--sensors", values: ["on", "off"] },
  Learnings: { flag: "--learnings", values: ["on", "off"] },
  Collaborators: { flag: "--collaborators", values: ["on", "off"] },
};

/** The `/aidlc` commands that change `name` away from `current`, or null when the setting has no `/aidlc` flag. */
export function settingCommands(name: string, current: string | null): string[] | null {
  const l = LEVERS[name];
  if (!l) return null;
  if (!l.values) return [`/aidlc ${l.flag} <plan>`];
  const cur = (current ?? "").trim().toLowerCase();
  return l.values.filter((v) => v !== cur).map((v) => `/aidlc ${l.flag} ${v}`);
}
