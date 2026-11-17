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
  const download = async (view, format, suffix = "") => {
    const panel = page.locator(".learnings-export-control");
    await panel.getByLabel("Format", { exact: true }).selectOption(format);
    const received = page.waitForEvent("download");
    await panel.getByRole("button", { name: "Download", exact: true }).click();
    const file = await received, destination = join(artifacts, `${view}${suffix}-${file.suggestedFilename()}`);
    assert.equal(await file.failure(), null);
    await file.saveAs(destination);
    await expect(panel.getByRole("status")).toContainText("Downloaded");
    const text = readFileSync(destination, "utf8");
    if (format === "json") {
      const value = JSON.parse(text);
      assert.equal(value.schemaVersion, 1); assert.equal(value.view, view);
      assert.ok(value.entries.length > 0);
      results.push({ view, format, scope: value.scope, entries: value.entries.length, issues: value.issues.length });
      return value;
    }
    assert.ok(text.startsWith("# AI-DLC learnings\n"));
    assert.ok(text.includes("Source: aidlc/"));
    results.push({ view, format, downloaded: true });
    return text;
  };

  await page.goto(`${ready.portfolio}#view=learnings`);
  await expect(page.getByRole("heading", { name: "Learnings", exact: true })).toBeVisible();
  await page.locator(".learnings-export-control>summary").click();
  await expect(page.getByLabel("Scope", { exact: true })).toHaveValue("all");
  await expect(page.getByLabel("Format", { exact: true })).toHaveValue("markdown");
  await download("portfolio", "markdown");
  const all = await download("portfolio", "json");
  assert.ok(new Set(all.entries.map(entry => entry.workspace.id)).size > 1);
  await page.screenshot({ path: join(artifacts, "portfolio-export.png") });
  await page.locator(".learnings-export-control>summary").click();
  await page.getByLabel("Find a learning or note", { exact: true }).fill("idempotency");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page).toHaveURL(/q=idempotency/);
  await page.locator(".learnings-export-control>summary").click();
  await page.getByLabel("Scope", { exact: true }).selectOption("filtered");
  const filtered = await download("portfolio", "json", "-filtered");
  assert.ok(filtered.entries.length < all.entries.length);
  assert.equal(filtered.filters.q, "idempotency");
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
  await page.locator(".learnings-export-control>summary").click();
  await expect(page.getByLabel("Scope", { exact: true })).toHaveValue("workspace");
  await expect(page.getByLabel("Format", { exact: true })).toHaveValue("markdown");
  await download("engineering", "markdown");
  const local = await download("engineering", "json");
  assert.equal(local.basis, "local-files");
  assert.ok(local.entries.every(entry => entry.source.commit === null));
  await page.screenshot({ path: join(artifacts, "engineering-export.png") });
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
