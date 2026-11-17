// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

const base = process.argv[2] ?? process.env.AIDLC_DASHBOARD_URL ?? "http://127.0.0.1:4380";
const preview = base + "/?preview=navigation";
await mkdir("qa", { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1512, height: 1060 }, deviceScaleFactor: 1 });
const errors = [], checks = [], mutations = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
page.on("request", request => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) mutations.push(request.method() + " " + new URL(request.url()).pathname);
});
const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
// The navigation concept is always on: the header carries the attention action
// and the settings menu, and #nav is the three-link page navigation.
const navigation = page.getByRole("navigation", { name: "Portfolio page navigation" });
const section = page.getByRole("navigation", { name: "Intent section" });
const settings = page.locator('[data-header-menu="settings"]');
const intentViews = page.getByRole("navigation", { name: "Intent views" });
try {
  await page.goto(base + "/#view=intents", { waitUntil: "networkidle" });
  await expect(navigation.getByRole("link")).toHaveText(["Home", "Learnings", "Workspaces"]);
  await expect(page.locator(".preview-header-actions")).toBeVisible();
  await expect(page.locator('[data-header-menu="help"]')).toHaveCount(0);
  checks.push("The three-link page navigation and header actions are the default, with or without ?preview=navigation.");
  await page.screenshot({ path: "qa/navigation-current.png", clip: { x: 0, y: 0, width: 1512, height: 550 } });

  await page.goto(preview + "#view=intents", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "All intents", exact: true })).toBeVisible();
  await expect(navigation.getByRole("link")).toHaveText(["Home", "Learnings", "Workspaces"]);
  await expect(navigation.getByRole("link", { name: "Workspaces", exact: true })).toHaveAttribute("aria-current", "page");
  const summary = await (await page.request.get(base + "/api/leadership")).json();
  await expect(page.locator("[data-attention-count]")).toHaveText(String(summary.summary.needsAttention));
  await expect(page.locator(".preview-attention")).toHaveAttribute("aria-label", `Needs attention, ${summary.summary.needsAttention} intents`);
  await expect(page.locator(".header-mode")).toBeHidden();
  await expect(intentViews).toBeVisible();
  await expect(page.locator("[data-intent-row]")).toHaveCount(summary.intents.length);
  await expect(page.locator(".breadcrumbs")).toHaveText("Portfolio/Workspaces/All intents");
  await fits();
  await page.screenshot({ path: "qa/navigation-preview-intents.png", fullPage: true });
  await page.screenshot({ path: "qa/navigation-preview-header.png", clip: { x: 0, y: 0, width: 1512, height: 570 } });
  checks.push("Three primary tabs, live portfolio attention count, and the intent table render together; Intents sits under Workspaces.");

  await intentViews.getByRole("link", { name: "Group by workspace", exact: true }).click();
  await expect(page.locator('.intent-list[data-intent-layout="workspaces"]')).toBeVisible();
  await section.getByRole("link", { name: "Sessions", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Sessions", exact: true })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Workspaces", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(section.getByRole("link", { name: "Sessions", exact: true })).toHaveAttribute("aria-current", "page");
  await expect(page.locator(".breadcrumbs")).toHaveText("Portfolio/Workspaces/Sessions");
  await section.getByRole("link", { name: "Intents", exact: true }).click();
  await expect(page.locator('.intent-list[data-intent-layout="workspaces"]')).toBeVisible();
  checks.push("Sessions is accessible within Intents, with contextual breadcrumbs and a return to the selected table view.");

  await page.locator(".preview-attention").click();
  await expect(page.getByRole("heading", { name: "Needs attention", exact: true })).toBeVisible();
  await expect(page.locator("[data-intent-row]")).toHaveCount(summary.summary.needsAttention);
  await expect(page.locator(".preview-attention")).toHaveAttribute("aria-current", "page");
  checks.push("The attention action opens the existing filtered list and has its own active state.");

  await page.goto(preview + "#view=intents", { waitUntil: "networkidle" });
  await expect(page.locator('.intent-list[data-intent-layout="columns"]')).toBeVisible();
  await settings.locator("summary").click();
  await expect(settings.getByRole("navigation", { name: "Settings" })).toBeVisible();
  await page.screenshot({ path: "qa/navigation-preview-settings.png", clip: { x: 0, y: 0, width: 1512, height: 570 } });
  await settings.getByRole("link", { name: "Connections", exact: false }).click();
  await expect(page.getByRole("heading", { name: "Repositories", exact: true })).toBeVisible();
  await expect(settings).not.toHaveAttribute("open", "");
  await expect(settings).toHaveClass(/active/);
  await expect(page.locator(".breadcrumbs")).toHaveText("Portfolio/Settings/Connections");
  await settings.locator("summary").click();
  await settings.getByRole("link", { name: "Connect organization", exact: false }).click();
  await expect(page.getByRole("heading", { name: "Connect your repositories", exact: true })).toBeVisible();
  checks.push("Settings opens the real repository management and multi-provider connection screens.");

  await settings.locator("summary").click();
  await settings.getByRole("link", { name: "About the data", exact: false }).click();
  await expect(page.getByRole("heading", { name: "About this data", exact: true })).toBeVisible();
  await expect(page.locator(".breadcrumbs")).toHaveText("Portfolio/Help/About this data");
  await expect(settings).toHaveClass(/active/);
  await settings.locator("summary").focus();
  await page.keyboard.press("Enter");
  await expect(settings.getByRole("navigation")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).not.toHaveAttribute("open", "");
  await expect(settings.locator("summary")).toBeFocused();
  await settings.locator("summary").click();
  await expect(settings.getByRole("navigation")).toBeVisible();
  await page.getByRole("heading", { name: "About this data", exact: true }).click();
  await expect(settings).not.toHaveAttribute("open", "");
  checks.push("The settings menu also holds About the data; outside-click dismissal and keyboard Escape work.");

  await navigation.getByRole("link", { name: "Workspaces", exact: true }).click();
  await expect(page.getByRole("heading", { name: "All workspaces", exact: true })).toBeVisible();
  await expect(navigation.getByRole("link", { name: "Workspaces", exact: true })).toHaveAttribute("aria-current", "page");
  await navigation.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Portfolio home", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Portfolio views" }).getByRole("link")).toHaveText(["Portfolio map", "Lifecycle board"]);
  await page.screenshot({ path: "qa/navigation-preview-overview.png", fullPage: true });
  checks.push("Workspaces remains a primary destination, and Home offers both portfolio views.");

  await page.goto(preview + "#view=intents", { waitUntil: "networkidle" });
  await page.setViewportSize({ width: 390, height: 844 });
  for (const label of ["Home", "Learnings", "Workspaces"]) {
    await expect(navigation.getByRole("link", { name: label, exact: true })).toBeInViewport();
  }
  await expect(page.locator(".preview-attention")).toBeInViewport();
  await expect(settings.locator("summary")).toBeInViewport();
  await fits();
  await page.screenshot({ path: "qa/navigation-preview-mobile.png", fullPage: true });
  await settings.locator("summary").click();
  await expect(settings.getByRole("navigation")).toBeInViewport();
  await fits();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 360, height: 800 });
  await fits();
  await expect(navigation.getByRole("link", { name: "Workspaces", exact: true })).toBeInViewport();
  checks.push("At 390px and 360px, primary navigation and the settings menu stay visible without page overflow.");

  await page.setViewportSize({ width: 1180, height: 900 });
  await fits();
  for (const link of await navigation.getByRole("link").all()) await expect(link).toBeInViewport();
  await page.reload({ waitUntil: "networkidle" });
  await expect(navigation.getByRole("link")).toHaveCount(3);
  await expect(page.locator(".preview-header-actions")).toBeVisible();
  checks.push("The navigation survives reload unchanged.");

  expect(errors).toEqual([]);
  expect(mutations).toEqual([]);
  const result = { at: new Date().toISOString(), preview: preview + "#view=intents", checks, errors, mutations,
    screenshots: ["navigation-preview-header.png", "navigation-preview-intents.png", "navigation-preview-settings.png", "navigation-preview-overview.png", "navigation-preview-mobile.png"] };
  await writeFile("qa/navigation-preview-browser.json", JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
} finally {
  await browser.close();
}
