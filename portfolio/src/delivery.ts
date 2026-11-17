// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import type { AuditEvent, Run } from "./model.ts";
import type { CommittedAudit } from "./committed-audits.ts";
import type { DeliveryQuestion } from "./committed-delivery.ts";

export const CONSTRUCTION_STAGES = [
  ["functional-design", "Design"], ["nfr-requirements", "NFR requirements"], ["nfr-design", "NFR design"],
  ["infrastructure-design", "Infrastructure"], ["code-generation", "Code"], ["build-and-test", "Build & test"], ["ci-pipeline", "CI"]
] as const;
export type DeliveryCellStatus = "completed" | "in_progress" | "awaiting_approval" | "revising" | "blocked" | "skipped" | "not_recorded";
const words = (value: string) => value.replace(/[-_]/g, " ");
type Cell = { stage: string; status: DeliveryCellStatus; at: string | null; evidence: string[] };
const scopeKey = (stage: string | null, unit: string | null) => JSON.stringify([stage, unit]);
const indexes = new WeakMap<Run, { events: AuditEvent[]; scopes: Map<string, AuditEvent[]>; eventById: Map<string, AuditEvent>;
  sensors: Map<string, Run["sensors"]>; files: Set<string>; completed: Map<string, string>; cells: Map<string, Cell> }>();
function index(run: Run) {
  const existing = indexes.get(run);
  if (existing) return existing;
  const data = { events: run.events.filter(event => event.at && !event.fields.Workflow?.startsWith("single-stage:")),
    scopes: new Map<string, AuditEvent[]>(), sensors: new Map<string, Run["sensors"]>(),
    eventById: new Map(run.events.map(event => [event.id, event])), files: new Set<string>(),
    completed: new Map<string, string>(), cells: new Map<string, Cell>() };
  for (const event of data.events) {
    const key = scopeKey(event.stage, event.unit);
    const scope = data.scopes.get(key) ?? []; scope.push(event); data.scopes.set(key, scope);
    for (const field of ["File", "Questions File"]) if (event.fields[field]) data.files.add(event.fields[field]);
    if (["STAGE_COMPLETED", "UNIT_COMPLETED", "STAGE_SKIPPED", "UNIT_SKIPPED"].includes(event.type))
      data.completed.set(key, event.at!);
  }
  for (const sensor of run.sensors) {
    const key = scopeKey(sensor.stage, sensor.unit), scope = data.sensors.get(key) ?? [];
    scope.push(sensor); data.sensors.set(key, scope);
  }
  indexes.set(run, data); return data;
}
const eligible = (run: Run) => index(run).events;
const stateEvents = new Set(["STAGE_STARTED", "STAGE_COMPLETED", "STAGE_SKIPPED", "STAGE_AWAITING_APPROVAL", "STAGE_REVISING",
  "UNIT_STARTED", "UNIT_COMPLETED", "UNIT_SKIPPED", "UNIT_PAUSED", "UNIT_RESUMED", "GATE_REJECTED", "GATE_APPROVED"]);

export function deliveryCell(run: Run, stage: string, unit: string | null) {
  const data = index(run), key = scopeKey(stage, unit);
  const cached = data.cells.get(key);
  if (cached) return cached;
  const events = data.scopes.get(key) ?? [];
  let status: DeliveryCellStatus = "not_recorded", at: string | null = null, evidence: string[] = [];
  for (const event of events) {
    if (!stateEvents.has(event.type)) continue;
    if (["STAGE_COMPLETED", "UNIT_COMPLETED"].includes(event.type)) status = "completed";
    else if (["STAGE_SKIPPED", "UNIT_SKIPPED"].includes(event.type)) status = "skipped";
    else if (["STAGE_REVISING", "GATE_REJECTED"].includes(event.type)) status = "revising";
    else if (event.type === "STAGE_AWAITING_APPROVAL") status = "awaiting_approval";
    else if (event.type === "UNIT_PAUSED") status = "blocked";
    else status = "in_progress";
    at = event.at; evidence = [event.id];
  }
  const failed = new Map<string, Run["sensors"][number]>();
  for (const sensor of data.sensors.get(key) ?? []) {
    const key = sensor.name + "|" + sensor.artifact;
    if (sensor.status === "failed" && /\b(?:block|blocks|blocked|blocking)\b/i.test(sensor.gateEffect) &&
      !/non[- ]?block/i.test(sensor.gateEffect)) failed.set(key, sensor);
    if (sensor.status === "verified_pass") failed.delete(key);
  }
  const blockers = [...failed.values()].filter(sensor => !events.some(event =>
    ["STAGE_COMPLETED", "UNIT_COMPLETED"].includes(event.type) && event.at && sensor.end && event.at > sensor.end));
  if (blockers.length && status !== "skipped") {
    status = "blocked"; evidence = [...new Set([...evidence, ...blockers.flatMap(sensor => sensor.evidence)])];
    at = [at, ...blockers.map(sensor => sensor.end ?? sensor.start)].filter((time): time is string => !!time).sort().at(-1) ?? null;
  }
  const cell = { stage, status, at, evidence }; data.cells.set(key, cell); return cell;
}

