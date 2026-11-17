#!/usr/bin/env bun
// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { InterfaceChanged, Interrupted } from "./directive.ts";
import { installedRuntime, machineSettings, ScenarioProject } from "./env.ts";
import { runScenario } from "./scenario.ts";
import { checkDrift } from "./drift.ts";
import { checkEngineering } from "./check-engineering.ts";
import { checkPortfolio } from "./check-portfolio.ts";
import { printTable, writeReport, type Row } from "./report.ts";
import { buildEngineering, startViews } from "../scripts/launcher/views.ts";
import { commandRunner } from "../scripts/launcher/runtime.ts";

const ROOT = resolve(import.meta.dir, "..");
const keep = process.argv.includes("--keep");
const rows: Row[] = []; const report: Record<string, unknown> = { startedAt: new Date().toISOString() };
const created: string[] = [];
let views: Awaited<ReturnType<typeof startViews>> | undefined;
const controller = new AbortController();
let browserProcess: Bun.Subprocess<"ignore", "pipe", "pipe"> | undefined;
const cleanup = () => {
  try { browserProcess?.kill(); } catch {}
  views?.stop();
  if (!keep) for (const dir of created) rmSync(dir, { recursive: true, force: true });
};
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => { controller.abort(); cleanup(); process.exit(signal === "SIGINT" ? 130 : 143); });
}
const BROWSER_TIMEOUT_MS = 5 * 60 * 1000;

