// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { startServer } from "../src/server.ts";
import { LOCAL_ADMIN } from "../src/store.ts";
import { atomicWrite, hash } from "../src/util.ts";
import { gitFixture } from "./git-helpers.ts";
import { auditText } from "./helpers.ts";

const applications: ReturnType<typeof startServer>[] = [];
afterEach(() => { for (const app of applications.splice(0)) app.stop(); });
const directory = "aidlc/spaces/default/intents/261007-import";
const audit = directory + "/audit/session.md", report = directory + "/checks/schema.json";
const fields = { Stage: "build-and-test", Unit: "import-worker", "Sensor ID": "schema-contract",
  "Fire id": "first", "Gate effect": "blocking", "Output path": "checks/schema.json" };
const text = () => auditText([{ type: "WORKFLOW_STARTED", second: 0 },
  { type: "SENSOR_FIRED", second: 1, fields },
  { type: "SENSOR_FAILED", second: 2, fields: { ...fields, Reason: "Customer ID is missing.", Owner: "Data team" } }]);

async function setup(extra: Record<string, string> = {}) {
  const f = await gitFixture();
  const head = await f.commit("Publish a blocked audit and report", { [audit]: text(), [report]: '{"finding":"Missing customer ID","token":"plain-example"}\n', ...extra });
  const authFile = join(f.data, "users.json");
  atomicWrite(authFile, JSON.stringify({ users: [
    { id: "admin", name: "Admin", role: "admin", projects: ["*"], tokenSha256: hash("admin") },
    { id: "reader", name: "Reader", role: "viewer", projects: ["data"], tokenSha256: hash("reader") },
    { id: "other", name: "Other", role: "viewer", projects: ["other"], tokenSha256: hash("other") }
  ] }));
  const app = startServer({ data: f.data, port: 0, background: false, authFile }); applications.push(app);
  const registered = await app.repositories.register({ location: f.repository, projectId: "data" }, LOCAL_ADMIN);
  await app.repositories.sync(registered.repository.id);
  const item = app.repositories.store.intents(LOCAL_ADMIN)[0], detail = app.repositories.store.intent(item.intentId, LOCAL_ADMIN);
  const file = detail.attention.find(a => a.kind === "check")!.files.find(f => f.kind === "artifact")!;
  const url = `/api/leadership/intents/${item.intentId}/attention-files/${file.id}?checkpoint=${head}`;
  const call = (path = url, token = "reader") => fetch(new URL(path, app.server.url), { headers: { Authorization: `Bearer ${token}` } });
  return { ...f, app, head, registered, detail, file, url, call };
}

test("attention files read the committed artifact with inline lines and a download, ignoring dirty working files", async () => {
  const f = await setup();
  writeFileSync(join(f.repository, report), "Uncommitted and private changes");
  const response = await f.call(); expect(response.status).toBe(200);
  const document = await response.json() as any;
  expect(document.source.path).toBe(report); expect(document.source.commit).toBe(f.head);
  expect(document.lines[0].text).toContain("Missing customer ID");
  expect(document.lines[0].text).not.toContain("Uncommitted");
  expect(document.lines[0].text).not.toContain("plain-example");
  expect(document.redacted).toBe(true);
  expect(document.source.candidates).toBeUndefined();
  const download = await f.call(f.url + "&download=true");
  expect(download.headers.get("content-disposition")).toContain(f.head.slice(0, 8));
  expect(await download.text()).toContain("Missing customer ID");
  const auditFile = f.detail.attention[0].files.find(file => file.kind === "audit")!;
  const auditResponse = await f.call(`/api/leadership/intents/${f.detail.intentId}/attention-files/${auditFile.id}?checkpoint=${f.head}`);
  expect((await auditResponse.json() as any).lines.some((line: any) => line.text.includes("SENSOR_FAILED"))).toBe(true);
}, 30_000);

test("file access follows repository authorization and accepts only references in the selected attention item", async () => {
  const f = await setup();
  expect((await f.call(f.url, "other")).status).toBe(404);
  expect((await f.call(f.url.replace(f.file.id, "0".repeat(64)))).status).toBe(404);
  expect((await f.call(f.url.replace(f.head, "0".repeat(40)))).status).toBe(409);
  await f.commit("New checkpoint", { "readme.md": "Code-only update\n" });
  await f.app.repositories.sync(f.registered.repository.id);
  expect((await f.call()).status).toBe(409);
}, 30_000);

test("relative artifact paths must resolve to one committed file", async () => {
  const f = await setup({ "checks/schema.json": '{"other":"different context"}\n' });
  const response = await f.call();
  expect(response.status).toBe(409);
  expect((await response.json() as any).error).toBe("source_ambiguous");
}, 30_000);

test("native gate artifact lists expose the committed approval documents and reject traversal references", async () => {
  const f = await setup();
  const head = await f.commit("Publish an approval gate", {
    [audit]: auditText([{ type: "WORKFLOW_STARTED", second: 0 },
      { type: "STAGE_AWAITING_APPROVAL", second: 1, fields: { Stage: "application-design",
        Artifacts: "design/options.md, design/decision.md, ../private.txt" } }]),
    [directory + "/design/options.md"]: "Option A: retry automatically.\nOption B: ask for confirmation.\n",
    [directory + "/design/decision.md"]: "Approval is pending.\n"
  });
  await f.app.repositories.sync(f.registered.repository.id);
  const detail = f.app.repositories.store.intent(f.detail.intentId, LOCAL_ADMIN);
  const files = detail.attention.find(a => a.kind === "decision")!.files.filter(file => file.kind === "artifact");
  expect(files.map(file => file.path)).toEqual(["design/options.md", "design/decision.md"]);
  const response = await f.call(`/api/leadership/intents/${detail.intentId}/attention-files/${files[0].id}?checkpoint=${head}`);
  expect(response.status).toBe(200);
  expect((await response.json() as any).lines.map((line: any) => line.text).join("\n")).toContain("Option B: ask for confirmation.");
}, 30_000);

test("missing and symlinked referenced artifacts keep the audit available without reading arbitrary files", async () => {
  const f = await setup();
  await f.run(["rm", "--", report]);
  mkdirSync(dirname(join(f.repository, report)), { recursive: true });
  symlinkSync("../../../../../../private.json", join(f.repository, report));
  await f.commit("Reference a symlink", {});
  await f.app.repositories.sync(f.registered.repository.id);
  const current = f.app.repositories.store.intent(f.detail.intentId, LOCAL_ADMIN);
  const file = current.attention.find(a => a.kind === "check")!.files.find(file => file.kind === "artifact")!;
  const path = `/api/leadership/intents/${current.intentId}/attention-files/${file.id}?checkpoint=${current.head}`;
  expect((await f.call(path)).status).toBe(410);
  await f.run(["rm", "--", report]); await f.commit("Remove report", {});
  await f.app.repositories.sync(f.registered.repository.id);
  const missing = f.app.repositories.store.intent(f.detail.intentId, LOCAL_ADMIN);
  const reference = missing.attention.find(a => a.kind === "check")!.files.find(file => file.kind === "artifact")!;
  const response = await f.call(`/api/leadership/intents/${missing.intentId}/attention-files/${reference.id}?checkpoint=${missing.head}`);
  expect(response.status).toBe(404);
  expect((await response.json() as any).error).toBe("source_not_committed");
}, 30_000);
