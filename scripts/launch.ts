#!/usr/bin/env bun
// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { acquireLock, commandRunner, ensureDependencies, message, openBrowser, type ViewMode } from "./launcher/runtime.ts";
import { demoDirectoryIsSafe, seedDemos } from "./launcher/demo.ts";

const ROOT = resolve(import.meta.dir, "..");
export interface LaunchOptions {
  view: ViewMode; demo: boolean; data?: string; config?: string; roots: string[]; pins: string[];
  port?: number; engineeringPort?: number; open: boolean; json: boolean; help: boolean;
}
export function parseLaunchOptions(args: string[]): LaunchOptions {
  const { values: v, positionals } = parseArgs({ args, allowPositionals: true, strict: true, options: {
    view: { type: "string", default: "both" }, demo: { type: "boolean" }, data: { type: "string" }, config: { type: "string" },
    root: { type: "string", multiple: true }, pin: { type: "string", multiple: true },
    port: { type: "string" }, "engineering-port": { type: "string" },
    "no-open": { type: "boolean" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" },
  } });
  if (positionals.length > 1 || positionals.length && (!v.demo || v.data)) {
    throw new Error("Use --data <directory>, or bun run demo <directory>.");
  }
  if (v.demo && (v.config || v.root?.length || v.pin?.length)) {
    throw new Error("Demo mode uses its own Engineering settings. Use bun start with --root, --pin, or --config for your projects.");
  }
  if (!["engineering", "portfolio", "both"].includes(v.view!)) {
    throw new Error("--view must be engineering, portfolio, or both.");
  }
  if (v.view === "portfolio" && (v.config || v.root?.length || v.pin?.length || v["engineering-port"])) {
    throw new Error("--config, --root, --pin, and --engineering-port require the Engineering view. Use --view both to start it too.");
  }
  if (v.view === "engineering" && v.port !== undefined && v["engineering-port"] !== undefined) {
    throw new Error("For Engineering only, use --port or --engineering-port, not both.");
  }
  const path = (value: string | undefined) => {
    if (value === undefined) return undefined;
    if (!value.trim()) throw new Error("A directory or config path cannot be empty.");
    return resolve(value.startsWith("~/") ? join(homedir(), value.slice(2)) : value);
  };
  const port = (value: string | undefined, flag: string) => {
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value) || Number(value) > 65535) throw new Error(`${flag} must be an integer from 0 to 65535.`);
    return Number(value);
  };
  return {
    view: v.view as ViewMode, demo: !!v.demo, data: path(v.data ?? positionals[0]), config: path(v.config),
    roots: (v.root ?? []).map(value => path(value)!), pins: (v.pin ?? []).map(value => path(value)!),
    port: port(v.port, "--port"), engineeringPort: port(v["engineering-port"], "--engineering-port"),
    open: !v["no-open"], json: !!v.json, help: !!v.help,
  };
}

/**
 * A fixed Engineering access token, for a long-running service whose URL should survive restarts.
 * The file must be readable only by its owner; anything weaker or malformed stops the launch.
 */
export function readTokenFile(path: string | undefined): string | undefined {
  if (!path) return undefined;
  const info = statSync(path);
  if (!info.isFile() || (info.mode & 0o077) !== 0) throw new Error(`${path} must be a regular file readable only by you (chmod 600).`);
  const token = readFileSync(path, "utf8").trim();
  if (!/^[A-Za-z0-9_-]{32,}$/.test(token)) throw new Error(`${path} must contain one token of at least 32 base64url characters.`);
  return token;
}

export function checkRuntime(version: string) {
  const [major, minor, patch] = version.split(".").map(value => parseInt(value, 10));
  if (major > 1 || major === 1 && (minor > 3 || minor === 3 && patch >= 14)) return;
  throw new Error(`Bun ${version} is too old. Both views require Bun 1.3.14 or later. Check bun --version after updating Bun.`);
}

