// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { auditBlockField } from "../vendor/audit-field.ts";
import type { AuditEvent, Finding } from "./model.ts";
import { hash, iso, safePath, safeText } from "./util.ts";
import { NATIVE_EVENTS } from "./native-events.ts";

// Explicit scalar field policy, including recorded follow-up context.
// Prompts, responses, commands, code and arbitrary narratives are not projected.
export const SAFE_FIELDS = new Set([
  "Scope", "Stage", "Stage slug", "Current Stage", "Unit", "Unit name", "Session", "Session ID",
  "Workflow", "Phase", "From phase", "To phase", "Stage count", "Stages completed",
  "Fire id", "Sensor ID", "Duration ms", "Findings count", "Cap layer", "Cap value", "Observed value",
  "Configured severity", "Severity", "Gate effect", "Gate Effect", "Blocking Sensor IDs",
  "Revalidated", "Recovered", "Revision count", "Attempt Generation", "Run floor",
  "Artifact Fingerprint", "Source Fingerprint", "Unit Source Fingerprint", "Source Baseline",
  "Request Id", "Iteration", "Verdict", "Retry", "Recovery", "Recovery Cause", "Reviewer",
  "File", "Output path", "Detail path", "Target", "Checkpoint", "Plan Target",
  "Bolt slug", "Bolt names", "Failed Bolt", "Batch number", "Walking skeleton",
  "Kind", "Mode", "Rhythm", "Verified", "Exit Code", "Verification Id", "Fingerprint",
  "Destination", "Heading", "Layer", "Rule count", "Sections Written", "Mandated Rules Appended",
  "Forbidden Rules Appended", "Sources Scanned", "Drafts", "Sensor", "Binding", "Path",
  "Direction", "Source", "Target stage", "Gate Scope", "Candidate-ID", "Content-Hash", "Manifest path", "Matches", "Destinations",
  "Reason", "Blocked reason", "Decision needed", "Question", "Requested change", "Requested action",
  "Next step", "Next Action", "Owner", "Decision owner", "Impact", "Feedback",
  "Decision", "Options", "Question Id", "Question ID", "Questions File",
  "Review File", "Review Record", "Review Record Digest", "Request Fingerprint",
  "Tokens In", "Tokens Out", "Cache Read", "Cache Write", "Tokens By Model", "Tokens By Agent"
]);
const PATH_FIELDS = new Set(["File", "Output path", "Detail path", "Target", "Plan Target", "Path", "Destination",
  "Manifest path", "Source", "Questions File", "Review File", "Review Record"]);
const notes = (raw: string) => /tool-unavailable/i.test(raw) ? "tool-unavailable" : /script-error/i.test(raw) ? "script-error" : raw ? "unverified-result" : "";
export function parseAudit(text: string, shard: string, intentId: string): { events: AuditEvent[]; findings: Finding[]; complete: boolean } {
  const events: AuditEvent[] = [], findings: Finding[] = [];
  const add = (code: string, message: string, ids: string[] = []) => findings.push({ code, severity: "warning", message, eventIds: ids });
  // Native appenders terminate each block with a horizontal rule. Only closed
  // blocks are eligible, so a half-written Event line cannot close a workflow.
  const separators = [...text.matchAll(/^(?:---)[ \t]*\r?$/gm)];
  let cursor = 0, nextLine = 1, previousTime: number | null = null;
  const occurrences = new Map<string, number>();
  for (const separator of separators) {
    const block = text.slice(cursor, separator.index);
    const heading = /^## /m.exec(block);
    const line = nextLine + (heading ? block.slice(0, heading.index).split("\n").length - 1 : 0);
    nextLine += text.slice(cursor, separator.index! + separator[0].length).split("\n").length - 1;
    cursor = separator.index! + separator[0].length;
    const eventRaw = auditBlockField(block, "Event"), timestampRaw = auditBlockField(block, "Timestamp");
    if (!eventRaw && !timestampRaw) continue;
    const type = eventRaw && /^[A-Z][A-Z0-9_]{1,100}$/.test(eventRaw) ? eventRaw : "UNCLASSIFIED";
    const blockHash = hash(block.trim().replace(/\r\n/g, "\n"));
    const ordinal = occurrences.get(blockHash) ?? 0;
    occurrences.set(blockHash, ordinal + 1);
    const id = hash(`${intentId}\n${shard}\n${blockHash}\n${ordinal}`);
    const at = iso(timestampRaw);
    const fields: Record<string, string> = {};
    for (const key of SAFE_FIELDS) {
      // Native rejection feedback is decision evidence; unrelated conversation is not.
      if (key === "Feedback" && !["GATE_REJECTED", "STAGE_REVISING"].includes(type)) continue;
      const value = auditBlockField(block, key);
      if (value !== null) fields[key] = PATH_FIELDS.has(key) ? safePath(value) : safeText(value);
      if (value && value.length > 512) add("field_truncated", "A structured metadata field exceeded the 512-character reporting limit.", [id]);
    }
    const note = auditBlockField(block, "Note");
    if (note !== null) fields.Note = notes(note);
    const artifactList = auditBlockField(block, "Artifacts");
    if (artifactList) fields.Artifacts = artifactList.split(",").map(s => safePath(s.trim())).slice(0, 30).join(", ");
    const event: AuditEvent = {
      id, type, at,
      stage: fields.Stage ?? fields["Stage slug"] ?? fields["Current Stage"] ?? null,
      unit: fields.Unit ?? fields["Unit name"] ?? null,
      session: fields["Session ID"] ?? fields.Session ?? null,
      fields, ref: { shard, line, blockHash }
    };
    events.push(event);
    if (!at) add("invalid_clock", "An event has no usable timestamp.", [id]);
    if (at && previousTime !== null && Date.parse(at) < previousTime) add("clock_regression", "Timestamp order regresses within an audit shard.", [id]);
    if (at) previousTime = Date.parse(at);
    if (!NATIVE_EVENTS.has(type)) add("unknown_event", type === "UNCLASSIFIED" ? "A timestamped record has no registered event symbol." : "An unrecognized event is retained without lifecycle inference.", [id]);
    if ((block.match(/^(?:- )?\*\*Timestamp\*\*:/gm) ?? []).length > 1) add("duplicate_timestamp", "The native first-timestamp rule was applied.", [id]);
  }
  const tail = text.slice(cursor).trim();
  const complete = !/\*\*(?:Timestamp|Event)\*\*:/.test(tail);
  if (!complete) add("partial_write", "The trailing audit record is incomplete; the next capture will retry it.");
  return { events, findings, complete };
}
