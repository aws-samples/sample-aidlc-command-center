// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import type { Database } from "bun:sqlite";
import { currentIntents, STATE_NAMES, type IntentSummary } from "./leadership.ts";
import { canRead, type Principal } from "./store.ts";
import type { RepositoryRecord } from "./repositories.ts";
import { fail, label, now, uid } from "./util.ts";
import { intentCatalogue } from "./spaces.ts";
import { sourceWorkspace, type SpaceContext } from "./committed-spaces.ts";

interface Membership {
  intentId: string; repositoryId: string; title: string; directory: string | null; workspace: string; space?: SpaceContext | null;
}
interface Initiative {
  id: string; name: string; description: string; version: number;
  createdAt: string; updatedAt: string; createdBy: string; members: Membership[];
}
export const canManageInitiatives = (principal: Principal) => ["admin", "reviewer"].includes(principal.role);

/**
 * Dashboard-owned groupings, independent of the Git ingestion lifecycle.
 * Membership references a durable dashboard intent ID, never a workflow run.
 * Committed UUID bindings preserve that ID across native intent directory changes.
 * An initiative is shared only with people who can read every member repository.
 */
export class InitiativeStore {
  constructor(private db: Database, private records: () => RepositoryRecord[]) {
    db.exec(`CREATE TABLE IF NOT EXISTS leadership_initiatives (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL,
      version INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, created_by TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS leadership_initiative_members (
        initiative_id TEXT NOT NULL REFERENCES leadership_initiatives(id) ON DELETE CASCADE,
        intent_id TEXT NOT NULL, repository_id TEXT NOT NULL REFERENCES repositories(id), payload TEXT NOT NULL,
        PRIMARY KEY(initiative_id,intent_id));
      CREATE INDEX IF NOT EXISTS initiative_member_intent ON leadership_initiative_members(intent_id);`);
  }
  private all(): Initiative[] {
    const members = this.db.query("SELECT initiative_id,payload FROM leadership_initiative_members ORDER BY intent_id").all() as
      Array<{ initiative_id: string; payload: string }>;
    const rows = this.db.query("SELECT * FROM leadership_initiatives ORDER BY name COLLATE NOCASE,id").all() as
      Array<{ id: string; name: string; description: string; version: number; created_at: string; updated_at: string; created_by: string }>;
    return rows.map(row => ({ id: row.id, name: row.name, description: row.description, version: row.version,
      createdAt: row.created_at, updatedAt: row.updated_at, createdBy: row.created_by,
      members: members.filter(m => m.initiative_id === row.id).map(m => JSON.parse(m.payload) as Membership) }));
  }
  private visible(principal: Principal, records: RepositoryRecord[]) {
    const allowed = new Set(records.filter(r => canRead(principal, r.repository.projectId)).map(r => r.repository.id));
    return this.all().filter(group => group.members.length > 0 && group.members.every(m => allowed.has(m.repositoryId)));
  }
  private authorize(id: string, principal: Principal, records: RepositoryRecord[]) {
    const group = this.visible(principal, records).find(g => g.id === id);
    if (!group) fail("not_found", "Initiative not found.", 404);
    return group;
  }
  private requireEditor(principal: Principal) {
    if (!canManageInitiatives(principal)) fail("forbidden", "Admin or reviewer access is required to manage initiatives.", 403);
  }
  private project(group: Initiative, records: RepositoryRecord[], current: IntentSummary[], principal: Principal) {
    const catalogue = intentCatalogue(records);
    const intents = group.members.map(member => {
      const checkpoint = current.find(i => i.intentId === member.intentId && i.repositoryId === member.repositoryId) ?? null;
      const entry = catalogue.find(i => i.intentId === member.intentId && i.repositoryId === member.repositoryId);
      const repository = records.find(r => r.repository.id === member.repositoryId)!.repository;
      return { ...member, space: entry?.space ?? member.space ?? null, workspace: entry?.workspace ?? member.workspace,
        workspaceContext: entry?.workspaceContext ?? (member.directory
          ? sourceWorkspace(repository, { directory: member.directory, space: member.space }) : null),
        directory: entry?.directory ?? member.directory, title: entry?.title ?? member.title, repositoryName: repository.name,
        branch: repository.branch, demo: repository.demo, checkpoint,
        unavailable: !checkpoint, needsAttention: !checkpoint || checkpoint.needsAttention || checkpoint.pausedSync,
        availabilityLabel: checkpoint ? null : entry?.awaitingAudit ? "Registered intent · awaiting committed audit" : "Audit no longer available on the tracked branch" };
    }).sort((a, b) => Number(b.needsAttention) - Number(a.needsAttention) ||
      a.repositoryName.localeCompare(b.repositoryName) || a.title.localeCompare(b.title));
    const checkpoints = intents.flatMap(m => m.checkpoint ? [m.checkpoint] : []);
    const states = Object.fromEntries(Object.keys(STATE_NAMES).map(state => [state, checkpoints.filter(i => i.status === state).length]));
    const missing = intents.filter(m => m.unavailable).length;
    const verification = intents.filter(m => !m.checkpoint || m.checkpoint.retained || m.checkpoint.sourceUnavailable ||
      m.checkpoint.pausedSync || m.checkpoint.status === "unknown").length;
    const attention = intents.filter(m => m.needsAttention).length;
    const allCompleted = intents.length > 0 && states.completed === intents.length && verification === 0;
    const status = allCompleted ? "completed" : attention ? "attention" : states.archived === intents.length ? "archived" : "in_progress";
    const workspaces = [...new Map(intents.flatMap(member => member.workspaceContext
      ? [[member.workspaceContext.id, { ...member.workspaceContext, repositoryId: member.repositoryId, repositoryName: member.repositoryName }]] as const
      : [])).values()].map(workspace => ({ ...workspace,
      intentIds: intents.filter(member => member.workspaceContext?.id === workspace.id).map(member => member.intentId) }));
    return {
      id: group.id, name: group.name, description: group.description, version: group.version,
      createdAt: group.createdAt, updatedAt: group.updatedAt, createdBy: group.createdBy,
      canManage: canManageInitiatives(principal), demo: intents.every(m => m.demo),
      status, statusLabel: { completed: "All intents completed", attention: "Needs attention",
        archived: "All intents archived", in_progress: "In progress" }[status],
      summary: { intents: intents.length, repositories: new Set(intents.map(m => m.repositoryId)).size,
        workspaces: workspaces.length,
        spaces: new Set(intents.flatMap(m => m.space ? [m.space.id] : [])).size,
        completed: states.completed, needsAttention: attention, blocked: states.blocked, missing, needsVerification: verification,
        pendingDecisions: checkpoints.reduce((n, i) => n + i.pendingDecisions, 0),
        sessionsRecorded: checkpoints.reduce((n, i) => n + i.sessionsRecorded, 0), states },
      workspaces,
      repositories: [...new Map(intents.map(m => [m.repositoryId, { id: m.repositoryId, name: m.repositoryName, branch: m.branch }])).values()],
      lastAuditAt: checkpoints.map(i => i.publication.at).sort().at(-1) ?? null, intents
    };
  }
  list(principal: Principal, filters: { q?: string; repository?: string; workspace?: string } = {}) {
    const records = this.records(), current = currentIntents(records), query = (filters.q ?? "").trim().toLowerCase().slice(0, 200);
    return { canManage: canManageInitiatives(principal),
      initiatives: this.visible(principal, records)
        .filter(g => !filters.repository || g.members.some(m => m.repositoryId === filters.repository))
        .map(g => this.project(g, records, current, principal))
        .filter(g => !filters.workspace || g.workspaces.some(workspace => workspace.id === filters.workspace))
        .filter(g => !query || [g.name, g.description, ...g.repositories.map(r => r.name), ...g.intents.map(i => i.title)]
          .some(value => value.toLowerCase().includes(query)))
        .map(({ intents, ...group }) => ({ ...group, intentIds: intents.map(i => i.intentId) })) };
  }
  detail(id: string, principal: Principal) {
    const records = this.records();
    return this.project(this.authorize(id, principal, records), records, currentIntents(records), principal);
  }
  private validate(input: unknown, principal: Principal, existing?: Initiative) {
    if (!input || typeof input !== "object" || Array.isArray(input)) fail("invalid_initiative", "Provide an initiative name and its intents.");
    const body = input as Record<string, unknown>;
    if (typeof body.name !== "string" || !label(body.name).trim() || body.name.trim().length > 120)
      fail("invalid_initiative", "Give the initiative a name of 1–120 characters.");
    const description = body.description ?? "";
    if (typeof description !== "string" || description.trim().length > 1000)
      fail("invalid_initiative", "Use a description of up to 1,000 characters.");
    if (!Array.isArray(body.intentIds) || body.intentIds.length < 1 || body.intentIds.length > 500 ||
      body.intentIds.some(id => typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id)))
      fail("invalid_initiative", "Select between 1 and 500 intents.");
    const records = this.records().filter(r => canRead(principal, r.repository.projectId));
    const current = intentCatalogue(records), members: Membership[] = [];
    for (const id of new Set(body.intentIds as string[])) {
      const intent = current.find(i => i.intentId === id);
      // Keep an existing missing member until the user explicitly removes it.
      // Missing/hidden IDs cannot be introduced via a new membership.
      const previous = existing?.members.find(m => m.intentId === id && records.some(r => r.repository.id === m.repositoryId));
      if (!intent && !previous) fail("not_found", "One or more selected intents are unavailable. Refresh the selection.", 404);
      members.push(intent ? { intentId: intent.intentId, repositoryId: intent.repositoryId,
        title: intent.title, directory: intent.directory, workspace: intent.workspace, space: intent.space } : previous!);
    }
    return { name: label(body.name.trim(), 120).trim(), description: label(description.trim(), 1000), members };
  }
  private writeMembers(id: string, members: Membership[]) {
    this.db.query("DELETE FROM leadership_initiative_members WHERE initiative_id=?").run(id);
    const insert = this.db.query("INSERT INTO leadership_initiative_members VALUES (?,?,?,?)");
    for (const member of members) insert.run(id, member.intentId, member.repositoryId, JSON.stringify(member));
  }
  private publish() {
    this.db.exec("UPDATE progress_metadata SET value=CAST(value AS INTEGER)+1 WHERE key='publication'");
    this.db.query("UPDATE progress_metadata SET value=? WHERE key='published_at'").run(now());
  }
  create(input: unknown, principal: Principal) {
    this.requireEditor(principal);
    const values = this.validate(input, principal), id = uid("initiative-"), at = now();
    this.db.transaction(() => {
      this.db.query("INSERT INTO leadership_initiatives VALUES (?,?,?,?,?,?,?)")
        .run(id, values.name, values.description, 1, at, at, label(principal.name));
      this.writeMembers(id, values.members); this.publish();
    })();
    return this.detail(id, principal);
  }
  update(id: string, input: unknown, principal: Principal) {
    this.requireEditor(principal);
    this.db.transaction(() => {
      const current = this.authorize(id, principal, this.records());
      if (!input || typeof input !== "object" || (input as { version?: unknown }).version !== current.version)
        fail("initiative_conflict", "This initiative changed. Close this form and reopen it to edit the latest version.", 409);
      const values = this.validate(input, principal, current);
      this.db.query("UPDATE leadership_initiatives SET name=?,description=?,version=version+1,updated_at=? WHERE id=?")
        .run(values.name, values.description, now(), id);
      this.writeMembers(id, values.members); this.publish();
    })();
    return this.detail(id, principal);
  }
  remove(id: string, version: unknown, principal: Principal) {
    this.requireEditor(principal);
    this.db.transaction(() => {
      const current = this.authorize(id, principal, this.records());
      if (version !== current.version) fail("initiative_conflict", "This initiative changed. Refresh before removing it.", 409);
      this.db.query("DELETE FROM leadership_initiatives WHERE id=?").run(id);
      this.publish();
    })();
    return { removed: true };
  }
}
