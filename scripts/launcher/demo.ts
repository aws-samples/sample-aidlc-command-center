// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { checked, writeJson, type RunCommand, type ViewMode } from "./runtime.ts";

/** A demo may reuse known demo data, but never populate an unrelated directory. */
export function demoDirectoryIsSafe(data: string) {
  if (!existsSync(data)) return;
  if (existsSync(join(data, "demo-audits/commerce/.leadership-demo-version")) ||
      existsSync(join(data, "demo-commits/commerce/.leadership-demo-version")) ||
      existsSync(join(data, ".launcher/demo.json"))) return;
  if (readdirSync(data).some(name => name !== ".launcher")) {
    throw new Error(`${basename(data)} already contains data. Choose an empty --data directory for the demo.`);
  }
}

export async function seedDemos(root: string, data: string, view: ViewMode, run: RunCommand, log: (text: string) => void) {
  const marker = join(data, ".launcher/demo.json");
  let seeded: { version?: number; portfolio?: boolean; engineering?: boolean; seeded?: boolean } = {};
  if (existsSync(marker)) {
    try { seeded = JSON.parse(readFileSync(marker, "utf8")); }
    catch { throw new Error(`Cannot read ${marker}. Choose a fresh --data directory for the demo.`); }
    if (!seeded || typeof seeded !== "object" || Array.isArray(seeded)) {
      throw new Error(`Invalid demo marker in ${data}. Choose a fresh --data directory for the demo.`);
    }
  }
  if (view !== "engineering" && !seeded.portfolio && !seeded.seeded) {
    log("Preparing the Portfolio demo repositories…");
    await checked(run, [process.execPath, "scripts/seed-leadership-demo.ts", data], { cwd: join(root, "portfolio") });
    seeded.portfolio = true;
    writeJson(marker, { ...seeded, version: 1 });
  }
  if (view === "portfolio") return undefined;
  const engineering = join(data, "engineering-demo");
  if (!existsSync(join(engineering, ".aidlc-demo"))) {
    log("Preparing the Engineering demo workspaces…");
    await checked(run, [process.execPath, "scripts/seed-demo.ts", engineering], { cwd: join(root, "engineering") });
  } else if (!existsSync(join(engineering, "dashboard.json"))) {
    throw new Error(`Demo settings are missing from ${engineering}. Choose a fresh --data directory; existing files were kept.`);
  }
  if (!seeded.engineering) writeJson(marker, { ...seeded, version: 1, engineering: true });
  return join(engineering, "dashboard.json");
}
