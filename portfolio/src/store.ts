// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { Database } from "bun:sqlite";
import { existsSync, lstatSync, mkdirSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { evidenceDigest, validateSnapshot } from "./contract.ts";
import { derive } from "./derive.ts";
import { MAX_PACKAGE_BYTES, type Run, type Snapshot } from "./model.ts";
import { AppError, canonical, fail, hash, now, stableRead } from "./util.ts";

export interface Filters { project?: string; q?: string; status?: string; stage?: string; quality?: string; from?: string; to?: string; page?: number; limit?: number }
export interface Principal { name: string; role: "admin" | "viewer" | "reviewer"; projects: string[] }
export const LOCAL_ADMIN: Principal = { name: "Local workspace", role: "admin", projects: ["*"] };
const scopeId = (s: Snapshot) => hash(s.project.id + "|" + s.intent.id);
export function canRead(principal: Principal, project: string) { return principal.projects.includes("*") || principal.projects.includes(project); }
function dominates(a: Snapshot, b: Snapshot) {
  // Line locations are diagnostic hints; a parser's improved line locator must
  // not turn identical immutable source records into divergent histories.
  const meaning = (e: Snapshot["events"][number]) => canonical({ ...e, ref: { shard: e.ref.shard, blockHash: e.ref.blockHash } });
  const ae = new Map(a.events.map(e => [e.id, meaning(e)]));
  const ap = new Set(a.plans.map(p => canonical(p)));
  return b.events.every(e => ae.get(e.id) === meaning(e)) && b.plans.every(p => ap.has(canonical(p)));
}
function page(p?: number, max = 100_000) { return Math.max(1, Math.min(max, Math.trunc(p ?? 1) || 1)); }
export class Store {
  db: Database;
  private seen = new Map<string, string>();
  constructor(public data: string, path = join(data, "dashboard.sqlite")) {
    mkdirSync(data, { recursive: true, mode: 0o700 });
    this.db = new Database(path, { create: true, strict: true });
    this.db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT OR IGNORE INTO metadata VALUES ('publication','0'), ('published_at','');
      CREATE TABLE IF NOT EXISTS packages (
        digest TEXT PRIMARY KEY, scope TEXT NOT NULL, project_id TEXT NOT NULL, intent_id TEXT NOT NULL,
        source_id TEXT NOT NULL, captured_at TEXT NOT NULL, received_at TEXT NOT NULL, evidence_digest TEXT NOT NULL, payload TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS packages_scope ON packages(scope);
      CREATE TABLE IF NOT EXISTS selections (scope TEXT PRIMARY KEY, digest TEXT NOT NULL, conflict INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, scope TEXT NOT NULL, project_id TEXT NOT NULL, project_name TEXT NOT NULL,
        intent_id TEXT NOT NULL, title TEXT NOT NULL, work_item TEXT, source_version TEXT NOT NULL, status TEXT NOT NULL,
        current_stage TEXT, started_at TEXT, completed_at TEXT, last_event_at TEXT, captured_at TEXT NOT NULL,
        received_at TEXT NOT NULL, publication INTEGER NOT NULL, elapsed_ms INTEGER, open_age_ms INTEGER, gate_wait_ms INTEGER,
        closed_gate_wait_ms INTEGER NOT NULL, park_ms INTEGER, pending_gates INTEGER NOT NULL, eligible INTEGER NOT NULL,
        quality_count INTEGER NOT NULL, conflict INTEGER NOT NULL, event_count INTEGER NOT NULL,
        stage_count INTEGER NOT NULL, unit_count INTEGER NOT NULL, sensor_count INTEGER NOT NULL, detail_json TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runs_project_state ON runs(project_id,status,started_at);
      CREATE TABLE IF NOT EXISTS events (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, id TEXT NOT NULL, project_id TEXT NOT NULL,
        type TEXT NOT NULL, at TEXT, stage TEXT, unit TEXT, session TEXT, fields_json TEXT NOT NULL,
        shard TEXT NOT NULL, line INTEGER NOT NULL, block_hash TEXT NOT NULL, PRIMARY KEY(run_id,id));
      CREATE INDEX IF NOT EXISTS events_run_type ON events(run_id,type,at);
      CREATE TABLE IF NOT EXISTS intervals (
        run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, id TEXT NOT NULL, project_id TEXT NOT NULL,
        family TEXT NOT NULL, name TEXT NOT NULL, stage TEXT, unit TEXT, start TEXT, end TEXT,
        duration_ms INTEGER, status TEXT NOT NULL, evidence_json TEXT NOT NULL, PRIMARY KEY(run_id,family,id));
      CREATE INDEX IF NOT EXISTS intervals_run_family ON intervals(run_id,family);
      CREATE TABLE IF NOT EXISTS deliveries (
        id TEXT PRIMARY KEY, label TEXT NOT NULL, project_id TEXT, digest TEXT, state TEXT NOT NULL,
        message TEXT NOT NULL, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL, attempts INTEGER NOT NULL);
    `);
  }
  publication() {
    return { id: Number((this.db.query("SELECT value FROM metadata WHERE key='publication'").get() as any).value),
      at: (this.db.query("SELECT value FROM metadata WHERE key='published_at'").get() as any).value || null };
  }
  recordDelivery(id: string, label: string, digest: string | null, state: string, message: string, projectId: string | null = null) {
    const at = now();
    this.db.query(`INSERT INTO deliveries VALUES (?,?,?,?,?,?,?,?,1)
      ON CONFLICT(id) DO UPDATE SET digest=excluded.digest,project_id=excluded.project_id,
      state=excluded.state,message=excluded.message,last_seen=excluded.last_seen,attempts=deliveries.attempts+1`)
      .run(id, label, projectId, digest, state, message, at, at);
  }
  ingest(input: unknown, digest?: string) {
    const snapshot = validateSnapshot(input), payload = canonical(snapshot);
    digest ??= hash(payload + "\n");
    const existing = this.db.query("SELECT digest FROM packages WHERE digest=?").get(digest);
    if (existing) return { state: "duplicate", digest, publication: this.publication() };
    const scope = scopeId(snapshot), received = now();
    let state = "accepted";
    this.db.transaction(() => {
      this.db.query("INSERT INTO packages VALUES (?,?,?,?,?,?,?,?,?)")
        .run(digest!, scope, snapshot.project.id, snapshot.intent.id, snapshot.source.id, snapshot.capturedAt, received, evidenceDigest(snapshot), payload);
      const candidates = this.db.query("SELECT digest,payload,captured_at,received_at FROM packages WHERE scope=? ORDER BY captured_at DESC").all(scope) as any[];
      const decoded = candidates.map(c => ({ ...c, snapshot: JSON.parse(c.payload) as Snapshot }));
      // A publication must dominate every retained history, not just whichever
      // clone happened to arrive immediately before it.
      const winner = decoded.find(a => decoded.every(b => dominates(a.snapshot, b.snapshot)));
      const prior = this.db.query("SELECT digest,conflict FROM selections WHERE scope=?").get(scope) as any;
      const chosen = winner ?? decoded.find(c => c.digest === prior?.digest) ?? decoded[0];
      const conflict = winner ? 0 : 1;
      state = conflict ? "conflict" : chosen.digest !== digest ? "older_subset" : "accepted";
      this.db.query("INSERT INTO selections VALUES (?,?,?) ON CONFLICT(scope) DO UPDATE SET digest=excluded.digest,conflict=excluded.conflict")
        .run(scope, chosen.digest, conflict);
      if (prior?.digest === chosen.digest && prior.conflict === conflict) return;
      this.publishScope(scope, chosen.snapshot, chosen.received_at, conflict);
    })();
    return { state, digest, publication: this.publication() };
  }
  private publishScope(scope: string, snapshot: Snapshot, received: string, conflict: number) {
    const version = this.publication().id + 1;
    const runs = derive(snapshot);
    this.db.query("DELETE FROM runs WHERE scope=?").run(scope);
    const insert = this.db.query(`INSERT INTO runs VALUES (${Array(30).fill("?").join(",")})`);
    const event = this.db.query(`INSERT INTO events VALUES (${Array(12).fill("?").join(",")})`);
    const interval = this.db.query(`INSERT INTO intervals VALUES (${Array(12).fill("?").join(",")})`);
    for (const run of runs) {
      if (conflict) {
        run.eligible = false;
        run.findings.push({ code: "conflicting_history", severity: "error", message: "Divergent captures exist. The last accepted history is shown; synchronize sources and export the combined evidence.", eventIds: [] });
      }
      insert.run(run.id, scope, run.projectId, run.projectName, run.intentId, run.title, run.workItem, run.sourceVersion,
        run.status, run.currentStage, run.startedAt, run.completedAt, run.lastEventAt, run.capturedAt, received, version,
        run.elapsedMs, run.openAgeMs, run.gateWaitMs, run.closedGateWaitMs, run.parkMs, run.pendingGates, Number(run.eligible),
        run.findings.length, conflict, run.events.length, run.stages.length, run.units.length, run.sensors.length, JSON.stringify(run));
      for (const e of run.events) event.run(run.id, e.id, run.projectId, e.type, e.at, e.stage, e.unit, e.session, JSON.stringify(e.fields), e.ref.shard, e.ref.line, e.ref.blockHash);
      for (const family of ["stages", "gates", "parks", "sensors", "reviews", "sessions"] as const) {
        for (const i of run[family]) interval.run(run.id, i.id, run.projectId, family, i.name, i.stage, i.unit, i.start, i.end, i.durationMs, i.status, JSON.stringify(i.evidence));
      }
    }
    this.db.query("UPDATE metadata SET value=? WHERE key='publication'").run(String(version));
    this.db.query("UPDATE metadata SET value=? WHERE key='published_at'").run(now());
  }
  collect(inbox: string, force = false) {
    if (!existsSync(inbox)) fail("missing_inbox", "Collection directory is missing.");
    const results: any[] = [];
    const walk = (path: string, depth: number) => {
      if (depth > 6) return;
      for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
        const file = join(path, entry.name);
        if (entry.isDirectory()) { walk(file, depth + 1); continue; }
        if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
        const id = hash(resolve(file)), label = "Report " + id.slice(0, 10);
        if (!existsSync(file + ".sha256")) {
          this.recordDelivery(id, label, null, "pending", "Waiting for the checksum sidecar. Transfer both files.");
          results.push({ state: "pending", label }); continue;
        }
        const a = lstatSync(file), b = lstatSync(file + ".sha256");
        const signature = [a.ino, a.size, a.mtimeMs, a.ctimeMs, b.ino, b.size, b.mtimeMs, b.ctimeMs].join(":");
        if (!force && this.seen.get(id) === signature) continue;
        let digest: string | null = null;
        try {
          const bytes = stableRead(file, MAX_PACKAGE_BYTES), sidecar = stableRead(file + ".sha256", 256).toString("utf8").trim();
          digest = hash(bytes);
          if (!/^[a-f0-9]{64}$/.test(sidecar) || sidecar !== digest) fail("checksum_mismatch", "Checksum mismatch. Re-transfer the JSON and matching checksum.");
          const snapshot = validateSnapshot(JSON.parse(bytes.toString("utf8")));
          const result = this.ingest(snapshot, digest);
          this.recordDelivery(id, label, digest, result.state,
            result.state === "conflict" ? "Divergent history. Synchronize sources and export the union." :
            result.state === "older_subset" ? "Older evidence retained; stronger publication preserved." :
            result.state === "duplicate" ? "Already collected; no duplicate facts added." : "Validated and published.", snapshot.project.id);
          results.push({ ...result, label });
          this.seen.set(id, signature);
        } catch (e) {
          const message = e instanceof AppError ? e.message : "Unreadable or malformed package. Validate and re-export the source.";
          this.recordDelivery(id, label, digest, "rejected", message);
          results.push({ state: "rejected", label, message });
        }
      }
    };
    walk(inbox, 0);
    return results;
  }
  private where(filters: Filters, principal: Principal, alias = "r") {
    const clauses: string[] = [], args: any[] = [];
    if (!principal.projects.includes("*")) {
      clauses.push(principal.projects.length ? `${alias}.project_id IN (${principal.projects.map(() => "?").join(",")})` : "0");
      args.push(...principal.projects);
    }
    if (filters.project) { clauses.push(`${alias}.project_id=?`); args.push(filters.project); }
    if (filters.q) { clauses.push(`(${alias}.title LIKE ? ESCAPE '\\' OR ${alias}.intent_id LIKE ? ESCAPE '\\' OR ${alias}.work_item LIKE ? ESCAPE '\\')`); const q = "%" + filters.q.replace(/[\\%_]/g, "\\$&") + "%"; args.push(q, q, q); }
    if (filters.status) { clauses.push(`${alias}.status=?`); args.push(filters.status); }
    if (filters.stage) { clauses.push(`EXISTS(SELECT 1 FROM intervals i WHERE i.run_id=${alias}.id AND i.stage=?)`); args.push(filters.stage); }
    if (filters.quality === "clean") clauses.push(`${alias}.eligible=1`);
    if (filters.quality === "attention") clauses.push(`(${alias}.quality_count>0 OR ${alias}.pending_gates>0)`);
    if (filters.quality === "conflict") clauses.push(`${alias}.conflict=1`);
    if (filters.from) { clauses.push(`${alias}.started_at>=?`); args.push(filters.from); }
    if (filters.to) { clauses.push(`${alias}.started_at<=?`); args.push(filters.to); }
    return { sql: clauses.length ? " WHERE " + clauses.join(" AND ") : "", args };
  }
  list(filters: Filters, principal: Principal) {
    const w = this.where(filters, principal), limit = page(filters.limit ?? 20, 100), offset = (page(filters.page) - 1) * limit;
    const summary = this.db.query(`SELECT COUNT(*) total,
      COALESCE(SUM(status='completed'),0) completed,COALESCE(SUM(status IN ('in_progress','revising','awaiting_approval')),0) active,
      COALESCE(SUM(pending_gates),0) pending,COALESCE(SUM(conflict),0) conflicts,
      COALESCE(SUM(eligible),0) eligible,COALESCE(SUM(event_count),0) events,
      AVG(CASE WHEN eligible=1 THEN elapsed_ms END) average_ms FROM runs r${w.sql}`).get(...w.args);
    const rows = this.db.query(`SELECT id,project_id,project_name,intent_id,title,work_item,source_version,status,current_stage,
      started_at,completed_at,last_event_at,captured_at,received_at,publication,elapsed_ms,open_age_ms,gate_wait_ms,closed_gate_wait_ms,park_ms,
      pending_gates,eligible,quality_count,conflict,event_count,stage_count,unit_count,sensor_count FROM runs r${w.sql}
      ORDER BY COALESCE(last_event_at,started_at,'') DESC,id LIMIT ? OFFSET ?`).all(...w.args, limit, offset);
    return { runs: rows, summary, page: page(filters.page), limit, publication: this.publication() };
  }
  allSummaries(filters: Filters, principal: Principal) {
    const w = this.where(filters, principal);
    return this.db.query(`SELECT id,project_id,intent_id,title,status,started_at,completed_at,elapsed_ms,gate_wait_ms,closed_gate_wait_ms,
      park_ms,eligible,conflict,quality_count,captured_at,received_at,publication FROM runs r${w.sql} ORDER BY started_at DESC`).all(...w.args) as any[];
  }
  facets(principal: Principal) {
    const w = this.where({}, principal);
    return {
      projects: this.db.query(`SELECT DISTINCT project_id id,project_name name FROM runs r${w.sql} ORDER BY name`).all(...w.args),
      stages: this.db.query(`SELECT DISTINCT i.stage FROM intervals i JOIN runs r ON r.id=i.run_id${w.sql}${w.sql ? " AND" : " WHERE"} i.stage IS NOT NULL ORDER BY i.stage`).all(...w.args),
      statuses: this.db.query(`SELECT DISTINCT status FROM runs r${w.sql} ORDER BY status`).all(...w.args)
    };
  }
  detail(id: string, principal: Principal) {
    const r = this.db.query("SELECT detail_json,received_at,publication,conflict,project_id FROM runs WHERE id=?").get(id) as any;
    if (!r || !canRead(principal, r.project_id)) fail("not_found", "Workflow is unavailable or you do not have access.", 404);
    return { ...(JSON.parse(r.detail_json) as Run), receivedAt: r.received_at, publication: r.publication, conflict: Boolean(r.conflict) };
  }
  audit(id: string, principal: Principal, filters: { q?: string; type?: string; stage?: string; unit?: string; source?: string; from?: string; to?: string; quality?: string; page?: number; limit?: number }) {
    const row = this.db.query("SELECT project_id FROM runs WHERE id=?").get(id) as any;
    if (!row || !canRead(principal, row.project_id)) fail("not_found", "Workflow is unavailable or you do not have access.", 404);
    const args: any[] = [id], clauses = ["run_id=?"];
    if (filters.type) { clauses.push("type=?"); args.push(filters.type); }
    if (filters.stage) { clauses.push("stage=?"); args.push(filters.stage); }
    if (filters.unit) { clauses.push("unit=?"); args.push(filters.unit); }
    if (filters.source) { clauses.push("shard=?"); args.push(filters.source); }
    if (filters.from) { clauses.push("at>=?"); args.push(filters.from); }
    if (filters.to) { clauses.push("at<=?"); args.push(filters.to); }
    if (filters.quality === "flagged") {
      const run = this.detail(id, principal);
      const ids = [...new Set(run.findings.flatMap(f => f.eventIds))];
      clauses.push("id IN (SELECT value FROM json_each(?))"); args.push(JSON.stringify(ids));
    }
    if (filters.q) { clauses.push("(type LIKE ? OR fields_json LIKE ? OR id=?)"); args.push("%" + filters.q + "%", "%" + filters.q + "%", filters.q); }
    const where = clauses.join(" AND "), limit = page(filters.limit ?? 50, 200);
    return {
      total: (this.db.query("SELECT COUNT(*) n FROM events WHERE " + where).get(...args) as any).n,
      events: this.db.query("SELECT * FROM events WHERE " + where + " ORDER BY at,line,id LIMIT ? OFFSET ?")
        .all(...args, limit, (page(filters.page) - 1) * limit).map((e: any) => ({ ...e, fields: JSON.parse(e.fields_json), fields_json: undefined })),
      types: this.db.query("SELECT DISTINCT type FROM events WHERE run_id=? ORDER BY type").all(id),
      stages: this.db.query("SELECT DISTINCT stage FROM events WHERE run_id=? AND stage IS NOT NULL ORDER BY stage").all(id),
      units: this.db.query("SELECT DISTINCT unit FROM events WHERE run_id=? AND unit IS NOT NULL ORDER BY unit").all(id),
      sources: this.db.query("SELECT DISTINCT shard FROM events WHERE run_id=? ORDER BY shard").all(id),
      page: page(filters.page), limit
    };
  }
  report(filters: Filters, principal: Principal) {
    const rows = this.allSummaries(filters, principal), eligible = rows.filter(r => r.eligible && r.elapsed_ms !== null);
    const sorted = eligible.map(r => r.elapsed_ms).sort((a, b) => a - b);
    const percentile = (p: number) => sorted.length ? sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)] : null;
    const w = this.where(filters, principal);
    const stages = this.db.query(`SELECT i.name,COUNT(*) attempts,AVG(i.duration_ms) average_ms,
      MIN(i.duration_ms) min_ms,MAX(i.duration_ms) max_ms FROM intervals i JOIN runs r ON r.id=i.run_id
      ${w.sql}${w.sql ? " AND" : " WHERE"} r.eligible=1 AND i.family='stages' AND i.status='completed' AND i.duration_ms IS NOT NULL
      GROUP BY i.name ORDER BY average_ms DESC`).all(...w.args);
    return { total: rows.length, eligible: eligible.length, excluded: rows.length - eligible.length,
      medianMs: percentile(.5), p90Ms: percentile(.9), minMs: sorted.at(0) ?? null, maxMs: sorted.at(-1) ?? null,
      versions: (this.db.query(`SELECT DISTINCT source_version FROM runs r${w.sql}`).all(...w.args) as any[]).map(r => r.source_version),
      stages, rows, publication: this.publication() };
  }
  health(principal: Principal) {
    if (principal.role !== "admin") fail("forbidden", "Source administration requires administrator access.", 403);
    const w = principal.projects.includes("*") ? "" : ` WHERE project_id IN (${principal.projects.map(() => "?").join(",") || "NULL"})`;
    const args = principal.projects.includes("*") ? [] : principal.projects;
    return { publication: this.publication(),
      deliveries: this.db.query("SELECT * FROM deliveries" + w + " ORDER BY last_seen DESC LIMIT 200").all(...args),
      totals: this.db.query("SELECT state,COUNT(*) count FROM deliveries" + w + " GROUP BY state").all(...args),
      packages: (this.db.query("SELECT COUNT(*) n FROM packages" + w).get(...args) as any).n };
  }
  rebuild() {
    this.db.transaction(() => {
      const selected = this.db.query("SELECT s.scope,s.conflict,p.payload,p.received_at FROM selections s JOIN packages p ON p.digest=s.digest").all() as any[];
      this.db.exec("DELETE FROM runs");
      for (const s of selected) this.publishScope(s.scope, validateSnapshot(JSON.parse(s.payload)), s.received_at, s.conflict);
    })();
    return this.publication();
  }
  close() { this.db.close(); }
}
