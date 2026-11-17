// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Exercises real file downloads in both React views using isolated synthetic data.
// Run: node scripts/verify-learnings-export.mjs [artifact-directory]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const cwd = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const artifacts = process.argv[2] ? resolve(process.argv[2]) : mkdtempSync(join(tmpdir(), "cc-export-browser-"));
mkdirSync(artifacts, { recursive: true });
const data = mkdtempSync(join(tmpdir(), "cc-export-data-"));
const app = spawn(process.env.COMMAND_CENTER_TEST_BUN ?? "bun",
  ["start", "--demo", "--data", data, "--no-open", "--json"], { cwd, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
let stdout = "", stderr = "", browser;
app.stdout.on("data", bytes => { stdout += bytes; }); app.stderr.on("data", bytes => { stderr += bytes; });
const results = [];
try {
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { clearInterval(poll); reject(new Error("Launcher timed out:\n" + stderr)); }, 60_000);
    const poll = setInterval(() => {
      const line = stdout.split("\n").find(line => line.startsWith('{"ready":true'));
      if (line) { clearInterval(poll); clearTimeout(timer); resolve(JSON.parse(line)); }
    }, 100);
    app.once("exit", code => { clearInterval(poll); clearTimeout(timer); reject(new Error(`Launcher exited ${code}:\n${stderr}`)); });
  });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, acceptDownloads: true });
  page.setDefaultTimeout(15_000); page.setDefaultNavigationTimeout(30_000);
  const errors = []; page.on("pageerror", error => errors.push(error.message));
  const download = async (view, format, suffix = "", options = {}) => {
    const panel = page.locator(".learnings-export-control");
    await panel.getByLabel("Format", { exact: true }).selectOption(format);
    const received = page.waitForEvent("download");
    const button = panel.getByRole("button", { name: options.button ?? `Download ${format === "json" ? "JSON" : "Markdown"}`, exact: true });
    await expect(button).toBeEnabled();
    await button.click();
    const file = await received, destination = join(artifacts, `${view}${suffix}-${file.suggestedFilename()}`);
    assert.equal(await file.failure(), null);
    await file.saveAs(destination);
    await expect(panel.getByRole("status")).toContainText("Downloaded");
    const text = readFileSync(destination, "utf8");
    if (format === "json") {
      const value = JSON.parse(text);
      assert.equal(value.schemaVersion, 1); assert.equal(value.view, view);
      if (!options.empty) assert.ok(value.entries.length > 0);
      results.push({ view, format, scope: value.scope, entries: value.entries.length, issues: value.issues.length });
      return value;
    }
    assert.ok(text.startsWith("# AI-DLC learnings\n"));
    assert.ok(text.includes("Source: aidlc/"));
    results.push({ view, format, downloaded: true });
    return text;
  };
  const exportRoute = /\/api\/(?:leadership\/)?learnings\/export\?/;
  const failureAndRetry = async view => {
    await page.route(exportRoute, route => route.fulfill({
      status: 503, contentType: "application/json", body: JSON.stringify({ message: "Source temporarily unavailable. Try again." }),
    }));
    await page.locator(".learnings-export-download").click();
    await expect(page.locator(".learnings-export-panel").getByRole("alert")).toHaveText("Source temporarily unavailable. Try again.");
    await expect(page.locator(".learnings-export-download")).toBeEnabled();
    await page.unroute(exportRoute);
    await download(view, "json", "-retry");
    await expect(page.locator(".learnings-export-panel").getByRole("alert")).toHaveCount(0);
    results.push({ view, check: "failed download and successful retry" });
  };
  const cancelDownload = async (view, action, label) => {
    let release, entered;
    const held = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    let count = 0;
    const onDownload = () => count++;
    page.on("download", onDownload);
    await page.route(exportRoute, async route => {
      entered(); await held;
      await route.fulfill({ contentType: "application/json", body: "{}" }).catch(() => {});
    });
    await page.locator(".learnings-export-download").click();
    await started;
    await expect(page.getByRole("button", { name: "Preparing export…" })).toBeDisabled();
    const aborted = page.waitForEvent("requestfailed", { predicate: request => exportRoute.test(request.url()) });
    await action();
    await aborted;
    release();
    await page.unroute(exportRoute);
    await page.waitForTimeout(150);
    assert.equal(count, 0, "Cancelled export must not trigger a file download");
    page.off("download", onDownload);
    await expect(page.locator(".learnings-export-panel").getByRole("status")).toHaveCount(0);
    results.push({ view, check: label });
  };

  await page.goto(`${ready.portfolio}#view=learnings`);
  await expect(page.getByRole("heading", { name: "Learnings", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Export portfolio learnings" })).toBeVisible();
  await page.screenshot({ path: join(artifacts, "portfolio-export-discovery.png") });
  await page.locator(".learnings-export-control>summary").click();
  await expect(page.getByRole("group", { name: "What to export", exact: true })).toBeVisible();
  await expect(page.getByRole("radio", { name: "All connected workspaces", exact: true })).toBeChecked();
  await expect(page.locator(".learnings-export-panel")).toContainText("Includes all learnings.");
  await expect(page.getByLabel("Format", { exact: true })).toHaveValue("markdown");
  await download("portfolio", "markdown");
  const all = await download("portfolio", "json");
  assert.ok(new Set(all.entries.map(entry => entry.workspace.id)).size > 1);
  await page.getByLabel("Format", { exact: true }).selectOption("markdown");
  await page.screenshot({ path: join(artifacts, "portfolio-export.png") });
  // A dropdown selection must immediately affect the page and the downloaded file,
  // even while the export panel is already open and Apply has not been clicked.
  await page.getByRole("radio", { name: "Current filtered results", exact: true }).check();
  const initiativeSelect = page.getByLabel("Initiative", { exact: true });
  const [initiativeId] = await initiativeSelect.selectOption({ label: "Customer onboarding" });
  await expect(page).toHaveURL(new RegExp(`initiative=${initiativeId}`));
  await expect(page.locator(".learnings-export-panel")).toContainText("Initiative: Customer onboarding");
  const initiative = await download("portfolio", "json", "-initiative");
  assert.equal(initiative.filters.initiative, initiativeId);
  assert.ok(initiative.entries.length < all.entries.length);
  await page.screenshot({ path: join(artifacts, "portfolio-export-initiative.png") });
  await page.getByRole("radio", { name: "All connected workspaces", exact: true }).check();
  const unfiltered = await download("portfolio", "json", "-all-with-initiative-selected");
  assert.equal(unfiltered.entries.length, all.entries.length);
  assert.equal(unfiltered.filters.initiative, undefined);
  await initiativeSelect.selectOption("");
  await expect(page).not.toHaveURL(/initiative=/);
  await expect(page.locator(".learnings-export-panel")).not.toContainText("Initiative: Customer onboarding");
  await page.locator(".learnings-export-control>summary").click();
  await page.getByLabel("Find a learning or note", { exact: true }).fill("idempotency");
  await page.locator(".learnings-export-control>summary").click();
  await expect(page.locator(".learnings-export-panel")).toContainText("Search: idempotency");
  // All-workspaces ignores pending text, while filtered export explicitly applies it.
  const withDraft = await download("portfolio", "json", "-all-with-draft");
  assert.equal(withDraft.entries.length, all.entries.length);
  await expect(page).not.toHaveURL(/q=idempotency/);
  await page.getByRole("radio", { name: "Current filtered results", exact: true }).check();
  const filtered = await download("portfolio", "json", "-filtered", { button: "Apply search and download" });
  await expect(page).toHaveURL(/q=idempotency/);
  assert.ok(filtered.entries.length < all.entries.length);
  assert.equal(filtered.filters.q, "idempotency");
  await failureAndRetry("portfolio");
  await cancelDownload("portfolio", () => page.getByLabel("Find a learning or note", { exact: true }).fill("unmatched-export-query"),
    "filter change cancels an in-flight export");
  const empty = await download("portfolio", "json", "-empty", { button: "Apply search and download", empty: true });
  assert.equal(empty.entries.length, 0);
  await expect(page.locator(".learnings-export-panel").getByRole("status")).toContainText("No learnings matched this scope");
  await page.getByLabel("Find a learning or note", { exact: true }).fill("idempotency");
  await download("portfolio", "json", "-restored-search", { button: "Apply search and download" });
  await page.setViewportSize({ width: 390, height: 844 });
  const panelBox = await page.locator(".learnings-export-panel").boundingBox();
  await page.screenshot({ path: join(artifacts, "portfolio-export-mobile.png") });
  assert.ok(panelBox && panelBox.x >= 0 && panelBox.x + panelBox.width <= 390, JSON.stringify(panelBox));
  await page.getByRole("button", { name: "Close export", exact: true }).click();
  await expect(page.locator(".learnings-export-panel")).toBeHidden();

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(ready.engineering);
  const intent = page.locator('a[href^="#/i/"]').first();
  await expect(intent).toBeVisible();
  await intent.click();
  const lens = page.locator('a[href$="/learnings"],button').filter({ hasText: /^Learnings/ }).first();
  await expect(lens).toBeVisible(); await lens.click();
  await expect(page.getByRole("region", { name: "Export workspace learnings" })).toBeVisible();
  await page.screenshot({ path: join(artifacts, "engineering-export-discovery.png") });
  await page.locator(".learnings-export-control>summary").click();
  await expect(page.getByLabel("Scope", { exact: true })).toHaveCount(0);
  await expect(page.locator(".learnings-export-panel")).toContainText("All intents in this workspace");
  await expect(page.getByLabel("Format", { exact: true })).toHaveValue("markdown");
  await download("engineering", "markdown");
  const local = await download("engineering", "json");
  assert.equal(local.basis, "local-files");
  assert.ok(local.entries.every(entry => entry.source.commit === null));
  await failureAndRetry("engineering");
  for (const close of ["button", "summary", "escape"]) {
    await cancelDownload("engineering", async () => {
      if (close === "button") await page.getByRole("button", { name: "Close export", exact: true }).click();
      else if (close === "summary") await page.locator(".learnings-export-control>summary").click();
      else await page.keyboard.press("Escape");
    }, `${close} cancels an in-flight export`);
    await expect(page.locator(".learnings-export-panel")).toBeHidden();
    await page.locator(".learnings-export-control>summary").click();
  }
  // Inject a collection failure only to verify the browser warning; server tests
  // exercise real missing/unreadable sources and the actual issue metadata.
  const incomplete = { ...local, issues: [{ source: "aidlc/memory.md", message: "Source unavailable." }] };
  await page.route(exportRoute, route => route.fulfill({
    contentType: "application/json", headers: { "X-Export-Entries": String(local.entries.length), "X-Export-Issues": "1" },
    body: JSON.stringify(incomplete),
  }));
  const partial = await download("engineering", "json", "-incomplete");
  assert.equal(partial.issues.length, 1);
  await expect(page.locator(".learnings-export-panel").getByRole("status")).toContainText("1 collection issue is listed in the file");
  await page.unroute(exportRoute);
  await download("engineering", "json", "-after-cancellation");
  await page.getByLabel("Format", { exact: true }).selectOption("markdown");
  await page.screenshot({ path: join(artifacts, "engineering-export.png") });
  await page.getByRole("radio", { name: "Dark", exact: true }).click();
  await page.screenshot({ path: join(artifacts, "engineering-export-dark.png") });
  await page.getByRole("radio", { name: "Light", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const localBox = await page.locator(".learnings-export-panel").boundingBox();
  await page.screenshot({ path: join(artifacts, "engineering-export-mobile.png") });
  assert.ok(localBox && localBox.x >= 0 && localBox.x + localBox.width <= 390, JSON.stringify(localBox));
  await page.getByLabel("Format", { exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(page.locator(".learnings-export-panel")).toBeHidden();
  assert.deepEqual(errors, []);
  writeFileSync(join(artifacts, "results.json"), JSON.stringify({ results, pageErrors: errors }, null, 2) + "\n");
  console.log(JSON.stringify({ artifacts, results, pageErrors: errors }, null, 2));
} finally {
  await browser?.close();
  app.kill("SIGINT");
  writeFileSync(join(artifacts, "launcher.log"), stdout + stderr);
}