function stageClosed(run: Run, stage: string | null, unit: string | null) {
  if (!stage) return false;
  const global = deliveryCell(run, stage, null);
  if (["completed", "skipped"].includes(global.status)) return true;
  return unit != null && ["completed", "skipped"].includes(deliveryCell(run, stage, unit).status);
}
function activeQuestion(question: DeliveryQuestion, run: Run) {
  if (run.completedAt || run.status === "archived" || stageClosed(run, question.stage, question.unit)) return false;
  if (question.evidence.length) return true;
  const data = index(run);
  return (data.scopes.get(scopeKey(question.stage, question.unit)) ?? []).some(event =>
    ["STAGE_STARTED", "UNIT_STARTED", "STAGE_AWAITING_APPROVAL", "STAGE_REVISING"].includes(event.type)) ||
    question.path.split("/").some((_, offset, parts) => data.files.has(parts.slice(offset).join("/")));
}
const resolvedFinding = (status: string) => /^(?:resolved|fixed|accepted risk|rejected:)/i.test(status);

export function deliveryProgress(source: CommittedAudit, run: Run, clock = Date.now()) {
  const start = run.events.find(event => event.type === "WORKFLOW_STARTED" && !event.fields.Workflow?.startsWith("single-stage:"));
  const data = source.delivery?.workflowStart === (start?.id ?? null) ? source.delivery : undefined;
  const planned = data?.unitPlan?.units ?? [], planIds = new Set(planned.map(unit => unit.id));
  const observed = [...new Set(eligible(run).map(event => event.unit).filter((unit): unit is string => !!unit))];
  const units = [...planned.map(unit => ({ ...unit, planned: true })),
    ...observed.filter(id => !planIds.has(id)).map(id => ({ id, name: id, kind: null, dependencies: [] as string[], planned: false }))]
    .map(unit => {
      const cells = CONSTRUCTION_STAGES.map(([stage]) => deliveryCell(run, stage, unit.id));
      const built = cells.find(cell => cell.stage === "code-generation")!.status === "completed";
      const hasActivity = cells.some(cell => !["not_recorded", "skipped"].includes(cell.status));
      const status = built ? "built" : cells.some(cell => ["blocked", "revising"].includes(cell.status)) ? "needs_attention" :
        hasActivity ? "in_progress" : "remaining";
      return { ...unit, built, status, cells };
    });
  const scopeUnits = data?.unitPlan ? units.filter(unit => unit.planned) : units;
  const stagePlan = data?.stagePlan;
  const stageSlugs = stagePlan?.stages.filter(stage => stage.execute).map(stage => stage.stage) ??
    [...new Set(eligible(run).filter(event => !event.unit && event.stage && stateEvents.has(event.type)).map(event => event.stage!))];
  const stages = stageSlugs.map(stage => deliveryCell(run, stage, null));
  const allQuestions = (data?.questions ?? []).map(question => ({ ...question,
    status: question.answer ? "answered" as const : activeQuestion(question, run) ? "open" as const : "closed" as const }));
  const openQuestions = allQuestions.filter(question => question.status === "open");
  const questionsSince = openQuestions.map(question => question.since).filter((at): at is string => !!at).sort()[0] ?? null;
  const gates = run.completedAt || run.status === "archived" ? [] : run.gates.filter(gate => gate.status === "open");
  const gateSince = gates.map(gate => gate.start).filter((at): at is string => !!at).sort()[0] ?? null;
  const oldestWait = [questionsSince, gateSince].filter((at): at is string => !!at).sort()[0] ?? null;
  const reviews = run.reviews.map(review => {
    const completed = [...review.evidence].reverse().map(id => index(run).eventById.get(id))
      .find(event => event?.type === "REVIEW_COMPLETED");
    const record = data?.reviews.find(record => record.eventId === completed?.id);
    const verdict = review.status.replace(/[-_\s]/g, "").toUpperCase();
    const needsChanges = verdict === "NOTREADY" || verdict === "FAIL" || verdict === "FAILED";
    const completeAfter = [index(run).completed.get(scopeKey(review.stage, review.unit)),
      index(run).completed.get(scopeKey(review.stage, null))].some(at => at && review.end && at > review.end);
    const sourcePath = record?.path ?? [...review.evidence].reverse().map(id => index(run).eventById.get(id))
      .find(event => event?.fields["Review File"])?.fields["Review File"] ?? null;
    return { id: review.id, stage: review.stage, unit: review.unit, reviewer: review.reviewer,
      verdict: verdict === "READY" ? "READY" : needsChanges ? "NOT-READY" : review.status === "open" ? "PENDING" : "Not recorded",
      at: review.end ?? review.start, evidence: review.evidence,
      iteration: completed?.fields.Iteration ?? null, needsChanges, resolved: !!run.completedAt || run.status === "archived" || completeAfter,
      record: record ?? null, sourcePath,
      openFindings: record?.findings.filter(finding => !resolvedFinding(finding.status)) ?? [],
      current: false, pendingRecheck: false };
  });
  const reviewGroups = new Map<string, typeof reviews>();
  for (const review of reviews) {
    const key = [review.stage, review.unit, review.reviewer].join("|");
    reviewGroups.set(key, [...(reviewGroups.get(key) ?? []), review]);
  }
  for (const group of reviewGroups.values()) {
    group.sort((a, b) => (a.at ?? "").localeCompare(b.at ?? ""));
    const latest = group.at(-1)!;
    const verdict = [...group].reverse().find(review => review.verdict !== "PENDING");
    if (latest.verdict === "PENDING" && verdict?.needsChanges && !verdict.resolved) {
      verdict.current = true; verdict.pendingRecheck = true;
    } else latest.current = true;
  }
  const currentReviews = reviews.filter(review => review.current);
  const unresolvedReviews = currentReviews.filter(review => review.needsChanges && !review.resolved);
  const revisions = run.gates.filter(gate => gate.status === "rejected");
  const readiness = (["code-generation", "build-and-test", "ci-pipeline"] as const).map(stage => {
    const global = deliveryCell(run, stage, null);
    const completed = scopeUnits.filter(unit => unit.cells.find(cell => cell.stage === stage)?.status === "completed").length;
    const observedCells = units.map(unit => unit.cells.find(cell => cell.stage === stage)!);
    const applicable = stagePlan?.stages.find(row => row.stage === stage)?.execute;
    const globalClosed = ["completed", "skipped"].includes(global.status);
    const currentCells = globalClosed ? observedCells.filter(cell => cell.at && global.at && cell.at > global.at) : observedCells;
    const status = global.status === "blocked" || currentCells.some(cell => cell.status === "blocked") ? "blocked" :
      global.status === "revising" || currentCells.some(cell => cell.status === "revising") ? "revising" :
      global.status === "awaiting_approval" || currentCells.some(cell => cell.status === "awaiting_approval") ? "awaiting_approval" :
      currentCells.some(cell => cell.status === "in_progress") ? "in_progress" :
      global.status !== "not_recorded" ? global.status :
      observedCells.some(cell => !["not_recorded", "skipped"].includes(cell.status)) ? "in_progress" :
      applicable === false ? "skipped" : "not_recorded";
    return { stage, status, unitsCompleted: completed, unitsTotal: data?.unitPlan ? planned.length : null,
      evidence: [...new Set([...global.evidence, ...observedCells.flatMap(cell => cell.evidence)])] };
  });
  return {
    summary: {
      unitsTotal: data?.unitPlan ? planned.length : null, unitsBuilt: scopeUnits.filter(unit => unit.built).length,
      unitsInProgress: scopeUnits.filter(unit => unit.status === "in_progress").length,
      unitsNeedingAttention: scopeUnits.filter(unit => unit.status === "needs_attention").length,
      unitsRemaining: scopeUnits.filter(unit => unit.status === "remaining").length,
      additionalUnits: data?.unitPlan ? units.filter(unit => !unit.planned).length : 0,
      stagesTotal: stagePlan ? stageSlugs.length : null, stagesCompleted: stages.filter(stage => stage.status === "completed").length,
      stagesSkipped: stagePlan?.stages.filter(stage => !stage.execute).length ?? stages.filter(stage => stage.status === "skipped").length,
      openQuestions: openQuestions.length, questionsRecorded: allQuestions.length,
      answeredQuestions: allQuestions.filter(question => question.status === "answered").length,
      oldestQuestionAt: questionsSince, openApprovals: gates.length, oldestWaitAt: oldestWait,
      waitDays: oldestWait ? Math.max(0, Math.floor((clock - Date.parse(oldestWait)) / 86_400_000)) : null,
      reviewsNeedingChanges: unresolvedReviews.length, reviewPasses: reviews.filter(review => review.verdict !== "PENDING").length,
      revisionCycles: revisions.length, unresolvedFindings: unresolvedReviews.reduce((n, review) =>
        n + review.openFindings.length, 0)
    },
    units, stages, readiness, questions: allQuestions, openQuestions, reviews,
    plans: { units: data?.unitPlan ? { path: data.unitPlan.path, line: data.unitPlan.line } : null,
      stages: stagePlan ? { path: stagePlan.path, line: stagePlan.line } : null },
    documents: data?.documents ?? [], issues: data?.issues ?? []
  };
}

