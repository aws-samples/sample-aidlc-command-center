// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sealSnapshot, validateSnapshot } from "../src/contract.ts";
import { writePackage } from "../src/exporter.ts";
import { LOCAL_ADMIN, Store, type Principal } from "../src/store.ts";
import { basic, fixture, temp } from "./helpers.ts";

const stores: Store[] = [];
const db = () => { const s = new Store(temp()); stores.push(s); return s; };
afterEach(() => { for (const s of stores.splice(0)) s.close(); });
describe("collection and publication", () => {
  test("publishes real evidence and duplicate imports do not add facts", () => {
    const s = db(), snap = fixture(basic);
    expect(s.ingest(snap).state).toBe("accepted"); const pub = s.publication();
    expect(s.ingest(snap).state).toBe("duplicate"); expect(s.publication()).toEqual(pub);
    const list = s.list({}, LOCAL_ADMIN);
    expect((list.summary as any).total).toBe(1);
    const detail = s.detail((list.runs[0] as any).id, LOCAL_ADMIN);
    expect(detail.elapsedMs).toBe(100_000); expect(detail.events).toHaveLength(6);
    expect(s.audit(detail.id, LOCAL_ADMIN, {}).total).toBe(6);
  });
  test("late subset never replaces stronger evidence", () => {
    const s = db(); s.ingest(fixture(basic)); const pub = s.publication();
    expect(s.ingest(fixture(basic.slice(0, 2))).state).toBe("older_subset");
    expect(s.publication()).toEqual(pub);
    expect(s.allSummaries({}, LOCAL_ADMIN)[0].elapsed_ms).toBe(100_000);
  });
  test("divergent source histories remain visible and require a dominating export", () => {
    const s = db(), a = fixture(basic), b = fixture([...basic.slice(0, 5), { type: "WORKFLOW_COMPLETED", second: 130 }]);
    s.ingest(a); expect(s.ingest(b).state).toBe("conflict");
    let row = s.allSummaries({}, LOCAL_ADMIN)[0];
    expect(row.conflict).toBe(1); expect(row.eligible).toBe(0); expect(row.elapsed_ms).toBe(100_000);
    expect(s.report({}, LOCAL_ADMIN).excluded).toBe(1);
    const union = structuredClone(a);
    union.events.push(b.events.at(-1)!); union.files[0].sha256 = b.files[0].sha256;
    expect(s.ingest(sealSnapshot(union)).state).toBe("accepted");
    row = s.allSummaries({}, LOCAL_ADMIN)[0];
    expect(row.conflict).toBe(0); expect(row.eligible).toBe(0); // two completions remain a timing-quality issue
  });
  test("failed validation leaves last publication unchanged", () => {
    const s = db(); s.ingest(fixture(basic)); const pub = s.publication();
    const invalid: any = fixture(basic); invalid.schema = "wrong";
    expect(() => s.ingest(invalid)).toThrow(); expect(s.publication()).toEqual(pub);
    invalid.schema = "aidlc-evidence/v1"; invalid.events[0].fields.Request = "raw prompt";
    expect(() => s.ingest(invalid)).toThrow(); expect(s.publication()).toEqual(pub);
    const tampered = fixture(basic); tampered.measurements[0].elapsedMs = 1;
    expect(() => s.ingest(tampered)).toThrow("measurements"); expect(s.publication()).toEqual(pub);
  });
  test("incomplete transfer and checksum failure stay repairable", () => {
    const s = db(), inbox = join(s.data, "incoming"); mkdirSync(inbox);
    const pkg = writePackage(fixture(basic), inbox);
    writeFileSync(pkg.path + ".sha256", "0".repeat(64));
    expect(s.collect(inbox)[0].state).toBe("rejected");
    expect(s.allSummaries({}, LOCAL_ADMIN)).toHaveLength(0);
    writeFileSync(pkg.path + ".sha256", pkg.sha256);
    expect(s.collect(inbox)[0].state).toBe("accepted");
    writeFileSync(join(inbox, "inflight.json"), "{}");
    expect(s.collect(inbox).some(r => r.state === "pending")).toBe(true);
  });
  test("permission scope applies to counts, details, events, reports, and queries", () => {
    const s = db(); s.ingest(fixture(basic, "public-intent", "p1")); s.ingest(fixture(basic, "secret-intent", "p2"));
    const viewer: Principal = { name: "p1 viewer", role: "viewer", projects: ["p1"] };
    const list = s.list({}, viewer);
    expect((list.summary as any).total).toBe(1);
    const secret = s.allSummaries({ project: "p2" }, LOCAL_ADMIN)[0];
    expect(() => s.detail(secret.id, viewer)).toThrow(); expect(() => s.audit(secret.id, viewer, {})).toThrow();
    expect(s.report({}, viewer).total).toBe(1); expect(s.allSummaries({}, viewer)).toHaveLength(1);
    expect(s.facets(viewer).projects).toEqual([{ id: "p1", name: "p1" }]);
    expect(() => s.health(viewer)).toThrow();
  });
  test("counts and pagination cover all authorized results", () => {
    const s = db();
    for (let i = 0; i < 25; i++) s.ingest(fixture(basic, "intent-" + i));
    const page = s.list({ page: 2, limit: 20 }, LOCAL_ADMIN);
    expect(page.runs).toHaveLength(5); expect((page.summary as any).total).toBe(25);
  });
  test("transactional rebuild preserves identities and values", () => {
    const s = db(); s.ingest(fixture(basic));
    const before = s.allSummaries({}, LOCAL_ADMIN)[0]; s.rebuild();
    const after = s.allSummaries({}, LOCAL_ADMIN)[0];
    expect(after.id).toBe(before.id); expect(after.elapsed_ms).toBe(before.elapsed_ms);
    expect(s.audit(after.id, LOCAL_ADMIN, {}).total).toBe(6);
  });
  test("plan dependencies cannot invent missing units or cycles", () => {
    const a = fixture(basic);
    a.plans.push({ id: "plan", revision: "a".repeat(64), recordedAt: null, source: "mapping", units: [{ id: "a", name: "A", bolt: "b1", dependencies: ["missing"] }] });
    expect(() => validateSnapshot(a)).toThrow("dependency");
    a.plans[0].units.push({ id: "missing", name: "B", bolt: "b1", dependencies: ["a"] });
    expect(() => validateSnapshot(a)).toThrow("cycle");
  });
});