export const HELP = `AI-DLC Command Center — one install, three ways to run

  bun install --frozen-lockfile --registry=https://registry.npmjs.org

                        Your projects              Sample demo
  Engineering only      bun run start:engineering   bun run demo:engineering
  Portfolio only        bun run start:portfolio     bun run demo:portfolio
  Both views            bun start                   bun run demo

  --view <choice>             engineering, portfolio, or both (default both)
  --demo                      Use separate illustrative demo data
  --data <directory>          Data and build cache (default .data-demo for demos, .data otherwise)
  --config <file>             Engineering settings for your projects
  --root <directory>          Add a discovery root (repeatable, saved by Engineering)
  --pin <directory>           Pin a local project (repeatable, saved by Engineering)
  --port <n>                  Portfolio port, or Engineering port when running it alone; 0 = available
  --engineering-port <n>      Engineering port; 0 selects an available port
  --no-open                   Print URLs without opening the browser
  --json                      Print ready JSON; progress goes to stderr

Requires Git and Bun 1.3.14 or later. One root install covers all three choices.
Startup builds Engineering when selected and links the views when both are running.
Ctrl+C stops the selected view(s). Switch choices by stopping and running another command.
Add local projects with --root /path/to/projects or --pin /path/to/project.
Connect publishing repositories in Portfolio → Workspaces → Connect your organization.
`;

export async function launch(args: string[]) {
  const options = parseLaunchOptions(args);
  if (options.help) { console.log(HELP); return; }
  checkRuntime(Bun.version);
  if (!Bun.which("git")) throw new Error("Git is required to run Command Center.");
  ensureDependencies(ROOT);
  const engineeringToken = readTokenFile(process.env.AIDLC_ENGINEERING_TOKEN_FILE);
  const data = options.data ?? join(ROOT, options.demo ? ".data-demo" : ".data");
  if (options.demo) demoDirectoryIsSafe(data);
  const log = (text: string) => console.error(text);
  const controller = new AbortController();
  const run = commandRunner(controller.signal);
  let views: Awaited<ReturnType<typeof import("./launcher/views.ts").startViews>> | undefined;
  let unlock: (() => void) | undefined;
  let finish: () => void = () => {};
  const done = new Promise<void>(resolve => { finish = resolve; });
  const stop = () => { controller.abort(); views?.stop(); finish(); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    unlock = acquireLock(data);
    const config = options.demo ? await seedDemos(ROOT, data, options.view, run, log)
      : options.view === "portfolio" ? undefined
      : options.config ?? process.env.AIDLC_DASHBOARD_CONFIG ?? join(homedir(), ".aidlc/dashboard.json");
    const uiDir = join(data, ".launcher/engineering-ui");
    const portfolioUiDir = join(data, ".launcher/portfolio-ui");
    const { startViews, buildEngineering, buildPortfolio } = await import("./launcher/views.ts");
    if (options.view !== "engineering") await buildPortfolio(ROOT, portfolioUiDir, run, log);
    controller.signal.throwIfAborted();
    views = await startViews({ data, view: options.view, config, uiDir, portfolioUiDir, roots: options.roots, pins: options.pins,
      port: options.port, engineeringPort: options.engineeringPort, engineeringToken, log });
    if (views.engineeringUrl) await buildEngineering(ROOT, uiDir, views.portfolioUrl, run, log);
    controller.signal.throwIfAborted();
    log(`\nAI-DLC Command Center is ready.\n${[
      views.engineeringUrl && `Engineering ${views.engineeringUrl}`,
      views.portfolioUrl && `Portfolio   ${views.portfolioUrl}`,
    ].filter(Boolean).join("\n")}\n\nPress Ctrl+C to stop Command Center.`);
    if (options.demo) log("Illustrative sample data. No organization or model credentials are needed.");
    if (options.json) console.log(JSON.stringify({ ready: true, view: options.view, mode: options.demo ? "demo" : "projects",
      portfolio: views.portfolioUrl, engineering: views.engineeringUrl, data, config }));
    if (options.open) await openBrowser((views.portfolioUrl ?? views.engineeringUrl)!, log);
    await done;
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    views?.stop();
    unlock?.();
    process.removeListener("SIGINT", stop);
    process.removeListener("SIGTERM", stop);
  }
}

if (import.meta.main) {
  try { await launch(process.argv.slice(2)); }
  catch (error) { console.error(`Could not start Command Center: ${message(error)}\nRun bun start --help for options.`); process.exitCode = 1; }
}
