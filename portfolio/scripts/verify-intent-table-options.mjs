// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// The selected table designs now live in the main Intents page.
import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const base = process.argv[2] ?? process.env.AIDLC_DASHBOARD_URL ?? "http://127.0.0.1:4380";
await mkdir("qa", { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1512, height: 1060 }, deviceScaleFactor: 1 });
const checks = [], errors = [], mutations = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
page.on("request", request => { if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) mutations.push(request.method() + " " + new URL(request.url()).pathname); });
const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
const rows = page.locator("[data-intent-row]");
const views = page.getByRole("navigation", { name: "Intent views" });
const choose = async layout => {
  const link = views.locator(`[data-intent-layout="${layout}"]`);
  await link.click();
  await expect(page.locator(`.intent-list[data-intent-layout="${layout}"]`)).toBeVisible();
  await expect(link).toHaveAttribute("aria-current", "page");
};
const apply = async () => page.locator("#intent-filters").getByRole("button", { name: "Apply", exact: true }).click();
try {
  await page.goto(base + "/#view=intents", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "All intents", exact: true })).toBeVisible();
  await expect(page.locator('.intent-list[data-intent-layout="columns"]')).toBeVisible();
  await expect(page.locator("thead th")).toHaveCount(6);
  await expect(views.getByRole("link")).toHaveCount(2);
  await expect(page.getByRole("link", { name: "Compare table layouts", exact: true })).toHaveCount(0);
  const data = await (await page.request.get(base + "/api/leadership")).json();
  expect(data.intents).toHaveLength(7);
  const ids = data.intents.map(i => i.intentId).sort();
  const multiple = data.intents.find(i => data.initiativeGroups.filter(g => g.intentIds.includes(i.intentId)).length > 1);
  const noInitiative = data.intents.find(i => data.initiativeGroups.every(g => !g.intentIds.includes(i.intentId)));
  expect(multiple).toBeTruthy(); expect(noInitiative).toBeTruthy();
  checks.push("Intents defaults to separate Workspace and Initiatives columns, with a permanent two-view switch.");

  for (const layout of ["columns", "workspaces"]) {
    await choose(layout);
    await expect(rows).toHaveCount(7);
    expect((await rows.evaluateAll(nodes => nodes.map(n => n.dataset.intentRow))).sort()).toEqual(ids);
    const multiRow = page.locator(`[data-intent-row="${multiple.intentId}"]`);
    await expect(multiRow.locator(".it-initiative")).toHaveCount(data.initiativeGroups.filter(g => g.intentIds.includes(multiple.intentId)).length);
    await expect(page.locator(`[data-intent-row="${noInitiative.intentId}"]`)).toContainText("No initiative shown");
    if (layout === "workspaces") {
      await expect(page.locator(".it-space-group")).toHaveCount(3);
      expect(new Set(await page.locator(".it-space-group").evaluateAll(nodes => nodes.map(n => n.dataset.workspaceGroup))).size).toBe(3);
      await expect(page.locator(".it-group-heading h3")).toHaveText(["Commerce platform ↗", "Customer experience ↗", "Data services ↗"]);
    }
    await fits();
    await page.screenshot({ path: `qa/intents-${layout}.png`, fullPage: true });
    checks.push(`${layout}: every intent appears once, with all accessible initiative memberships and their recorded Workspaces.`);
  }
  await choose("columns");
  await page.locator(`[data-intent-row="${multiple.intentId}"] .it-space`).click();
  await expect(page.getByRole("heading", { name: multiple.workspace, exact: true })).toBeVisible();
  await page.goBack(); await expect(rows).toHaveCount(7);
  const group = data.initiativeGroups.find(g => g.intentIds.includes(multiple.intentId));
  await page.locator(`[data-intent-row="${multiple.intentId}"] .it-initiative`).first().click();
  await expect(page.getByRole("heading", { name: group.name, exact: true })).toBeVisible();
  await page.goBack(); await expect(rows).toHaveCount(7);
  checks.push("Workspace and Initiative links open their actual detail pages and browser Back returns to the intent list.");

  const target = data.intents.find(i => i.title === "Checkout Modernization");
  const targetGroup = data.initiativeGroups.find(g => g.name === "Customer onboarding");
  await page.getByLabel("Repository", { exact: true }).selectOption(target.repositoryId);
  await page.getByLabel("Workspace", { exact: true }).selectOption(target.workspaceId);
  await page.getByLabel("Initiative", { exact: true }).selectOption(targetGroup.id);
  await page.getByLabel("Recorded status", { exact: true }).selectOption(target.status);
  await page.getByLabel("Find an intent", { exact: true }).fill("checkout");
  await apply();
  for (const layout of ["workspaces", "columns", "workspaces"]) {
    await choose(layout);
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(target.title);
    await expect(page.getByLabel("Repository", { exact: true })).toHaveValue(target.repositoryId);
    await expect(page.getByLabel("Workspace", { exact: true })).toHaveValue(target.workspaceId);
    await expect(page.getByLabel("Initiative", { exact: true })).toHaveValue(targetGroup.id);
    await expect(page.getByLabel("Recorded status", { exact: true })).toHaveValue(target.status);
    await expect(page.getByLabel("Find an intent", { exact: true })).toHaveValue("checkout");
  }
  await rows.locator(".row-title").click();
  await expect(page.getByRole("heading", { name: target.title, exact: true })).toBeVisible();
  await page.getByRole("link", { name: "← Back to intents", exact: true }).click();
  await expect(page.locator('.intent-list[data-intent-layout="workspaces"]')).toBeVisible();
  await expect(rows).toHaveCount(1);
  await expect(page.getByLabel("Initiative", { exact: true })).toHaveValue(targetGroup.id);
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator('.intent-list[data-intent-layout="workspaces"]')).toBeVisible();
  await expect(rows).toHaveCount(1);
  checks.push("Repository, Workspace, Initiative, status, and search filters survive view changes, intent drill-down, and reload.");

  // Reset clears search, repository, initiative, and status, but keeps the view and the workspace scope.
  const inWorkspace = data.intents.filter(i => i.workspaceId === target.workspaceId).length;
  await page.getByRole("link", { name: "Reset filters", exact: true }).click();
  await expect(page.locator('.intent-list[data-intent-layout="workspaces"]')).toBeVisible();
  await expect(rows).toHaveCount(inWorkspace);
  await expect(page.getByLabel("Workspace", { exact: true })).toHaveValue(target.workspaceId);
  await expect(page.getByLabel("Find an intent", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Initiative", { exact: true })).toHaveValue("");
  await page.getByLabel("Find an intent", { exact: true }).fill("no-such-intent");
  await apply(); await expect(rows).toHaveCount(0);
  await choose("columns");
  await expect(page.getByRole("heading", { name: "No matching intents", exact: true })).toBeVisible();
  await choose("workspaces");
  await expect(page.getByRole("heading", { name: "No matching intents", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Reset filters", exact: true }).click();
  await expect(rows).toHaveCount(inWorkspace);
  await page.getByLabel("Workspace", { exact: true }).selectOption("");
  await apply(); await expect(rows).toHaveCount(7);
  checks.push("Reset preserves the selected view and workspace scope; empty results remain clear and recoverable in both layouts.");

  await views.locator('[data-intent-layout="columns"]').focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('.intent-list[data-intent-layout="columns"]')).toBeVisible();
  await expect(views.locator('[data-intent-layout="columns"]')).toBeFocused();
  await page.goto(base + "/#view=intent-options&layout=grouped", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(/view=intents.*layout=workspaces/);
  await expect(page.locator('.intent-list[data-intent-layout="workspaces"]')).toBeVisible();
  await page.locator(`a[href="#view=intents"]`).filter({ hasText: "All intents" }).click();
  await expect(page.locator('.intent-list[data-intent-layout="columns"]')).toBeVisible();
  checks.push("The switch is keyboard accessible; old preview bookmarks open the chosen view, and a fresh Intents visit defaults to columns.");

  await page.goto(base + "/#view=intents&layout=spaces&phase=construction&attention=true", { waitUntil: "networkidle" });
  await expect(rows).toHaveCount(1);
  await choose("columns");
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("phase")).toBe("construction");
  await apply(); await expect(rows).toHaveCount(1);
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("attention")).toBe("true");
  await page.getByRole("link", { name: "Needs attention, 4 intents", exact: true }).click();
  await expect(rows).toHaveCount(4);
  await choose("workspaces"); await expect(rows).toHaveCount(4);
  checks.push("Phase and attention scopes carry through the shared controls; Needs attention uses the same connection columns and grouping.");

  await page.goto(base + "/#view=intents", { waitUntil: "networkidle" });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const layout of ["columns", "workspaces"]) {
    await choose(layout); await expect(rows).toHaveCount(7); await fits();
    await expect(views).toBeInViewport();
    const wrapper = page.locator(".it-table-wrap").first();
    await expect.poll(() => wrapper.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
    await wrapper.evaluate(node => { node.scrollLeft = node.scrollWidth; }); await fits();
    await wrapper.evaluate(node => { node.scrollLeft = 0; });
    await page.screenshot({ path: `qa/intents-${layout}-mobile.png`, fullPage: true });
  }
  checks.push("Both view controls remain visible on mobile, and wide tables scroll inside their own panels.");

  // A workspace must not be cut off at the API's twenty-row page boundary.
  await page.setViewportSize({ width: 1512, height: 1060 });
  const extra = Array.from({ length: 15 }, (_, index) => ({ ...data.intents[0],
    id: `extra-${index}`, intentId: `extra-${index}`, sourceId: `extra-${index}`, title: `Extra intent ${index + 1}` }));
  const all = [...data.intents, ...extra], requestedPages = [];
  await page.route("**/api/leadership?*", async route => {
    const pageNumber = Number(new URL(route.request().url()).searchParams.get("page") || 1);
    requestedPages.push(pageNumber);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      ...data, page: pageNumber, limit: 20, summary: { ...data.summary, intents: all.length, matchingIntents: all.length },
      intents: all.slice((pageNumber - 1) * 20, pageNumber * 20)
    }) });
  });
  await page.goto(base + "/#view=intents&layout=columns", { waitUntil: "networkidle" });
  await expect(rows).toHaveCount(20);
  await page.getByRole("link", { name: "Next →", exact: true }).click();
  await expect(rows).toHaveCount(2);
  await choose("workspaces"); await expect(rows).toHaveCount(22);
  expect(new Set(await rows.evaluateAll(nodes => nodes.map(n => n.dataset.intentRow))).size).toBe(22);
  const sourceCount = all.filter(i => i.workspaceId === data.intents[0].workspaceId).length;
  await expect(page.locator(`[data-workspace-group="${data.intents[0].workspaceId}"] .it-group-count`)).toHaveText(`${sourceCount} intents`);
  await choose("columns"); await expect(rows).toHaveCount(2);
  expect(new URLSearchParams(new URL(page.url()).hash.slice(1)).get("page")).toBe("2");
  expect(requestedPages).toContain(1); expect(requestedPages).toContain(2);
  await page.unroute("**/api/leadership?*");
  checks.push("Column pagination remains intact; Workspace grouping reads every result page, avoids duplicates, and preserves the prior column page.");

  await page.route("**/api/leadership?*", async route => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      ...data, intents: data.intents.map((i, index) => index ? i : { ...i, space: null, spaceId: null, workspace: null, workspaceId: null, workspaceContext: null })
    }) });
  });
  await page.goto(base + "/#view=intents&layout=columns", { waitUntil: "networkidle" });
  await expect(page.locator(`[data-intent-row="${data.intents[0].intentId}"] .it-space-cell`)).toContainText("Workspace not recorded");
  await choose("workspaces");
  await expect(page.locator('[data-workspace-group="unrecorded"]')).toContainText("Workspace not recorded");
  await expect(rows).toHaveCount(7);
  await page.unroute("**/api/leadership?*");
  checks.push("Legacy intents without a recorded Workspace remain visible in both layouts without inventing one.");
  expect(mutations).toEqual([]); expect(errors).toEqual([]);
  checks.push("No data mutations or browser runtime errors occurred.");
} finally {
  await writeFile("qa/intent-views-browser.json", JSON.stringify({
    checkedAt: new Date().toISOString(), browser: "Chrome", checks, errors, mutations,
    scope: "Main Intents views using committed demo records; controlled responses cover pagination and missing Workspace metadata."
  }, null, 2) + "\n");
  await browser.close();
}
console.log(JSON.stringify({ passed: checks.length, checks, errors, mutations }, null, 2));
