// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../src/server.ts";
import { basic, fixture, temp } from "./helpers.ts";
import { atomicWrite, hash } from "../src/util.ts";

const apps: ReturnType<typeof startServer>[] = [];
afterEach(() => { for (const app of apps.splice(0)) app.stop(); });
function setup(auth = false) {
  const data = temp(), authFile = join(data, "users.json");
  const users = [{ id: "reader", name: "Project reader", role: "viewer", projects: ["p1"], tokenSha256: hash("test-reader-secret") },
    { id: "admin", name: "Admin", role: "admin", projects: ["*"], tokenSha256: hash("test-admin-secret") }];
  if (auth) atomicWrite(authFile, JSON.stringify({ users }));
  // A fixture page shell, so the test does not depend on a vite build of ui/dist.
  const uiDir = temp(); writeFileSync(join(uiDir, "index.html"), "<!doctype html><title>AIDLC</title>");
  const app = startServer({ data, port: 0, background: false, uiDir, ...(auth ? { authFile } : {}) }); apps.push(app);
  app.store.ingest(fixture(basic, "visible", "p1")); app.store.ingest(fixture(basic, "hidden", "p2"));
  const url = app.server.url.toString();
  return { ...app, url, authFile, users };
}
describe("HTTP access and application", () => {
  test("local API returns the same evidence, CSV and HTML", async () => {
    const app = setup();
    const runs = await (await fetch(app.url + "api/runs")).json() as any;
    expect(runs.summary.total).toBe(2);
    const detail = await (await fetch(app.url + "api/runs/" + runs.runs[0].id)).json() as any;
    expect(detail.elapsedMs).toBe(100_000);
    const csv = await fetch(app.url + "api/export.csv?project=p1");
    const body = await csv.text(); expect(body).toContain("100000"); expect(body).not.toContain("hidden");
    const html = await fetch(app.url); expect(html.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(await html.text()).toContain("AIDLC");
  });
  test("CSRF and unrecognized hosts are rejected", async () => {
    const app = setup();
    const denied = await fetch(app.url + "api/collect", { method: "POST" }); expect(denied.status).toBe(403);
    const origin = await fetch(app.url + "api/runs", { headers: { Origin: "https://untrusted.invalid" } }); expect(origin.status).toBe(403);
    const host = await fetch(app.url + "api/runs", { headers: { Host: "untrusted.invalid" } }); expect(host.status).toBe(403);
    const session = await (await fetch(app.url + "api/session")).json() as any;
    const accepted = await fetch(app.url + "api/collect", { method: "POST", headers: { "X-CSRF-Token": session.csrf } });
    expect(accepted.status).toBe(200);
  });
  test("shared mode enforces project membership, admin rights, and token revocation", async () => {
    const app = setup(true), headers = { Authorization: "Bearer test-reader-secret" };
    expect((await fetch(app.url + "api/runs")).status).toBe(401);
    const data = await (await fetch(app.url + "api/runs", { headers })).json() as any;
    expect(data.summary.total).toBe(1); expect(data.runs[0].project_id).toBe("p1");
    const secret = app.store.allSummaries({ project: "p2" }, { name: "admin", role: "admin", projects: ["*"] })[0];
    expect((await fetch(app.url + "api/runs/" + secret.id, { headers })).status).toBe(404);
    expect((await fetch(app.url + "api/runs/" + secret.id + "/events", { headers })).status).toBe(404);
    expect((await fetch(app.url + "api/runs/" + secret.id + "/export.csv", { headers })).status).toBe(404);
    expect((await fetch(app.url + "api/sources", { headers })).status).toBe(403);
    expect((await fetch(app.url + "api/collect", { method: "POST", headers })).status).toBe(403);
    const query = await (await fetch(app.url + "api/query?table=runs", { headers })).json() as any;
    expect(query.rows).toHaveLength(1);
    const csv = await (await fetch(app.url + "api/export.csv", { headers })).text();
    expect(csv).not.toContain("hidden");
    atomicWrite(app.authFile, JSON.stringify({ users: app.users.filter(u => u.id !== "reader") }));
    expect((await fetch(app.url + "api/runs", { headers })).status).toBe(401);
  });
  test("session cookie is HttpOnly and current membership is checked on every request", async () => {
    const app = setup(true);
    const session = await (await fetch(app.url + "api/session")).json() as any;
    const login = await fetch(app.url + "api/session", { method: "POST", headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrf }, body: JSON.stringify({ token: "test-reader-secret" }) });
    expect(login.status).toBe(200);
    const cookie = login.headers.get("set-cookie")!;
    expect(cookie).toContain("HttpOnly"); expect(cookie).toContain("SameSite=Strict");
    const headers = { Cookie: cookie.split(";")[0] };
    expect((await fetch(app.url + "api/runs", { headers })).status).toBe(200);
    app.users[0].projects = [];
    atomicWrite(app.authFile, JSON.stringify({ users: app.users }));
    const after = await (await fetch(app.url + "api/runs", { headers })).json() as any;
    expect(after.summary.total).toBe(0);
  });
});
