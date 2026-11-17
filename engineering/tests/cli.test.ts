// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { applyLaunch, parseArgs } from "../bin/dashboard";
import type { Config } from "../server/config";

const empty = (): Config => ({ version: 1, roots: [], pins: [], hidden: [], repos: [], theme: "auto" });

test("flags", () => {
  expect(parseArgs(["--port", "0", "--no-open", "--root", "/a", "--pin", "/b", "--json"])).toEqual({ port: 0, open: false, json: true, roots: ["/a"], pins: ["/b"], config: expect.any(String) });
  expect(() => parseArgs(["--bogus"])).toThrow("unknown argument --bogus");
});

test("defaults, a leading dispatcher verb, and --config", () => {
  expect(parseArgs([])).toMatchObject({ port: 0, open: true, json: false, roots: [], pins: [] });
  expect(parseArgs(["dashboard", "--no-open"]).open).toBe(false);
  expect(parseArgs(["--config", "rel/c.json"]).config).toBe(resolve("rel/c.json"));
  expect(parseArgs(["--root", "rel"]).roots).toEqual([resolve("rel")]);
});

test("bad or missing flag values are refused", () => {
  expect(() => parseArgs(["--port"])).toThrow("--port needs a value");
  expect(() => parseArgs(["--port", "abc"])).toThrow("--port must be an integer 0-65535");
  expect(() => parseArgs(["--port", "70000"])).toThrow("--port must be an integer 0-65535");
  expect(() => parseArgs(["--root"])).toThrow("--root needs a value");
  expect(() => parseArgs(["--pin", "--json"])).toThrow("--pin needs a value");
});

test("--root/--pin are added once; an AIDLC cwd is auto-pinned unless already covered", async () => {
  const proj = await mkdtemp(join(tmpdir(), "cc-proj-"));
  await mkdir(join(proj, "aidlc"), { recursive: true }); await writeFile(join(proj, "aidlc/active-space"), "default\n");
  const a = parseArgs(["--root", "/r", "--pin", "/p"]);
  const cfg = empty();
  expect(await applyLaunch(cfg, a, proj)).toBe(true);
  expect(cfg).toMatchObject({ roots: ["/r"], pins: ["/p", proj] });
  expect(await applyLaunch(cfg, a, proj)).toBe(false); // idempotent
  // Covered by a root: not pinned. A sibling sharing the prefix is not "covered".
  const c2 = { ...empty(), roots: [join(proj, "..")] };
  expect(await applyLaunch(c2, parseArgs([]), proj)).toBe(false);
  const c3 = { ...empty(), roots: [proj.slice(0, -2)] };
  expect(await applyLaunch(c3, parseArgs([]), proj)).toBe(true);
  expect(c3.pins).toEqual([proj]);
  // Not an AIDLC project: nothing to pin.
  const c4 = empty();
  expect(await applyLaunch(c4, parseArgs([]), await mkdtemp(join(tmpdir(), "cc-plain-")))).toBe(false);
  expect(c4.pins).toEqual([]);
});

test("the launcher serves and prints {url,port} with --json, without opening a browser", async () => {
  const dir = await mkdtemp(join(tmpdir(), "cc-cli-"));
  const p = Bun.spawn(["bun", join(import.meta.dir, "../bin/dashboard.ts"), "dashboard", "--json", "--no-open", "--config", join(dir, "c.json")], { cwd: dir, stdout: "pipe", stderr: "pipe" });
  try {
    const reader = p.stdout.getReader(); let out = "";
    while (!out.includes("\n")) { const { value, done } = await reader.read(); if (done) break; out += new TextDecoder().decode(value); }
    const j = JSON.parse(out.trim());
    expect(j.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?t=/);
    const r = await fetch(j.url.replace("/?t=", "/api/home?t="));
    expect(r.status).toBe(200);
    expect((await r.json()).workspaces).toEqual([]);
  } finally { p.kill("SIGINT"); await p.exited; }
});

test("a port already in use is reported and exits 1", async () => {
  const busy = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("") });
  const dir = await mkdtemp(join(tmpdir(), "cc-cli-"));
  try {
    const p = Bun.spawn(["bun", join(import.meta.dir, "../bin/dashboard.ts"), "--no-open", "--port", String(busy.port), "--config", join(dir, "c.json")], { cwd: dir, stdout: "pipe", stderr: "pipe" });
    expect(await p.exited).toBe(1);
    expect(await new Response(p.stderr).text()).toContain("Could not start the Command Center:");
  } finally { busy.stop(true); }
});
