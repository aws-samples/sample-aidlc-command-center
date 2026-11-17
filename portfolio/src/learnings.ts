// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { intentTitle } from "./committed-audits.ts";
import type { CommittedLearning } from "./committed-learnings.ts";
import type { RepositoryRecord } from "./repositories.ts";
import { PHASE_NAMES, STAGES } from "./leadership.ts";
import { fail } from "./util.ts";

export interface LearningFilters {
  workspace?: string; initiative?: string; space?: string;
  q?: string; stage?: string; kind?: string; category?: string; page?: unknown;
  cellWorkspace?: string; cellStage?: string;
}
export interface LearningInitiative { id: string; name: string; intentIds: string[] }
const stageOrder = Object.values(STAGES).flat();
const stagePhases = new Map(Object.entries(STAGES).flatMap(([phase, stages]) =>
  stages.map(stage => [stage, PHASE_NAMES[phase as keyof typeof PHASE_NAMES]] as const)));
const stageKey = (stage: string | null) => stage ? "stage:" + stage : "unrecorded";
const stageName = (stage: string | null) => stage ?
  stage.replace(/[-_]+/g, " ").replace(/^./, value => value.toUpperCase()) : "Stage not recorded";
function heatmap(entries: ReturnType<typeof learningRow>[], axes: ReturnType<typeof learningRow>[]) {
  const stages = [...new Set(axes.map(entry => entry.stage))].sort((a, b) => {
    const rank = (stage: string | null) => stage === null ? Infinity :
      stageOrder.includes(stage) ? stageOrder.indexOf(stage) : stageOrder.length;
    return rank(a) - rank(b) || (a ?? "").localeCompare(b ?? "");
  }).map(stage => ({ key: stageKey(stage), stage, name: stageName(stage),
    phase: stage ? stagePhases.get(stage) ?? "Other stages" : "Shared / unassigned" }));
  const stageIndexes = new Map(stages.map((stage, index) => [stage.key, index]));
  const rows = [...new Map(axes.map(entry => [entry.space.workspace.id, entry.space.workspace])).values()]
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
    .map(workspace => ({ workspace, counts: Array<number>(stages.length).fill(0), total: 0 }));
  const byWorkspace = new Map(rows.map(row => [row.workspace.id, row]));
  const columnTotals = Array<number>(stages.length).fill(0);
  for (const entry of entries) {
    const row = byWorkspace.get(entry.space.workspace.id)!, index = stageIndexes.get(stageKey(entry.stage))!;
    row.counts[index]++; row.total++; columnTotals[index]++;
  }
  return { stages, rows, columnTotals, total: entries.length };
}
export function learningRow(record: RepositoryRecord, entry: CommittedLearning, groups: LearningInitiative[]) {
  const source = record.audit?.sources.find(source => source.id === entry.intentId);
  const nativeSpace = record.audit?.spaces?.find(space => space.id === entry.space.id);
  const applicableIntents = entry.intentId ? [entry.intentId] : nativeSpace?.intents.map(intent => intent.id) ?? [];
  return {
    ...entry,
    intentTitle: entry.intentId ? source?.snapshot.intent.title ?? intentTitle(entry.intentSlug ?? "") : null,
    hasIntentAudit: !!source,
    repository: { id: record.repository.id, name: record.repository.name, branch: record.repository.branch,
      demo: record.repository.demo, lastSynced: record.status.lastSynced, syncState: record.status.state,
      paused: !record.repository.enabled },
    initiatives: groups.filter(group => group.intentIds.some(id => applicableIntents.includes(id)))
      .map(({ id, name }) => ({ id, name })),
    // Shared memory is applicable context, not proof of who authored the rule.
    shared: !entry.intentId
  };
}

