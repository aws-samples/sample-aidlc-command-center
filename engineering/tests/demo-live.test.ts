// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// The live simulator: appends complete, parseable audit entries to the seeded demo's active intent, and stops clean.
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseAuditText } from "../server/parse/audit";
import { ACTIVE_INTENT, seedDemo } from "../scripts/seed-demo";

const SCRIPT = join(import.meta.dir, "../scripts/demo-live.ts");

async function seeded() {
  const dir = join(await mkdtemp(join(tmpdir(), "cc-live-")), "demo");
  await seedDemo(dir);
  const rec = join(dir, "workspaces", ACTIVE_INTENT.ws, "aidlc/spaces/default/intents", ACTIVE_INTENT.dir);
  return { dir, rec, shard: join(rec, "audit", ACTIVE_INTENT.shard) };
}
async function run(dir: string, steps: number) {
  const p = Bun.spawn(["bun", SCRIPT, dir], { env: { ...process.env, DEMO_LIVE_MS: "10", DEMO_LIVE_STEPS: String(steps) }, stdout: "pipe", stderr: "pipe" });
  const code = await p.exited;
  return { code, out: await new Response(p.stdout).text() };
}

describe("demo-live", () => {
  test("appends exactly the requested number of complete, parseable entries", async () => {
    const { dir, shard } = await seeded();
    const before = parseAuditText(await Bun.file(shard).text(), ACTIVE_INTENT.shard);
    const r = await run(dir, 12);
    expect(r.code).toBe(0);
    const after = parseAuditText(await Bun.file(shard).text(), ACTIVE_INTENT.shard);
    expect(after.unparsed).toBe(0);
    expect(after.tailHeld).toBe(0);
    const added = after.events.slice(before.events.length);
    expect(added).toHaveLength(12);
    expect(r.out.trim().split("\n").length).toBe(13); // the banner plus one line per entry
    expect(added.map((e) => e.event).slice(0, 8)).toEqual(["UNIT_STARTED", "ARTIFACT_UPDATED", "REVIEW_COMPLETED", "DECISION_RECORDED", "QUESTION_ANSWERED", "STAGE_AWAITING_APPROVAL", "GATE_APPROVED", "UNIT_COMPLETED"]);
    // Every ask offers whole options: none is split by a comma inside it.
    for (const e of added.filter((x) => x.event === "DECISION_RECORDED")) expect(e.fields.Options!.split(",")).toHaveLength(e.fields.Stage === "code-generation" ? 3 : 2);
  });

  test("stopping right after a question leaves no ask directive behind", async () => {
    const { dir, rec, shard } = await seeded();
    const r = await run(dir, 4); // the 4th entry is the question, which writes the directive
    expect(r.code).toBe(0);
    expect(parseAuditText(await Bun.file(shard).text(), ACTIVE_INTENT.shard).events.at(-1)!.event).toBe("DECISION_RECORDED");
    expect(existsSync(join(rec, ".aidlc-active-directive.json"))).toBe(false);
  });

  test("refuses a folder with no seeded demo", async () => {
    const r = await run(await mkdtemp(join(tmpdir(), "cc-live-empty-")), 1);
    expect(r.code).toBe(1);
  });
});