export interface DeliveryMilestone {
  id: string; kind: string; title: string; at: string | null; stage: string | null; unit: string | null; evidence: string[];
}
export function deliveryMilestones(run: Run): DeliveryMilestone[] {
  const rows: DeliveryMilestone[] = [];
  const matchingPass = new Set(run.sensors.filter(sensor => sensor.status === "verified_pass").flatMap(sensor => sensor.evidence));
  for (const event of eligible(run)) {
    let kind = "", title = "";
    if (event.type === "UNIT_COMPLETED") {
      kind = event.stage === "code-generation" ? "built" : "unit_step";
      title = `${event.unit || "Unit"} · ${words(event.stage || "step")} completed`;
    } else if (event.type === "STAGE_COMPLETED") { kind = "stage"; title = `${words(event.stage || "Stage")} completed`; }
    else if (event.type === "GATE_APPROVED") { kind = "approval"; title = `${words(event.stage || "Stage")} approved`; }
    else if (event.type === "GATE_REJECTED") { kind = "revision"; title = `Changes requested · ${words(event.stage || "stage")}`; }
    else if (event.type === "SENSOR_PASSED" && matchingPass.has(event.id)) { kind = "check"; title = `${event.fields["Sensor ID"] || "Check"} passed`; }
    else if (event.type === "REVIEW_COMPLETED") { kind = "review"; title = `${words(event.stage || "Stage")} review · ${event.fields.Verdict || "completed"}`; }
    else if (event.type === "WORKFLOW_COMPLETED") { kind = "completion"; title = "Intent completed"; }
    else if (event.type === "WORKFLOW_UNPARKED") { kind = "resumed"; title = "Intent resumed"; }
    if (kind) rows.push({ id: event.id, kind, title, at: event.at, stage: event.stage, unit: event.unit, evidence: [event.id] });
  }
  return rows;
}

