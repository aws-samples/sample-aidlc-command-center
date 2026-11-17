// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Regression coverage for the two portfolio layouts (map and board) on Portfolio home.
import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const base = process.argv[2] ?? process.env.AIDLC_DASHBOARD_URL ?? "http://127.0.0.1:4380";
await mkdir("qa", { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1512, height: 1060 }, deviceScaleFactor: 1 });
const checks = [], errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
const views = page.getByRole("navigation", { name: "Portfolio views" });
const names = { map: "Portfolio map", board: "Lifecycle board" };
const layout = async name => {
  await views.getByRole("link", { name: names[name], exact: true }).click();
  await expect(page.locator(`.portfolio-workspace[data-portfolio-layout="${name}"]`)).toBeVisible();
  await expect(views.getByRole("link", { name: names[name], exact: true })).toHaveAttribute("aria-current", "page");
};
const tiles = page.locator(".v-board .v-intent-tile");
try {
  await page.goto(base, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Portfolio home", exact: true })).toBeVisible();
  await expect(views.getByRole("link")).toHaveCount(2);
  await expect(page.locator('.portfolio-workspace[data-portfolio-layout="map"]')).toBeVisible();
  await expect(page.locator("#content")).not.toContainText("DESIGN EXPLORATION");
  await expect(page.locator("#content")).not.toContainText("OPTION A");
  await expect(page.locator(".v-ring")).toHaveAccessibleName(/^7 intents/);
  await expect(page.locator('.v-phase-chart a[aria-label="Inception: 3 open intents"]')).toBeVisible();
  await expect(page.locator('.v-phase-chart a[aria-label="Construction: 2 open intents"]')).toBeVisible();
  // The map no longer lists per-repository rows; the repository without readable audits is a coverage gap.
  await expect(page.locator(".v-big-fraction")).toContainText("3/ 4");
  await expect(page.locator(".v-coverage-blocks")).toHaveAccessibleName("3 of 4 repositories reporting");
  await expect(page.locator(".v-coverage-gap")).toHaveCount(1);
  await expect(page.locator(".v-intent-tile")).toHaveCount(0);
  await fits();
  await page.screenshot({ path: "qa/portfolio-map.png", fullPage: true });
  checks.push("Portfolio home is the unified workspace, with two permanent view links and seven intents summarized in the default map.");

  await page.getByLabel("Repository", { exact: true }).selectOption({ label: "Data services" });
  await expect(page.locator(".v-ring")).toHaveAccessibleName(/^2 intents/);
  const repository = await page.getByLabel("Repository", { exact: true }).inputValue();
  await layout("board");
  await expect(page.getByLabel("Repository", { exact: true })).toHaveValue(repository);
  await expect(tiles).toHaveCount(2);
  checks.push("The repository selection persists between map and board.");

  await page.getByLabel("Find an intent", { exact: true }).fill("import");
  await page.locator("#portfolio-filters").getByRole("button", { name: "Apply", exact: true }).click();
  await expect(tiles).toHaveCount(1);
  await expect(tiles).toContainText("Customer Data Import");
  await expect(page.locator(".portfolio-result-count")).toHaveText("1 of 2 intents");
  await layout("map");
  await expect(page.getByLabel("Repository", { exact: true })).toHaveValue(repository);
  await expect(page.getByLabel("Find an intent", { exact: true })).toHaveValue("import");
  await expect(page.locator(".v-ring")).toHaveAccessibleName(/^1 intents/);
  await expect(page.locator(".portfolio-result-count")).toHaveText("1 of 2 intents");
  checks.push("Search applies to the same intents in both views and filtered counts remain explicit.");

  await page.locator(".portfolio-focus").click();
  await expect(page.locator(".portfolio-focus")).toHaveAttribute("aria-current", "true");
  await layout("board");
  await expect(tiles).toHaveCount(1);
  await expect(page.locator(".portfolio-focus")).toHaveAttribute("aria-current", "true");
  await layout("map");
  await expect(page.locator(".portfolio-focus")).toHaveAttribute("aria-current", "true");
  await expect(page.locator(".v-ring")).toHaveAccessibleName(/^1 intents/);
  checks.push("Attention filtering persists when switching between map and board.");

  await layout("board");
  await tiles.locator(".v-intent-main").click();
  await expect(page.getByRole("heading", { name: "Customer Data Import", exact: true })).toBeVisible();
  await expect(page.locator("#content")).toContainText("Blocking check · schema-contract");
  await page.getByRole("link", { name: "← Back to portfolio", exact: true }).click();
  await expect(page.locator('.portfolio-workspace[data-portfolio-layout="board"]')).toBeVisible();
  await expect(page.getByLabel("Repository", { exact: true })).toHaveValue(repository);
  await expect(page.getByLabel("Find an intent", { exact: true })).toHaveValue("import");
  await expect(page.locator(".portfolio-focus")).toHaveAttribute("aria-current", "true");
  await expect(tiles).toHaveCount(1);
  checks.push("Intent drill-down returns to the same layout, repository, search, and attention filter.");

  await page.locator("#nav").getByRole("link", { name: "Workspaces", exact: true }).click();
  await expect(page.getByRole("heading", { name: "All workspaces", exact: true })).toBeVisible();
  await page.goBack({ waitUntil: "networkidle" });
  await expect(tiles).toHaveCount(1);
  await expect(page.getByLabel("Find an intent", { exact: true })).toHaveValue("import");
  await page.reload({ waitUntil: "networkidle" });
  await expect(tiles).toHaveCount(1);
  await expect(page.getByLabel("Repository", { exact: true })).toHaveValue(repository);
  checks.push("Returning from another page retains context, reload preserves the URL state, and Home keeps the chosen layout and filters until they are cleared.");

  await page.locator("#nav").getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.locator('.portfolio-workspace[data-portfolio-layout="board"]')).toBeVisible();
  await expect(page.getByLabel("Find an intent", { exact: true })).toHaveValue("import");
  await expect(tiles).toHaveCount(1);
  await page.locator(".portfolio-clear").click();
  await expect(page.getByLabel("Find an intent", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Repository", { exact: true })).toHaveValue("");
  await expect(page.locator('.v-lane[data-phase="inception"] .v-intent-tile')).toHaveCount(3);
  await expect(page.locator('.v-lane[data-phase="construction"] .v-intent-tile')).toHaveCount(2);
  await expect(page.locator(".v-completed-tray")).toContainText("Catalog Search");
  await expect(tiles).toHaveCount(6);
  await expect(page.locator(".v-intent-tile.v-is-stale")).toHaveCount(1);
  await expect(page.locator(".v-intent-tile.v-is-stale")).toContainText("Analytics Export");
  await fits();
  await page.screenshot({ path: "qa/portfolio-board.png", fullPage: true });
  await page.locator(".portfolio-focus").click();
  await expect(tiles).toHaveCount(4);
  await expect(page.locator(".v-completed-tray")).toHaveCount(0);
  await layout("map");
  await expect(page.locator(".v-ring")).toHaveAccessibleName(/^4 intents/);
  await page.locator(".portfolio-clear").click();
  await expect(page.locator(".v-ring")).toHaveAccessibleName(/^7 intents/);
  checks.push("The board preserves recorded phase, completion, blocking, and stale-audit semantics with shared attention filtering.");

  await page.getByLabel("Find an intent", { exact: true }).fill("no-such-intent");
  await page.locator("#portfolio-filters").getByRole("button", { name: "Apply", exact: true }).click();
  for (const name of ["map", "board"]) {
    if (name !== "map") await layout(name);
    await expect(page.locator(".portfolio-no-matches")).toContainText("No matching intents");
    await expect(page.locator(".portfolio-result-count")).toHaveText("0 of 7 intents");
  }
  await page.locator(".portfolio-clear").click();
  await expect(tiles).toHaveCount(6);
  checks.push("Empty search results are consistent across layouts and can be cleared from the common toolbar.");

  const mapLink = views.getByRole("link", { name: "Portfolio map", exact: true });
  await mapLink.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('.portfolio-workspace[data-portfolio-layout="map"]')).toBeVisible();
  await expect(mapLink).toBeFocused();
  checks.push("View links work from the keyboard and retain focus after navigation.");

  await page.goto(`${base}/#view=visual-options&option=board`, { waitUntil: "networkidle" });
  await expect(page.locator('.portfolio-workspace[data-portfolio-layout="board"]')).toBeVisible();
  await expect(page).toHaveURL(/view=portfolio&layout=board/);
  await page.goto(`${base}/#view=portfolio&layout=timeline`, { waitUntil: "networkidle" });
  await expect(page.locator('.portfolio-workspace[data-portfolio-layout="map"]')).toBeVisible();
  checks.push("Earlier visual-option bookmarks open the corresponding view; an unknown layout falls back to the map.");

  await page.setViewportSize({ width: 390, height: 844 });
  for (const name of ["map", "board"]) {
    await layout(name);
    await fits();
    await page.screenshot({ path: `qa/portfolio-${name}-mobile.png`, fullPage: true });
  }
  checks.push("Both layouts and the shared toolbar fit mobile; the wider board scrolls within its own panel.");

  // Ensure the unified scope is not limited to the API's first twenty rows.
  await page.setViewportSize({ width: 1512, height: 1060 });
  const original = await (await page.request.get(base + "/api/leadership")).json();
  const all = [...original.intents, ...Array.from({ length: 15 }, (_, index) => ({
    ...original.intents[0], id: `portfolio-extra-${index}`, intentId: `portfolio-extra-${index}`,
    sourceId: `portfolio-extra-${index}`, title: `Extra intent ${index + 1}`
  }))];
  await page.route("**/api/leadership?*", async route => {
    const pageNumber = Number(new URL(route.request().url()).searchParams.get("page") || 1);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      ...original, page: pageNumber, limit: 20,
      summary: { ...original.summary, intents: 22, matchingIntents: 22 },
      intents: all.slice((pageNumber - 1) * 20, pageNumber * 20)
    }) });
  });
  await page.reload({ waitUntil: "networkidle" });
  await layout("map");
  await expect(page.locator(".v-ring")).toHaveAccessibleName(/^22 intents/);
  await layout("board");
  await expect(tiles).toHaveCount(21);
  await page.unroute("**/api/leadership?*");
  checks.push("Every layout uses all pages of the selected portfolio, including intents beyond the first twenty.");

  expect(errors).toEqual([]);
  checks.push("No browser runtime, console, or content-security-policy errors.");
} finally {
  await writeFile("qa/portfolio-views-browser.json", JSON.stringify({
    checkedAt: new Date().toISOString(), passed: checks.length, checks, errors,
    data: "Existing local demonstration audits; pagination uses a controlled 22-intent response."
  }, null, 2) + "\n");
  await browser.close();
}
console.log(JSON.stringify({ passed: checks.length, checks, errors }, null, 2));
