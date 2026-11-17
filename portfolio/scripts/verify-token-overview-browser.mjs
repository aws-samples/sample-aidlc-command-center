// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const base = process.argv[2] ?? process.env.AIDLC_DASHBOARD_URL ?? "http://127.0.0.1:4380";
await mkdir("qa", { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1512, height: 1060 }, deviceScaleFactor: 1 });
const checks = [], errors = [], mutations = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
page.on("request", request => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) mutations.push(request.method() + " " + new URL(request.url()).pathname);
});
const fits = () => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
const cards = page.locator(".token-summary-cards"), panel = page.locator(".token-overview"), heatmap = page.locator(".token-heatmap");
const range = page.getByLabel("Token time range", { exact: true });
const summary = async query => (await page.request.get(base + "/api/leadership?" + new URLSearchParams(query))).json();
const countsMatch = async data => {
  for (const [key, value] of Object.entries(data.summary.tokenUsage.counts))
    await expect(cards.locator(`[data-overview-token="${key}"] > strong`)).toHaveAttribute("title", value == null ? "Not recorded" : value.toLocaleString("en-US"));
};
const preset = async value => {
  await range.selectOption(value);
  await expect(range).toHaveValue(value);
  const data = await summary(value === "all" ? {} : { tokenPeriod: value });
  await countsMatch(data);
  return data;
};
const clear = async () => {
  await page.locator(".portfolio-clear").click();
  await expect(page.getByLabel("Find an intent", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Repository", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Initiative", { exact: true })).toHaveValue("");
  await expect(cards.locator('[data-overview-token="input"]')).toContainText("4 of 7 intents");
};

