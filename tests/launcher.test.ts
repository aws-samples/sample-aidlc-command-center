// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkRuntime, parseLaunchOptions, readTokenFile } from "../scripts/launch.ts";
import { demoDirectoryIsSafe, seedDemos } from "../scripts/launcher/demo.ts";
import { acquireLock, commandRunner, type ViewMode } from "../scripts/launcher/runtime.ts";
import { startViews } from "../scripts/launcher/views.ts";

const ROOT = resolve(import.meta.dir, "..");
const directories: string[] = [];
const stops: (() => void)[] = [];
function directory() {
  const path = mkdtempSync(join(tmpdir(), "aidlc-launcher-test-"));
  directories.push(path);
  return path;
}
const log = () => {};
afterEach(() => {
  for (const stop of stops.splice(0).reverse()) stop();
  for (const path of directories.splice(0)) rmSync(path, { recursive: true, force: true });
});
function options(view: ViewMode = "both") {
  const path = directory();
  return {
    view, data: join(path, "data"), config: join(path, "dashboard.json"), uiDir: join(path, "ui"),
    port: 0, engineeringPort: 0, background: false, log,
  };
}
function engineeringApi(base: string, endpoint: string) {
  const url = new URL(base);
  url.pathname = endpoint;
  return url;
}

describe("one installation, three launch choices", () => {
  test("defaults to both and accepts each view with a matching demo", () => {
    expect(parseLaunchOptions([]).view).toBe("both");
    for (const view of ["engineering", "portfolio", "both"] as const) {
      const parsed = parseLaunchOptions(["--view", view, "--demo", "--port", "0", "--no-open"]);
      expect(parsed.view).toBe(view);
      expect(parsed.demo).toBe(true);
      expect(parsed.port).toBe(0);
      expect(parsed.open).toBe(false);
    }
    expect(() => parseLaunchOptions(["--view", "unknown"])).toThrow("--view must be");
    expect(() => parseLaunchOptions(["--port", "65536"])).toThrow("--port");
    expect(() => parseLaunchOptions(["--data", " "])).toThrow("cannot be empty");
  });

  test("rejects combinations that would silently ignore project settings or mix real data with a demo", () => {
    for (const flag of ["--root", "--pin", "--config"]) {
      expect(() => parseLaunchOptions(["--demo", flag, "/projects"])).toThrow("Demo mode");
      expect(() => parseLaunchOptions(["--view", "portfolio", flag, "/projects"])).toThrow("require the Engineering view");
    }
    expect(() => parseLaunchOptions(["--view", "engineering", "--port", "0", "--engineering-port", "0"])).toThrow("not both");
    expect(() => parseLaunchOptions(["--host", "0.0.0.0"])).toThrow();
    expect(() => checkRuntime("1.3.13")).toThrow("too old");
    expect(() => checkRuntime("1.3.14")).not.toThrow();
  });

  test("Engineering alone serves its authenticated API without opening Portfolio storage", async () => {
    const settings = options("engineering");
    const views = await startViews(settings);
    stops.push(views.stop);
    expect(views.engineeringUrl).toBeTruthy();
    expect(views.portfolioUrl).toBeUndefined();
    expect(existsSync(settings.data)).toBe(false);
    expect((await fetch(engineeringApi(views.engineeringUrl!, "/api/home"))).status).toBe(200);
    const denied = new URL("/api/home", views.engineeringUrl);
    expect((await fetch(denied)).status).toBe(401);
  });

  test("Portfolio alone has no Engineering link and never loads its settings", async () => {
    const settings = options("portfolio");
    mkdirSync(settings.config); // Loading this as a settings file would be an error.
    const views = await startViews(settings);
    stops.push(views.stop);
    expect(views.engineeringUrl).toBeUndefined();
    const session = await (await fetch(new URL("/api/session", views.portfolioUrl))).json() as any;
    expect(session.links?.engineering).toBeUndefined();
    expect((await fetch(new URL("/health", views.portfolioUrl))).status).toBe(200);
  });

  test("both views use the current access token and retain existing Engineering preferences", async () => {
    const settings = options();
    const original = {
      version: 1, roots: ["/existing/root"], pins: [], hidden: ["/existing/hidden"],
      repos: ["https://github.com/example/project"], theme: "dark", settings: { scanTranscripts: false },
    };
    writeFileSync(settings.config, JSON.stringify(original));
    const first = await startViews({ ...settings, roots: ["/existing/root", "/new/root"] });
    stops.push(first.stop);
    const session = await (await fetch(new URL("/api/session", first.portfolioUrl))).json() as any;
    expect(session.links.engineering).toBe(first.engineeringUrl);
    expect(JSON.parse(readFileSync(settings.config, "utf8"))).toEqual({ ...original, roots: ["/existing/root", "/new/root"] });
    const firstToken = new URL(first.engineeringUrl!).searchParams.get("t");
    first.stop();
    const second = await startViews(settings);
    stops.push(second.stop);
    expect(new URL(second.engineeringUrl!).searchParams.get("t")).not.toBe(firstToken);
    const current = await (await fetch(new URL("/api/session", second.portfolioUrl))).json() as any;
    expect(current.links.engineering).toBe(second.engineeringUrl);
  });

  test("an explicit occupied Portfolio port stops the partially started Engineering server", async () => {
    const occupied = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("existing service") });
    stops.push(() => occupied.stop(true));
    const reserved = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const engineeringPort = reserved.port!;
    reserved.stop(true);
    const settings = options();
    await expect(startViews({ ...settings, port: occupied.port!, engineeringPort })).rejects.toMatchObject({ code: "EADDRINUSE" });
    const rebound = Bun.serve({ hostname: "127.0.0.1", port: engineeringPort, fetch: () => new Response() });
    stops.push(() => rebound.stop(true));
    expect(await (await fetch(occupied.url)).text()).toBe("existing service");
    // A failed start must also release storage handles so the same data can be reopened.
    const retry = await startViews(settings);
    stops.push(retry.stop);
    expect((await fetch(new URL("/health", retry.portfolioUrl))).status).toBe(200);
  });
});

