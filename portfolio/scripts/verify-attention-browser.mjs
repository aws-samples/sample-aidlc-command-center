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
const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
try {
  await page.goto(base + "/?preview=navigation#view=attention", { waitUntil: "networkidle" });
  const data = await (await page.request.get(base + "/api/leadership")).json();
  const byName = name => data.intents.find(i => i.title === name);
  const blocked = byName("Customer Data Import"), decision = byName("Payment Recovery"), revision = byName("Self Service Support");
  expect(blocked).toBeTruthy(); expect(decision).toBeTruthy(); expect(revision).toBeTruthy();
  const open = async intent => {
    await page.locator(`[data-attention-intent="${intent.intentId}"]`).first().click();
    await expect(dialog.getByRole("heading", { name: intent.title, exact: true })).toBeVisible();
    await expect(dialog.locator(".attention-reason")).toBeVisible();
  };
  await expect(page.locator("[data-intent-row]")).toHaveCount(4);
  await expect(page.locator(`[data-intent-row="${blocked.intentId}"] .it-attention-reason`)).toContainText("customer_id");
  await page.screenshot({ path: "qa/attention-list.png", fullPage: true });
  checks.push("Needs attention shows the recorded reason next to each status and an obvious See why action.");

  await open(blocked);
  await expect(dialog.locator(".attention-reason")).toContainText("schema contract");
  await expect(dialog.locator(".attention-metadata")).toContainText("Data services");
  await expect(dialog.locator(".attention-next-step")).toContainText("normalize created_at");
  await expect(dialog.getByRole("navigation", { name: "Attention items" }).getByRole("button")).toHaveCount(2);
  await expect(dialog.locator(".attention-timeline > li")).toHaveCount(2);
  await page.screenshot({ path: "qa/attention-blocker.png" });
  checks.push("A blocked intent exposes its recorded cause, impact, owner, age, next step, and causal audit events.");

  const report = dialog.locator(".attention-file").filter({ has: page.getByText("schema-report.json", { exact: true }) });
  await report.getByRole("button", { name: "Preview file", exact: true }).click();
  await expect(report.locator(".attention-file-lines")).toContainText("Missing for imported legacy records");
  await expect(report.locator(".attention-file-lines")).toContainText("created_at");
  const download = await report.getByRole("link", { name: "Download file", exact: false }).getAttribute("href");
  const response = await page.request.get(base + download);
  expect(response.status()).toBe(200);
  expect(await response.text()).toContain("schema-contract");
  await report.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "qa/attention-report.png" });
  checks.push("The referenced check report is readable inline and downloadable from the same committed snapshot.");

  await dialog.getByRole("navigation", { name: "Attention items" }).getByRole("button", { name: /Plan approval/ }).click();
  await expect(dialog.locator(".attention-reason")).toContainText("two unresolved schema-contract findings");
  await expect(dialog.locator(".attention-timeline > li")).toHaveCount(3);
  await expect(dialog.locator(".attention-timeline")).toContainText("Plan Approval Blocked");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  checks.push("Multiple items remain distinct; plan approval includes the blocking check's evidence, and Escape returns to the list.");

  await open(decision);
  await expect(dialog.locator(".attention-request")).toContainText("Should failed payments retry automatically");
  await expect(dialog.locator(".attention-metadata")).toContainText("Payments product owner");
  await expect(dialog.locator(".attention-next-step")).toContainText("Choose a retry policy");
  await page.screenshot({ path: "qa/attention-decision.png" });
  const decisionFile = dialog.locator(".attention-file").filter({ has: page.getByText("payment-recovery-decision.md", { exact: true }) });
  await decisionFile.getByRole("button", { name: "Preview file", exact: true }).click();
  await expect(decisionFile.locator(".attention-file-lines")).toContainText("Option A");
  await expect(decisionFile.locator(".attention-file-lines")).toContainText("Option B");
  await page.keyboard.press("Escape");
  checks.push("An awaiting-decision item shows the actual question and owner; its committed document includes both options.");

  await open(revision);
  await expect(dialog.locator(".attention-reason")).toContainText("low-confidence answers");
  await expect(dialog.locator(".attention-request")).toContainText("escalation path");
  await expect(dialog.locator(".attention-timeline")).toContainText("Gate Rejected");
  await expect(dialog.locator(".attention-timeline")).toContainText("Stage Revising");
  await page.keyboard.press("Escape");
  checks.push("Requested revisions retain the rejection reason even when the last event only records that revision started.");

  const stale = byName("Analytics Export");
  await open(stale);
  await expect(dialog.locator(".attention-reason")).toContainText("No audit update");
  await expect(dialog.locator(".attention-metadata")).toContainText("Not recorded");
  await expect(dialog.locator(".attention-next-step")).toContainText("Ask the team");
  await page.keyboard.press("Escape");
  checks.push("Stale checkpoints explain the reporting gap, and missing ownership is not invented.");

  await page.getByRole("navigation", { name: "Intent views" }).getByRole("link", { name: "Group by workspace", exact: true }).click();
  await expect(page.locator('.intent-list[data-intent-layout="workspaces"]')).toBeVisible();
  await page.getByLabel("Find an intent", { exact: true }).fill("Customer Data");
  await page.locator("#intent-filters").getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.locator("[data-intent-row]")).toHaveCount(1);
  await open(blocked);
  await dialog.getByRole("link", { name: "Open intent", exact: false }).click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("heading", { name: blocked.title, exact: true })).toBeVisible();
  await expect(page.locator(".attention-detail-cards")).toContainText("customer_id");
  await page.locator(".attention-detail-cards [data-attention-intent]").first().click();
  await expect(dialog.locator(".attention-reason")).toContainText("customer_id");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "← Back to needs attention", exact: true }).click();
  await expect(page.locator('.intent-list[data-intent-layout="workspaces"]')).toBeVisible();
  await expect(page.getByLabel("Find an intent", { exact: true })).toHaveValue("Customer Data");
  await expect(page.locator("[data-intent-row]")).toHaveCount(1);
  checks.push("Drill-down works from the list and intent page, preserving filters and Group by workspace on return.");

  await page.goto(base + "/?preview=navigation#view=attention", { waitUntil: "networkidle" });
  await page.setViewportSize({ width: 390, height: 844 });
  await fits();
  await open(decision);
  await expect(dialog.locator(".attention-request")).toBeVisible();
  expect(await dialog.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
  await page.screenshot({ path: "qa/attention-decision-mobile.png" });
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  checks.push("Attention details and the decision question remain readable on mobile without horizontal overflow.");

  expect(errors).toEqual([]); expect(mutations).toEqual([]);
  const result = { at: new Date().toISOString(), checks, errors, mutations,
    screenshots: ["attention-list.png", "attention-blocker.png", "attention-decision.png", "attention-report.png", "attention-decision-mobile.png"] };
  await writeFile("qa/attention-browser.json", JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
} finally { await browser.close(); }