export interface DeliveryChanges {
  kind: "first" | "updated" | "new_workflow";
  from: { commit: string; at: string } | null;
  at: string; commit: string;
  events: DeliveryMilestone[];
  questionsAnswered: number; questionsOpened: number;
  unitsAdded: number | null; planAdded: boolean;
}
export function checkpointChanges(source: CommittedAudit, run: Run, prior: CommittedAudit | undefined): DeliveryChanges {
  if (prior?.digest === source.digest && prior.changes) return prior.changes;
  const priorStart = (prior?.snapshot.events ?? []).filter(event => event.type === "WORKFLOW_STARTED" &&
    !event.fields.Workflow?.startsWith("single-stage:")).sort((a, b) => (a.at ?? "").localeCompare(b.at ?? "")).at(-1);
  const currentStart = run.events.find(event => event.type === "WORKFLOW_STARTED" && !event.fields.Workflow?.startsWith("single-stage:"));
  const sameRun = !!prior && priorStart?.id === currentStart?.id;
  const known = new Set(sameRun ? prior.snapshot.events.map(event => event.id) : []);
  const previousQuestions = new Map((sameRun ? prior?.delivery?.questions ?? [] : []).map(question => [question.id, question]));
  const previousUnits = new Set((sameRun ? prior?.delivery?.unitPlan?.units ?? [] : []).map(unit => unit.id));
  const published = source.delivery?.publication && source.delivery.publication.at > source.publication.at
    ? source.delivery.publication : source.publication;
  return {
    kind: !prior ? "first" : sameRun ? "updated" : "new_workflow",
    from: prior ? { commit: prior.head, at: prior.delivery?.publication && prior.delivery.publication.at > prior.publication.at
      ? prior.delivery.publication.at : prior.publication.at } : null,
    at: published.at, commit: source.head,
    events: deliveryMilestones(run).filter(event => !known.has(event.id)).slice(-100),
    questionsAnswered: sameRun ? (source.delivery?.questions ?? []).filter(question => question.answer &&
      previousQuestions.has(question.id) && !previousQuestions.get(question.id)!.answer).length : 0,
    questionsOpened: sameRun && prior?.delivery ? (source.delivery?.questions ?? []).filter(question => !question.answer &&
      (!previousQuestions.has(question.id) || previousQuestions.get(question.id)!.answer)).length : 0,
    unitsAdded: sameRun && prior?.delivery?.unitPlan ? (source.delivery?.unitPlan?.units ?? [])
      .filter(unit => !previousUnits.has(unit.id)).length : null,
    planAdded: !!source.delivery?.unitPlan && !!prior && !prior.delivery?.unitPlan
  };
}