describe("demo and startup lifecycle", () => {
  test("a data directory cannot be opened by a second launcher", () => {
    const data = directory();
    const unlock = acquireLock(data);
    stops.push(unlock);
    expect(() => acquireLock(data)).toThrow("already using");
    unlock();
    const retry = acquireLock(data);
    stops.push(retry);
  });

  test("unrelated files are preserved when a directory is refused for demo use", () => {
    const data = directory();
    writeFileSync(join(data, "project.txt"), "keep my work");
    expect(() => demoDirectoryIsSafe(data)).toThrow("already contains data");
    expect(readFileSync(join(data, "project.txt"), "utf8")).toBe("keep my work");
  });

  test("changing from Engineering demo to both seeds only the missing demo and preserves edits", async () => {
    const data = directory(), run = commandRunner(new AbortController().signal);
    const config = (await seedDemos(ROOT, data, "engineering", run, log))!;
    expect(existsSync(join(data, "demo-audits"))).toBe(false);
    const preferences = JSON.parse(readFileSync(config, "utf8"));
    preferences.theme = "dark";
    writeFileSync(config, JSON.stringify(preferences));
    const sentinel = join(data, "engineering-demo/workspaces/payments-platform/my-demo-note.txt");
    writeFileSync(sentinel, "keep this demo edit");
    demoDirectoryIsSafe(data);
    expect(await seedDemos(ROOT, data, "both", run, log)).toBe(config);
    expect(existsSync(join(data, "demo-audits"))).toBe(true);
    expect(readFileSync(sentinel, "utf8")).toBe("keep this demo edit");
    expect(JSON.parse(readFileSync(config, "utf8")).theme).toBe("dark");
    await seedDemos(ROOT, data, "portfolio", run, log);
    expect(readFileSync(sentinel, "utf8")).toBe("keep this demo edit");
  }, 30_000);

  test("stopping startup terminates its in-flight child", async () => {
    const path = join(directory(), "child.pid"), controller = new AbortController();
    const result = commandRunner(controller.signal)([process.execPath, "-e",
      'await Bun.write(process.argv[1], String(process.pid)); setInterval(() => {}, 1000);', path])
      .then(() => null, error => error);
    const deadline = Date.now() + 3_000;
    while (!existsSync(path) && Date.now() < deadline) await Bun.sleep(10);
    controller.abort();
    expect(await result).toBeInstanceOf(Error);
    expect(existsSync(path)).toBe(true);
    const pid = Number(readFileSync(path, "utf8"));
    expect(() => process.kill(pid, 0)).toThrow();
  });
});

describe("fixed Engineering token file", () => {
  const strong = "A".repeat(16) + "b_-9".repeat(4);
  const file = (body: string, mode: number) => {
    const dir = mkdtempSync(join(tmpdir(), "cc-token-")); directories.push(dir);
    const path = join(dir, "token"); writeFileSync(path, body, { mode }); return path;
  };
  test("is optional", () => expect(readTokenFile(undefined)).toBeUndefined());
  test("reads an owner-only strong token", () => expect(readTokenFile(file(strong + "\n", 0o600))).toBe(strong));
  test("rejects a file others can read", () => expect(() => readTokenFile(file(strong, 0o644))).toThrow("readable only by you"));
  test("rejects a weak or malformed token", () => {
    expect(() => readTokenFile(file("short", 0o600))).toThrow("at least 32");
    expect(() => readTokenFile(file(strong + " spaces inside", 0o600))).toThrow("at least 32");
  });
  test("fails closed when the file is missing", () => expect(() => readTokenFile(join(tmpdir(), "cc-no-such-token"))).toThrow());
});
