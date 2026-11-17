// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { derive } from "./derive.ts";
import type { CommittedAudit } from "./committed-audits.ts";
import type { AuditEvent, Run } from "./model.ts";
import type { RepositoryRecord } from "./repositories.ts";
import { sourceSpace, sourceWorkspace } from "./committed-spaces.ts";
import { explainAttention, type AttentionSeed } from "./attention.ts";
import { deliveryProgress } from "./delivery.ts";
import { runUsage, portfolioUsage, tokenWindow, type TokenWindow, type TokenWindowInput } from "./usage.ts";
export type { Attention } from "./attention.ts";

export const STALE_AFTER_DAYS = 7;
export const PHASE_NAMES = {
  initialization: "Initialization", ideation: "Ideation", inception: "Inception",
  construction: "Construction", operation: "Operation"
} as const;
export type Phase = keyof typeof PHASE_NAMES;
export const STATE_NAMES = {
  in_progress: "In progress", awaiting_approval: "Awaiting decision", blocked: "Blocked",
  revising: "Revising", parked: "Paused", completed: "Completed", archived: "Archived", unknown: "Needs verification"
} as const;
export type IntentState = keyof typeof STATE_NAMES;
export const STAGES: Record<Phase, string[]> = {
  initialization: ["workspace-scaffold", "workspace-detection", "state-init"],
  ideation: ["intent-capture", "market-research", "feasibility", "scope-definition", "team-formation", "rough-mockups", "approval-handoff"],
  inception: ["reverse-engineering", "practices-discovery", "requirements-analysis", "user-stories", "application-design", "refined-mockups", "units-generation", "delivery-planning"],
  construction: ["functional-design", "nfr-requirements", "nfr-design", "infrastructure-design", "code-generation", "build-and-test", "ci-pipeline"],
  operation: ["deployment-pipeline", "environment-provisioning", "deployment-execution", "observability-setup", "performance-validation", "incident-response", "feedback-optimization"]
};
const PHASE_BY_STAGE = new Map(Object.entries(STAGES).flatMap(([phase, stages]) => stages.map(stage => [stage, phase as Phase])));
const phaseValue = (value?: string | null): Phase | null => {
  const phase = value?.toLowerCase();
  return phase && phase in PHASE_NAMES ? phase as Phase : null;
};
const validEvents = (run: Run) => run.events.filter(e => e.at && !e.fields.Workflow?.startsWith("single-stage:"));
const scope = (e: AuditEvent) => [e.stage, e.unit, e.fields["Attempt Generation"], e.fields.Workflow].join("|");

export function phaseProgress(run: Run) {
  const phases = (Object.keys(PHASE_NAMES) as Phase[]).map(id => ({
    id, name: PHASE_NAMES[id], status: "not_recorded" as "not_recorded" | "underway" | "completed" | "skipped",
    evidence: [] as string[]
  }));
  let current: Phase | null = null, stage: string | null = null;
  for (const e of validEvents(run)) {
    const explicit = phaseValue(e.fields.Phase);
    if (e.type === "PHASE_STARTED" && explicit) {
      const row = phases.find(p => p.id === explicit)!; row.status = "underway"; row.evidence = [e.id]; current = explicit;
    }
    if (["PHASE_COMPLETED", "PHASE_SKIPPED"].includes(e.type)) {
      const id = phaseValue(e.fields["From phase"]) ?? explicit;
      if (id) {
        const row = phases.find(p => p.id === id)!;
        row.status = e.type === "PHASE_COMPLETED" ? "completed" : "skipped"; row.evidence = [e.id];
        if (current === id) current = null;
      }
    }
    if (/^(?:STAGE_(?:STARTED|REVISING|AWAITING_APPROVAL)|UNIT_STARTED)$/.test(e.type) && e.stage) {
      stage = e.stage;
      const mapped = explicit ?? PHASE_BY_STAGE.get(e.stage) ?? null;
      // Unrecognized stages never silently inherit a previously completed phase.
      current = mapped;
      if (mapped) {
        const row = phases.find(p => p.id === mapped)!;
        row.status = "underway"; row.evidence.push(e.id);
      }
    }
  }
  if (run.completedAt || run.status === "archived") { current = null; stage = null; }
  return { current, stage: stage ?? run.currentStage, phases };
}

