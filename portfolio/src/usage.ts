// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import type { AuditEvent, Run } from "./model.ts";
import { fail } from "./util.ts";

export const TOKEN_FIELDS = {
  input: "Tokens In", output: "Tokens Out", cacheRead: "Cache Read", cacheWrite: "Cache Write"
} as const;
export type TokenMetric = keyof typeof TOKEN_FIELDS;
export type TokenCounts = Record<TokenMetric, number | null>;
export interface UsageRow {
  key: string; counts: TokenCounts; at: string | null; evidence: string[]; approximate: boolean;
}
interface UsagePoint extends UsageRow {
  event: AuditEvent; phase: string; models: Breakdown; agents: Breakdown;
}
interface Breakdown { rows: UsageRow[]; partial: boolean }
export interface TokenWindowInput { tokenPeriod?: string; tokenFrom?: string; tokenTo?: string }
export interface TokenWindow {
  period: "all" | "7d" | "30d" | "90d" | "custom";
  from: string | null; to: string | null; startDate: string | null; endDate: string | null;
  label: string; timezone: "UTC";
}
export interface WindowUsage {
  recorded: boolean; basis: "recorded_change"; counts: TokenCounts; phases: UsageRow[];
  at: string | null; baselineAt: string | null; evidence: string[]; updates: number;
  comparisonUnavailable: TokenMetric[];
}
const metrics = Object.keys(TOKEN_FIELDS) as TokenMetric[];
const empty = (): TokenCounts => ({ input: null, output: null, cacheRead: null, cacheWrite: null });
const recorded = (counts: TokenCounts) => metrics.some(key => counts[key] !== null);
const DAY = 86_400_000;

export function tokenWindow(input: TokenWindowInput = {}, clock = Date.now()): TokenWindow {
  const period = input.tokenPeriod || "all";
  if (!["all", "7d", "30d", "90d", "custom"].includes(period)) fail("invalid_token_period", "Choose a supported token time range.");
  if (period === "all") return { period, from: null, to: null, startDate: null, endDate: null, label: "All time", timezone: "UTC" };
  const parseDate = (value: string | undefined) => {
    const ms = value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value + "T00:00:00.000Z") : NaN;
    if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== value)
      fail("invalid_token_date", "Choose valid start and end dates for token usage.");
    return ms;
  };
  const today = Math.floor(clock / DAY) * DAY;
  const start = period === "custom" ? parseDate(input.tokenFrom) : today - (parseInt(period) - 1) * DAY;
  const end = period === "custom" ? parseDate(input.tokenTo) : today;
  if (start > end) fail("invalid_token_date", "The token start date must be on or before the end date.");
  const labelDate = (ms: number) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(ms);
  return { period: period as TokenWindow["period"], from: new Date(start).toISOString(), to: new Date(end + DAY).toISOString(),
    startDate: new Date(start).toISOString().slice(0, 10), endDate: new Date(end).toISOString().slice(0, 10),
    label: `${labelDate(start)} – ${labelDate(end)}`, timezone: "UTC" };
}

