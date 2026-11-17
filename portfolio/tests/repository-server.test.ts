// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { join } from "node:path";
import { startServer } from "../src/server.ts";
import { atomicWrite, hash } from "../src/util.ts";
import { gitFixture } from "./git-helpers.ts";
import { auditText } from "./helpers.ts";

const apps: ReturnType<typeof startServer>[] = [];
afterEach(() => { for (const app of apps.splice(0)) app.stop(); });
test("the repository API connects, synchronizes, exposes evidence, and enforces access on every route", async () => {
  const f = await gitFixture();
  const auditPath = "aidlc/spaces/default/intents/260929-checkout/audit/session.md";
  const sha = await f.commit("Publish checkout checkpoint", { [auditPath]: auditText([
    { type: "WORKFLOW_STARTED", second: 0 }, { type: "SESSION_STARTED", second: 1, fields: { Session: "checkout-1" } },
    { type: "STAGE_STARTED", second: 2, fields: { Stage: "code-generation" } }
  ]) });
  const authFile = join(f.data, "users.json");
  atomicWrite(authFile, JSON.stringify({ users: [
    { id: "admin", name: "Admin", role: "admin", projects: ["*"], tokenSha256: hash("admin-token") },
    { id: "reader", name: "Reader", role: "viewer", projects: ["payments"], tokenSha256: hash("reader-token") },
    { id: "outsider", name: "Other", role: "viewer", projects: ["other"], tokenSha256: hash("other-token") }
  ] }));
  const app = startServer({ data: f.data, port: 0, background: false, authFile }); apps.push(app);
  const call = (path: string, token = "admin-token", options: RequestInit = {}) => fetch(new URL(path, app.server.url), {
    ...options, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...options.headers }
  });
  const connected = await call("/api/repositories", "admin-token", { method: "POST", body: JSON.stringify({ location: f.repository, projectId: "payments" }) });
  expect(connected.status).toBe(201);
  const repository = await connected.json() as any;
  const complete = await app.repositories.sync(repository.id);
  expect(complete.status.state).toBe("ready");
  const overview = await (await call("/api/leadership", "reader-token")).json() as any;
  expect(overview.summary.initiatives).toBe(1); expect(overview.initiatives[0].phase).toBe("construction");
  const item = await (await call("/api/leadership/initiatives/" + overview.initiatives[0].id, "reader-token")).json() as any;
  expect(item.publication.sha).toBe(sha); expect(item.evidence[0].path).toBe(auditPath);
  const sessions = await (await call("/api/leadership/sessions", "reader-token")).json() as any;
  expect(sessions.total).toBe(1); expect(sessions.sessions[0].status).toBe("end_not_recorded");
  const hidden = await (await call("/api/leadership", "other-token")).json() as any;
  expect(hidden.summary.initiatives).toBe(0);
  expect((await call("/api/leadership/initiatives/" + item.id, "other-token")).status).toBe(404);
  expect((await (await call("/api/leadership/sessions", "other-token")).json() as any).total).toBe(0);
  expect((await call("/api/repositories", "reader-token", { method: "POST", body: "{}" })).status).toBe(403);
  expect((await call("/api/github/connection", "reader-token")).status).toBe(403);
  const csv = await (await call("/api/leadership/export.csv", "reader-token")).text();
  expect(csv).toContain("status_as_recorded"); expect(csv).toContain("Checkout"); expect(csv).toContain(sha);
  expect(await (await call("/api/leadership/export.csv", "other-token")).text()).toBe("");
  expect((await call("/api/leadership/learnings/export?format=json", "wrong-token")).status).toBe(401);
  const learningsExport = await call("/api/leadership/learnings/export?format=json", "reader-token");
  expect(learningsExport.status).toBe(200);
  expect(learningsExport.headers.get("Content-Disposition")).toContain("attachment;");
  const hiddenLearnings = await (await call("/api/leadership/learnings/export?format=json", "other-token")).json() as any;
  expect(hiddenLearnings.entries).toEqual([]);
  expect(hiddenLearnings.repositories).toEqual([]);
  const pause = await call("/api/repositories/" + repository.id, "admin-token", { method: "PATCH", body: JSON.stringify({ enabled: false }) });
  expect((await pause.json() as any).enabled).toBe(false);
}, 30_000);