function outstanding(run: Run): AttentionSeed[] {
  if (run.completedAt || run.status === "archived") return [];
  const result: AttentionSeed[] = run.gates.filter(g => g.status === "open").map(g => ({
    kind: "decision", label: `Approval needed · ${g.stage ?? g.name}${g.unit ? " · " + g.unit : ""}`,
    since: g.start, evidence: g.evidence
  }));
  const latestChecks = new Map<string, Run["sensors"][number]>();
  for (const check of run.sensors) {
    const key = [check.name, check.stage, check.unit, check.artifact].join("|");
    if (check.status === "failed") latestChecks.set(key, check);
    if (check.status === "verified_pass") latestChecks.delete(key);
    // A retry with no usable result cannot clear a previously recorded failure.
  }
  for (const check of latestChecks.values()) {
    const laterCompletion = run.stages.some(s => s.stage === check.stage && s.unit === check.unit &&
      s.status === "completed" && s.end && check.end && s.end > check.end);
    if (check.status === "failed" && /\b(?:block|blocks|blocked|blocking)\b/i.test(check.gateEffect) &&
        !/non[- ]?block/i.test(check.gateEffect) && !laterCompletion) {
      result.push({ kind: "check", label: `Blocking check · ${check.name}${check.unit ? " · " + check.unit : ""}`,
        since: check.end, evidence: check.evidence });
    }
  }
  const plans = new Map<string, AuditEvent>();
  for (const e of validEvents(run)) {
    const key = scope(e) + "|" + (e.fields["Plan Target"] ?? e.fields.Target ?? "");
    if (e.type === "PLAN_APPROVAL_BLOCKED") plans.set(key, e);
    if (["PLAN_APPROVAL_RECORDED", "PLAN_APPROVAL_OVERRIDDEN"].includes(e.type)) plans.delete(key);
  }
  for (const e of plans.values()) {
    const blockers = (e.fields["Blocking Sensor IDs"] ?? "").split(/[,;\s]+/).filter(Boolean);
    const causes = [...latestChecks.values()].filter(check => blockers.includes(check.name) &&
      check.stage === e.stage && (!e.unit || check.unit === e.unit) &&
      check.generation === (e.fields["Attempt Generation"] ?? null) &&
      check.end && e.at && check.end <= e.at);
    result.push({ kind: "plan", label: `Plan approval blocked${e.stage ? " · " + e.stage : ""}`, since: e.at,
      evidence: [e.id], relatedEvidence: causes.flatMap(c => c.evidence) });
  }
  if (run.status === "revising") {
    const event = validEvents(run).reverse().find(e => ["GATE_REJECTED", "STAGE_REVISING"].includes(e.type));
    const rejected = [...run.gates].reverse().find(g => g.status === "rejected" && g.stage === event?.stage &&
      g.unit === event?.unit && g.generation === (event?.fields["Attempt Generation"] ?? null) &&
      g.end && event?.at && g.end <= event.at);
    result.push({ kind: "revision", label: "Changes requested at the approval gate", since: rejected?.end ?? event?.at ?? null,
      evidence: [...new Set([...(rejected?.evidence ?? []), ...(event ? [event.id] : [])])] });
  }
  return result;
}

export function sessionRows(run: Run, source: CommittedAudit) {
  const eventById = new Map(run.events.map(e => [e.id, e]));
  return run.sessions.map(s => {
    const start = eventById.get(s.evidence[0]);
    const events = validEvents(run).filter(e =>
      (start?.session ? e.session === start.session : e.ref.shard === start?.ref.shard) &&
      (!s.start || e.at! >= s.start) && (!s.end || e.at! <= s.end));
    return { id: s.id, name: start?.session ?? s.name, start: s.start, end: s.end,
      status: s.end ? (s.start ? "ended" : "end_only") : "end_not_recorded",
      stage: [...events].reverse().find(e => e.stage)?.stage ?? null,
      lastEventAt: events.at(-1)?.at ?? s.end ?? s.start,
      durationMs: s.durationMs, evidence: s.evidence, auditCommittedAt: source.publication.at };
  });
}

