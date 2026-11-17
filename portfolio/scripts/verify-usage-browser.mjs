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
const panel = page.locator("#token-usage"), dialog = page.getByRole("dialog");
try {
  await page.goto(base, { waitUntil: "networkidle" });
  const overview = await (await page.request.get(base + "/api/leadership")).json();
  const byName = title => overview.intents.find(intent => intent.title === title);
  const checkout = byName("Checkout Modernization"), catalog = byName("Catalog Search"), missing = byName("Account Onboarding");
  expect(checkout.usage.counts.input).toBe(2148000);
  expect(overview.summary.tokenUsage.counts.input).toBe(10010000);
  await expect(page.locator("#nav").getByRole("link", { name: "Learnings", exact: true })).toHaveCount(1);
  await expect(page.locator(".token-overview")).toContainText("4 of 7 intents report input tokens");
  await expect(page.locator(".token-overview")).toContainText("10M");
  await fits();
  checks.push("The overview exposes recorded token totals with four-of-seven reporting coverage.");

  // Per-intent usage appears on the board's intent tiles; the map summarizes status and coverage.
  await page.goto(base + "/?preview=navigation#view=portfolio&layout=board", { waitUntil: "networkidle" });
  await expect(page.locator(".v-intent-tile").filter({ hasText: "Checkout Modernization" }).locator(".delivery-compact-tokens")).toContainText("2.1M in · 268.4k out tokens");
  await fits();
  checks.push("The lifecycle board includes each intent's recorded input and output usage.");

  const visit = async intent => {
    await page.goto(base + `/?preview=navigation#view=intent&id=${intent.intentId}`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: intent.title, exact: true })).toBeVisible();
  };
  await visit(checkout);
  await expect(page.locator(".token-summary")).toBeInViewport();
  await page.getByRole("button", { name: "View token usage", exact: true }).click();
  await expect(panel).toBeFocused();
  await expect(panel.locator('[data-token-metric="input"]')).toContainText("2,148,000 tokens");
  await expect(panel.locator('[data-token-metric="output"]')).toContainText("268,400 tokens");
  await expect(panel.locator('[data-token-metric="cacheRead"]')).toContainText("8,950,000 tokens");
  await expect(panel.locator('[data-token-metric="cacheWrite"]')).toContainText("485,000 tokens");
  await expect(panel.getByRole("button", { name: "By phase", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator("tbody tr")).toHaveCount(4);
  await expect(panel).toContainText("ongoing or unreported stages may be missing");
  await fits();
  await page.screenshot({ path: "qa/token-usage-desktop.png" });
  checks.push("A visible Tokens card opens exact input/output/cache counters and phase share bars; stage subtotals are labeled.");

  for (const [group, text, rows] of [["By stage", "Functional Design", 4], ["By model", "claude-sonnet", 2], ["By agent", "developer", 2]]) {
    await panel.getByRole("button", { name: group, exact: true }).click();
    await expect(panel.getByRole("button", { name: group, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(panel.locator("tbody")).toContainText(text);
    await expect(panel.locator("tbody tr")).toHaveCount(rows);
    if (group !== "By stage") await expect(panel).toContainText("≈ marks rounded values");
  }
  await page.screenshot({ path: "qa/token-usage-agents.png" });
  checks.push("Phase, stage, model and agent controls update the breakdown and disclose rounded native values.");

  await panel.getByRole("button", { name: "By stage", exact: true }).click();
  await panel.locator("tbody tr").filter({ hasText: "Functional Design" }).getByRole("button", { name: "1 record", exact: false }).click();
  await expect(dialog).toContainText("Token usage evidence");
  await expect(dialog).toContainText("480000");
  await expect(dialog).toContainText("66000");
  await expect(dialog).toContainText("Tokens By Model");
  await expect(dialog.locator(".usage-source-ref")).toContainText("audit/session.md:");
  await page.screenshot({ path: "qa/token-usage-evidence.png" });
  await dialog.getByRole("button", { name: "Read audit file", exact: false }).click();
  await expect(dialog.locator(".delivery-source-lines")).toContainText("**Tokens In**:");
  const downloadHref = await dialog.getByRole("link", { name: "Download file", exact: false }).getAttribute("href");
  const download = await page.request.get(base + downloadHref);
  expect(download.status()).toBe(200);
  expect(download.headers()["content-disposition"]).toContain("attachment");
  expect(await download.text()).toContain("**Tokens In**: 480000");
  await page.keyboard.press("Escape");
  checks.push("Usage evidence shows the exact receipt inline and opens/downloads its committed audit file.");

  await panel.getByRole("button", { name: "By phase", exact: true }).click();
  await panel.getByRole("button", { name: "Read audit evidence", exact: false }).click();
  await expect(dialog.locator(".usage-receipt")).toHaveCount(4);
  await page.keyboard.press("Escape");
  checks.push("The total's evidence includes every contributing stage receipt.");

  await visit(catalog);
  await expect(panel).toContainText("Workflow total");
  await panel.getByRole("button", { name: "By stage", exact: true }).click();
  await expect(panel.locator("tbody tr").filter({ hasText: "Stage not recorded" })).toContainText("128k");
  await expect(panel.locator('[data-token-metric="input"]')).toContainText("5,726,000 tokens");
  checks.push("Completed intent usage uses the workflow total and exposes usage without a recorded stage.");

  await visit(missing);
  await expect(page.locator(".token-summary")).toContainText("Not recorded");
  await expect(panel.locator(".usage-empty")).toContainText("Not recorded");
  await expect(panel.locator("[data-token-metric]")).toHaveCount(0);
  checks.push("An intent without usage shows Not recorded instead of fabricated zero counts.");

  await page.setViewportSize({ width: 390, height: 844 });
  await visit(checkout);
  await page.getByRole("button", { name: "View token usage", exact: true }).click();
  await panel.getByRole("button", { name: "By agent", exact: true }).click();
  await fits();
  await panel.screenshot({ path: "qa/token-usage-mobile.png" });
  await panel.getByRole("button", { name: "Read audit evidence", exact: false }).click();
  expect(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  await fits(); await page.screenshot({ path: "qa/token-usage-evidence-mobile.png" });
  await page.keyboard.press("Escape");
  checks.push("Token controls, counters, and source evidence fit mobile; the table scrolls within its panel.");

  // Learnings is a primary view again: its API answers and the bookmark opens the Learnings page.
  expect((await page.request.get(base + "/api/leadership/learnings")).status()).toBe(200);
  await page.goto(base + "/#view=learnings", { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Learnings", exact: true })).toBeVisible();
  await expect(page.locator("#nav").getByRole("link", { name: "Learnings", exact: true })).toHaveAttribute("aria-current", "page");
  checks.push("The Learnings bookmark opens the Learnings view alongside token usage.");
  expect(mutations).toHaveLength(0);
  expect(errors).toHaveLength(0);
  checks.push("No console/runtime errors or data mutations occurred during the usage walkthrough.");
  const result = { checkedAt: new Date().toISOString(), target: base, checks, errors, mutations, passed: true };
  await writeFile("qa/usage-browser.json", JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  await page.screenshot({ path: "qa/usage-browser-failure.png", fullPage: true }).catch(() => {});
  await writeFile("qa/usage-browser.json", JSON.stringify({ checkedAt: new Date().toISOString(), target: base, checks, errors, mutations, passed: false, error: String(error) }, null, 2) + "\n");
  throw error;
} finally { await browser.close(); }
