// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Headless Chrome pass over both linked views for the scenario intent. Read-only apart from the theme preference.
// Usage: node e2e/browser.mjs <portfolio-url> <engineering-url> <output-dir> <intent-name> [learning-text]
import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const [portfolio, engineering, output, intent, learning = "Keep the greeting text in one constant"] = process.argv.slice(2);
const errors = [], checks = [];
let browser, page;
try {
  if (process.argv.length < 6) throw new Error("usage: node e2e/browser.mjs <portfolio-url> <engineering-url> <output-dir> <intent-name> [learning-text]");
  await mkdir(output, { recursive: true });
  // E2E_BROWSER_CHANNEL=chromium uses Playwright's bundled Chromium where Google Chrome is not installed.
  browser = await chromium.launch({ channel: process.env.E2E_BROWSER_CHANNEL || "chrome", headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: "light" });
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  const shot = async name => { await page.screenshot({ path: `${output}/${name}.png`, animations: "disabled" }); checks.push(name); };
  const engineeringNav = page.getByRole("navigation", { name: "Engineering page navigation" });
  const portfolioNav = page.getByRole("navigation", { name: "Portfolio page navigation" });
  // Portfolio titles the intent from its slug ("Greeting E2e"); Engineering shows the slug as-is.
  const engineeringIntent = page.getByRole("link", { name: new RegExp(intent) });
  const portfolioName = new RegExp(intent.replace(/[-_]/g, "[-_ ]"), "i");

  await page.goto(engineering);
  await expect(engineeringNav).toBeVisible();
  // A finished intent sits behind a "Show N completed" toggle: wait for the intent link or the toggle, open the toggle if that came first.
  const toggle = page.getByRole("button", { name: /^Show \d+ completed/ });
  await expect(engineeringIntent.or(toggle).first()).toBeVisible({ timeout: 15_000 });
  if (!await engineeringIntent.first().isVisible()) await toggle.first().click();
  await expect(engineeringIntent.first()).toBeVisible({ timeout: 15_000 });
  await shot("engineering-home");
  await engineeringIntent.first().click();
  await expect(page).toHaveURL(new RegExp(intent));
  await expect(page.getByRole("tab", { name: /^Story/ })).toHaveAttribute("aria-selected", "true");
  await shot("engineering-intent");
  for (const lens of ["Issues", "Tokens", "Units"]) {
    const tab = page.getByRole("tab", { name: new RegExp(`^${lens}`) });
    await tab.click();
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await shot(`engineering-${lens.toLowerCase()}`);
  }
  await engineeringNav.getByRole("link", { name: /^Health/ }).click();
  await expect(page).toHaveURL(/#\/health/);
  await expect(page.locator(".hl-page[data-loaded]")).toBeVisible();
  await shot("engineering-health");

  await page.goto(new URL("/#view=intents", portfolio).href);
  const portfolioIntent = page.getByRole("link", { name: portfolioName });
  await expect(portfolioIntent.first()).toBeVisible({ timeout: 15_000 });
  await shot("portfolio-intents");
  await portfolioIntent.first().click();
  const heading = page.getByRole("heading", { name: portfolioName, level: 1 });
  await expect(heading).toBeVisible();
  // The status badge sits beside the title in the intent header.
  await expect(heading.locator("xpath=../..")).toContainText("Completed");
  await shot("portfolio-intent");
  await page.goto(new URL("/#view=learnings", portfolio).href);
  await expect(page.getByRole("heading", { name: "Learnings", exact: true })).toBeVisible();
  await expect(page.getByText(learning).first()).toBeVisible({ timeout: 15_000 });
  await shot("portfolio-learnings");

  const switcher = page.getByRole("navigation", { name: "Application view" });
  await switcher.getByRole("link", { name: "Engineering", exact: true }).click();
  await expect(page).toHaveURL(url => url.origin === new URL(engineering).origin);
  await expect(engineeringNav).toBeVisible();
  await expect(switcher.getByRole("link", { name: "Engineering", exact: true })).toHaveAttribute("aria-current", "page");
  await switcher.getByRole("link", { name: "Portfolio", exact: true }).click();
  await expect(page).toHaveURL(url => url.origin === new URL(portfolio).origin);
  await expect(portfolioNav).toBeVisible();
  await expect(switcher.getByRole("link", { name: "Portfolio", exact: true })).toHaveAttribute("aria-current", "page");
  checks.push("view-switch");
  expect(errors).toEqual([]);
  console.log(JSON.stringify({ passed: true, checks, errors }));
} catch (error) {
  if (page) await page.screenshot({ path: `${output}/browser-failure.png`, fullPage: true }).catch(() => {});
  console.log(JSON.stringify({ passed: false, checks, errors, error: String(error) }));
  process.exitCode = 1;
} finally { await browser?.close(); }