export function intentSummary(record: RepositoryRecord, source: CommittedAudit, run: Run, clock: number = Date.now(), usageWindow?: TokenWindow) {
  const { repository, status: repositoryStatus } = record;
  const progress = phaseProgress(run), attention = outstanding(run), delivery = deliveryProgress(source, run, clock);
  for (const question of delivery.openQuestions) attention.push({
    kind: "question", key: question.id, label: `Question waiting · ${question.key}${question.unit ? " · " + question.unit : ""}`,
    since: question.since, evidence: question.evidence,
    context: { reason: question.context || undefined, decision: question.title, owner: question.owner, impact: question.impact,
      nextStep: question.nextStep, stage: question.stage, unit: question.unit, options: question.options,
      file: { path: question.path, line: question.line } }
  });
  for (const review of delivery.reviews.filter(review => review.current && review.needsChanges && !review.resolved)) attention.push({
    kind: "review", label: `Review needs changes · ${review.stage ?? "stage"}${review.unit ? " · " + review.unit : ""}`,
    since: review.at, evidence: review.evidence,
    context: { stage: review.stage, unit: review.unit,
      reason: review.openFindings.map(finding => finding.description).slice(0, 3).join(" ") || undefined,
      requestedChange: review.openFindings.map(finding => finding.action).slice(0, 3).join(" ") || undefined,
      file: review.record ? { path: review.record.path, line: review.record.line } : undefined }
  });
  const unresolved = source.retained || run.findings.some(f =>
    ["partial_write", "invalid_clock", "clock_regression", "unusable_boundary", "future_event", "missing_workflow_start", "duplicate_completion"].includes(f.code));
  let status: IntentState = unresolved ? "unknown" : run.status in STATE_NAMES ? run.status as IntentState : "unknown";
  if (!unresolved && !run.completedAt && status !== "archived") {
    if (attention.some(a => a.kind === "check" || a.kind === "plan")) status = "blocked";
    else if (run.pendingGates || delivery.summary.openQuestions) status = "awaiting_approval";
    else if (delivery.summary.reviewsNeedingChanges) status = "revising";
  }
  const age = clock - Date.parse(source.publication.at);
  const ageDays = Number.isFinite(age) ? Math.max(0, Math.floor(age / 86_400_000)) : null;
  const stale = !run.completedAt && run.status !== "archived" && age >= STALE_AFTER_DAYS * 86_400_000;
  if (stale) attention.push({ kind: "freshness", label: `No audit update for ${ageDays} days`, since: source.publication.at,
    evidence: run.parks.filter(p => p.status === "open").flatMap(p => p.evidence) });
  if (source.retained) attention.push({ kind: "quality", label: "Latest audit unreadable · previous checkpoint retained", since: null, evidence: [] });
  else if (unresolved) attention.push({ kind: "quality", label: "Audit boundaries need verification", since: null,
    evidence: [...new Set(run.findings.flatMap(f => f.eventIds))],
    explanation: [...new Set(run.findings.filter(f => f.severity !== "info").map(f => f.message))].join(" ") || undefined });
  if (repositoryStatus.state === "error") attention.push({ kind: "sync", label: "Repository sync failed",
    since: repositoryStatus.lastAttempt, evidence: [], explanation: repositoryStatus.error ?? undefined });
  const stages = new Map<string, AuditEvent>();
  for (const e of validEvents(run)) if (/^STAGE_(?:STARTED|COMPLETED|SKIPPED|REVISING|AWAITING_APPROVAL)$/.test(e.type) && e.stage) {
    stages.set([e.stage, e.unit, e.fields.Workflow].join("|"), e);
  }
  const sessionList = sessionRows(run, source);
  const space = sourceSpace(repository, source);
  const workspaceContext = sourceWorkspace(repository, source);
  return {
    id: run.id, workflowId: run.id, intentId: source.id, sourceId: source.id, repositoryId: repository.id, repositoryName: repository.name,
    projectId: repository.projectId, branch: repository.branch, workspace: workspaceContext.name,
    workspaceContext, workspaceId: workspaceContext.id,
    space, spaceId: space?.id ?? null, nativeIntentId: source.nativeIntentId ?? null,
    repositoriesInScope: source.registry?.repositories ?? [], registryStatus: source.registry?.registryStatus ?? null,
    registryPath: source.registry ? space!.directory + "/intents/intents.json" : null, demo: repository.demo,
    title: run.title, intent: source.slug, directory: source.directory, scope: run.scope,
    status, statusLabel: STATE_NAMES[status], recordedStatus: run.status,
    phase: progress.current, stage: progress.stage, phases: progress.phases,
    startedAt: run.startedAt, completedAt: run.completedAt, lastEventAt: run.lastEventAt,
    publication: source.publication, head: source.head, lastSynced: repositoryStatus.lastSynced,
    sourceUnavailable: repositoryStatus.state === "error", pausedSync: !repository.enabled,
    stale, ageDays, retained: source.retained, attention: explainAttention(run, attention, source.id),
    needsAttention: attention.length > 0 || repositoryStatus.state === "error",
    pendingDecisions: run.pendingGates,
    stagesCompleted: [...stages.values()].filter(e => e.type === "STAGE_COMPLETED").length,
    stagesSkipped: [...stages.values()].filter(e => e.type === "STAGE_SKIPPED").length,
    stageRecords: stages.size, unitsObserved: run.units.length,
    delivery: delivery.summary, readiness: delivery.readiness,
    usage: runUsage(run, (stage, phase) => (stage ? PHASE_BY_STAGE.get(stage) : null) ?? phaseValue(phase), usageWindow),
    changes: source.delivery?.workflowStart === run.events.find(event =>
      event.type === "WORKFLOW_STARTED" && !event.fields.Workflow?.startsWith("single-stage:"))?.id ? source.changes ?? null : null,
    sessionsRecorded: sessionList.length, sessionsEnded: sessionList.filter(s => s.status === "ended").length,
    sessionsWithoutEnd: sessionList.filter(s => s.status === "end_not_recorded").length,
    eventCount: run.events.length, qualityCount: run.findings.filter(f => f.severity !== "info").length,
    elapsedMs: run.eligible ? run.elapsedMs : null
  };
}
export type IntentSummary = ReturnType<typeof intentSummary>;

