// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { chromium, expect } from "@playwright/test";
import { appendFile, mkdir, mkdtemp, readdir, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";

await mkdir("qa", { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1512, height: 982 }, deviceScaleFactor: 1 });
const errors = [];
const checks = [];
let child;
page.on("pageerror", e => errors.push(e.message));
page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
try {
  await page.goto(process.env.AIDLC_DASHBOARD_URL ?? "http://127.0.0.1:4380", { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Delivery overview", exact: true }).waitFor();
  await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeHidden();
  checks.push("Local session hides shared-mode sign-out");
  await page.screenshot({ path: "qa/portfolio.png", fullPage: true });
  await page.getByLabel("Projects", { exact: true }).selectOption("scientific-calculator");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  checks.push("Project filter applies to real portfolio rows and counts");
  await page.getByRole("button", { name: "Scientific Calculator API", exact: true }).click();
  await page.getByRole("heading", { name: "Scientific Calculator API", exact: true }).waitFor();
  await expect(page.getByText("3h 55m 42s", { exact: true })).toBeVisible();
  await expect(page.getByText("3m 24s", { exact: true })).toBeVisible();
  await page.screenshot({ path: "qa/workflow.png", fullPage: true });
  checks.push("Calculator workflow and gate durations are visible from real evidence");
  await page.getByRole("button", { name: "View evidence ↗", exact: true }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("STAGE_STARTED");
  await page.screenshot({ path: "qa/evidence.png" });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  checks.push("Evidence detail opens with actual boundary records and closes by keyboard");
  const views = [
    ["Stages & timeline", "Stage timing", "2h 39m 42s", "timeline"],
    ["Units & bolts", "Units & planned bolts", "No unit boundaries recorded", "units-unavailable"],
    ["Gates & reviews", "Approval gates", "Reviews", "gates"],
    ["Sensors", "Sensor invocations", "Verified Pass", "sensors"],
    ["Sessions", "Session history", "End Only", "sessions"],
    ["Artifacts", "Artifact history", "Recorded revision", "artifacts"],
    ["Audit", "Audit explorer", "Original event", "audit"]
  ];
  for (const [tab, heading, text, file] of views) {
    await page.getByRole("link", { name: tab, exact: true }).click();
    await page.getByRole("heading", { name: new RegExp("^" + heading.replace(/[&]/g, "\\&")) }).waitFor();
    await expect(page.locator("#content")).toContainText(text, { ignoreCase: true });
    await page.screenshot({ path: `qa/${file}.png` });
    const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    expect(fits).toBe(true);
    checks.push(`${tab}: live content and no page-level horizontal overflow`);
  }
  await page.getByLabel("Event type", { exact: true }).selectOption("SENSOR_FAILED");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(4);
  checks.push("Audit type filter finds the four recorded sensor failures");
  await page.getByRole("link", { name: "Timing reports", exact: true }).click();
  await page.getByRole("heading", { name: "Timing reports", exact: true }).waitFor();
  await expect(page.getByText("3h 55m 42s", { exact: true }).first()).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "↓ Download CSV", exact: true }).click();
  const download = await downloadPromise;
  await download.saveAs("qa/calculator-report.csv");
  checks.push("Scoped report download works through the browser");
  await page.screenshot({ path: "qa/reports.png", fullPage: true });
  await page.getByRole("link", { name: "Sources & collection", exact: true }).click();
  await page.getByRole("heading", { name: "Sources & collection", exact: true }).waitFor();
  await expect(page.locator("#content")).toContainText("Scientific Calculator API");
  await page.getByRole("button", { name: "＋ Connect source", exact: true }).click();
  await expect(page.getByLabel("Audit file or intent directory")).toBeVisible();
  await page.keyboard.press("Escape");
  checks.push("Source setup dialog and keyboard dismissal work");
  await page.screenshot({ path: "qa/sources.png" });
  // Explicitly visit a synthetic project to verify families missing from the
  // calculator audit. The fixture's labels remain visible throughout.
  await page.getByRole("link", { name: "Delivery overview", exact: true }).click();
  await page.getByLabel("Projects", { exact: true }).selectOption("synthetic-examples");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await page.getByRole("button", { name: "Checkout API · synthetic example", exact: true }).click();
  await page.getByRole("heading", { name: "Checkout API · synthetic example", exact: true }).waitFor();
  await page.getByRole("link", { name: "Units & bolts", exact: true }).click();
  await expect(page.locator("#content")).toContainText("Client integration");
  await expect(page.locator("#content")).toContainText("Foundation");
  await page.screenshot({ path: "qa/units-populated.png" });
  checks.push("Synthetic plan shows recorded unit membership and dependencies");
  await page.getByRole("link", { name: "Sensors", exact: true }).click();
  await expect(page.locator("#content")).toContainText("Tool Unavailable");
  await expect(page.locator("#content")).toContainText("Budget Exceeded");
  await page.screenshot({ path: "qa/sensor-exceptions.png" });
  checks.push("Unavailable tool stays unverified and budget exception stays distinct");
  await page.getByRole("link", { name: "Gates & reviews", exact: true }).click();
  await expect(page.locator("#content")).toContainText("Stale");
  await expect(page.locator("#content")).toContainText("Open");
  checks.push("Synthetic workflow shows an open gate and stale review");
  await page.setViewportSize({ width: 760, height: 900 });
  await page.getByRole("link", { name: "Delivery overview", exact: true }).click();
  await page.getByRole("heading", { name: "Delivery overview", exact: true }).waitFor();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: "qa/narrow.png", fullPage: true });
  checks.push("Narrow layout retains navigation and contains table overflow");
  // Exercise first-use and continuous reporting in an isolated, empty instance.
  const scratch = await realpath(await mkdtemp(join(tmpdir(), "aidlc-browser-")));
  const testData = join(scratch, "state"), auditFile = join(scratch, "audit.md");
  const start = Date.now() - 600_000;
  const record = (type, second, stage = null) => `## ${type}\n**Timestamp**: ${new Date(start + second * 1000).toISOString()}\n**Event**: ${type}\n${stage ? "**Stage**: " + stage + "\n" : ""}\n---\n\n`;
  await writeFile(auditFile, "# AI-DLC Audit Log\n\n" + record("WORKFLOW_STARTED", 0) + record("STAGE_STARTED", 0, "code-generation"));
  child = spawn("bun", ["src/cli.ts", "serve", "--port", "0", "--data", testData], { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
  const cleanUrl = await new Promise((resolve, reject) => {
    let output = ""; const timeout = setTimeout(() => reject(new Error("Clean-start server did not become ready")), 20000);
    child.stdout.on("data", bytes => { output += bytes; const match = output.match(/http:\/\/127\.0\.0\.1:\d+\//); if (match) { clearTimeout(timeout); resolve(match[0]); } });
    child.on("error", reject); child.on("exit", code => { if (code) reject(new Error("Clean-start server failed")); });
  });
  await page.setViewportSize({ width: 1512, height: 982 });
  await page.goto(cleanUrl);
  await page.getByRole("heading", { name: "Delivery overview", exact: true }).waitFor();
  await expect(page.getByRole("heading", { name: "No workflows in this view", exact: true })).toBeVisible();
  checks.push("Clean-start instance has no seeded or fabricated work");
  await page.getByRole("button", { name: "＋ Connect source", exact: true }).click();
  await page.getByLabel("Audit file or intent directory").fill(auditFile);
  await page.getByLabel("Stable project ID", { exact: true }).fill("browser-verification");
  await page.getByLabel("Project name", { exact: true }).fill("Browser verification");
  await page.getByLabel("Stable intent ID", { exact: true }).fill("live-workflow");
  await page.getByLabel("Work title", { exact: true }).fill("Live workflow verification");
  await page.getByRole("button", { name: "Connect & capture", exact: true }).click();
  await page.getByRole("button", { name: "Live workflow verification", exact: true }).click();
  await page.getByRole("heading", { name: "Live workflow verification", exact: true }).waitFor();
  await expect(page.locator("#content")).toContainText("In Progress");
  checks.push("Source setup UI captures and publishes an actual audit file");
  await appendFile(auditFile, record("STAGE_COMPLETED", 120, "code-generation") + record("WORKFLOW_COMPLETED", 180) + record("SESSION_ENDED", 181));
  await expect(page.getByText("3m", { exact: true })).toBeVisible({ timeout: 30000 });
  checks.push("Milestone worker and browser refresh pick up appended completion automatically");
  await page.reload();
  await expect(page.getByText("3m", { exact: true })).toBeVisible();
  checks.push("Reload preserves the run identity and excludes later session end from elapsed time");
  await page.getByRole("link", { name: "Sources & collection", exact: true }).click();
  await page.getByRole("button", { name: "Import report", exact: true }).click();
  const reportNames = (await readdir(join(testData, "outbox"))).filter(f => f.endsWith(".json")).sort();
  const packagePath = join(testData, "outbox", reportNames.at(-1));
  await page.getByLabel("Report JSON", { exact: true }).setInputFiles(packagePath);
  await page.getByLabel("Matching .sha256 file", { exact: true }).setInputFiles(packagePath + ".sha256");
  await page.getByRole("button", { name: "Validate & import", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.getByRole("link", { name: "Delivery overview", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  checks.push("Portable file import validates checksum and remains idempotent through the UI");
  expect(errors).toEqual([]);
  console.log(JSON.stringify({ passed: checks.length, checks, errors }, null, 2));
} finally {
  await writeFile("qa/browser.json", JSON.stringify({ passed: checks.length, checks, errors, inspectedAt: new Date().toISOString(), browser: "Google Chrome", method: "Separate browser; in-app connector unavailable" }, null, 2));
  await browser.close();
  if (child && child.exitCode === null) child.kill("SIGTERM");
}