let exit = 0;
let recorded = false; // the failure that ended the run already has its own row
try {
  // 1. Preflight
  let runtime;
  try {
    for (const tool of ["git", "aidlc", "node"]) if (!Bun.which(tool)) throw new Error(`${tool} is not on PATH`);
    const chrome = Bun.spawnSync(["node", "-e", '(async () => { const { chromium } = require("@playwright/test"); const b = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL || "chrome", headless: true }); await b.close(); })().catch(e => { console.error(String(e.message).split("\\n")[0]); process.exit(1); })'],
      { cwd: ROOT, stdout: "pipe", stderr: "pipe", timeout: 60_000 });
    if (chrome.exitCode !== 0) throw new Error(`Chrome is not usable by Playwright: ${chrome.stderr.toString().split("\n").find(l => l.trim()) ?? "launch failed"}`);
    runtime = installedRuntime();
    rows.push({ check: "preflight", state: "pass", reason: `AI-DLC ${runtime.version}` });
    const machine = machineSettings();
    report.machineSettings = machine;
    rows.push(!machine.present ? { check: "machine settings", state: "pass", reason: "none" }
      : machine.error ? { check: "machine settings", state: "warn", reason: `${machine.path} is unreadable: ${machine.error}` }
      : machine.flagged.length ? { check: "machine settings", state: "warn", reason: `${machine.path} sets ${machine.flagged.join(", ")}; it applies to the scenario too` }
      : { check: "machine settings", state: "pass", reason: `${machine.path} present, no guard or bypass keys` });
  } catch (error) {
    rows.push({ check: "preflight", state: "fail", reason: String((error as Error).message) }); exit = 2; recorded = true; throw error;
  }
  report.aidlcVersion = runtime.version;
  const out = join(ROOT, "qa/e2e", runtime.version);
  rmSync(join(out, "browser-failure.png"), { force: true }); // a stale failure screenshot from an earlier run

  // 2. Scenario
  let project: ScenarioProject | undefined;
  let ledger;
  try {
    project = ScenarioProject.create(runtime.shell); created.push(project.dir);
    ledger = runScenario(project, runtime.version);
    rows.push({ check: "scenario", state: "pass", reason: `${ledger.intentDir}: ${ledger.completed.length} approvals, units ${ledger.units.join(", ")}` });
    report.ledger = ledger;
  } catch (error) {
    if (error instanceof Interrupted) throw error;
    const changed = error instanceof InterfaceChanged;
    rows.push({ check: "scenario", state: "fail", reason: changed ? `AI-DLC interface changed at ${(error as InterfaceChanged).step}` : String(error) });
    report.scenarioError = { message: String(error), call: changed ? (error as InterfaceChanged).call : null, lastCalls: project?.calls.slice(-5) ?? [] };
    exit = 1; recorded = true; throw error;
  }

  // 3. Drift
  const record = join(project.dir, "aidlc/spaces/default/intents", ledger.intentDir);
  const drift = checkDrift(project.auditText(), readFileSync(join(record, "aidlc-state.md"), "utf8"), ledger.totalStages);
  report.drift = drift;
  rows.push({ check: "format drift", state: drift.failures.length ? "fail" : drift.warnings.length ? "warn" : "pass",
    reason: [...drift.failures, ...drift.warnings].join("; ") || "all event types and state fields known" });
  if (drift.failures.length) exit = 1;

  // 4-5. Data-level checks
  const portfolioData = mkdtempSync(join(tmpdir(), "aidlc-e2e-portfolio-")); created.push(portfolioData);
  const engineering = await checkEngineering(ledger);
  const portfolio = await checkPortfolio(ledger, portfolioData);
  report.engineering = engineering; report.portfolio = portfolio;
  for (const check of [engineering, portfolio]) {
    rows.push({ check: check.name, state: check.mismatches.length ? "fail" : "pass",
      reason: check.mismatches.length ? check.mismatches.map(m => `${m.field}: expected ${JSON.stringify(m.expected)}, got ${JSON.stringify(m.actual)}`).join("; ")
        : `matches the ledger${check.notChecked.length ? ` (not exposed: ${check.notChecked.join(", ")})` : ""}` });
    if (check.mismatches.length) exit = 1;
  }

  // 6. Browser
  const scratch = mkdtempSync(join(tmpdir(), "aidlc-e2e-views-")); created.push(scratch);
  const config = join(scratch, "dashboard.json"); const uiDir = join(scratch, "engineering-ui");
  views = await startViews({ data: portfolio.data, view: "both", config, uiDir, pins: [project.dir], port: 0, engineeringPort: 0, background: false, log: () => {} });
  await buildEngineering(ROOT, uiDir, views.portfolioUrl, commandRunner(controller.signal), () => {});
  browserProcess = Bun.spawn(["node", "e2e/browser.mjs", views.portfolioUrl!, views.engineeringUrl!, out, ledger.intentDir.replace(/^\d+-/, ""), ledger.learning.text], { cwd: ROOT, stdout: "pipe", stderr: "pipe" });
  // Async spawn: the servers run in this process, so a blocking spawn would starve them.
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; browserProcess?.kill(); }, BROWSER_TIMEOUT_MS);
  const [browserOut, browserErr] = await Promise.all([new Response(browserProcess.stdout).text(), new Response(browserProcess.stderr).text(), browserProcess.exited]);
  clearTimeout(timer);
  const result = timedOut ? { passed: false, error: `browser pass timed out after ${BROWSER_TIMEOUT_MS / 1000}s` }
    : (() => { try { return JSON.parse(browserOut.trim().split("\n").at(-1)!); } catch { return { passed: false, error: browserErr || browserOut }; } })();
  report.browser = result;
  rows.push({ check: "browser", state: result.passed ? "pass" : "fail", reason: result.passed ? `${result.checks.length} pages, no page errors` : String(result.error ?? JSON.stringify(result.errors)) });
  if (!result.passed) exit = 1;

  report.finishedAt = new Date().toISOString();
  console.log(`Report: ${writeReport(out, report)}`);
} catch (error) {
  report.runError = String((error as Error)?.stack ?? error);
  const interrupted = error instanceof Interrupted;
  if (interrupted) { rows.push({ check: "run", state: "fail", reason: "interrupted" }); exit = 130; }
  else if (!recorded) rows.push({ check: "run", state: "fail", reason: String(error) });
  exit = exit || 1;
  try {
    if (report.aidlcVersion) console.log(`Report: ${writeReport(join(ROOT, "qa/e2e", String(report.aidlcVersion)), report)}`);
  } catch (writeError) { console.error(`Could not write report: ${writeError}`); }
} finally {
  printTable(rows);
  if (keep && created.length) console.log(`Kept: ${created.join(" ")}`);
  cleanup();
}
process.exit(exit);
