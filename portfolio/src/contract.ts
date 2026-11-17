// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { SAFE_FIELDS } from "./audit.ts";
import { measurements } from "./derive.ts";
import { ADAPTER, CONTRACT, FAMILIES, MAX_EVENTS, type Snapshot } from "./model.ts";
import { canonical, fail, hash, iso, label, safePath, safeText } from "./util.ts";

const OBJECT = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);
const text = (x: unknown, max = 512): x is string => typeof x === "string" && x.length <= max && label(x, max) === x;
const digest = (x: unknown): x is string => typeof x === "string" && /^[a-f0-9]{64}$/.test(x);
function assert(ok: unknown, message: string): asserts ok { if (!ok) fail("invalid_contract", message); }
function keys(x: Record<string, any>, required: string[], optional: string[] = []) {
  assert(required.every(k => Object.hasOwn(x, k)) && Object.keys(x).every(k => required.includes(k) || optional.includes(k)), "Missing or unexpected contract fields.");
}
export function validateSnapshot(input: unknown): Snapshot {
  assert(OBJECT(input), "Snapshot must be an object.");
  keys(input, ["schema", "project", "intent", "source", "capturedAt", "files", "events", "plans", "coverage", "findings", "measurements"]);
  assert(input.schema === CONTRACT, "Unsupported report schema. Export with a supported adapter.");
  for (const [key, name] of [["project", "name"], ["intent", "title"]] as const) {
    const item = input[key];
    assert(OBJECT(item), `Missing ${key} identity.`);
    keys(item, ["id", name], key === "intent" ? ["workItem"] : []);
    assert(text(item.id, 180) && item.id.length > 0 && text(item[name], 180) && item[name].length > 0, `Invalid ${key} identity.`);
    if (item.workItem !== undefined) assert(text(item.workItem, 180), "Invalid work item.");
  }
  assert(OBJECT(input.source), "Missing source identity.");
  keys(input.source, ["id", "adapter", "version", "label"]);
  assert(text(input.source.id, 180) && input.source.id.length && input.source.adapter === ADAPTER && text(input.source.version, 180) && text(input.source.label, 180), "Unsupported source adapter or identity.");
  assert(iso(input.capturedAt) === input.capturedAt, "Capture timestamp must be canonical UTC.");
  assert(Array.isArray(input.files) && input.files.length <= 1000, "Invalid source-file inventory.");
  const fileIds = new Set<string>();
  for (const f of input.files) {
    assert(OBJECT(f), "Invalid source file."); keys(f, ["id", "sha256", "bytes", "complete"]);
    assert(digest(f.id) && digest(f.sha256) && Number.isSafeInteger(f.bytes) && f.bytes >= 0 && typeof f.complete === "boolean" && !fileIds.has(f.id), "Invalid or duplicate source file.");
    fileIds.add(f.id);
  }
  assert(Array.isArray(input.events) && input.events.length <= MAX_EVENTS, `Package exceeds ${MAX_EVENTS} events.`);
  const ids = new Set<string>();
  for (const e of input.events) {
    assert(OBJECT(e), "Invalid event.");
    keys(e, ["id", "type", "at", "stage", "unit", "session", "fields", "ref"]);
    assert(digest(e.id) && !ids.has(e.id), "Duplicate or invalid event identity."); ids.add(e.id);
    assert(text(e.type, 100) && /^[A-Z][A-Z0-9_]+$/.test(e.type), "Invalid event symbol.");
    assert(e.at === null || iso(e.at) === e.at, "Invalid event timestamp.");
    for (const scope of ["stage", "unit", "session"]) assert(e[scope] === null || text(e[scope], 512) && safeText(e[scope]) === e[scope], "Invalid event scope.");
    assert(OBJECT(e.fields) && Object.keys(e.fields).length <= 100, "Invalid event fields.");
    for (const [k, v] of Object.entries(e.fields)) {
      assert((SAFE_FIELDS.has(k) || k === "Note" || k === "Artifacts") && text(v) && safeText(v) === v, "Event contains a field outside the reporting policy.");
      if (["File", "Output path", "Detail path", "Target", "Path", "Destination", "Plan Target", "Manifest path", "Source"].includes(k)) assert(safePath(v) === v, "Unsafe evidence path.");
      if (k === "Note") assert(["tool-unavailable", "script-error", "unverified-result"].includes(v), "Unsafe diagnostic note.");
    }
    assert(e.stage === (e.fields.Stage ?? e.fields["Stage slug"] ?? e.fields["Current Stage"] ?? null), "Stage attribution disagrees with source fields.");
    assert(e.unit === (e.fields.Unit ?? e.fields["Unit name"] ?? null), "Unit attribution disagrees with source fields.");
    assert(OBJECT(e.ref), "Missing provenance."); keys(e.ref, ["shard", "line", "blockHash"]);
    assert(fileIds.has(e.ref.shard) && digest(e.ref.blockHash) && Number.isSafeInteger(e.ref.line) && e.ref.line >= 1, "Invalid provenance.");
  }
  assert(Array.isArray(input.plans) && input.plans.length <= 100, "Invalid plan history.");
  for (const p of input.plans) {
    assert(OBJECT(p), "Invalid plan."); keys(p, ["id", "revision", "recordedAt", "source", "units"]);
    assert(text(p.id, 180) && digest(p.revision) && text(p.source, 512) && (p.recordedAt === null || iso(p.recordedAt) === p.recordedAt), "Invalid plan provenance.");
    assert(Array.isArray(p.units) && p.units.length <= 5000, "Invalid units.");
    const unitIds = new Set<string>();
    for (const u of p.units) {
      assert(OBJECT(u), "Invalid unit."); keys(u, ["id", "name", "bolt", "dependencies"]);
      assert(text(u.id, 180) && text(u.name, 180) && (u.bolt === null || text(u.bolt, 180)) && Array.isArray(u.dependencies) && u.dependencies.every((d: unknown) => text(d, 180)), "Invalid unit metadata.");
      assert(!unitIds.has(u.id), "Duplicate plan unit."); unitIds.add(u.id);
    }
    for (const u of p.units) assert(u.dependencies.every((id: string) => unitIds.has(id) && id !== u.id), "Plan dependency is missing or self-referential.");
    const visiting = new Set<string>(), visited = new Set<string>();
    const units = new Map<string, any>(p.units.map((u: any) => [u.id, u]));
    const visit = (id: string) => {
      assert(!visiting.has(id), "Plan dependencies contain a cycle.");
      if (visited.has(id)) return;
      visiting.add(id); for (const dep of units.get(id).dependencies) visit(dep); visiting.delete(id); visited.add(id);
    };
    for (const id of unitIds) visit(id);
  }
  assert(OBJECT(input.coverage), "Missing evidence coverage."); keys(input.coverage, [...FAMILIES]);
  for (const c of Object.values(input.coverage)) assert(["available", "partial", "not_recorded", "unsupported", "restricted"].includes(c as string), "Invalid coverage state.");
  const familyPatterns: Record<string, RegExp> = {
    events: /./, stages: /^STAGE_/, units: /^(UNIT_|BOLT_|SWARM_UNIT_)/,
    sensors: /^SENSOR_(FIRED|PASSED|FAILED|BUDGET_OVERRIDE)$/, gates: /^(GATE_|STAGE_AWAITING_APPROVAL)/,
    reviews: /^REVIEW_(REQUESTED|COMPLETED)$/, sessions: /^SESSION_/,
    artifacts: /^(ARTIFACT_|DOCUMENT_)/, learnings: /^(RULE_LEARNED|SENSOR_PROPOSED|MEMORY_EMPTY|PRACTICES_)/
  };
  for (const [family, pattern] of Object.entries(familyPatterns)) {
    if (input.coverage[family] === "restricted") assert(!input.events.some((e: any) => pattern.test(e.type)), "Restricted evidence must be removed before transfer.");
  }
  if (input.coverage.plans === "restricted") assert(input.plans.length === 0, "Restricted plans must be removed before transfer.");
  assert(Array.isArray(input.findings) && input.findings.length <= MAX_EVENTS * 3, "Invalid quality findings.");
  for (const f of input.findings) {
    assert(OBJECT(f), "Invalid finding."); keys(f, ["code", "severity", "message", "eventIds"]);
    assert(text(f.code, 100) && ["info", "warning", "error"].includes(f.severity) && text(f.message, 512) && safeText(f.message) === f.message && Array.isArray(f.eventIds) && f.eventIds.every((id: string) => ids.has(id)), "Invalid quality finding.");
  }
  assert(Array.isArray(input.measurements) && input.measurements.length <= MAX_EVENTS, "Missing lifecycle measurements.");
  assert(canonical(input.measurements) === canonical(measurements(input as Snapshot)), "Lifecycle measurements disagree with their supporting evidence.");
  return input as Snapshot;
}
export function sealSnapshot(snapshot: Snapshot): Snapshot {
  snapshot.measurements = measurements(snapshot);
  return validateSnapshot(snapshot);
}
// Derived measurements are recomputed from validated evidence, never accepted
// as caller-supplied totals. Package digest covers the exact transferred bytes.
export const snapshotBytes = (snapshot: Snapshot) => canonical(validateSnapshot(snapshot)) + "\n";
export const evidenceDigest = (snapshot: Snapshot) => hash(canonical({
  project: snapshot.project, intent: snapshot.intent,
  events: snapshot.events, plans: snapshot.plans, coverage: snapshot.coverage, findings: snapshot.findings
}));
