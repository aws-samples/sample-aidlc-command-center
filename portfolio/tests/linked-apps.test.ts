// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "../src/server";

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => { for (const fn of cleanup.splice(0).reverse()) await fn(); });
async function dataDir() {
  const path = await mkdtemp(join(tmpdir(), "aidlc-linked-apps-"));
  cleanup.push(() => rm(path, { recursive: true, force: true }));
  return path;
}

test("a local dashboard links back to its configured Engineering companion", async () => {
  const engineeringUrl = "http://127.0.0.1:61001/?t=synthetic-demo-token";
  const app = startServer({ data: await dataDir(), port: 0, background: false, engineeringUrl });
  cleanup.push(() => app.stop());
  const response = await fetch(`http://127.0.0.1:${app.server.port}/api/session`);
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect((await response.json()).links).toEqual({ engineering: engineeringUrl });
});

test("a standalone Portfolio does not advertise an Engineering companion", async () => {
  const app = startServer({ data: await dataDir(), port: 0, background: false });
  cleanup.push(() => app.stop());
  const response = await fetch(`http://127.0.0.1:${app.server.port}/api/session`);
  expect((await response.json()).links).toBeUndefined();
});

test("a shared or nonlocal link cannot expose a local companion token", async () => {
  const data = await dataDir();
  for (const options of [
    { engineeringUrl: "https://example.com/?t=synthetic-demo-token" },
    { engineeringUrl: "http://127.0.0.1:61001/?t=synthetic-demo-token", publicOrigin: "https://example.com" },
    { engineeringUrl: "http://127.0.0.1:61001/?t=synthetic-demo-token", authFile: join(data, "shared-auth.json") }
  ]) {
    expect(() => startServer({ data, port: 0, background: false, ...options })).toThrow("Engineering companion links require a local dashboard");
  }
});
