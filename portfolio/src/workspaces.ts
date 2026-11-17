// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { sourceWorkspace, type WorkspaceContext } from "./committed-spaces.ts";
import { currentIntents, type IntentSummary } from "./leadership.ts";
import type { RepositoryRecord } from "./repositories.ts";
import { intentCatalogue, spaceInventory } from "./spaces.ts";

/**
 * Same boundary as Engineering's workspace: one project root. All native spaces
 * below it contribute once. Repository identity keeps equal root names distinct.
 */
export function workspaceInventory(records: RepositoryRecord[], current: IntentSummary[] = currentIntents(records)) {
  const spaces = spaceInventory(records, current), catalogue = intentCatalogue(records, current);
  return records.flatMap(record => {
    const { repository } = record;
    const children = spaces.filter(s => s.repositoryId === repository.id);
    const contexts = new Map<string, WorkspaceContext>();
    for (const space of children) contexts.set(space.workspace.id, space.workspace);
    for (const source of record.audit?.sources ?? []) {
      const context = sourceWorkspace(repository, source);
      contexts.set(context.id, context);
    }
    return [...contexts.values()].map(context => {
      const nested = children.filter(s => s.workspace.id === context.id);
      const intents = catalogue.filter(i => i.repositoryId === repository.id && i.workspaceId === context.id).map(i => {
        const checkpoint = current.find(c => c.intentId === i.intentId && c.repositoryId === repository.id) ?? null;
        const registry = nested.flatMap(s => s.intents).find(entry => entry.intentId === i.intentId);
        return { ...i, checkpoint, registryStatus: registry?.registryStatus ?? null,
          registered: registry?.registered ?? false, repositoriesInScope: registry?.repositoriesInScope ?? checkpoint?.repositoriesInScope ?? [] };
      });
      const checkpoints = intents.flatMap(i => i.checkpoint ? [i.checkpoint] : []);
      return { ...context, repositoryId: repository.id, repositoryName: repository.name,
        branch: repository.branch, demo: repository.demo, lastSynced: record.status.lastSynced,
        syncFailed: record.status.state === "error", pausedSync: !repository.enabled,
        spaces: nested.map(({ intents: _intents, ...space }) => space), intents,
        issues: nested.flatMap(s => s.issues),
        summary: { intents: intents.length, spaces: nested.length,
          registeredIntents: intents.filter(i => i.registered).length,
          reportingIntents: checkpoints.length, awaitingAudit: intents.filter(i => !i.checkpoint).length,
          completed: checkpoints.filter(i => i.status === "completed").length,
          needsAttention: checkpoints.filter(i => i.needsAttention).length,
          sessions: checkpoints.reduce((n, i) => n + i.sessionsRecorded, 0) },
        lastAuditAt: checkpoints.map(i => i.publication.at).sort().at(-1) ?? null };
    });
  }).sort((a, b) => a.repositoryName.localeCompare(b.repositoryName) || a.directory.localeCompare(b.directory));
}

export const workspaceSummaries = (records: RepositoryRecord[]) =>
  workspaceInventory(records).map(({ intents: _intents, ...workspace }) => workspace);