try {
  await page.goto(base + "/#view=portfolio&layout=map", { waitUntil: "networkidle" });
  const initial = await summary({});
  await expect(page.locator(".token-overview-preview")).toHaveCount(0);
  await expect(cards.locator("article")).toHaveCount(4);
  await countsMatch(initial);
  await expect(range).toHaveValue("all");
  await expect(heatmap).toBeVisible();
  await expect(page.locator("[data-token-heatmap]")).toHaveCount(0);
  expect(await panel.evaluate(element =>
    element.querySelector("#token-phase-heatmap").getBoundingClientRect().top >=
    element.querySelector(".token-summary-panel").getBoundingClientRect().bottom)).toBe(true);
  await expect(cards.locator('[data-overview-token="input"]')).toContainText("4 of 7 intents");
  await fits();
  await page.screenshot({ path: "qa/token-overview-summary-context.png" });
  await page.locator(".token-summary-panel").screenshot({ path: "qa/token-overview-summary.png" });
  checks.push("Overview shows four token summary cards and an All time selector, with the phase heatmap always visible below.");

  await expect(heatmap.locator("thead th").first()).toHaveText("Workspace");
  await expect(heatmap.locator("tbody tr")).toHaveCount(initial.scope.workspaceIds.length);
  expect(initial.workspaces).toHaveLength(3);
  for (const workspace of initial.workspaces) {
    const row = heatmap.locator(`[data-token-workspace="${workspace.id}"]`);
    await expect(row.locator("th")).toContainText(workspace.repositoryName);
    await expect(row.getByRole("link")).toHaveAttribute("href", new RegExp(workspace.id));
  }
  await expect(page.locator(".token-phase-bars > div").filter({ hasText: "Construction" }).locator("strong")).toHaveAttribute("title", "4,180,000");
  await fits(); await page.locator("#token-phase-heatmap").screenshot({ path: "qa/token-overview-workspace-heatmap.png" });
  checks.push("The heatmap groups native spaces into three source-qualified workspace roots and preserves unavailable usage.");

  const firstWorkspaceId = await heatmap.locator("tbody tr").first().getAttribute("data-token-workspace");
  const firstWorkspace = initial.workspaces.find(workspace => workspace.id === firstWorkspaceId);
  await heatmap.locator("tbody tr").first().getByRole("link").click();
  await expect(page.getByRole("heading", { name: firstWorkspace.name, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Tokens by phase", exact: true }).click();
  await expect(heatmap.locator("tbody tr")).toHaveCount(1);
  await expect(heatmap.locator("tbody tr")).toHaveAttribute("data-token-workspace", firstWorkspace.id);
  await page.goBack(); await expect(page.getByRole("heading", { name: firstWorkspace.name, exact: true })).toBeVisible();
  await page.goBack(); await expect(heatmap.locator("tbody tr")).toHaveCount(initial.scope.workspaceIds.length);
  checks.push("Workspace labels open their detail; Tokens by phase opens a heatmap scoped to that project root.");

  for (const value of ["7d", "30d", "90d"]) {
    const data = await preset(value);
    await expect(page.locator(".token-overview-heading")).toContainText(data.tokenWindow.label);
    await expect(page.locator(".token-heatmap-heading")).toContainText(data.tokenWindow.label);
    await expect(page.locator(".portfolio-result-count")).toHaveText("7 intents");
  }
  await panel.screenshot({ path: "qa/token-overview-period.png" });
  checks.push("7, 30, and 90-day ranges update summary and heatmap together, using newly reported counters while the delivery portfolio retains its seven intents.");

  await range.selectOption("custom");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Choose token dates");
  await dialog.getByLabel("From", { exact: true }).fill("2026-10-02");
  await dialog.getByLabel("Through", { exact: true }).fill("2026-10-01");
  await dialog.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("on or before");
  const checkout = initial.intents.find(intent => intent.title === "Checkout Modernization");
  const day = checkout.usage.stages.find(stage => stage.key === "functional-design").at.slice(0, 10);
  await dialog.getByLabel("From", { exact: true }).fill(day);
  await dialog.getByLabel("Through", { exact: true }).fill(day);
  await dialog.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(range).toHaveValue("custom");
  const custom = await summary({ tokenPeriod: "custom", tokenFrom: day, tokenTo: day });
  await countsMatch(custom);
  await page.locator('[data-token-overview-metric="output"]').click();
  await expect(page.locator('[data-token-overview-metric="output"]')).toHaveAttribute("aria-pressed", "true");
  await page.reload({ waitUntil: "networkidle" });
  await expect(range).toHaveValue("custom");
  await expect(page.locator('[data-token-overview-metric="output"]')).toHaveAttribute("aria-pressed", "true");
  await countsMatch(custom);
  await page.getByRole("button", { name: "Edit dates", exact: true }).click();
  await expect(dialog.getByLabel("From", { exact: true })).toHaveValue(day);
  await page.keyboard.press("Escape");
  checks.push("Custom dates validate ordering, include both selected days, update real data, and survive reload with the chosen heatmap metric.");

  for (const name of ["Portfolio map", "Lifecycle board"]) {
    await page.getByRole("navigation", { name: "Portfolio views" }).getByRole("link", { name, exact: true }).click();
    await expect(range).toHaveValue("custom");
    await expect(heatmap).toBeVisible();
    await countsMatch(custom);
  }
  await page.getByRole("link", { name: "Open intent Checkout Modernization", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Checkout Modernization", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "← Back to portfolio", exact: true }).click();
  await expect(range).toHaveValue("custom"); await countsMatch(custom);
  await expect(page.locator('[data-token-overview-metric="output"]')).toHaveAttribute("aria-pressed", "true");
  checks.push("Time range and metric persist across all delivery views and intent drill-down; the heatmap stays visible.");

  const exportHref = await page.getByRole("link", { name: "Export portfolio", exact: false }).getAttribute("href");
  expect(exportHref).toContain("tokenPeriod=custom");
  const csv = await (await page.request.get(base + exportHref)).text();
  expect(csv).toContain("recorded_change"); expect(csv).toContain("tokens_from_inclusive_utc");
  await preset("all");
  await page.getByLabel("Repository", { exact: true }).selectOption({ label: "Data services" });
  await expect(cards.locator('[data-overview-token="input"]')).toContainText("1,668,000 tokens");
  await page.getByLabel("Find an intent", { exact: true }).fill("import");
  await page.locator("#portfolio-filters").getByRole("button", { name: "Apply", exact: true }).click();
  await expect(cards.locator('[data-overview-token="input"]')).toContainText("1 of 1 intents");
  await expect(heatmap.locator("tbody tr")).toHaveCount(1);
  await clear();
  const group = initial.initiativeGroups.find(group => group.intentIds.length > 1);
  await page.getByLabel("Initiative", { exact: true }).selectOption(group.id);
  const scoped = await summary({ initiative: group.id });
  await countsMatch(scoped);
  for (const id of await heatmap.locator("tbody tr").evaluateAll(rows => rows.map(row => row.dataset.tokenWorkspace))) expect(scoped.scope.workspaceIds).toContain(id);
  await clear();
  checks.push("Exports carry the selected token dates; repository, search, initiative, and workspace scopes keep summary and heatmap aligned.");

  await range.selectOption("custom");
  await dialog.getByLabel("From", { exact: true }).fill("2000-01-01");
  await dialog.getByLabel("Through", { exact: true }).fill("2000-01-31");
  await dialog.getByRole("button", { name: "Apply range", exact: true }).click();
  await expect(cards.locator("article > strong")).toHaveText(["—", "—", "—", "—"]);
  await expect(cards.locator('[data-overview-token="input"]')).toContainText("0 of 7 intents");
  await preset("all");
  await page.getByLabel("Find an intent", { exact: true }).fill("no-such-intent");
  await page.locator("#portfolio-filters").getByRole("button", { name: "Apply", exact: true }).click();
  await expect(heatmap).toContainText("No workspaces in this selection");
  await clear();
  checks.push("Ranges without receipts and empty search results show unavailable counts instead of fabricated zeros.");

  await page.setViewportSize({ width: 390, height: 844 });
  await fits(); await panel.screenshot({ path: "qa/token-overview-heatmap-mobile.png" });
  await expect(heatmap).toBeVisible();
  await expect(page.locator("[data-token-heatmap]")).toHaveCount(0);
  await fits(); await page.locator(".token-summary-panel").screenshot({ path: "qa/token-overview-summary-mobile.png" });
  await range.selectOption("custom");
  await fits(); expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: "qa/token-overview-custom-mobile.png" });
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 360, height: 800 });
  await fits();
  checks.push("Cards, time controls, the date dialog, and the workspace heatmap fit mobile; the matrix scrolls within its panel.");

  await page.setViewportSize({ width: 1512, height: 1060 });
  const legacy = structuredClone(initial);
  legacy.intents = legacy.intents.map(intent => intent.intentId === checkout.intentId
    ? { ...intent, space: null, spaceId: null, workspaceContext: null, workspaceId: null } : intent);
  await page.route("**/api/leadership*", async route => {
    if (new URL(route.request().url()).pathname !== "/api/leadership") return route.continue();
    await route.fulfill({ json: legacy });
  });
  await page.goto(base + "/#view=portfolio&tokenView=summary", { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  await expect(heatmap.locator('[data-token-workspace="unassigned"]')).toContainText("Workspace not recorded");
  await expect(heatmap.locator('[data-token-workspace="unassigned"] a')).toHaveCount(0);
  await countsMatch(initial);
  await page.unroute("**/api/leadership*");
  expect(errors).toEqual([]); expect(mutations).toEqual([]);
  checks.push("An intent missing workspace metadata retains its usage in an explicit Workspace not recorded row; no browser errors or data mutations occurred.");

  const result = { checkedAt: new Date().toISOString(), target: base, passed: true, checks, errors, mutations };
  await writeFile("qa/token-overview-browser.json", JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  await page.screenshot({ path: "qa/token-overview-failure.png", fullPage: true }).catch(() => {});
  await writeFile("qa/token-overview-browser.json", JSON.stringify({ checkedAt: new Date().toISOString(), target: base, passed: false, checks, errors, mutations, error: String(error) }, null, 2) + "\n");
  throw error;
} finally {
  await browser.close();
}