export function tokenCount(raw?: string): number | null {
  if (typeof raw !== "string" || !/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function compactCount(raw: string): number | null {
  const match = /^(\d+(?:\.\d+)?)([kM])?$/.exec(raw.trim());
  if (!match) return null;
  const value = Math.round(Number(match[1]) * (match[2] === "M" ? 1_000_000 : match[2] === "k" ? 1000 : 1));
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}
function sum(rows: TokenCounts[]): TokenCounts {
  return Object.fromEntries(metrics.map(key => {
    // A missing counter is not zero, including cache counters in older audits.
    if (!rows.length || rows.some(row => row[key] === null)) return [key, null];
    const value = rows.reduce((total, row) => total + row[key]!, 0);
    return [key, Number.isSafeInteger(value) ? value : null];
  })) as TokenCounts;
}
function breakdown(raw: string | undefined, event: AuditEvent): Breakdown {
  if (!raw?.trim()) return { rows: [], partial: true };
  const rows: UsageRow[] = [], seen = new Set<string>();
  let partial = false;
  for (const segment of raw.split(";")) {
    if (!segment.trim()) continue;
    const separator = segment.indexOf("=");
    const key = segment.slice(0, separator).trim(), parts = segment.slice(separator + 1).trim().split("/");
    if (separator < 1 || !key || seen.has(key) || ![3, 4].includes(parts.length)) { partial = true; continue; }
    seen.add(key);
    const counts = parts.map(compactCount);
    if (counts.some(value => value === null)) { partial = true; continue; }
    // The native quad is input/output/cache-read/cache-write. A legacy triple
    // does not establish that cache writes were zero.
    rows.push({ key, counts: { input: counts[0], output: counts[1], cacheRead: counts[2], cacheWrite: counts[3] ?? null },
      at: event.at, evidence: [event.id], approximate: parts.some(part => /[.kM]/.test(part)) });
    if (parts.length !== 4) partial = true;
  }
  return { rows, partial: partial || !rows.length };
}
function group(rows: UsageRow[]): UsageRow[] {
  const groups = new Map<string, UsageRow[]>();
  for (const row of rows) groups.set(row.key, [...(groups.get(row.key) ?? []), row]);
  return [...groups].map(([key, members]) => ({
    key, counts: sum(members.map(row => row.counts)),
    at: members.map(row => row.at).filter((at): at is string => !!at).sort().at(-1) ?? null,
    evidence: [...new Set(members.flatMap(row => row.evidence))],
    approximate: members.some(row => row.approximate)
  }));
}

/** Native usage rollups are cumulative for the intent, not per unit or session.
 * A repeated stage replaces its prior rollup; a workflow total includes stages.
 * Read the selected run's receipts without treating older runs as extra usage.
 */
function usagePoints(run: Run, phaseForStage: (stage: string | null, phase?: string) => string | null) {
  const points: UsagePoint[] = [];
  for (const event of run.events) {
    if (!event.at || event.fields.Workflow?.startsWith("single-stage:") ||
        !["STAGE_COMPLETED", "WORKFLOW_COMPLETED"].includes(event.type) ||
        !Object.values(TOKEN_FIELDS).some(field => field in event.fields)) continue;
    if (event.type === "STAGE_COMPLETED" && !event.stage) continue;
    const point: UsagePoint = {
      key: event.stage ?? "workflow", event, at: event.at, evidence: [event.id], approximate: false,
      phase: phaseForStage(event.stage, event.fields.Phase) ?? "unattributed",
      counts: Object.fromEntries(metrics.map(key => [key, tokenCount(event.fields[TOKEN_FIELDS[key]])])) as TokenCounts,
      models: breakdown(event.fields["Tokens By Model"], event),
      agents: breakdown(event.fields["Tokens By Agent"], event)
    };
    points.push(point);
  }
  return points;
}
function summarizeUsage(receipts: UsagePoint[]) {
  const stages = new Map<string, UsagePoint>();
  let workflow: UsagePoint | null = null, last: UsagePoint | null = null;
  for (const point of receipts) {
    if (point.event.type === "WORKFLOW_COMPLETED") workflow = point;
    else stages.set(point.key, point);
    last = point;
  }
  const latestStages = [...stages.values()];
  // A later stage receipt supersedes an older workflow receipt. In that case
  // report the stage subtotal, not a made-up final total or a sum of both.
  const full = workflow && last === workflow ? workflow : null;
  const points = full ? [full] : latestStages;
  const counts = full?.counts ?? sum(latestStages.map(row => row.counts));
  const stageRows: UsageRow[] = latestStages.map(({ key, counts, at, evidence, approximate }) => ({ key, counts, at, evidence, approximate }));
  const phaseRows = latestStages.map(row => ({ ...row, key: row.phase }));
  // Preserve usage present only in the workflow total without guessing a stage.
  if (full) {
    const subtotal = latestStages.length ? sum(latestStages.map(row => row.counts)) :
      { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const remainder = Object.fromEntries(metrics.map(key => [key,
      counts[key] !== null && subtotal[key] !== null && counts[key]! >= subtotal[key]!
        ? counts[key]! - subtotal[key]! : null])) as TokenCounts;
    if (metrics.some(key => (remainder[key] ?? 0) > 0)) {
      const row: UsageRow = { key: "unattributed", counts: remainder, at: full.at, evidence: full.evidence, approximate: false };
      stageRows.push(row);
      phaseRows.push({ ...full, ...row });
    }
  }
  return {
    recorded: recorded(counts), basis: !recorded(counts) ? "not_recorded" as const :
      full ? "workflow_rollup" as const : "stage_rollups" as const,
    scope: "intent" as const, counts, at: last?.at ?? null,
    evidence: points.flatMap(point => point.evidence), stagesRecorded: latestStages.length,
    stages: stageRows, phases: group(phaseRows),
    models: group(points.flatMap(point => point.models.rows)),
    agents: group(points.flatMap(point => point.agents.rows)),
    modelsPartial: !points.length || points.some(point => point.models.partial),
    agentsPartial: !points.length || points.some(point => point.agents.partial)
  };
}

/** A date range measures newly reported counts, dated by the audit receipt.
 * Earlier receipts form the baseline even when they fall outside the range.
 * A first receipt reports its whole count; it cannot establish when it was spent.
 */
function usageInWindow(points: UsagePoint[], window: TokenWindow): WindowUsage | null {
  if (!window.from || !window.to) return null;
  const start = Date.parse(window.from), end = Date.parse(window.to);
  const throughEnd = points.filter(point => Date.parse(point.at!) < end);
  const before = throughEnd.filter(point => Date.parse(point.at!) < start);
  const updates = throughEnd.filter(point => Date.parse(point.at!) >= start);
  const initial: WindowUsage = { recorded: false, basis: "recorded_change", counts: empty(), phases: [], at: null,
    baselineAt: before.at(-1)?.at ?? null, evidence: [], updates: updates.length, comparisonUnavailable: [] };
  if (!updates.length) return initial;
  const baseline = summarizeUsage(before), latest = summarizeUsage(throughEnd);
  // A counter that fell within the range cannot establish an increase, even if
  // a subsequent receipt grew past the starting value. Do not hide a reset.
  const stages = new Map<string, TokenCounts>(), lastKnown = empty(), decreased = new Set<TokenMetric>();
  for (const point of throughEnd) {
    if (point.event.type === "STAGE_COMPLETED") stages.set(point.key, point.counts);
    const total = point.event.type === "WORKFLOW_COMPLETED" ? point.counts : sum([...stages.values()]);
    for (const key of metrics) {
      if (total[key] === null) continue;
      if (Date.parse(point.at!) >= start && lastKnown[key] !== null && total[key]! < lastKnown[key]!) decreased.add(key);
      lastKnown[key] = total[key];
    }
  }
  const counts = Object.fromEntries(metrics.map(key => {
    const from = before.length ? baseline.counts[key] : 0, to = latest.counts[key];
    return [key, from !== null && to !== null && to >= from && !decreased.has(key) ? to - from : null];
  })) as TokenCounts;
  const evidence = updates.flatMap(point => point.evidence), at = updates.at(-1)!.at;
  const phaseKeys = new Set([...baseline.phases, ...latest.phases].map(row => row.key));
  const phaseRows: UsageRow[] = [...phaseKeys].map(key => ({ key, counts: empty(), at, evidence, approximate: false }));
  for (const metric of metrics) {
    if (counts[metric] === null) continue;
    const deltas = phaseRows.map(row => {
      const from = baseline.phases.find(phase => phase.key === row.key);
      const to = latest.phases.find(phase => phase.key === row.key);
      const a = from ? from.counts[metric] : 0, b = to ? to.counts[metric] : 0;
      return a !== null && b !== null && b >= a ? b - a : null;
    });
    const allocated = deltas.reduce<number>((total, value) => total + (value ?? 0), 0);
    if (deltas.every(value => value !== null) && Number.isSafeInteger(allocated) && allocated === counts[metric]) {
      phaseRows.forEach((row, index) => { row.counts[metric] = deltas[index]; });
    } else {
      // A later record can change allocation without adding tokens. Preserve
      // the known total without presenting reclassification as phase usage.
      let unknown = phaseRows.find(row => row.key === "unattributed");
      if (!unknown) { unknown = { key: "unattributed", counts: empty(), at, evidence, approximate: false }; phaseRows.push(unknown); }
      unknown.counts[metric] = counts[metric];
    }
  }
  return { ...initial, recorded: recorded(counts), counts, phases: phaseRows.filter(row => recorded(row.counts)),
    at, evidence, comparisonUnavailable: metrics.filter(key => counts[key] === null) };
}

export function runUsage(run: Run,
  phaseForStage: (stage: string | null, phase?: string) => string | null = () => null,
  window: TokenWindow = tokenWindow()) {
  const points = usagePoints(run, phaseForStage);
  return { ...summarizeUsage(points), window: usageInWindow(points, window) };
}
export type TokenUsage = ReturnType<typeof runUsage>;

export function portfolioUsage(intents: Array<{ usage: TokenUsage }>) {
  // Include only explicit counts. Coverage accompanies every portfolio counter.
  const rows = intents.map(i => i.usage.window ?? i.usage);
  const coverage = Object.fromEntries(metrics.map(key => [key, rows.filter(row => row.counts[key] !== null).length])) as Record<TokenMetric, number>;
  const counts = Object.fromEntries(metrics.map(key => {
    const known = rows.map(row => row.counts[key]).filter((value): value is number => value !== null);
    const total = known.reduce((a, b) => a + b, 0);
    return [key, known.length && Number.isSafeInteger(total) ? total : null];
  })) as TokenCounts;
  return { counts, coverage, intents: intents.length, recordedIntents: rows.filter(row => row.recorded).length };
}
