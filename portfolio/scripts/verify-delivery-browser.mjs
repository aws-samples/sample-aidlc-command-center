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
const dialog = page.getByRole("dialog");
const fits = () => expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
const panel = name => page.locator(".delivery-panel").filter({ has: page.getByRole("heading", { name, exact: false }) });
const metric = name => page.locator(".delivery-metric").filter({ has: page.locator("span").filter({ hasText: new RegExp("^" + name + "$") }) });
try {
  await page.goto(base + "/?preview=navigation#view=portfolio&layout=map", { waitUntil: "networkidle" });
  const data = await (await page.request.get(base + "/api/leadership")).json();
  const byName = name => data.intents.find(intent => intent.title === name);
  const checkout = byName("Checkout Modernization"), recovery = byName("Payment Recovery"),
    blocked = byName("Customer Data Import"), support = byName("Self Service Support");
  const visit = async intent => {
    await page.goto(base + `/?preview=navigation#view=intent&id=${intent.intentId}`, { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { name: intent.title, exact: true })).toBeVisible();
    await expect(page.locator(".delivery-summary")).toBeVisible();
  };
  // The map summarizes status, phase and coverage; per-intent delivery tiles live on the board.
  await expect(page.locator('.portfolio-workspace[data-portfolio-layout="map"] .v-ring')).toHaveAccessibleName(/7 intents/);
  await expect(page.locator(".v-intent-tile")).toHaveCount(0);
  await page.goto(base + "/?preview=navigation#view=portfolio&layout=board", { waitUntil: "networkidle" });
  const rows = page.locator(".v-intent-tile");
  await expect(rows).toHaveCount(6);
  await expect(rows.filter({ hasText: "Checkout Modernization" }).locator(".delivery-compact")).toContainText("1/3 units built");
  await expect(rows.filter({ hasText: "Payment Recovery" }).locator(".delivery-compact")).toContainText("3 questions waiting");
  await expect(rows.filter({ hasText: "Self Service Support" }).locator(".delivery-compact")).toContainText("1 review");
  await fits();
  await page.screenshot({ path: "qa/delivery-portfolio.png", fullPage: true });
  checks.push("The lifecycle board shows unit progress, question counts and current review follow-ups on each intent tile.");

  await visit(checkout);
  await expect(metric("Units built").locator(":scope > strong")).toHaveText("1 / 3");
  await expect(metric("Units built")).toContainText("1 in progress · 1 remaining");
  await expect(metric("Stages completed").locator(":scope > strong")).toHaveText("3 / 9");
  await expect(metric("Reviews needing changes").locator(":scope > strong")).toHaveText("0");
  await expect(page.locator(".delivery-matrix thead th")).toHaveCount(8);
  await expect(page.locator('[data-delivery-unit="checkout-api"] .delivery-cell.completed')).toHaveCount(3);
  await expect(page.locator('[data-readiness="ci-pipeline"]')).toContainText("No event yet");
  await fits();
  await page.screenshot({ path: "qa/delivery-intent.png", fullPage: true });
  checks.push("The intent shows planned vs built units and scoped stages, plus separate design, code, test and CI cells.");

  await page.locator('[data-delivery-unit="checkout-api"] button[title*="Build And Test"]').click();
  await expect(dialog).toContainText("Unit Completed");
  await expect(dialog).toContainText("build-and-test");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Read unit plan", exact: false }).click();
  await expect(dialog.locator(".delivery-source-lines")).toContainText("checkout-web");
  const fileHref = await dialog.getByRole("link", { name: "Download file", exact: false }).getAttribute("href");
  const source = await page.request.get(base + fileHref);
  expect(source.status()).toBe(200); expect(await source.text()).toContain("depends_on: [checkout-api]");
  await page.screenshot({ path: "qa/delivery-plan.png" });
  await page.keyboard.press("Escape");
  checks.push("Unit cells open the original audit event; the committed plan is readable and downloadable.");

  const reviews = panel("Reviews and rework");
  await expect(reviews.locator(".delivery-review").first()).toContainText("READY");
  await reviews.getByText("Earlier reviews · 1", { exact: true }).click();
  await expect(reviews.locator(".delivery-review").last()).toContainText("Earlier · NOT-READY");
  await expect(reviews.locator(".delivery-review").last()).toContainText("explicit timeout");
  await expect(metric("Reviews needing changes").locator(":scope > strong")).toHaveText("0");
  checks.push("Earlier failed reviews remain inspectable after a successful recheck, without staying in the current issue count.");

  const changes = page.locator(".delivery-panel").filter({ has: page.getByRole("heading", { name: /^(What changed|Recent progress)$/ }) });
  await expect(changes).toContainText("build and test completed");
  await expect(changes.locator(".delivery-milestones").filter({ hasText: "Session Ended" })).toHaveCount(0);
  checks.push("Progress history focuses on completed work, approvals and reviews rather than session churn.");

  await visit(recovery);
  await expect(metric("Waiting on input")).toContainText("3 questions");
  await expect(metric("Waiting on input")).toContainText("1 open approval");
  await expect(page.locator(".delivery-question:not(.answered)")).toHaveCount(3);
  const first = page.locator(".delivery-question").first();
  await expect(first).toContainText("Should failed payments retry automatically");
  await expect(first.locator(".delivery-options > div")).toHaveCount(2);
  await expect(first).toContainText("Payments product owner");
  await panel("Open questions").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "qa/delivery-questions.png" });
  await first.getByRole("button", { name: "See why", exact: false }).click();
  await expect(dialog.locator(".attention-request")).toContainText("Should failed payments retry automatically");
  await expect(dialog.locator(".delivery-options > div")).toHaveCount(2);
  await expect(dialog.locator(".attention-metadata")).toContainText("Payments product owner");
  await page.keyboard.press("Escape");
  checks.push("Open questions show their wording, options, owner and age; See why opens that exact question in Needs attention.");

  await first.getByRole("button", { name: "Read questions file", exact: false }).click();
  await expect(dialog.locator(".delivery-source-lines")).toContainText("[Answer]:");
  await expect(dialog.locator(".delivery-source-lines")).toContainText("Q3");
  await page.keyboard.press("Escape");
  checks.push("A question's source file opens inside the app with a download from the same checkpoint.");

  await visit(blocked);
  await expect(metric("Units built").locator(":scope > strong")).toHaveText("1 / 3");
  await expect(page.locator('[data-readiness="build-and-test"]')).toContainText("Blocked");
  await expect(page.locator('[data-delivery-unit="import-worker"] .delivery-cell.blocked')).toHaveCount(1);
  checks.push("Built code remains distinct from a blocked build/test stage.");

  await visit(support);
  await expect(metric("Reviews needing changes").locator(":scope > strong")).toHaveText("1");
  await expect(panel("Reviews and rework")).toContainText("Name the handoff owner");
  await panel("Reviews and rework").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "qa/delivery-review.png" });
  await page.getByRole("button", { name: "Read review file", exact: false }).click();
  await expect(dialog.locator(".delivery-source-lines")).toContainText('"required_action"');
  await expect(dialog.locator(".delivery-source-lines")).toContainText("handoff owner");
  await page.keyboard.press("Escape");
  checks.push("Current review findings include the requested change and a readable committed review record.");

  await page.setViewportSize({ width: 390, height: 844 });
  await visit(checkout);
  await fits();
  const matrix = page.getByRole("region", { name: "Unit delivery stages" });
  expect(await matrix.evaluate(node => node.scrollWidth > node.clientWidth)).toBe(true);
  await page.locator(".delivery-summary").evaluate(node => node.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: "qa/delivery-mobile.png" });
  await visit(recovery);
  await panel("Open questions").evaluate(node => node.scrollIntoView({ block: "start" }));
  await fits();
  await page.screenshot({ path: "qa/delivery-questions-mobile.png" });
  await page.locator(".delivery-question").first().getByRole("button", { name: "Read questions file", exact: false }).click();
  await expect(dialog.locator(".delivery-source-lines")).toContainText("Q1");
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await page.keyboard.press("Escape");
  checks.push("Mobile summaries and question cards fit; the unit matrix scrolls internally and source dialogs stay readable.");

  expect(errors).toEqual([]); expect(mutations).toEqual([]);
  const result = { at: new Date().toISOString(), checks, errors, mutations,
    screenshots: ["delivery-portfolio.png", "delivery-intent.png", "delivery-plan.png", "delivery-questions.png",
      "delivery-review.png", "delivery-mobile.png", "delivery-questions-mobile.png"] };
  await writeFile("qa/delivery-browser.json", JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(JSON.stringify({ errors, url: page.url(), page: (await page.locator("body").innerText()).slice(0, 3500) }, null, 2));
  await page.screenshot({ path: "qa/delivery-failure.png", fullPage: true });
  throw error;
} finally { await browser.close(); }
