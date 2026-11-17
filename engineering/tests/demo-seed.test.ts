// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// The demo seeder: runs it into a temp dir and checks the server's Home payload sees the intended demo.
import { describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { loadConfig } from "../server/config";
import { discover } from "../server/discovery";
import { buildHome } from "../server/model/home";
import { buildIntent } from "../server/model/intent";
import { listIntents } from "../server/parse/registry";
import { loadCatalog } from "../server/parse/stage-graph";
import { decisionsLens, lensCtx, reviewsLens, learningsLens, tokensLens } from "../server/lenses";
import { statusOf } from "../ui/src/home/homeView";
import { ACTIVE_INTENT, DEMO_WORKSPACES, seedDemo } from "../scripts/seed-demo";

describe("demo seeder", async () => {
  const dir = join(await mkdtemp(join(tmpdir(), "cc-demo-")), "demo");
  const now = Date.now();
  const r = await seedDemo(dir, now);
  const cfg = await loadConfig(r.config);
  const home = await buildHome(await discover(cfg), new Date(now));
  const shown = home.workspaces.filter((w) => w.status === "ok");
  const all = shown.flatMap((w) => w.intents.map((i) => ({ w: w.label, i })));
  const byName = (n: string) => all.find((x) => x.i.name === n)!.i;

  test("Home shows the three demo workspaces, a missing pin, and hides the hidden project", () => {
    expect(shown.map((w) => w.label).sort()).toEqual([...DEMO_WORKSPACES].sort());
    expect(home.workspaces.filter((w) => w.status === "missing").map((w) => basename(w.path))).toEqual(["retired-billing"]);
    expect(home.workspaces.some((w) => w.label === "legacy-reporting")).toBe(false);
    expect(cfg.roots).toHaveLength(2);
    expect(cfg.repos).toEqual(["https://github.com/example-org/payments-platform", "git@gitlab.example.com:team/field-ops-app.git"]);
  });

  test("more than 15 intents, in every Home status", () => {
    expect(all.length).toBe(r.intents);
    expect(all.length).toBeGreaterThan(15);
    const status = (n: string) => statusOf(byName(n), now);
    expect(status("refund-automation")).toBe("active");
    expect(status("card-tokenization")).toBe("waiting");
    expect(status("offline-sync")).toBe("waiting");
    expect(status("technician-scheduling")).toBe("idle");
    expect(status("usage-metrics-export")).toBe("ended");
    expect(status("work-order-photos")).toBe("done");
    expect(byName("card-tokenization").needs.map((n) => n.kind)).toEqual(["gate"]);
    expect(byName("offline-sync").needs).toMatchObject([{ kind: "question", detail: "2 questions waiting" }]);
    expect(byName("usage-metrics-export").tokens.recorded).toBe(false);
  });

  test("the rich intent carries units, skips, a redo, reviews, decisions and learnings", async () => {
    const ws = shown.find((w) => w.label === ACTIVE_INTENT.ws)!.path;
    const ref = (await listIntents(ws)).find((x) => x.dir === ACTIVE_INTENT.dir)!;
    const cat = await loadCatalog(ws);
    const m = await buildIntent(ws, ref, cat.stages, new Date(now));
    expect(m.liveness).toBe("active");
    expect(m.unparsed).toBe(0);
    expect(m.skippedCount).toBe(4);
    expect(m.unitsPlanned).toBe(3);
    expect(m.stages.find((s) => s.slug === "application-design")!.redos).toBe(1);
    const cell = (u: string, s: string) => m.units.find((x) => x.name === u)!.cells[s];
    expect(cell("notification-worker", "functional-design")).toBe("inferred");
    expect(cell("notification-worker", "nfr-requirements")).toBe("paused");
    expect(cell("ledger-sync", "code-generation")).toBe("running");
    const c = await lensCtx(ws, ref, join(ws, "aidlc/spaces", ref.space, "intents", ref.dir), cat.stages);
    const d = await decisionsLens(c);
    const qs = d.groups.find((g) => g.stage === "feasibility")!.questions;
    expect(qs.map((q) => q.answers)).toEqual([["C", "D"], ["X"], ["B"]]);
    expect(qs[1]!.answerText).toContain("Finance lead");
    const batched = d.agentDecisions.find((a) => a.questions.length === 2)!;
    expect(batched.questions.map((q) => q.answer)).toEqual([["Retry three times"], ["Client-generated key"]]);
    const unmatched = d.agentDecisions.find((a) => a.stage === "application-design")!;
    expect(unmatched.questions[0]!.answer).toBeNull();
    expect(unmatched.questions[0]!.answerRaw).toContain("prototype");
    const rv = await reviewsLens(c);
    expect(new Set(rv.findings.map((f) => f.severity))).toEqual(new Set(["Critical", "Major", "Minor"]));
    expect(rv.findings.some((f) => f.status === "RESOLVED")).toBe(true);
    expect((await learningsLens(c)).rules.length).toBeGreaterThanOrEqual(4);
    expect((await tokensLens(c)).recorded).toBe(true);
  });

  test("re-running refreshes without duplicating, and a foreign folder is refused", async () => {
    const again = await seedDemo(dir, now + 60_000);
    const h2 = await buildHome(await discover(await loadConfig(again.config)), new Date(now + 60_000));
    expect(h2.workspaces.flatMap((w) => w.intents)).toHaveLength(all.length);
    const foreign = await mkdtemp(join(tmpdir(), "cc-foreign-"));
    await writeFile(join(foreign, "keep.txt"), "mine");
    await expect(seedDemo(foreign)).rejects.toThrow(/not a demo folder/);
  });
});

describe("demo seeder: what needs fixing", async () => {
  const { buildHealth } = await import("../server/health");
  const dir = join(await mkdtemp(join(tmpdir(), "cc-demo-health-")), "demo");
  const now = Date.now();
  const r = await seedDemo(dir, now);
  const h = await buildHealth(await discover(await loadConfig(r.config)), new Date(now));
  const of = (intent: string) => h.issues.filter((i) => i.intentName === intent);
  const kinds = (intent: string) => of(intent).map((i) => `${i.kind}${i.resolved ? " (resolved)" : ""}`).sort();

  test("each seeded problem shows up once, and healthy intents show none", () => {
    expect(kinds("usage-metrics-export")).toEqual(["Hook not running"]);
    expect(kinds("card-tokenization")).toEqual(["Guard refusal (terminal)"]); // the record, with its ERROR_LOGGED as evidence
    expect(kinds("technician-scheduling")).toEqual(["Bypass · guard disabled", "Check failed", "Checkpoint crashed", "Hook drop · stop released (stalled run)", "Stalled run"]);
    expect(kinds("refund-automation")).toEqual(["Bypass · guard stood aside", "Check did not run", "Check failed (resolved)", "Checkpoint failed", "Command misuse", "Hook drop · audit write lost",
      "Hook drop · orphan cleaned up (resolved)", "Hook drop · sensor or compile subprocess failed", "Internal error", "Invalid state at compaction (resolved)"]);
    for (const n of ["offline-sync", "work-order-photos", "ingest-retry-policy"]) expect(of(n)).toEqual([]);
    expect(h.issues.find((i) => i.intentName === "card-tokenization" && i.group === "hard-stop")!.fix?.source).toBe("aidlc");
    expect(h.hooks.filter((x) => x.state === "stale").every((x) => x.intentKey?.endsWith("usage-metrics-export"))).toBe(true);
    // Intents that are not their workspace's active one carry no heartbeats, shown as informational, never as a hard stop.
    expect(h.hooks.filter((x) => x.intentKey?.endsWith("offline-sync")).every((x) => x.note?.startsWith("no heartbeats here"))).toBe(true);
    expect(h.issues.filter((i) => i.kind === "Hook not running").map((i) => i.intentName)).toEqual(["usage-metrics-export"]);
    expect(h.coverage.transcripts).toBe("off");
  });

  test("the demo has a recorded cause of every type, with evidence lines and supporting files", () => {
    const one = (kind: string, intent?: string) => h.issues.find((i) => i.kind === kind && (!intent || i.intentName === intent))!;
    // Sensor findings from the detail file, with the detail file as a supporting file.
    const tr = one("Check failed", "refund-automation");
    expect(tr.cause!.points[0]).toEqual({ label: "gap", value: "FR-3: no test covers who approved the refund" });
    expect(tr.evidence!.supporting.map((x) => x.kind)).toEqual(["sensor-detail"]);
    expect(one("Check failed", "technician-scheduling").cause!.points[0]).toEqual({ label: "src/dispatch/assign.ts:42:18", value: "Property 'skillLevel' does not exist on type 'Technician'." });
    expect(one("Check did not run").cause!.points).toContainEqual({ label: "Note", value: "tool-unavailable" });
    // A guard refusal with its remedy: the logged entry is the evidence, the record supporting.
    const g = one("Guard refusal (terminal)");
    expect(g.cause!.points.some((p) => p.label === "Remedy 1")).toBe(true);
    expect(g.evidence!.lines[0]).toBe("## ERROR_LOGGED");
    expect(g.evidence!.supporting.map((x) => x.kind)).toEqual(["guard-refusal"]);
    expect(one("Internal error").cause!.points).toContainEqual({ label: "Errno", value: "ENOENT" });
    expect(one("Checkpoint failed").cause!.points.find((p) => p.label === "stderr (last lines)")!.value).toContain("Abort trap: 6");
    expect(one("Checkpoint crashed").cause!.points).toContainEqual({ label: "Finished", value: "not recorded" });
    expect(one("Hook drop · audit write lost").cause!.points[0]!.label).toBe("Drop line");
    expect(one("Hook drop · audit write lost").evidence!.supporting.map((x) => x.kind)).toEqual(["hooks-health"]);
    expect(one("Hook not running").cause!.summary).toContain("35 min older");
    expect(one("Stalled run").cause!.points).toContainEqual({ label: "Cap", value: "8" });
    // Nothing recorded beyond the message: no cause, never a guess.
    expect(one("Bypass · guard disabled").cause).toBeNull();
    for (const i of h.issues) expect(i.evidence?.lines.length ?? 0).toBeGreaterThan(0);
  });
});
