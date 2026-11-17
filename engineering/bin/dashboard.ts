#!/usr/bin/env bun
// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// AI-DLC Command Center launcher: `bun command-center/bin/dashboard.ts [dashboard] [flags]`.
import { join, resolve, sep } from "node:path";
import { CONFIG_PATH, loadConfig, saveConfig, type Config } from "../server/config";
import { startServer } from "../server/index";

export interface LaunchArgs { port: number; open: boolean; json: boolean; roots: string[]; pins: string[]; config: string }

export function parseArgs(argv: string[]): LaunchArgs {
  const o: LaunchArgs = { port: 0, open: true, json: false, roots: [], pins: [], config: process.env.AIDLC_DASHBOARD_CONFIG ?? CONFIG_PATH };
  const value = (i: number, flag: string): string => {
    const v = argv[i];
    if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "dashboard" && i === 0) continue; // the AIDLC dispatcher passes its verb through
    else if (a === "--port") {
      const v = value(++i, a); const n = Number(v);
      if (!/^\d+$/.test(v) || n > 65535) throw new Error("--port must be an integer 0-65535");
      o.port = n;
    } else if (a === "--no-open") o.open = false;
    else if (a === "--json") o.json = true;
    else if (a === "--root") o.roots.push(resolve(value(++i, a)));
    else if (a === "--pin") o.pins.push(resolve(value(++i, a)));
    else if (a === "--config") o.config = resolve(value(++i, a));
    else throw new Error(`unknown argument ${a}`);
  }
  return o;
}

const covers = (root: string, p: string) => p === root || p.startsWith(root.endsWith(sep) ? root : root + sep);

/** Folds this run's --root/--pin into `cfg`, and auto-pins `cwd` when it is an AIDLC project not already covered. Returns whether `cfg` changed. */
export async function applyLaunch(cfg: Config, a: LaunchArgs, cwd: string): Promise<boolean> {
  let changed = false;
  for (const r of a.roots) if (!cfg.roots.includes(r)) { cfg.roots.push(r); changed = true; }
  for (const p of a.pins) if (!cfg.pins.includes(p)) { cfg.pins.push(p); changed = true; }
  const here = resolve(cwd);
  if (await Bun.file(join(here, "aidlc/active-space")).exists() && !cfg.pins.includes(here) && !cfg.roots.some((r) => covers(resolve(r), here))) { cfg.pins.push(here); changed = true; }
  return changed;
}

function openBrowser(url: string): void {
  const cmd = process.platform === "darwin" ? ["open", url] : process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  try { Bun.spawn(cmd, { stdout: "ignore", stderr: "ignore" }); } catch { /* no opener available; the URL is printed */ }
}

if (import.meta.main) {
  let a: LaunchArgs;
  try { a = parseArgs(process.argv.slice(2)); } catch (e) {
    console.error(`aidlc dashboard: ${(e as Error).message}\nUsage: dashboard [--port <n>] [--no-open] [--root <dir>]... [--pin <dir>]... [--json] [--config <file>]`);
    process.exit(2);
  }
  const cfg = await loadConfig(a.config);
  if (await applyLaunch(cfg, a, process.cwd())) await saveConfig(cfg, a.config).catch((e) => console.error(`aidlc dashboard: settings not saved: ${(e as Error).message}`));
  let s: Awaited<ReturnType<typeof startServer>>;
  try { s = await startServer({ port: a.port, config: cfg, configPath: a.config }); } catch (e) {
    console.error(`Could not start the Command Center: ${(e as Error).message}`);
    process.exit(1);
  }
  if (a.json) console.log(JSON.stringify({ url: s.url, port: s.port }));
  else console.log(`AI-DLC Command Center → ${s.url}\nPress Ctrl-C to stop.`);
  if (a.open) openBrowser(s.url);
  const quit = () => { s.stop(); process.exit(0); };
  process.on("SIGINT", quit); process.on("SIGTERM", quit);
}
