// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { startServer } from "../server/index";
import { exportWorkspaceLearnings } from "../server/learnings-export";
import type { LearningsExport } from "../../shared/learnings-export";
import { makeWorkspace } from "./fixtures/make";

let ws: string, server: Awaited<ReturnType<typeof startServer>>;
const long = "Complete recorded note ".repeat(1000).trim();
beforeAll(async () => {
  ws = await makeWorkspace({ questions: {
    "construction/beta/code-generation/memory.md": "## Tradeoffs\n" + Array.from({ length: 65 }, (_, i) => `- Tradeoff ${i}`).join("\n") +
      `\n- ${long}\n## Open questions\n- api_key=private-export-value\n`,
  } });
  const other = join(ws, "aidlc/spaces/other");
  await mkdir(join(other, "intents/archived/inception/design"), { recursive: true });
  await writeFile(join(other, "intents/intents.json"), JSON.stringify([{ uuid: "u-2", slug: "archived", dirName: "archived", status: "archived" }]));
  await writeFile(join(other, "intents/archived/inception/design/memory.md"), "## Interpretations\n- Keep the archived intent's note.\n");
  await writeFile(join(ws, "aidlc/spaces/default/memory/team.md"), "## Mandated\n- ALWAYS retain sources.\n## Forbidden\n- NEVER infer authorship.\n");
  const configPath = join(await mkdtemp(join(tmpdir(), "cc-export-config-")), "config.json");
  server = await startServer({ port: 0, configPath, config: { version: 1, roots: [], pins: [ws], hidden: [], repos: [], theme: "auto" } });
});
afterAll(() => server.stop());
const get = (query = "", token = server.token) => fetch(`http://127.0.0.1:${server.port}/api/learnings/export?ws=${encodeURIComponent(ws)}&${query}`, { headers: { "x-cc-token": token } });

test("workspace export includes all intents, spaces, categories, and full entries beyond the list limit", async () => {
  const response = await get("format=json&phase=ideation&key=default/260811-demo");
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Disposition")).toContain(".json");
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  const data = await response.json() as LearningsExport;
  expect(data.entries.length).toBe(72);
  expect(data.entries.filter(entry => entry.kind === "rule")).toHaveLength(2);
  expect(data.entries.filter(entry => entry.intent === null)).toHaveLength(4);
  expect(data.entries.some(entry => entry.intent?.name === "archived")).toBe(true);
  expect(data.entries.find(entry => entry.text === "Tradeoff 64")?.unit).toBe("beta");
  expect(data.entries.find(entry => entry.text === long)?.shortened).toBe(false);
  expect(data.entries.some(entry => entry.redacted)).toBe(true);
  expect(JSON.stringify(data)).not.toContain("private-export-value");
  expect(JSON.stringify(data)).not.toContain(ws);
  expect(data.entries.every(entry => entry.source.path.startsWith("aidlc/") && entry.source.line > 0 && entry.source.commit === null)).toBe(true);
});
test("Markdown downloads retain wording, shared context, and full source references", async () => {
  const response = await get();
  expect(response.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
  const md = await response.text();
  expect(md).toContain("including uncommitted changes");
  expect(md).toContain("### Shared memory");
  expect(md).toContain("### Intent: archived");
  expect(md).toContain(long);
  expect(md.match(/Never invent a metric/g)).toHaveLength(1);
});
test("exports retain token and workspace authorization and reject unsupported formats", async () => {
  expect((await get("", "wrong")).status).toBe(401);
  expect((await get("format=html")).status).toBe(400);
  const response = await fetch(`http://127.0.0.1:${server.port}/api/learnings/export?ws=/etc`, { headers: { "x-cc-token": server.token } });
  expect(response.status).toBe(404);
});
test("unreadable, oversized, and symlink sources are identified without exporting outside content", async () => {
  const root = await makeWorkspace();
  const outside = await mkdtemp(join(tmpdir(), "cc-export-outside-"));
  await writeFile(join(outside, "memory.md"), "## Tradeoffs\n- Outside private learning.\n");
  const rec = join(root, "aidlc/spaces/default/intents/260811-demo/construction/beta/code-generation");
  await symlink(join(outside, "memory.md"), join(rec, "memory.md"));
  await writeFile(join(root, "aidlc/spaces/default/memory/team.md"), "x".repeat(2 * 1024 * 1024 + 1));
  await writeFile(join(root, "aidlc/spaces/default/memory/org.md"), new Uint8Array([255, 254]));
  const data = await exportWorkspaceLearnings(root, new Date("2026-11-17T12:00:00Z"));
  expect(data.entries).toHaveLength(2);
  expect(data.issues).toHaveLength(3);
  expect(JSON.stringify(data)).not.toContain("Outside private learning");
});

test("a linked workflow root or space cannot import another workspace's memory", async () => {
  const outside = await makeWorkspace();
  const root = await mkdtemp(join(tmpdir(), "cc-export-linked-"));
  await symlink(join(outside, "aidlc"), join(root, "aidlc"));
  const linked = await exportWorkspaceLearnings(root, new Date());
  expect(linked.entries).toEqual([]);
  expect(linked.issues).toHaveLength(1);
  expect(linked.issues[0]?.source).toBe("aidlc");
  const local = await makeWorkspace();
  await symlink(join(outside, "aidlc/spaces/default"), join(local, "aidlc/spaces/linked"));
  const data = await exportWorkspaceLearnings(local, new Date());
  expect(data.entries.every(entry => entry.space.name === "default")).toBe(true);
  expect(data.issues.some(issue => issue.source.endsWith("/linked"))).toBe(true);
});

test("Engineering preserves multiline notes and redacts their continuation text", async () => {
  const root = await makeWorkspace({ questions: {
    "construction/beta/code-generation/memory.md": "## Tradeoffs\n- Keep the fallback.\n  It handles retries.\n\n  - Preserve the original key.\n  api_key=continuation-private-value\n- Another entry.\n",
  } });
  const data = await exportWorkspaceLearnings(root, new Date());
  const entry = data.entries.find(entry => entry.text.startsWith("Keep the fallback."))!;
  expect(entry.text).toContain("\n  It handles retries.\n\n  - Preserve the original key.");
  expect(entry.redacted).toBe(true);
  expect(entry.source.line).toBe(2);
  expect(JSON.stringify(data)).not.toContain("continuation-private-value");
  expect(data.entries.filter(entry => entry.scope === "stage")).toHaveLength(2);
});

test("cancelled Engineering exports stop instead of returning a successful partial file", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(exportWorkspaceLearnings(ws, new Date(), controller.signal)).rejects.toThrow();
});
