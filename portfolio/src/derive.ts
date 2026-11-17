// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import type { AuditEvent, Finding, Interval, Measurement, Review, Run, Sensor, Snapshot, Unit } from "./model.ts";
import { duration, hash, intervalUnion } from "./util.ts";

const scopedKey = (e: AuditEvent) => [e.stage ?? "", e.unit ?? "", e.fields["Attempt Generation"] ?? "", e.fields.Workflow ?? ""].join("|");
const stageKey = (e: AuditEvent) => [e.stage ?? "", e.unit ?? "", e.fields.Workflow ?? ""].join("|");
const msField = (s: string | undefined) => s && /^\d+$/.test(s) && Number.isSafeInteger(Number(s)) ? Number(s) : null;
const interval = (e: AuditEvent, name: string, state = "open"): Interval => ({
  id: e.id, name, stage: e.stage, unit: e.unit, generation: e.fields["Attempt Generation"] ?? null,
  start: e.at, end: null, durationMs: null, status: state, evidence: [e.id]
});
const closed = (row: Interval, e: AuditEvent, state: string) => {
  row.end = e.at; row.durationMs = duration(row.start, row.end); row.status = state; row.evidence.push(e.id);
};
export function measurements(snapshot: Snapshot): Measurement[] {
  return derive(snapshot).map(r => ({
    runId: r.id, startedAt: r.startedAt, completedAt: r.completedAt, elapsedMs: r.elapsedMs,
    openAgeMs: r.openAgeMs, gateWaitMs: r.gateWaitMs, closedGateWaitMs: r.closedGateWaitMs,
    parkMs: r.parkMs, eligible: r.eligible,
    intervals: (["stages", "gates", "parks", "sensors", "reviews", "sessions"] as const).flatMap(family => r[family].map(i => ({
      family, id: i.id, name: i.name, stage: i.stage, unit: i.unit, generation: i.generation,
      start: i.start, end: i.end, durationMs: i.durationMs, status: i.status, evidence: i.evidence
    })))
  }));
}

export function derive(snapshot: Snapshot): Run[] {
  const order = new Map(snapshot.events.map((e, i) => [e.id, i]));
  const sorted = [...snapshot.events].sort((a, b) => {
    const delta = (a.at ? Date.parse(a.at) : Infinity) - (b.at ? Date.parse(b.at) : Infinity);
    return Number.isNaN(delta) || delta === 0 ? order.get(a.id)! - order.get(b.id)! : delta;
  });
  const groups: AuditEvent[][] = [];
  let current: AuditEvent[] = [];
  for (const e of sorted) {
    if (e.type === "WORKFLOW_STARTED" && !e.fields.Workflow?.startsWith("single-stage:")) {
      if (current.length && current.some(x => x.type === "WORKFLOW_STARTED")) { groups.push(current); current = []; }
      // Session-start and initialization evidence preceding the start belongs
      // to that observed run but never supplies a workflow boundary.
    }
    current.push(e);
  }
  if (current.length) groups.push(current);
  return groups.map((events, index) => {
    const nextStart = groups[index + 1]?.find(e => e.type === "WORKFLOW_STARTED")?.at ?? null;
    const selectedPlans = snapshot.plans.filter(p => p.recordedAt ? !nextStart || p.recordedAt < nextStart : index === groups.length - 1);
    return deriveRun({ ...snapshot, plans: selectedPlans }, events);
  });
}

