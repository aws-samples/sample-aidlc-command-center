// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
export const CONTRACT = "aidlc-evidence/v1" as const;
export const ADAPTER = "native-audit/1.0" as const;
export const MAX_INPUT_BYTES = 32 * 1024 * 1024;
export const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
export const MAX_EVENTS = 100_000;
export type Coverage = "available" | "partial" | "not_recorded" | "unsupported" | "restricted";
export const FAMILIES = ["events", "stages", "units", "plans", "sensors", "gates", "reviews", "sessions", "artifacts", "learnings"] as const;
export type Family = typeof FAMILIES[number];
export interface Finding {
  code: string;
  severity: "info" | "warning" | "error";
  message: string;
  eventIds: string[];
}
export interface EvidenceRef {
  shard: string;
  line: number;
  blockHash: string;
}
export interface AuditEvent {
  id: string;
  type: string;
  at: string | null;
  stage: string | null;
  unit: string | null;
  session: string | null;
  fields: Record<string, string>;
  ref: EvidenceRef;
}
export interface PlanUnit {
  id: string;
  name: string;
  dependencies: string[];
  bolt: string | null;
}
export interface Plan {
  id: string;
  revision: string;
  units: PlanUnit[];
  recordedAt: string | null;
  source: string;
}
export interface Snapshot {
  schema: typeof CONTRACT;
  project: { id: string; name: string };
  intent: { id: string; title: string; workItem?: string };
  source: { id: string; adapter: typeof ADAPTER; version: string; label: string };
  capturedAt: string;
  files: Array<{ id: string; sha256: string; bytes: number; complete: boolean }>;
  events: AuditEvent[];
  plans: Plan[];
  coverage: Record<Family, Coverage>;
  findings: Finding[];
  measurements: Measurement[];
}
export interface Measurement {
  runId: string;
  startedAt: string | null;
  completedAt: string | null;
  elapsedMs: number | null;
  openAgeMs: number | null;
  gateWaitMs: number | null;
  closedGateWaitMs: number;
  parkMs: number | null;
  eligible: boolean;
  intervals: Array<Interval & { family: string }>;
}
export interface Interval {
  id: string;
  name: string;
  stage: string | null;
  unit: string | null;
  generation: string | null;
  start: string | null;
  end: string | null;
  durationMs: number | null;
  status: string;
  evidence: string[];
}
export interface Sensor extends Interval {
  fireId: string | null;
  artifact: string | null;
  severity: string;
  gateEffect: string;
  note: string | null;
  findings: number | null;
}
export interface Review extends Interval {
  reviewer: string;
  fingerprint: string | null;
  requestId: string | null;
  freshness: "current" | "stale" | "unknown";
}
export interface Artifact {
  id: string;
  path: string;
  version: string;
  fingerprint: string | null;
  at: string | null;
  stage: string | null;
  unit: string | null;
  status: string;
  evidence: string[];
}
export interface Learning {
  id: string;
  kind: string;
  stage: string | null;
  at: string | null;
  destination: string | null;
  sensor: string | null;
  candidateId: string | null;
  contentHash: string | null;
  evidence: string[];
}
export interface Unit {
  id: string;
  name: string;
  bolt: string | null;
  dependencies: string[];
  status: string;
  attempts: Interval[];
}
export interface Run {
  id: string;
  projectId: string;
  projectName: string;
  intentId: string;
  title: string;
  workItem: string | null;
  sourceVersion: string;
  sourceId: string;
  scope: string | null;
  status: string;
  currentStage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  lastEventAt: string | null;
  capturedAt: string;
  elapsedMs: number | null;
  openAgeMs: number | null;
  gateWaitMs: number | null;
  closedGateWaitMs: number;
  parkMs: number | null;
  pendingGates: number;
  eligible: boolean;
  coverage: Snapshot["coverage"];
  findings: Finding[];
  events: AuditEvent[];
  stages: Interval[];
  gates: Interval[];
  parks: Interval[];
  sensors: Sensor[];
  reviews: Review[];
  sessions: Interval[];
  artifacts: Artifact[];
  learnings: Learning[];
  units: Unit[];
  plans: Plan[];
}
export interface RegisteredSource {
  id: string;
  label: string;
  project: Snapshot["project"];
  intent: Snapshot["intent"];
  input: string;
  output: string;
  version: string;
  milestone: boolean;
  intervalSeconds: number | null;
  plan?: string;
}
export interface Config {
  schema: 1;
  sources: RegisteredSource[];
  inboxes: string[];
  sourceStatus: Record<string, { lastCapture?: string; lastAttempt?: string; lastError?: string; lastDigest?: string }>;
}
