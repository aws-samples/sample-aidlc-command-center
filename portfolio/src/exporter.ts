// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { parseAudit } from "./audit.ts";
import { evidenceDigest, sealSnapshot, snapshotBytes, validateSnapshot } from "./contract.ts";
import { ADAPTER, CONTRACT, FAMILIES, MAX_EVENTS, type Config, type Plan, type RegisteredSource, type Snapshot } from "./model.ts";
import { AppError, assertRegularChain, atomicWrite, fail, hash, iso, label, now, readJSON, safeText, stableRead, uid } from "./util.ts";

export const configPath = (data: string) => join(data, "config.json");
export function loadConfig(data: string): Config {
  const path = configPath(data);
  if (!existsSync(path)) return { schema: 1, sources: [], inboxes: [], sourceStatus: {} };
  const c = readJSON<Config>(path);
  if (c.schema !== 1 || !Array.isArray(c.sources) || !Array.isArray(c.inboxes)) fail("invalid_config", "Unsupported reporting configuration.");
  return c;
}
export const saveConfig = (data: string, config: Config) => atomicWrite(configPath(data), JSON.stringify(config, null, 2) + "\n");
export function registerSource(data: string, input: {
  input: string; projectId: string; projectName?: string; intentId: string; title?: string; label?: string;
  output?: string; version?: string; workItem?: string; milestone?: boolean; intervalSeconds?: number | null; plan?: string;
}): RegisteredSource {
  const sourceInput = resolve(input.input);
  assertRegularChain(sourceInput);
  const config = loadConfig(data);
  const existing = config.sources.find(s => s.input === sourceInput && s.project.id === input.projectId && s.intent.id === input.intentId);
  if (existing) return existing;
  if (!input.projectId?.trim() || !input.intentId?.trim()) fail("identity_required", "Project and intent IDs are required.");
  if (input.intervalSeconds != null && (!Number.isSafeInteger(input.intervalSeconds) || input.intervalSeconds < 5)) fail("invalid_interval", "Periodic capture interval must be at least five seconds.");
  const source: RegisteredSource = {
    id: uid("source-"), label: safeText(input.label ?? input.title ?? input.intentId),
    project: { id: label(input.projectId), name: label(input.projectName ?? input.projectId) },
    intent: { id: label(input.intentId), title: label(input.title ?? input.intentId), ...(input.workItem ? { workItem: label(input.workItem) } : {}) },
    input: sourceInput, output: resolve(input.output ?? join(data, "outbox")),
    version: input.version || "not recorded", milestone: input.milestone ?? true,
    intervalSeconds: input.intervalSeconds ?? null, ...(input.plan ? { plan: resolve(input.plan) } : {})
  };
  config.sources.push(source);
  if (!config.inboxes.includes(source.output)) config.inboxes.push(source.output);
  saveConfig(data, config);
  return source;
}
export function sourceFiles(input: string): string[] {
  assertRegularChain(input);
  if (lstatSync(input).isFile()) return [input];
  const auditDir = existsSync(join(input, "audit")) ? join(input, "audit") : input;
  assertRegularChain(auditDir);
  const files = readdirSync(auditDir, { withFileTypes: true })
    .filter(d => d.isFile() && (d.name.endsWith(".md") || d.name.endsWith(".markdown")) &&
      (auditDir !== input || basename(input) === "audit" || /audit/i.test(d.name)))
    .map(d => join(auditDir, d.name)).sort();
  if (!files.length) fail("no_audit", "No audit Markdown files found. Select an audit file or an intent containing audit/.");
  if (files.length > 1000) fail("too_many_shards", "An intent may contain at most 1,000 audit shards.");
  return files;
}
export function discover(root: string): Array<{ input: string; intentId: string; title: string }> {
  root = resolve(root); assertRegularChain(root);
  const records: string[] = [];
  const spaces = join(root, "aidlc", "spaces");
  if (existsSync(spaces)) for (const s of readdirSync(spaces, { withFileTypes: true }).filter(d => d.isDirectory())) {
    const intents = join(spaces, s.name, "intents");
    if (!existsSync(intents)) continue;
    for (const d of readdirSync(intents, { withFileTypes: true }).filter(d => d.isDirectory())) {
      const record = join(intents, d.name);
      if (existsSync(join(record, "aidlc-state.md")) && existsSync(join(record, "audit"))) records.push(record);
    }
  }
  for (const p of [root, join(root, "aidlc-docs")]) if (existsSync(join(p, "audit")) || existsSync(join(p, "audit.md"))) records.push(p);
  return [...new Set(records)].map(input => ({ input, intentId: relative(root, input) || basename(root), title: basename(input) }));
}
function readPlan(path: string): Plan {
  const bytes = stableRead(path);
  const input = JSON.parse(bytes.toString("utf8"));
  if (input.schema !== "aidlc-plan/v1" || !Array.isArray(input.units)) fail("unsupported_plan", "Use the documented aidlc-plan/v1 plan mapping.");
  return {
    id: label(input.id ?? "delivery-plan"), revision: hash(bytes),
    recordedAt: iso(input.recordedAt), source: "plan:" + hash(basename(path)).slice(0, 16),
    units: input.units.map((u: any) => ({
      id: label(String(u.id)), name: label(String(u.name ?? u.id)),
      bolt: u.bolt == null ? null : label(String(u.bolt)),
      dependencies: Array.isArray(u.dependencies) ? u.dependencies.map((x: unknown) => label(String(x))) : []
    }))
  };
}
export function capture(source: RegisteredSource, capturedAt?: string): Snapshot {
  const files = sourceFiles(source.input);
  const snapshot: Snapshot = {
    schema: CONTRACT, project: source.project, intent: source.intent,
    source: { id: source.id, adapter: ADAPTER, version: label(source.version), label: label(source.label) },
    capturedAt: capturedAt ?? now(), files: [], events: [], plans: [],
    coverage: Object.fromEntries(FAMILIES.map(k => [k, "not_recorded"])) as Snapshot["coverage"],
    findings: [], measurements: []
  };
  // Hash relative shard identity; hostnames and absolute source paths are not
  // exported. Moving the whole checkout preserves these identities.
  const root = lstatSync(source.input).isFile() ? dirname(source.input) : existsSync(join(source.input, "audit")) ? join(source.input, "audit") : source.input;
  const before = new Map(files.map(file => { const s = lstatSync(file); return [file, [s.ino, s.size, s.mtimeMs, s.ctimeMs].join(":")]; }));
  let inputBytes = 0;
  for (const file of files) {
    const bytes = stableRead(file), shard = hash(relative(root, file));
    inputBytes += bytes.length;
    if (inputBytes > 64 * 1024 * 1024) fail("input_too_large", "Combined audit input exceeds the 64 MiB capture limit.");
    const parsed = parseAudit(new TextDecoder("utf-8", { fatal: true }).decode(bytes), shard, source.intent.id);
    snapshot.files.push({ id: shard, sha256: hash(bytes), bytes: bytes.length, complete: parsed.complete });
    snapshot.events.push(...parsed.events); snapshot.findings.push(...parsed.findings);
  }
  for (const file of files) {
    const s = lstatSync(file);
    if ([s.ino, s.size, s.mtimeMs, s.ctimeMs].join(":") !== before.get(file)) fail("input_changed", "An audit shard changed during capture. Retry after the current write.");
  }
  if (snapshot.events.length > MAX_EVENTS) fail("too_many_events", `An intent export supports at most ${MAX_EVENTS} events.`);
  if (!snapshot.events.length) fail("no_events", "No complete audit records found. Wait for a complete record, then retry.");
  if (source.plan) snapshot.plans.push(readPlan(source.plan));
  snapshot.coverage.events = snapshot.files.every(f => f.complete) ? "available" : "partial";
  const map: Record<string, RegExp> = {
    stages: /^STAGE_/, units: /^(UNIT_|BOLT_|SWARM_UNIT_)/, sensors: /^SENSOR_(FIRED|PASSED|FAILED|BUDGET_OVERRIDE)$/,
    gates: /^(STAGE_AWAITING_APPROVAL|GATE_)/, reviews: /^REVIEW_(REQUESTED|COMPLETED)$/,
    sessions: /^SESSION_/, artifacts: /^(ARTIFACT_|DOCUMENT_)/, learnings: /^(RULE_LEARNED|SENSOR_PROPOSED|MEMORY_EMPTY|PRACTICES_)/
  };
  for (const [f, test] of Object.entries(map)) if (snapshot.events.some(e => test.test(e.type))) snapshot.coverage[f as keyof Snapshot["coverage"]] = "available";
  snapshot.coverage.plans = source.plan ? "available" : "not_recorded";
  snapshot.capturedAt = capturedAt ?? now();
  return sealSnapshot(snapshot);
}
export function writePackage(snapshot: Snapshot, output: string): { path: string; sha256: string } {
  const bytes = snapshotBytes(snapshot), sha256 = hash(bytes);
  const name = `${hash(snapshot.project.id + "|" + snapshot.intent.id).slice(0, 16)}-${snapshot.capturedAt.replace(/[:.]/g, "-")}-${sha256.slice(0, 10)}.json`;
  const path = join(output, name);
  atomicWrite(path, bytes);
  // Sidecar committed last: until both arrive the collector treats input as pending.
  atomicWrite(path + ".sha256", sha256 + "\n");
  return { path, sha256 };
}
export function exportSource(data: string, source: RegisteredSource, reason: "manual" | "milestone" | "periodic" = "manual") {
  const config = loadConfig(data);
  const status = config.sourceStatus[source.id] ?? {};
  status.lastAttempt = now();
  try {
    const snapshot = capture(source);
    if (source.plan && snapshot.plans.length) {
      const historyPath = join(data, "plan-history", hash(source.project.id + "|" + source.intent.id) + ".json");
      const history: Plan[] = existsSync(historyPath) ? readJSON<Plan[]>(historyPath) : [];
      for (const p of snapshot.plans) if (!history.some(h => h.revision === p.revision)) history.push(p);
      snapshot.plans = history;
      sealSnapshot(snapshot);
      atomicWrite(historyPath, JSON.stringify(history));
    }
    const digest = evidenceDigest(snapshot);
    const prior = status.lastDigest;
    if (reason === "milestone" && prior === digest) { config.sourceStatus[source.id] = status; saveConfig(data, config); return { status: "unchanged" }; }
    const result = writePackage(snapshot, source.output);
    status.lastCapture = snapshot.capturedAt; status.lastDigest = digest; delete status.lastError;
    config.sourceStatus[source.id] = status; saveConfig(data, config);
    return { status: "exported", ...result, events: snapshot.events.length };
  } catch (error) {
    status.lastError = error instanceof AppError ? error.message : "Capture failed. Check the source path, file permissions, and plan format.";
    config.sourceStatus[source.id] = status; saveConfig(data, config);
    throw error;
  }
}
export const MILESTONES = /^(?:WORKFLOW_|STAGE_|GATE_|UNIT_|SESSION_ENDED$)/;
export function watchTick(data: string, lastMilestones: Map<string, string>) {
  const results: Array<{ source: string; status: string }> = [];
  for (const s of loadConfig(data).sources) {
    if (!s.milestone && !s.intervalSeconds) continue;
    try {
      const snap = capture(s);
      const milestoneHash = hash(snap.events.filter(e => MILESTONES.test(e.type)).map(e => e.id).join("\n") +
        JSON.stringify(snap.files.map(f => f.complete)) + JSON.stringify(snap.plans.map(p => p.revision)));
      const previous = lastMilestones.get(s.id);
      const st = loadConfig(data).sourceStatus[s.id];
      const due = s.intervalSeconds !== null && (!st?.lastCapture || Date.now() - Date.parse(st.lastCapture) >= s.intervalSeconds * 1000);
      if (s.milestone && previous !== milestoneHash || due) {
        results.push({ source: s.id, ...exportSource(data, s, due ? "periodic" : "milestone") });
      }
      lastMilestones.set(s.id, milestoneHash);
    } catch {
      // Record a safe error; a failed watcher never mutates workflow state.
      try { exportSource(data, s, "milestone"); } catch {}
      results.push({ source: s.id, status: "capture_failed" });
    }
  }
  return results;
}