export function portfolioLearnings(records: RepositoryRecord[], groups: LearningInitiative[], filters: LearningFilters = {}, paginate = true) {
  const selectedGroup = filters.initiative ? groups.find(group => group.id === filters.initiative) : null;
  if (filters.initiative && !selectedGroup) fail("not_found", "Initiative not found.", 404);
  const spaces = records.flatMap(record => record.audit?.spaces ?? []);
  if (filters.workspace && !spaces.some(space => space.workspace.id === filters.workspace))
    fail("not_found", "Workspace not found in committed memory.", 404);
  if (filters.space && !spaces.some(space => space.id === filters.space))
    fail("not_found", "Workflow context not found.", 404);
  const selectedSpaces = spaces.filter(space => (!filters.workspace || space.workspace.id === filters.workspace) &&
    (!filters.space || space.id === filters.space) &&
    (!selectedGroup || space.intents.some(intent => selectedGroup.intentIds.includes(intent.id))));
  const ids = new Set(selectedSpaces.map(space => space.id));
  const inScope = (row: { spaceId: string; intentId: string | null }) => ids.has(row.spaceId) &&
    (!selectedGroup || !row.intentId || selectedGroup.intentIds.includes(row.intentId));
  const scopedRecords = records.filter(record => !filters.workspace && !filters.initiative && !filters.space ||
    record.audit?.spaces?.some(space => ids.has(space.id)));
  const q = (filters.q ?? "").trim().toLowerCase().slice(0, 200);
  const all = scopedRecords.flatMap(record => (record.audit?.learnings?.entries ?? [])
    .filter(entry => inScope({ spaceId: entry.space.id, intentId: entry.intentId }))
    .map(entry => learningRow(record, entry, groups)));
  const stages = [...new Set(all.flatMap(entry => entry.stage ? [entry.stage] : []))].sort();
  const entries = all.filter(entry => (!filters.stage || entry.stage === filters.stage) &&
    (!q || [entry.text, entry.stage, entry.cid, entry.intentTitle, entry.space.name,
      entry.space.workspace.name, entry.repository.name, ...entry.initiatives.map(group => group.name)]
      .some(value => value?.toLowerCase().includes(q))));
  const kind = filters.kind ?? "", category = filters.category ?? "";
  if (kind && !["rule", "note", "practice"].includes(kind)) fail("invalid_filter", "Choose rules, agent notes, or practices.");
  if (category && !["rule", "interpretation", "deviation", "tradeoff", "open_question", "mandated", "forbidden"].includes(category))
    fail("invalid_filter", "Choose a recorded learning category.");
  const order = { rule: 0, note: 1, practice: 2 };
  const categorized = entries.filter(entry => (!kind || entry.kind === kind) && (!category || entry.category === category));
  const matrix = heatmap(categorized, entries);
  // Cell selection narrows the reader only, preserving the matrix for comparison.
  const cellWorkspace = filters.cellWorkspace ? selectedSpaces.find(space => space.workspace.id === filters.cellWorkspace)?.workspace : null;
  if (filters.cellWorkspace && !cellWorkspace) fail("not_found", "Workspace not found in committed memory.", 404);
  const filtered = categorized.filter(entry => (!filters.cellWorkspace || entry.space.workspace.id === filters.cellWorkspace) &&
    (!filters.cellStage || stageKey(entry.stage) === filters.cellStage))
    .sort((a, b) => order[a.kind] - order[b.kind] || a.space.workspace.name.localeCompare(b.space.workspace.name) ||
      a.source.path.localeCompare(b.source.path) || a.source.line - b.source.line);
  const count = (kind: string, value?: string) => entries.filter(entry => entry.kind === kind && (!value || entry.category === value)).length;
  const perStage = new Map<string, number>();
  for (const entry of entries) if (entry.kind === "rule") perStage.set(entry.stage!, (perStage.get(entry.stage!) ?? 0) + 1);
  const limit = 50, pages = Math.max(1, Math.ceil(filtered.length / limit));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(filters.page)) || 1));
  return {
    entries: paginate ? filtered.slice((page - 1) * limit, page * limit) : filtered, total: filtered.length, page, pages, limit,
    heatmap: matrix,
    selection: filters.cellWorkspace || filters.cellStage ? {
      workspace: cellWorkspace ?? null,
      stage: matrix.stages.find(stage => stage.key === filters.cellStage) ?? null,
      total: filtered.length
    } : null,
    summary: {
      rules: count("rule"), ruleScopes: Object.fromEntries(["project", "team", "org"].map(scope =>
        [scope, entries.filter(entry => entry.kind === "rule" && entry.scope === scope).length])),
      notes: count("note"), interpretations: count("note", "interpretation"), deviations: count("note", "deviation"),
      tradeoffs: count("note", "tradeoff"), openQuestions: count("note", "open_question"),
      practices: count("practice"), mandated: count("practice", "mandated"), forbidden: count("practice", "forbidden"),
      workspaces: new Set(selectedSpaces.map(space => space.workspace.id)).size,
      filesRead: scopedRecords.reduce((n, record) => n + (record.audit?.learnings?.files.filter(inScope).length ?? 0), 0),
      perStage: [...perStage].map(([stage, count]) => ({ stage, count })).sort((a, b) => b.count - a.count || a.stage.localeCompare(b.stage))
    },
    issues: scopedRecords.flatMap(record => (record.audit?.learnings?.issues ?? []).filter(inScope)
      .map(issue => ({ ...issue, repositoryName: record.repository.name }))),
    repositories: scopedRecords.map(record => ({
      id: record.repository.id, name: record.repository.name, demo: record.repository.demo,
      state: record.status.state, lastSynced: record.status.lastSynced, paused: !record.repository.enabled,
      collected: !!record.audit?.learnings
    })),
    workspaces: [...new Map(spaces.map(space => [space.workspace.id, space.workspace])).values()],
    initiatives: groups.map(({ id, name }) => ({ id, name })), stages,
    scope: { workspace: filters.workspace ?? null, initiative: filters.initiative ?? null, space: filters.space ?? null,
      q, stage: filters.stage ?? null, kind: kind || null, category: category || null,
      cellWorkspace: filters.cellWorkspace ?? null, cellStage: filters.cellStage ?? null }
  };
}