export function currentIntents(records: RepositoryRecord[], clock = Date.now(), usageWindow?: TokenWindow) {
  return records.flatMap(record => (record.audit?.sources ?? []).flatMap(source => {
    // Each intent is one portfolio row. Previous workflow runs stay in drill-down.
    const run = derive(source.snapshot).at(-1);
    return run ? [intentSummary(record, source, run, clock, usageWindow)] : [];
  }));
}

export function leadershipOverview(records: RepositoryRecord[], filters: {
  repository?: string; q?: string; status?: string; phase?: string; attention?: string; page?: unknown;
  intentIds?: string[]; repositoryIds?: string[]; space?: string; workspace?: string
} & TokenWindowInput = {}) {
  const window = tokenWindow(filters);
  const selected = records.filter(r => (!filters.repository || r.repository.id === filters.repository) &&
    (!filters.repositoryIds || filters.repositoryIds.includes(r.repository.id)));
  const all = currentIntents(selected, Date.now(), window).filter(i => (!filters.intentIds || filters.intentIds.includes(i.intentId)) &&
    (!filters.workspace || i.workspaceId === filters.workspace) &&
    (!filters.space || i.spaceId === filters.space));
  const priority = (i: IntentSummary) => i.status === "blocked" ? 0 : i.status === "awaiting_approval" ? 1 :
    i.status === "unknown" ? 2 : i.stale ? 3 : i.status === "revising" ? 4 : i.status === "parked" ? 5 : i.status === "in_progress" ? 6 : 7;
  const query = (filters.q ?? "").trim().toLowerCase().slice(0, 200);
  const matching = all.filter(i => (!filters.status || i.status === filters.status) &&
    (!filters.phase || i.phase === filters.phase) && (filters.attention !== "true" || i.needsAttention) &&
    (!query || [i.title, i.repositoryName, i.workspace, i.space?.name, i.intent, i.stage, i.scope, ...i.repositoriesInScope].some(v => v?.toLowerCase().includes(query))))
    .sort((a, b) => priority(a) - priority(b) || (b.lastEventAt ?? "").localeCompare(a.lastEventAt ?? "") || a.id.localeCompare(b.id));
  const page = Math.max(1, Math.min(100_000, Math.trunc(Number(filters.page)) || 1)), limit = 20;
  const states = Object.fromEntries(Object.keys(STATE_NAMES).map(state => [state, all.filter(i => i.status === state).length]));
  const phases = Object.keys(PHASE_NAMES).map(id => ({ id, name: PHASE_NAMES[id as Phase],
    count: all.filter(i => i.phase === id).length,
    attention: all.filter(i => i.phase === id && i.needsAttention).length }));
  const gaps = selected.flatMap(r => {
    const rows: Array<{ repositoryId: string; repositoryName: string; kind: string; message: string }> = [];
    const add = (kind: string, message: string) => rows.push({ repositoryId: r.repository.id, repositoryName: r.repository.name, kind, message });
    if (r.status.state === "error") add("sync", r.status.error ?? "Repository synchronization failed.");
    if (!r.repository.enabled) add("paused", "Automatic synchronization is paused.");
    if (r.audit && !r.audit.sources.length && !r.audit.issues.length) add("missing", r.audit.spaces?.length
      ? "Workspace records are committed; no readable intent audits are available yet."
      : "No AIDLC audit files found on the tracked branch. Its audit may be published in a separate workspace repository.");
    if (!r.audit && r.status.state !== "error") add("pending", "Waiting for the first audit synchronization.");
    for (const issue of r.audit?.issues ?? []) add("format", `${issue.directory}: ${issue.message}`);
    for (const issue of r.audit?.spaceIssues ?? []) if (!filters.space || issue.spaceId === filters.space)
      add("space", `${issue.directory}: ${issue.message}`);
    return rows;
  });
  return {
    asOf: new Date().toISOString(), source: "committed_audit", phases, stateNames: STATE_NAMES, staleAfterDays: STALE_AFTER_DAYS,
    tokenWindow: window,
    scope: { repository: filters.repository ?? null, space: filters.space ?? null, workspace: filters.workspace ?? null, repositoryIds: selected.map(r => r.repository.id),
      branchMode: "selected_branch", snapshotMode: "current_audit_files" },
    summary: {
      repositories: selected.length, reportingRepositories: selected.filter(r => all.some(i => i.repositoryId === r.repository.id && !i.retained)).length,
      intents: all.length, matchingIntents: matching.length,
      // Compatibility for pre-intent API clients. User-created groups live at /initiatives.
      initiatives: all.length, matchingInitiatives: matching.length,
      open: all.filter(i => !["completed", "archived", "unknown"].includes(i.status)).length,
      awaitingDecision: all.filter(i => i.pendingDecisions > 0 && !i.completedAt).length,
      pendingDecisions: all.filter(i => !i.completedAt).reduce((sum, i) => sum + i.pendingDecisions, 0),
      openQuestions: all.reduce((sum, i) => sum + i.delivery.openQuestions, 0),
      reviewsNeedingChanges: all.reduce((sum, i) => sum + i.delivery.reviewsNeedingChanges, 0),
      oldestWaitAt: all.map(i => i.delivery.oldestWaitAt).filter((at): at is string => !!at).sort()[0] ?? null,
      blocked: states.blocked, completed: states.completed, stale: all.filter(i => i.stale).length,
      needsAttention: all.filter(i => i.needsAttention).length, states,
      sessionsRecorded: all.reduce((sum, i) => sum + i.sessionsRecorded, 0),
      tokenUsage: portfolioUsage(all),
      sessionsWithoutEnd: all.reduce((sum, i) => sum + i.sessionsWithoutEnd, 0)
    },
    intents: matching.slice((page - 1) * limit, page * limit),
    initiatives: matching.slice((page - 1) * limit, page * limit), page, limit, gaps,
    attention: all.filter(i => i.needsAttention).sort((a, b) => priority(a) - priority(b) || a.id.localeCompare(b.id)).slice(0, 8),
    updates: all.slice().sort((a, b) => b.publication.at.localeCompare(a.publication.at)).slice(0, 6)
  };
}

/** @deprecated Use the intent terminology; these aliases describe audit intents, not user-created groups. */
export const currentInitiatives = currentIntents;
export const initiativeSummary = intentSummary;
export type InitiativeSummary = IntentSummary;
export type InitiativeState = IntentState;
