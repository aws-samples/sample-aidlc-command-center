// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";

const base = process.argv[2] || "http://127.0.0.1:54694";
const output = resolve(process.argv[3] || "qa/learnings");
await mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1512, height: 1000 }, colorScheme: "light" });
const page = await context.newPage(), errors = [], mutations = [];
const entries = page.locator(".learning-reader-list>a");
const pane = page.getByRole("article", { name: "Selected learning" });
page.on("pageerror", error => errors.push(error.message));
page.on("request", request => { if (!["GET", "HEAD"].includes(request.method())) mutations.push({ method: request.method(), url: request.url() }); });
const screenshot = name => page.screenshot({ path: join(output, name) });
try {
  await page.goto(base + "/#view=learnings");
  await expect(page.getByRole("heading", { name: "Learnings", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Portfolio page navigation" }).getByRole("link")).toHaveText(["Home", "Learnings", "Workspaces"]);
  await expect(page.getByRole("navigation", { name: "Application view" }).getByRole("link", { name: "Engineering", exact: true })).toBeVisible();
  await expect(entries).toHaveCount(39);
  await expect(pane).toBeVisible();
  await expect(page.getByRole("link", { name: "Compare layouts" })).toHaveCount(0);
  await expect(page.locator(".learning-options-summary>span").nth(0)).toContainText("9");
  await expect(page.locator(".learning-options-summary>span").nth(1)).toContainText("20");
  await expect(page.locator(".learning-options-summary>span").nth(2)).toContainText("6 / 4");
  const kinds = page.getByRole("navigation", { name: "Learning categories" });
  const matrix = page.getByRole("region", { name: "Workspace by stage heatmap", exact: true });
  await expect(matrix.locator("tbody tr")).toHaveCount(3);
  await expect(matrix.locator("tfoot td").last()).toHaveText("39");
  await expect(matrix.locator("thead tr").nth(1).getByRole("columnheader")).toHaveText([
    "Scope definition", "Rough mockups", "Requirements analysis", "Application design",
    "Functional design", "Code generation", "Build and test", "Stage not recorded"
  ]);
  await page.locator("#learning-heatmap").screenshot({ path: join(output, "portfolio-learning-heatmap.png") });
  await page.getByRole("button", { name: "Hide heatmap" }).click();
  await expect(matrix).not.toBeVisible();
  await screenshot("portfolio-learnings.png");
  await page.getByRole("button", { name: "Show heatmap" }).click();
  await kinds.getByRole("link", { name: "Rules learned" }).click();
  await expect(matrix.locator("tfoot td").last()).toHaveText("9");
  await matrix.getByRole("link", { name: "Commerce platform · Application design · 2 entries", exact: true }).click();
  await expect(entries).toHaveCount(2);
  await expect(matrix.locator("tbody tr")).toHaveCount(3);
  await expect(matrix.locator("tfoot td").last()).toHaveText("9");
  await expect(page.locator(".learning-pattern-selection")).toContainText("Commerce platform · Application design");
  await expect(matrix.locator('[aria-current="true"]')).toHaveCount(1);
  await expect(page.getByLabel("Workspace", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Stage", { exact: true })).toHaveValue("");
  await expect(pane.locator(".learning-reading-text")).toContainText("Name an approver");
  await screenshot("portfolio-learning-heatmap-selection.png");
  await pane.getByRole("button", { name: "View evidence" }).click();
  await expect(page.locator(".learning-file-lines .highlight")).toContainText("Name an approver");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Clear selection" }).click();
  await expect(entries).toHaveCount(9);
  await expect(matrix.locator('[aria-current="true"]')).toHaveCount(0);
  await kinds.getByRole("link", { name: "Practices" }).click();
  await expect(matrix.locator("tfoot td").last()).toHaveText("10");
  await matrix.getByRole("link", { name: "Commerce platform · Stage not recorded · 5 entries", exact: true }).click();
  await expect(entries).toHaveCount(5);
  await expect(entries.locator(".learning-kind.mandated, .learning-kind.forbidden")).toHaveCount(5);
  await expect(pane.locator(".learning-evidence-context")).toContainText("Not recorded");
  await kinds.getByRole("link", { name: "All entries" }).click();
  await expect(entries).toHaveCount(39);
  await expect(page.locator(".learning-pattern-selection")).toHaveCount(0);

  await kinds.getByRole("link", { name: "Agent notes" }).click();
  await expect(entries).toHaveCount(20);
  await screenshot("portfolio-agent-notes.png");
  const noteTypes = page.getByRole("navigation", { name: "Agent note types" });
  for (const [label, category, count] of [["Tradeoffs", "tradeoff", 6], ["Interpretations", "interpretation", 6],
    ["Deviations", "deviation", 2], ["Open questions", "open_question", 6]]) {
    await noteTypes.getByRole("link", { name: label }).click();
    await expect(entries).toHaveCount(count);
    await expect(entries.locator(`.learning-kind.${category}`)).toHaveCount(count);
    await expect(matrix.locator("tfoot td").last()).toHaveText(String(count));
  }
  await noteTypes.getByRole("link", { name: "Tradeoffs" }).click();
  await expect(entries).toHaveCount(6);
  await expect(entries.locator(".learning-kind.tradeoff")).toHaveCount(6);
  const firstText = await pane.locator(".learning-reading-text").innerText();
  await pane.getByRole("button", { name: "View evidence" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator(".learning-file-lines .highlight")).toContainText(firstText);
  await expect(page.locator(".learning-evidence-entry")).toContainText(firstText);
  await expect(page.getByRole("dialog").locator(".learning-evidence-context")).toContainText("payment-adapter");
  const downloadUrl = await page.getByRole("link", { name: "Download file" }).getAttribute("href");
  const download = await context.request.get(new URL(downloadUrl, base).href);
  expect(download.headers()["content-disposition"]).toContain("attachment");
  expect(await download.text()).toContain(firstText);
  await screenshot("portfolio-learning-evidence.png");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();

  await page.getByLabel("Workspace", { exact: true }).selectOption({ label: "Data services" });
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(entries).toHaveCount(2);
  await expect(matrix.locator("tbody tr")).toHaveCount(1);
  await expect(matrix.locator("tfoot td").last()).toHaveText("2");
  for (const origin of await entries.locator(".learning-reader-list-meta>small").allTextContents()) expect(origin).toBe("Data services");
  await page.getByLabel("Workspace", { exact: true }).selectOption("");
  await page.getByLabel("Initiative", { exact: true }).selectOption({ label: "Customer onboarding" });
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(entries).toHaveCount(3);
  await screenshot("portfolio-learning-initiative.png");
  await kinds.getByRole("link", { name: "Rules learned" }).click();
  await expect(entries).toHaveCount(8);
  await expect(matrix.locator("tfoot td").last()).toHaveText("8");
  await expect(page.locator(".learning-scope-note").first()).toContainText("shared memory");

  await page.getByRole("link", { name: "Reset", exact: true }).click();
  await expect(entries).toHaveCount(39);
  await page.getByLabel("Find a learning or note").fill("asynchronous ledger");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(entries).toHaveCount(1);
  await expect(matrix.locator("tfoot td").last()).toHaveText("1");
  await expect(pane.locator(".learning-reading-text")).toContainText("An asynchronous ledger");
  await page.getByLabel("Find a learning or note").fill("no-such-learning-2026");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("heading", { name: "No recorded entries in this selection" })).toBeVisible();

  await page.getByRole("link", { name: "Reset", exact: true }).click();
  await expect(entries).toHaveCount(39);
  await entries.nth(2).focus();
  await page.keyboard.press("Enter");
  await expect(entries.nth(2)).toHaveAttribute("aria-current", "true");
  await expect(entries.nth(2)).toBeFocused();
  const selectedUrl = page.url(), selectedText = await pane.locator(".learning-reading-text").innerText();
  await page.reload();
  await expect(entries.nth(2)).toHaveAttribute("aria-current", "true");
  await expect(pane.locator(".learning-reading-text")).toHaveText(selectedText);
  await pane.evaluate(element => { element.dataset.readPosition = "retained"; });
  await page.waitForResponse(response => response.url().endsWith("/api/session"), { timeout: 12000 });
  await expect(pane).toHaveAttribute("data-read-position", "retained");
  await page.getByRole("button", { name: "Refresh dashboard", exact: true }).click();
  await expect(pane).not.toHaveAttribute("data-read-position", "retained");
  expect(page.url()).toBe(selectedUrl);
  await expect(pane.locator(".learning-reading-text")).toHaveText(selectedText);
  await page.getByRole("radio", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await screenshot("portfolio-learnings-dark.png");
  await page.locator("#learning-heatmap").screenshot({ path: join(output, "portfolio-learning-heatmap-dark.png") });
  await page.getByRole("radio", { name: "Light", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Learnings", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await screenshot("portfolio-learnings-mobile.png");
  await matrix.evaluate(element => { element.scrollLeft = element.scrollWidth; });
  expect(await matrix.evaluate(element => element.scrollLeft > 0)).toBe(true);
  await expect(matrix.locator("thead tr").nth(1).getByRole("columnheader").first()).toHaveCSS("position", "static");
  await matrix.locator("tbody tr").filter({ has: page.getByRole("rowheader", { name: "Commerce platform", exact: true }) })
    .getByRole("link", { name: "Commerce platform · Stage not recorded · 5 entries", exact: true }).click();
  await expect(entries).toHaveCount(5);
  expect(await matrix.evaluate(element => element.scrollLeft > 0)).toBe(true);
  await page.locator("#learning-heatmap").screenshot({ path: join(output, "portfolio-learning-heatmap-mobile.png") });
  await page.getByRole("link", { name: "Clear selection" }).click();
  await expect(entries).toHaveCount(39);
  await page.getByRole("button", { name: "View evidence" }).first().click();
  await expect(page.locator(".learning-file-lines .highlight")).toBeVisible();
  expect(await page.evaluate(() => document.querySelector("#modal").getBoundingClientRect().width <= innerWidth)).toBe(true);
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 1512, height: 1000 });
  await page.goto(base + "/#view=learning-options&layout=workspaces");
  await expect(page.getByRole("heading", { name: "Learnings · layout options" })).toBeVisible();
  const options = page.getByRole("navigation", { name: "Learning layout options" });
  await expect(page.locator(".learning-workspace-book")).toHaveCount(3);
  await expect(page.locator(".learning-group-entry")).toHaveCount(39);
  await page.getByRole("button", { name: "Expand all", exact: true }).click();
  await expect(page.locator(".learning-group-entry:visible")).toHaveCount(39);
  await page.getByRole("button", { name: "Collapse all", exact: true }).click();
  await expect(page.locator(".learning-group-entry:visible")).toHaveCount(0);
  await kinds.getByRole("link", { name: "Agent notes" }).click();
  await expect(page.locator(".learning-group-entry")).toHaveCount(20);
  await page.evaluate(() => scrollTo(0, 0));
  await screenshot("option-a-workspaces.png");

  await options.getByRole("link", { name: /List \+ reading pane/ }).click();
  await expect(page.getByRole("navigation", { name: "Learning entries" }).getByRole("link")).toHaveCount(20);
  await page.locator(".learning-reader-list a").filter({ has: page.locator(".learning-kind.tradeoff") }).first().click();
  await expect(pane.locator(".learning-kind")).toHaveText("Tradeoff");
  await expect(pane.locator(".learning-reading-text")).toContainText("An asynchronous ledger write");
  await expect(pane.locator(".learning-evidence-context")).toContainText("payment-adapter");
  const readingText = await pane.locator(".learning-reading-text").innerText();
  await page.evaluate(() => scrollTo(0, 0));
  await screenshot("option-b-reader.png");
  await pane.getByRole("button", { name: "View evidence" }).click();
  await expect(page.locator(".learning-file-lines .highlight")).toContainText(readingText);
  await page.keyboard.press("Escape");
  const laterEntry = page.locator(".learning-reader-list>a").nth(15);
  await laterEntry.scrollIntoViewIfNeeded();
  const readingScroll = await page.evaluate(() => scrollY);
  await laterEntry.click();
  await expect(pane.locator("header small")).toHaveText("Entry 16 of 20");
  await expect.poll(() => page.evaluate(expected => Math.abs(scrollY - expected) < 2, readingScroll)).toBe(true);
  expect(await page.locator(".learning-reader-list").evaluate(list => list.scrollTop > 0)).toBe(true);

  await options.getByRole("link", { name: /Expandable table/ }).click();
  await expect(page.locator(".learning-comparison-row")).toHaveCount(20);
  await expect(page.locator(".learning-comparison-table th")).toHaveText(["Type", "Learning / note", "Workspace",
    "Intent / shared context", "Stage / unit", "Initiatives", "Evidence"]);
  await page.getByRole("button", { name: "Collapse all", exact: true }).click();
  await expect(page.locator(".learning-expanded-row:visible")).toHaveCount(0);
  await page.evaluate(() => scrollTo(0, 0));
  await screenshot("option-c-table.png");
  await page.locator(".learning-row-toggle").nth(2).click();
  await expect(page.locator(".learning-expanded-row:visible")).toHaveCount(1);
  await expect(page.locator(".learning-expanded-row:visible .learning-content")).toContainText("An asynchronous ledger write");
  await page.getByRole("button", { name: "Expand all", exact: true }).click();
  await expect(page.locator(".learning-expanded-row:visible")).toHaveCount(20);
  await page.getByRole("button", { name: "Collapse all", exact: true }).click();

  await page.getByLabel("Stage", { exact: true }).selectOption("code-generation");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.locator(".learning-comparison-row")).toHaveCount(4);
  await options.getByRole("link", { name: /List \+ reading pane/ }).click();
  await expect(page.locator(".learning-reader-list>a")).toHaveCount(4);
  await page.getByRole("link", { name: "Reset", exact: true }).click();
  await expect(page.locator(".learning-reader-list>a")).toHaveCount(39);
  for (const label of [/By workspace/, /List \+ reading pane/, /Expandable table/]) {
    await options.getByRole("link", { name: label }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
    await page.setViewportSize({ width: 1512, height: 1000 });
  }
  await page.getByRole("radio", { name: "Dark", exact: true }).click();
  await options.getByRole("link", { name: /List \+ reading pane/ }).click();
  await expect(page.locator(".learning-reading-pane")).toBeVisible();
  await page.evaluate(() => scrollTo(0, 0));
  await screenshot("option-b-reader-dark.png");
  await page.getByRole("radio", { name: "Light", exact: true }).click();
  await page.getByRole("link", { name: "Current layout" }).click();
  await expect(entries).toHaveCount(39);
  await page.getByRole("navigation", { name: "Portfolio page navigation" }).getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.locator(".token-summary-panel")).toBeVisible();
  await page.getByRole("navigation", { name: "Portfolio page navigation" }).getByRole("link", { name: "Workspaces", exact: true }).click();
  await expect(page.locator(".v-intent-tile")).toHaveCount(7);
  await page.getByRole("navigation", { name: "Portfolio page navigation" }).getByRole("link", { name: "Learnings", exact: true }).click();
  await expect(entries).toHaveCount(39);
  expect(errors).toEqual([]); expect(mutations).toEqual([]);
  await writeFile(join(output, "review.json"), JSON.stringify({ passed: true, errors, mutations,
    checks: ["List and reading pane is the default", "Workspace by stage heatmap", "Category totals and lifecycle stage ordering",
      "Heatmap cell selection and source evidence", "Matrix context retained while reading", "Unrecorded stages kept separate",
      "Heatmap collapse and horizontal scrolling", "Original text and counts", "All four note categories", "Source line and download", "Workspace and initiative filters",
      "Search and empty state", "Dark theme", "Mobile", "Three organization previews retain all entries",
      "Keyboard selection and focus", "Selection survives reload", "Reading remains stable during background checks", "Manual refresh retains selection",
      "Workspace expansion", "Reading pane and source", "Reading position retained", "Table expansion", "Filters retained across layouts", "Home and Workspaces navigation"] }, null, 2) + "\n");
  console.log(JSON.stringify({ passed: true, errors, mutations, output }));
} catch (error) {
  await page.screenshot({ path: join(output, "failure.png"), fullPage: true }).catch(() => {});
  await writeFile(join(output, "failure.txt"), String(error) + "\n" + await page.locator("body").innerText());
  throw error;
} finally {
  await browser.close();
}
