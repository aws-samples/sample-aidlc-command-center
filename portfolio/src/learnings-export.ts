// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import type { LearningsExport } from "../../shared/learnings-export.ts";
import { parseLearningFile } from "./committed-learnings.ts";
import { readAttentionFile } from "./attention-files.ts";
import { portfolioLearnings, type LearningFilters } from "./learnings.ts";
import type { RepositoryStore } from "./repositories.ts";
import type { Principal } from "./store.ts";

/** Freeze the authorized collection once; ignore pagination and preserve each file's collected commit. */
export async function exportPortfolioLearnings(store: RepositoryStore, principal: Principal, filters: LearningFilters, signal?: AbortSignal): Promise<LearningsExport> {
  signal?.throwIfAborted();
  const records = store.visible(principal);
  const selected = portfolioLearnings(records, store.groups.list(principal).initiatives, filters, false);
  const carried = Object.fromEntries(Object.entries(selected.scope).filter(([key, value]) =>
    key !== "page" && value !== null && value !== "").map(([key, value]) => [key, String(value)]));
  const result: LearningsExport = {
    schemaVersion: 1, view: "portfolio", basis: "committed-memory", generatedAt: new Date().toISOString(),
    scope: Object.keys(carried).length ? "All entries matching the selected filters, across all pages" : "All connected workspaces you can access",
    filters: carried, entries: [],
    issues: selected.issues.map(issue => ({ source: `${issue.repositoryName}/${issue.path}`, message: issue.message })),
    repositories: selected.repositories.map(r => ({
      name: r.name, branch: records.find(record => record.repository.id === r.id)!.repository.branch,
      state: r.state, paused: r.paused, collected: r.collected, lastSynced: r.lastSynced,
    })),
  };
  for (const repository of result.repositories) {
    if (!repository.collected || repository.state !== "ready" || repository.paused) result.issues.push({
      source: repository.name, message: !repository.collected ? "Memory has not been collected." :
        "Export uses the last collected memory; repository synchronization is paused or not ready.",
    });
  }
  for (const record of records.filter(record => selected.repositories.some(r => r.id === record.repository.id))) {
    for (const issue of record.audit?.spaceIssues ?? []) {
      const space = record.audit?.spaces?.find(space => space.id === issue.spaceId);
      if (filters.space && issue.spaceId !== filters.space || filters.workspace && space?.workspace.id !== filters.workspace) continue;
      result.issues.push({ source: `${record.repository.name}/${issue.directory}`, message: issue.message });
    }
  }
  // Restore every source once: older collections retain only the first line of
  // a multiline entry, even when it was not marked shortened. Keep only parsed
  // entries in the cache, with the committed reader's redaction intact.
  const entryKey = (entry: { line: number; kind: string; category: string }) => `${entry.line}:${entry.kind}:${entry.category}`;
  const fullFiles = new Map<string, { entries: Map<string, ReturnType<typeof parseLearningFile>[number]>; redacted: boolean } | null>();
  for (const row of selected.entries) {
    signal?.throwIfAborted();
    let text = row.text, shortened = row.shortened, redacted = row.redacted;
    const key = `${row.repository.id}\0${row.source.commit}\0${row.source.path}`;
    if (!fullFiles.has(key)) {
      try {
        const document = await readAttentionFile(store.data, {
          id: row.id, repositoryId: row.repository.id, commit: row.source.commit,
          kind: "artifact", path: row.source.path, line: row.source.line, candidates: [row.source.path], evidence: [],
        }, signal);
        fullFiles.set(key, {
          entries: new Map(parseLearningFile(document.content, row.scope, row.stage, true).map(entry => [entryKey(entry), entry])),
          redacted: document.redacted,
        });
      } catch {
        signal?.throwIfAborted();
        fullFiles.set(key, null);
        result.issues.push({ source: `${row.repository.name}/${row.source.path}`, message: "Full text could not be restored from the collected commit; cached entries from this file are marked shortened." });
      }
    }
    const file = fullFiles.get(key);
    const original = file?.entries.get(entryKey({ ...row, line: row.source.line }));
    if (original) { text = original.text; shortened = false; redacted ||= file!.redacted; }
    else {
      shortened = true;
      if (file) result.issues.push({ source: `${row.repository.name}/${row.source.path}:${row.source.line}`, message: "The cached entry could not be matched to its source; full text is unavailable." });
    }
    result.entries.push({
      id: row.id, kind: row.kind, category: row.category, scope: row.scope, text, shortened, redacted,
      workspace: { id: row.space.workspace.id, name: row.space.workspace.name, directory: row.space.workspace.directory },
      space: { id: row.space.id, name: row.space.name },
      intent: row.intentId ? { id: row.intentId, name: row.intentTitle ?? row.intentSlug ?? row.intentId } : null,
      repository: { id: row.repository.id, name: row.repository.name, branch: row.repository.branch },
      stage: row.stage, unit: row.unit, cid: row.cid, learnedOn: row.learnedOn,
      source: { path: row.source.path, line: row.source.line, commit: row.source.commit },
    });
  }
  signal?.throwIfAborted();
  return result;
}
