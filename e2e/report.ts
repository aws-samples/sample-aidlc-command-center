// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type Row = { check: string; state: "pass" | "warn" | "fail" | "skipped"; reason: string };

export function printTable(rows: Row[]) {
  const mark = { pass: "PASS", warn: "WARN", fail: "FAIL", skipped: "SKIP" };
  const width = Math.max(0, ...rows.map(r => r.check.length));
  console.log("");
  for (const r of rows) console.log(`${mark[r.state]}  ${r.check.padEnd(width)}  ${r.reason}`);
  console.log("");
}

export function writeReport(dir: string, report: unknown) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "report.json");
  writeFileSync(path, JSON.stringify(report, null, 2) + "\n");
  return path;
}
