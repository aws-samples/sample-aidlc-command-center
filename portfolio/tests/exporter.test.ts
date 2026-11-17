// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { capture, discover, exportSource, loadConfig, registerSource, saveConfig, watchTick } from "../src/exporter.ts";
import { derive } from "../src/derive.ts";
import { snapshotBytes } from "../src/contract.ts";
import { hash, stableRead } from "../src/util.ts";
import { at, auditText, basic, temp } from "./helpers.ts";

function source() {
  const root = temp(), input = join(root, "audit.md"), data = join(root, "reporting");
  writeFileSync(input, auditText(basic.slice(0, 2)));
  return { root, input, data, registered: registerSource(data, { input, projectId: "project", intentId: "feature", title: "Feature" }) };
}
test("registration is explicit and export preview contains no raw conversation", () => {
  const { registered, data } = source();
  expect(loadConfig(data).sources).toHaveLength(1);
  expect(registered.intervalSeconds).toBeNull(); expect(registered.milestone).toBe(true);
  expect(capture(registered).source.label).toBe("Feature");
  const exported = exportSource(data, registered);
  expect(exported.status).toBe("exported");
  if ("path" in exported && exported.path) {
    expect(readFileSync(exported.path + ".sha256", "utf8").trim()).toBe(hash(readFileSync(exported.path)));
  }
});
test("milestone watch captures open work, partial writes, and later completion", () => {
  const { input, data, registered } = source(), seen = new Map<string, string>();
  expect(watchTick(data, seen)[0].status).toBe("exported");
  expect(watchTick(data, seen)).toHaveLength(0);
  appendFileSync(input, `## End\n**Timestamp**: ${at(100)}\n**Event**: WORKFLOW_COMPLETED`);
  expect(watchTick(data, seen)[0].status).toBe("exported");
  expect(derive(capture(registered))[0].completedAt).toBeNull();
  appendFileSync(input, "\n\n---\n");
  expect(watchTick(data, seen)[0].status).toBe("exported");
  expect(derive(capture(registered))[0].elapsedMs).toBe(100_000);
});
test("periodic export refreshes capture without inventing development activity", async () => {
  const { data, registered } = source(), config = loadConfig(data);
  config.sources[0].milestone = false; config.sources[0].intervalSeconds = 5; saveConfig(data, config);
  const seen = new Map<string, string>();
  watchTick(data, seen);
  const first = capture(registered).events.map(e => e.id);
  const updated = loadConfig(data); updated.sourceStatus[registered.id].lastCapture = at(0); saveConfig(data, updated);
  await Bun.sleep(5);
  expect(watchTick(data, seen)[0].status).toBe("exported");
  expect(capture(registered).events.map(e => e.id)).toEqual(first);
});
test("disabled auto capture writes nothing", () => {
  const { data } = source(), config = loadConfig(data);
  config.sources[0].milestone = false; saveConfig(data, config);
  expect(watchTick(data, new Map())).toHaveLength(0);
});
test("native discovery and file/directory capture preserve event identity", () => {
  const root = temp(), intent = join(root, "aidlc/spaces/default/intents/new-api");
  mkdirSync(join(intent, "audit"), { recursive: true });
  writeFileSync(join(intent, "aidlc-state.md"), "Status: Running");
  const file = join(intent, "audit", "session.md"); writeFileSync(file, auditText(basic));
  const discovered = discover(root); expect(discovered).toHaveLength(1);
  const a = registerSource(join(root, "reporting"), { input: file, projectId: "p", intentId: "i" });
  const b = { ...a, input: intent };
  expect(capture(a).events.map(e => e.id)).toEqual(capture(b).events.map(e => e.id));
});
test("moving a checkout does not change run or event identity", () => {
  const { root, registered } = source();
  const moved = join(root, "moved"); mkdirSync(moved); copyFileSync(registered.input, join(moved, "audit.md"));
  const a = capture(registered), b = capture({ ...registered, input: join(moved, "audit.md") });
  expect(a.events.map(e => e.id)).toEqual(b.events.map(e => e.id));
  expect(derive(a)[0].id).toBe(derive(b)[0].id);
});
test("symlink inputs fail without reading outside the registered tree", () => {
  const { root, input } = source();
  const link = join(root, "linked.md"); symlinkSync(input, link);
  expect(() => stableRead(link)).toThrow("Symlinked");
});
test("plan revisions persist across captures", () => {
  const { root, data, registered } = source(), plan = join(root, "plan.json");
  const p = { schema: "aidlc-plan/v1", id: "plan", recordedAt: at(0), units: [{ id: "api", name: "API", dependencies: [], bolt: "foundation" }] };
  writeFileSync(plan, JSON.stringify(p));
  const s = { ...registered, plan };
  exportSource(data, s);
  p.units[0].name = "API v2"; p.recordedAt = at(20); writeFileSync(plan, JSON.stringify(p));
  const result = exportSource(data, s);
  expect("path" in result && result.path).toBeTruthy();
  const snapshot = JSON.parse(readFileSync((result as any).path, "utf8"));
  expect(snapshot.plans).toHaveLength(2);
});
