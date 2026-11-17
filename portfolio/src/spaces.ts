// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { intentTitle } from "./committed-audits.ts";
import { sourceSpace, type CommittedSpace, type SpaceContext } from "./committed-spaces.ts";
import { currentIntents, type IntentSummary } from "./leadership.ts";
import type { RepositoryRecord } from "./repositories.ts";

/** A catalogue includes committed intent registrations even before an audit exists. */
export function spaceInventory(records: RepositoryRecord[], current = currentIntents(records)) {
  return records.flatMap(record => {
    const { repository, audit, status } = record;
    const spaces = new Map((audit?.spaces ?? []).map(s => [s.id, s]));
    // Upgrade already-collected views without inventing a space for legacy layouts.
    for (const source of audit?.sources ?? []) {
      const context = sourceSpace(repository, source);
      if (!context || spaces.has(context.id)) continue;
      spaces.set(context.id, { ...context, head: source.head,
        registry: { path: context.directory + "/intents/intents.json", state: "missing" },
        memory: [], intents: [] } satisfies CommittedSpace);
    }
    return [...spaces.values()].map(space => {
      const checkpoints = current.filter(i => i.repositoryId === repository.id && i.spaceId === space.id);
      const entries = new Map(space.intents.map(i => [i.id, {
        intentId: i.id, title: intentTitle(i.slug), directory: i.directory, nativeIntentId: i.nativeId,
        registered: i.registered, registryStatus: i.registryStatus, repositoriesInScope: i.repositories,
        scope: i.scope, checkpoint: null as IntentSummary | null
      }]));
      for (const i of checkpoints) entries.set(i.intentId, {
        intentId: i.intentId, title: i.title, directory: i.directory, nativeIntentId: i.nativeIntentId,
        registered: entries.get(i.intentId)?.registered ?? false, registryStatus: i.registryStatus,
        repositoriesInScope: i.repositoriesInScope, scope: i.scope, checkpoint: i
      });
      const context: SpaceContext = { id: space.id, name: space.name, directory: space.directory, workspace: space.workspace };
      const intents = [...entries.values()].map(i => ({ ...i, space: context,
        repositoryId: repository.id, repositoryName: repository.name, workspace: space.workspace.name,
        statusLabel: i.checkpoint?.statusLabel ?? "Awaiting committed audit",
        status: i.checkpoint?.status ?? null, demo: repository.demo }));
      const issues = audit?.spaceIssues?.filter(i => i.spaceId === space.id) ?? [];
      return { ...space, repositoryId: repository.id, repositoryName: repository.name, branch: repository.branch,
        demo: repository.demo, lastSynced: status.lastSynced, syncFailed: status.state === "error", pausedSync: !repository.enabled,
        issues, intents, repositoriesInScope: [...new Set(intents.flatMap(i => i.repositoriesInScope))].sort(),
        summary: { intents: intents.length, registeredIntents: intents.filter(i => i.registered).length,
          reportingIntents: checkpoints.length, awaitingAudit: intents.filter(i => !i.checkpoint).length,
          completed: checkpoints.filter(i => i.status === "completed").length,
          needsAttention: checkpoints.filter(i => i.needsAttention).length,
          sessions: checkpoints.reduce((n, i) => n + i.sessionsRecorded, 0) },
        lastAuditAt: checkpoints.map(i => i.publication.at).sort().at(-1) ?? null };
    });
  }).sort((a, b) => a.repositoryName.localeCompare(b.repositoryName) || a.workspace.name.localeCompare(b.workspace.name) || a.name.localeCompare(b.name));
}
export function spaceSummaries(records: RepositoryRecord[], current?: IntentSummary[]) {
  return spaceInventory(records, current).map(({ intents, ...space }) => space);
}
export function intentCatalogue(records: RepositoryRecord[], current: IntentSummary[] = currentIntents(records)) {
  const rows = current.map(i => ({ intentId: i.intentId, repositoryId: i.repositoryId, repositoryName: i.repositoryName,
    title: i.title, directory: i.directory as string | null, workspace: i.workspace,
    workspaceContext: i.workspaceContext, workspaceId: i.workspaceId, space: i.space,
    status: i.status as string | null, statusLabel: i.statusLabel as string, awaitingAudit: false }));
  const seen = new Set(rows.map(i => i.intentId));
  for (const space of spaceInventory(records, current)) for (const i of space.intents) {
    if (seen.has(i.intentId) || !i.registered) continue;
    rows.push({ intentId: i.intentId, repositoryId: i.repositoryId, repositoryName: i.repositoryName,
      title: i.title, directory: i.directory, workspace: i.workspace,
      workspaceContext: i.space.workspace, workspaceId: i.space.workspace.id, space: i.space,
      status: null, statusLabel: "Awaiting committed audit", awaitingAudit: true });
    seen.add(i.intentId);
  }
  return rows;
}