function deriveRun(snapshot: Snapshot, events: AuditEvent[]): Run {
  const ids = new Set(events.map(e => e.id));
  const findings = snapshot.findings.filter(f => f.eventIds.length === 0 || f.eventIds.some(id => ids.has(id))).map(f => ({ ...f }));
  const issue = (code: string, message: string, evidence: string[], severity: Finding["severity"] = "warning") => {
    findings.push({ code, severity, message, eventIds: evidence });
  };
  const start = events.find(e => e.type === "WORKFLOW_STARTED" && !e.fields.Workflow?.startsWith("single-stage:"));
  const run: Run = {
    id: hash(snapshot.project.id + "|" + snapshot.intent.id + "|" + (start?.id ?? "unattributed")),
    projectId: snapshot.project.id, projectName: snapshot.project.name,
    intentId: snapshot.intent.id, title: snapshot.intent.title, workItem: snapshot.intent.workItem ?? null,
    sourceVersion: snapshot.source.version, sourceId: snapshot.source.id,
    scope: start?.fields.Scope ?? null, status: start ? "in_progress" : "unattributed",
    currentStage: null, startedAt: start?.at ?? null, completedAt: null,
    lastEventAt: events.filter(e => e.at).at(-1)?.at ?? null, capturedAt: snapshot.capturedAt,
    elapsedMs: null, openAgeMs: null, gateWaitMs: null, closedGateWaitMs: 0, parkMs: null,
    pendingGates: 0, eligible: false, coverage: { ...snapshot.coverage }, findings,
    events, stages: [], gates: [], parks: [], sensors: [], reviews: [], sessions: [],
    artifacts: [], learnings: [], units: [], plans: snapshot.plans
  };
  const stages = new Map<string, Interval>(), gates = new Map<string, Interval>(), parks = new Map<string, Interval>();
  const sensorRows = new Map<string, Sensor[]>(), reviewRows = new Map<string, Review[]>();
  const sessions = new Map<string, Interval>(), units = new Map<string, Unit>();
  const fingerprints = new Map<string, string>(), artifacts = new Map<string, number>();
  const sessionStarted = new Set<string>();
  const latestPlan = [...run.plans].sort((a, b) => (a.recordedAt ?? "").localeCompare(b.recordedAt ?? "")).at(-1);
  if (latestPlan) for (const p of latestPlan.units) units.set(p.id, { ...p, status: "not_observed", attempts: [] });
  let completed = false;
  let previous: AuditEvent | undefined;
  const lifecycle = /^(?:WORKFLOW|STAGE|GATE|UNIT|BOLT|SWARM|SENSOR|REVIEW|SESSION)_/;
  for (const e of events) {
    if (!e.at && lifecycle.test(e.type)) { issue("unusable_boundary", "Lifecycle evidence with an invalid clock cannot contribute timing.", [e.id]); continue; }
    if (previous?.at === e.at && previous.ref.shard !== e.ref.shard && lifecycle.test(e.type) && lifecycle.test(previous.type)) {
      issue("ambiguous_order", "Equal-time lifecycle events in different shards have no recorded causal order.", [previous.id, e.id]);
    }
    previous = e;
    if (e.fields.Workflow?.startsWith("single-stage:")) {
      issue("isolated_attempt", "An isolated stage event is retained but not attributed to the main workflow lifecycle.", [e.id], "info");
      continue;
    }
    if (/^(?:STAGE_(?:STARTED|COMPLETED|SKIPPED|AWAITING_APPROVAL|REVISING)|GATE_(?:APPROVED|REJECTED)|REVIEW_(?:REQUESTED|COMPLETED))$/.test(e.type) && !e.stage) {
      issue(e.type.startsWith("GATE_") || e.type === "STAGE_AWAITING_APPROVAL" ? "missing_gate_scope" : "missing_stage_scope",
        "A lifecycle record lacks the stage identity needed for attribution.", [e.id]);
      continue;
    }
    const key = stageKey(e), generation = e.fields["Attempt Generation"];
    const sameGeneration = (r: Interval) => (generation ?? null) === r.generation;
    if (e.type === "WORKFLOW_COMPLETED") {
      if (completed) issue("duplicate_completion", "Multiple workflow completions need reconciliation.", [e.id]);
      else { run.completedAt = e.at; run.status = "completed"; completed = true; }
    }
    if (e.type === "WORKFLOW_ARCHIVED" && !completed) run.status = "archived";
    if (e.type === "WORKFLOW_UNARCHIVED" && !completed) run.status = "in_progress";
    if (e.type === "STAGE_STARTED") {
      const prior = stages.get(key);
      if (prior && prior.status === "open") { prior.status = "superseded"; issue("superseded_attempt", "An earlier attempt has no completion boundary.", prior.evidence); }
      const row = interval(e, e.stage ?? "Unattributed stage");
      stages.set(key, row); run.stages.push(row);
      if (!completed) run.currentStage = e.stage;
    }
    if (e.type === "STAGE_COMPLETED" || e.type === "STAGE_SKIPPED") {
      const prior = stages.get(key);
      if (prior && sameGeneration(prior)) { closed(prior, e, e.type === "STAGE_COMPLETED" ? "completed" : "skipped"); stages.delete(key); }
      else {
        const row = { ...interval(e, e.stage ?? "Unattributed stage"), start: null };
        closed(row, e, e.type === "STAGE_COMPLETED" ? "incomplete" : "skipped");
        run.stages.push(row);
        if (e.type === "STAGE_COMPLETED") issue("missing_stage_start", "Stage completion has no attributable start.", [e.id]);
      }
    }
    if (e.type === "STAGE_REVISING" && !completed) run.status = "revising";
    if (e.type === "STAGE_AWAITING_APPROVAL") {
      const prior = gates.get(key);
      if (prior && sameGeneration(prior)) prior.evidence.push(e.id);
      else {
        if (prior) { prior.status = "superseded"; issue("gate_generation_changed", "The prior gate has no decision in its attempt.", prior.evidence); }
        const row = interval(e, e.stage ?? e.fields["Gate Scope"] ?? "Decision");
        gates.set(key, row); run.gates.push(row);
      }
      if (!completed) run.status = "awaiting_approval";
    }
    if (e.type === "GATE_APPROVED" || e.type === "GATE_REJECTED") {
      const prior = gates.get(key);
      const state = e.type === "GATE_APPROVED" ? "approved" : "rejected";
      if (prior && sameGeneration(prior)) { closed(prior, e, state); gates.delete(key); }
      else {
        const row = { ...interval(e, e.stage ?? "Decision"), start: null };
        closed(row, e, state); run.gates.push(row);
        issue("missing_gate_open", "A decision has no attributable gate-open boundary.", [e.id]);
      }
      if (!completed) run.status = state === "rejected" ? "revising" : "in_progress";
    }
    if (["WORKFLOW_PARKED", "UNIT_PAUSED", "WORKTREE_PARKED"].includes(e.type)) {
      const pk = e.type === "WORKFLOW_PARKED" ? "workflow" : e.type.split("_")[0] + ":" + (e.unit ?? e.fields["Bolt slug"] ?? "?");
      if (!parks.has(pk)) { const p = interval(e, pk); parks.set(pk, p); run.parks.push(p); }
      if (pk === "workflow" && !completed) run.status = "parked";
    }
    if (["WORKFLOW_UNPARKED", "UNIT_RESUMED", "WORKTREE_UNPARKED"].includes(e.type)) {
      const pk = e.type === "WORKFLOW_UNPARKED" ? "workflow" : e.type.split("_")[0] + ":" + (e.unit ?? e.fields["Bolt slug"] ?? "?");
      const p = parks.get(pk);
      if (p) { closed(p, e, "resumed"); parks.delete(pk); }
      else issue("unmatched_resume", "Resume evidence has no matching park or pause.", [e.id]);
      if (pk === "workflow" && !completed) run.status = "in_progress";
    }
    if (e.type.startsWith("SENSOR_") && ["SENSOR_FIRED", "SENSOR_PASSED", "SENSOR_FAILED", "SENSOR_BUDGET_OVERRIDE"].includes(e.type)) {
      const fireId = e.fields["Fire id"] ?? null;
      const sk = [fireId ?? e.id, e.fields["Sensor ID"], e.stage, e.unit, e.fields["Output path"], generation].join("|");
      const list = sensorRows.get(sk) ?? [];
      const sensor = (): Sensor => ({
        ...interval(e, e.fields["Sensor ID"] ?? "Unknown sensor", "incomplete"), fireId,
        artifact: e.fields["Output path"] ?? null,
        severity: e.fields["Configured severity"] ?? e.fields.Severity ?? "not_recorded",
        gateEffect: e.fields["Gate effect"] ?? e.fields["Gate Effect"] ?? "not_recorded",
        note: null, findings: null
      });
      if (e.type === "SENSOR_FIRED") {
        const s = sensor(); list.push(s); run.sensors.push(s); sensorRows.set(sk, list);
      } else {
        const open = list.filter(s => s.status === "incomplete" && s.start !== null);
        const s = fireId && open.length === 1 ? open[0] : { ...sensor(), start: null };
        if (!run.sensors.includes(s)) {
          run.sensors.push(s);
          issue("sensor_pair_missing", "Sensor result cannot be uniquely paired to an invocation.", [e.id]);
        }
        const result = e.type === "SENSOR_BUDGET_OVERRIDE" ? "budget_exceeded" : e.fields.Note ? "unverified" : e.type === "SENSOR_PASSED" ? "verified_pass" : "failed";
        const bound = s.start && fireId && e.fields["Sensor ID"] && e.stage && e.fields["Output path"];
        closed(s, e, bound ? result : "unverified");
        const recordedMs = msField(e.fields["Duration ms"]);
        if (recordedMs !== null) s.durationMs = recordedMs;
        s.note = e.fields.Note ?? (bound ? null : "Missing or ambiguous invocation");
        s.findings = msField(e.fields["Findings count"]);
        if (e.fields["Gate effect"] || e.fields["Gate Effect"]) s.gateEffect = e.fields["Gate effect"] ?? e.fields["Gate Effect"];
      }
    }
    if (e.type === "REVIEW_REQUESTED" || e.type === "REVIEW_COMPLETED") {
      const requestId = e.fields["Request Id"] ?? null;
      const rk = [requestId ?? "legacy", scopedKey(e), e.fields.Reviewer, e.fields.Iteration, e.fields["Artifact Fingerprint"]].join("|");
      const list = reviewRows.get(rk) ?? [];
      const create = (): Review => ({
        ...interval(e, e.stage ?? "Review"), reviewer: e.fields.Reviewer ?? "Not recorded",
        fingerprint: /^sha256:[a-f0-9]{64}$/.test(e.fields["Artifact Fingerprint"] ?? "") ? e.fields["Artifact Fingerprint"] : null, requestId, freshness: "unknown"
      });
      if (e.type === "REVIEW_REQUESTED") {
        const r = create();
        // Retry rows do not discard or reset the original review request.
        if (!e.fields.Retry || !list.some(r => r.status === "open")) { list.push(r); run.reviews.push(r); reviewRows.set(rk, list); }
        else list.at(-1)!.evidence.push(e.id);
      } else {
        const open = list.filter(r => r.status === "open");
        const r = open.length === 1 ? open[0] : { ...create(), start: null };
        if (!run.reviews.includes(r)) { run.reviews.push(r); issue("review_pair_missing", "Review completion has no unique request.", [e.id]); }
        closed(r, e, (e.fields.Verdict ?? "completed").toLowerCase().replace(/\s/g, "_"));
      }
      if (e.fields["Artifact Fingerprint"]) fingerprints.set(key, e.fields["Artifact Fingerprint"]);
    }
    if (["SESSION_STARTED", "SESSION_RESUMED", "SESSION_ENDED"].includes(e.type)) {
      // A native shard is one runtime host/session context when no explicit
      // Session is present. This does not infer browser connection lifetime.
      const sk = e.session ?? e.ref.shard;
      const prior = sessions.get(sk);
      if (e.type === "SESSION_ENDED") {
        const row = prior ?? { ...interval(e, "Session " + (run.sessions.length + 1)), start: null };
        if (!prior) run.sessions.push(row);
        closed(row, e, row.start ? "ended" : "end_only"); sessions.delete(sk);
      } else if (e.type === "SESSION_RESUMED" && prior) { prior.evidence.push(e.id); }
      else {
        if (prior) prior.status = "end_not_recorded";
        const row = interval(e, "Session " + (run.sessions.length + 1));
        sessions.set(sk, row); run.sessions.push(row); sessionStarted.add(sk);
      }
    }
    if (["ARTIFACT_CREATED", "ARTIFACT_UPDATED", "DOCUMENT_INDEXED", "DOCUMENT_UPDATED"].includes(e.type)) {
      const path = e.fields.File ?? e.fields.Path ?? e.fields.Target;
      if (path) {
        const ver = (artifacts.get(path) ?? 0) + 1; artifacts.set(path, ver);
        for (const a of run.artifacts) if (a.path === path) a.status = "superseded";
        run.artifacts.push({
          id: e.id, path, version: "Recorded revision " + ver, fingerprint: e.fields.Fingerprint ?? null,
          at: e.at, stage: e.stage, unit: e.unit, status: "latest_observed", evidence: [e.id]
        });
      }
    }
    if (/^(?:RULE_LEARNED|SENSOR_PROPOSED|MEMORY_EMPTY|PRACTICES_)/.test(e.type)) {
      run.learnings.push({ id: e.id, kind: e.type, stage: e.stage, at: e.at,
        destination: e.fields.Destination ?? e.fields["Manifest path"] ?? e.fields.Path ?? e.fields.Layer ?? null,
        sensor: e.fields["Sensor ID"] ?? e.fields.Sensor ?? null, candidateId: e.fields["Candidate-ID"] ?? null,
        contentHash: e.fields["Content-Hash"] ?? null, evidence: [e.id] });
    }
    if (/^(?:UNIT_|BOLT_|SWARM_UNIT_)/.test(e.type)) {
      const unitId = e.unit ?? e.fields["Bolt slug"] ?? e.fields["Failed Bolt"];
      if (!unitId && /^(?:BOLT_|SWARM_UNIT_|UNIT_(?:STARTED|COMPLETED|PAUSED|RESUMED))/.test(e.type)) {
        issue("unit_identity_missing", "Runtime activity has no attributable unit identity. Its original event remains available in Audit.", [e.id]);
      }
      if (unitId) {
        const u = units.get(unitId) ?? { id: unitId, name: unitId, bolt: null, dependencies: [], status: "not_observed", attempts: [] };
        units.set(unitId, u);
        if (e.type.endsWith("_STARTED")) { u.attempts.push(interval(e, e.stage ?? "Runtime execution")); u.status = "in_progress"; }
        if (e.type === "UNIT_PAUSED") u.status = "paused";
        if (e.type === "UNIT_RESUMED") u.status = "in_progress";
        if (/(?:_COMPLETED|_CONVERGED|_FAILED)$/.test(e.type)) {
          const open = u.attempts.filter(a => a.status === "open" && a.stage === e.stage && sameGeneration(a));
          const row = open.length === 1 ? open[0] : { ...interval(e, e.stage ?? "Runtime execution"), start: null };
          if (!u.attempts.includes(row)) u.attempts.push(row);
          closed(row, e, e.type.endsWith("_FAILED") ? "failed" : "completed");
          // A per-stage unit receipt does not assert overall planned-unit done.
          u.status = row.status === "failed" ? "failed" : "stage_completed";
        }
      }
    }
  }
  // Link artifacts to a stage only when a recorded path names it uniquely.
  const stageNames = [...new Set(run.stages.map(s => s.stage).filter(Boolean))] as string[];
  for (const a of run.artifacts) {
    if (!a.stage) {
      const matches = stageNames.filter(s => a.path.split("/").includes(s));
      if (matches.length === 1) a.stage = matches[0];
    }
  }
  for (const r of run.reviews) {
    const lastFp = fingerprints.get([r.stage ?? "", r.unit ?? "", ""].join("|"));
    const changed = run.artifacts.some(a => a.stage === r.stage && a.unit === r.unit && a.at && r.end && a.at > r.end);
    r.freshness = changed || (r.fingerprint && lastFp && r.fingerprint !== lastFp) ? "stale" : r.fingerprint && r.end && lastFp === r.fingerprint ? "current" : "unknown";
  }
  run.units = [...units.values()];
  run.pendingGates = run.gates.filter(g => g.status === "open").length;
  run.elapsedMs = duration(run.startedAt, run.completedAt);
  run.openAgeMs = run.completedAt ? null : duration(run.startedAt, snapshot.capturedAt);
  const closedGates = run.gates.filter(g => g.start && g.end && g.durationMs !== null);
  run.closedGateWaitMs = intervalUnion(closedGates);
  run.gateWaitMs = run.gates.every(g => g.start && g.end && g.durationMs !== null) ? run.closedGateWaitMs : null;
  if (findings.some(f => f.code === "missing_gate_scope")) run.gateWaitMs = null;
  const workflowParks = run.parks.filter(p => p.name === "workflow");
  run.parkMs = workflowParks.every(p => p.start && p.end && p.durationMs !== null) ? intervalUnion(workflowParks) : null;
  if (!run.startedAt) issue("missing_workflow_start", "No attributable workflow start is recorded.", []);
  if (run.completedAt && run.elapsedMs === null) issue("incomplete_workflow_time", "Workflow timing requires compatible start and completion boundaries.", []);
  if (run.lastEventAt && run.lastEventAt > snapshot.capturedAt) issue("future_event", "Source activity is later than the capture clock.", []);
  for (const i of [...run.stages, ...run.gates, ...run.parks, ...run.sessions]) {
    if (i.start && i.end && i.durationMs === null) issue("negative_interval", "An interval has incompatible clock boundaries.", i.evidence);
  }
  const fatalTiming = new Set(["invalid_clock", "unusable_boundary", "clock_regression", "ambiguous_order", "duplicate_completion", "negative_interval", "future_event"]);
  run.eligible = run.elapsedMs !== null && !findings.some(f => fatalTiming.has(f.code));
  if (completed) run.currentStage = null;
  for (const [family, rows] of Object.entries({ stages: run.stages, units: run.units, plans: run.plans, sensors: run.sensors, gates: run.gates, reviews: run.reviews, sessions: run.sessions, artifacts: run.artifacts, learnings: run.learnings })) {
    const f = family as keyof Snapshot["coverage"];
    if (run.coverage[f] !== "restricted" && run.coverage[f] !== "unsupported") run.coverage[f] = rows.length ? "available" : "not_recorded";
  }
  if (run.sessions.some(s => !s.start || !s.end)) run.coverage.sessions = "partial";
  if (run.sensors.some(s => s.status === "unverified" || s.status === "incomplete")) run.coverage.sensors = "partial";
  if (run.artifacts.some(a => !a.fingerprint)) run.coverage.artifacts = "partial";
  if (run.learnings.length) run.coverage.learnings = "partial"; // Metadata only; narrative stays at source.
  if (findings.some(f => f.code === "unit_identity_missing")) run.coverage.units = "partial";
  if (findings.some(f => f.code === "missing_gate_scope")) run.coverage.gates = "partial";
  if (findings.some(f => f.code === "missing_stage_scope")) run.coverage.stages = "partial";
  return run;
}
