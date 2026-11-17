// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Capture the README previews and Portfolio tour from a running, seeded demo.
// Run from the repository root.
// Usage: node scripts/capture-readme.mjs [http://127.0.0.1:4380] [portfolio/docs/images] [engineering/docs/images]
import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const base = (process.argv[2] ?? "http://127.0.0.1:4380").replace(/\/$/, "");
const output = process.argv[3] ?? "portfolio/docs/images";
const engineeringOutput = process.argv[4] ?? "engineering/docs/images";
await mkdir(output, { recursive: true });
await mkdir(engineeringOutput, { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const context = await browser.newContext({
  viewport: { width: 1512, height: 1060 },
  deviceScaleFactor: 1,
  locale: "en-US",
  timezoneId: "UTC",
  colorScheme: "light",
});
const page = await context.newPage();
const errors = [], mutations = [], screenshots = [];
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
page.on("request", request => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method())) {
    mutations.push(`${request.method()} ${new URL(request.url()).pathname}`);
  }
});
const visit = async route => {
  await page.goto(`${base}/#${route}`, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  const syncing = page.locator(".info-strip").filter({ hasText: "Reading the latest committed audits." });
  if (await syncing.count()) {
    await expect.poll(async () => {
      const response = await page.request.get(`${base}/api/leadership`);
      expect(response.ok()).toBe(true);
      return (await response.json()).repositories.every(repository => repository.status.state !== "syncing");
    }, { timeout: 15000 }).toBe(true);
    await page.getByRole("button", { name: "Refresh dashboard", exact: true }).click();
  }
  await expect(syncing).toHaveCount(0, { timeout: 15000 });
};
const capture = async (name, locator, options = {}) => {
  const path = join(output, name);
  if (locator) await locator.screenshot({ path, animations: "disabled" });
  else await page.screenshot({ path, animations: "disabled", ...options });
  screenshots.push(path);
};
const captureTopThrough = async (name, locator) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  await page.screenshot({
    path: join(output, name),
    fullPage: true,
    clip: { x: 0, y: 0, width: 1512, height: Math.ceil(box.y + box.height + 18) },
    animations: "disabled",
  });
  screenshots.push(join(output, name));
};
const captureDocumentSection = async (name, locator) => {
  await page.evaluate(() => window.scrollTo(0, 0));
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  const path = join(output, name);
  await page.screenshot({ path, fullPage: true, clip: box, animations: "disabled" });
  screenshots.push(path);
};
const captureSectionThrough = async (name, section, last) => {
  await section.scrollIntoViewIfNeeded();
  const box = await section.boundingBox(), end = await last.boundingBox();
  expect(box).not.toBeNull();
  expect(end).not.toBeNull();
  await page.screenshot({
    path: join(output, name),
    clip: { x: box.x, y: box.y, width: box.width, height: Math.ceil(end.y + end.height - box.y + 16) },
    animations: "disabled",
  });
  screenshots.push(join(output, name));
};

try {
  await visit("view=portfolio&layout=map");
  const response = await page.request.get(`${base}/api/leadership`);
  expect(response.ok()).toBe(true);
  const data = await response.json();
  expect(data.intents).toHaveLength(7);
  expect(data.intents.every(intent => intent.demo === true)).toBe(true);
  const intent = title => {
    const result = data.intents.find(item => item.title === title);
    expect(result, `Demo intent: ${title}`).toBeTruthy();
    return result;
  };
  await expect(page.getByRole("heading", { name: "Portfolio home", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Portfolio page navigation" }).getByRole("link"))
    .toHaveText(["Home", "Learnings", "Workspaces"]);
  await expect(page.getByText("DEMO PORTFOLIO", { exact: true })).toHaveCount(0);
  await expect(page.locator(".v-ring")).toContainText("7");
  await captureTopThrough("overview.png", page.locator(".portfolio-delivery"));

  const views = page.getByRole("navigation", { name: "Portfolio views" });
  await expect(views.getByRole("link")).toHaveCount(2);
  await views.getByRole("link", { name: "Lifecycle board", exact: true }).click();
  await expect(page.locator('.portfolio-workspace[data-portfolio-layout="board"]')).toBeVisible();
  await captureDocumentSection("lifecycle-board.png", page.locator(".portfolio-delivery"));

  await visit("view=attention");
  const blocked = intent("Customer Data Import");
  await page.locator(`[data-attention-intent="${blocked.intentId}"]`).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: blocked.title, exact: true })).toBeVisible();
  await expect(dialog.locator(".attention-reason")).toContainText("customer_id");
  await captureSectionThrough("attention-details.png", dialog, dialog.locator(".attention-timeline"));
  const report = dialog.locator(".attention-file")
    .filter({ has: page.getByText("schema-report.json", { exact: true }) });
  await report.getByRole("button", { name: "Preview file", exact: true }).click();
  await expect(report.locator(".attention-file-lines")).toContainText("created_at");
  const download = await report.getByRole("link", { name: "Download file", exact: false }).getAttribute("href");
  const fileResponse = await page.request.get(new URL(download, base).href);
  expect(fileResponse.ok()).toBe(true);
  expect(await fileResponse.text()).toContain("schema-contract");
  await capture("attention-evidence.png", report);
  await page.keyboard.press("Escape");

  await visit(`view=intent&id=${intent("Checkout Modernization").intentId}`);
  await expect(page.locator(".delivery-summary")).toContainText("1 / 3");
  const units = page.locator(".delivery-panel")
    .filter({ has: page.getByRole("heading", { name: "Units and delivery readiness", exact: true }) });
  await captureTopThrough("intent-progress.png", page.locator(".delivery-summary"));
  await captureDocumentSection("unit-readiness.png", units);

  await visit("view=intents");
  await expect(page.locator('.intent-list[data-intent-layout="columns"]')).toBeVisible();
  await captureTopThrough("intents.png", page.locator(".it-table tbody tr").nth(2));
  await page.getByRole("navigation", { name: "Intent views" })
    .getByRole("link", { name: "Group by workspace", exact: true }).click();
  await expect(page.locator('.intent-list[data-intent-layout="workspaces"]')).toBeVisible();
  await captureTopThrough("intents-by-workspace.png", page.locator(".it-space-group").first());

  await visit("view=workspaces");
  await expect(page.locator(".v-intent-tile")).toHaveCount(7);
  for (const i of data.intents) {
    const tile = page.locator(".v-intent-tile").filter({ has: page.getByRole("heading", { name: i.title, exact: true }) });
    const groups = data.initiativeGroups.filter(group => group.intentIds.includes(i.intentId));
    await expect(tile.locator(".v-initiative-link")).toHaveCount(groups.length);
    for (const group of groups) await expect(tile.getByRole("link", { name: "Open initiative " + group.name, exact: true })).toBeVisible();
    if (!groups.length) await expect(tile.getByText("No initiative linked", { exact: true })).toBeVisible();
  }
  await capture("all-workspaces.png", null, { fullPage: true });
  await page.locator(".v-intent-tile").filter({ has: page.getByRole("heading", { name: "Checkout Modernization", exact: true }) })
    .getByRole("link", { name: "Open initiative Customer onboarding", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Customer onboarding", exact: true })).toBeVisible();
  await expect(page.locator("[data-initiative-member]")).toHaveCount(3);
  await visit("view=workspaces");
  await page.getByRole("link", { name: "Open intent Checkout Modernization", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Checkout Modernization", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "← Back to all workspaces", exact: true }).click();
  await expect(page.locator(".v-intent-tile")).toHaveCount(7);
  await page.getByLabel("Find a workspace", { exact: true }).fill("Commerce");
  await page.locator("#workspace-filters").getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.locator(".v-intent-tile")).toHaveCount(3);
  await page.locator(".workspace-map .v-attention-link").click();
  await expect(page.locator(".v-intent-tile")).toHaveCount(1);
  await page.locator(".v-intent-main").click();
  await expect(page.getByRole("heading", { name: "Payment Recovery", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "← Back to all workspaces", exact: true }).click();
  await expect(page.getByLabel("Find a workspace", { exact: true })).toHaveValue("Commerce");
  await expect(page.locator(".v-intent-tile")).toHaveCount(1);
  await page.locator("#workspace-filters").getByRole("link", { name: "Reset", exact: true }).click();
  await expect(page.locator(".v-intent-tile")).toHaveCount(7);
  await page.getByRole("radio", { name: "Dark", exact: true }).click();
  await page.screenshot({ path: "portfolio/qa/workspace-cards-dark.png", fullPage: true, animations: "disabled" });
  await page.getByRole("radio", { name: "Light", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  await page.screenshot({ path: "portfolio/qa/workspace-cards-mobile.png", fullPage: true, animations: "disabled" });
  await page.setViewportSize({ width: 1512, height: 1060 });
  await page.getByRole("button", { name: "Connect your organization →", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Connect your repositories", exact: true })).toBeVisible();

  await visit("view=initiatives");
  await expect(page.getByRole("heading", { name: "All initiatives", exact: true })).toBeVisible();
  await capture("all-initiatives.png");
  const workspaceResponse = await page.request.get(`${base}/api/leadership/workspaces`);
  expect(workspaceResponse.ok()).toBe(true);
  const commerce = (await workspaceResponse.json()).workspaces.find(workspace => workspace.name === "Commerce platform");
  expect(commerce).toBeTruthy();
  await page.getByRole("complementary", { name: "Workspace navigation" })
    .locator(`[data-workspace-nav="${commerce.id}"]`).click();
  await expect(page.getByRole("heading", { name: commerce.name, exact: true })).toBeVisible();
  await expect(page.locator(".initiative-scoped-count").first()).toBeVisible();
  await capture("workspace-initiatives.png");
  await page.getByRole("link", { name: "Open initiative Customer onboarding", exact: true }).click();
  await expect(page.locator("[data-initiative-member]")).toHaveCount(3);
  await captureTopThrough("initiative-detail.png", page.locator(".initiative-members"));
  await page.locator(".initiative-workspace-scope").getByRole("link").click();
  await page.getByRole("button", { name: "＋ Link initiative", exact: true }).click();
  const linkTarget = page.getByRole("dialog").getByLabel("Initiative", { exact: true });
  const onboarding = await linkTarget.locator("option").filter({ hasText: "Customer onboarding" }).getAttribute("value");
  await linkTarget.selectOption(onboarding);
  await expect(page.getByRole("dialog").getByRole("checkbox", { name: "Checkout Modernization · Commerce platform", exact: true })).toBeDisabled();
  await capture("link-initiative.png", page.getByRole("dialog"));
  await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();

  await visit("view=portfolio&layout=map");
  await expect(page.locator(".token-heatmap th").first()).toHaveText("Workspace");
  await expect(page.locator('[data-overview-token="input"]')).toContainText("10,010,000");
  await expect(page.getByRole("button", { name: /(?:View|Hide) phase heatmap/ })).toHaveCount(0);
  await captureDocumentSection("token-heatmap.png", page.locator(".token-overview"));

  await visit("view=learnings");
  const entries = page.getByRole("navigation", { name: "Learning entries" }).getByRole("link");
  const reader = page.getByRole("article", { name: "Selected learning" });
  const categories = page.getByRole("navigation", { name: "Learning categories" });
  const learningMatrix = page.getByRole("region", { name: "Workspace by stage heatmap", exact: true });
  await expect(entries).toHaveCount(39);
  await expect(learningMatrix.locator("tbody tr")).toHaveCount(3);
  await expect(learningMatrix.locator("tfoot td").last()).toHaveText("39");
  await expect(page.getByText("How this is compiled", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Rules by stage", { exact: true })).toHaveCount(0);
  await captureTopThrough("portfolio-learning-heatmap.png", page.locator("#learning-heatmap"));

  await categories.getByRole("link", { name: "Agent notes" }).click();
  await page.getByRole("navigation", { name: "Agent note types" }).getByRole("link", { name: "Tradeoffs" }).click();
  await expect(entries).toHaveCount(6);
  await expect(reader.locator(".learning-reading-text")).toContainText("An asynchronous ledger write");
  await page.getByRole("button", { name: "Hide heatmap", exact: true }).click();
  await expect(learningMatrix).not.toBeVisible();
  await captureTopThrough("portfolio-learnings.png", page.locator(".learning-reader-layout"));
  const learningText = await reader.locator(".learning-reading-text").innerText();
  await reader.getByRole("button", { name: "View evidence →", exact: true }).click();
  await expect(dialog.locator(".learning-file-lines .highlight")).toContainText(learningText);
  await expect(dialog.locator(".learning-evidence-context")).toContainText("payment-adapter");
  const memoryLink = await dialog.getByRole("link", { name: "Download file" }).getAttribute("href");
  const memoryResponse = await page.request.get(new URL(memoryLink, base).href);
  expect(memoryResponse.ok()).toBe(true);
  expect(memoryResponse.headers()["content-disposition"]).toContain("attachment");
  expect(await memoryResponse.text()).toContain(learningText);
  await capture("portfolio-learning-evidence.png", dialog);
  await page.keyboard.press("Escape");

  // The main README shows both perspectives from the same linked launch.
  const sessionResponse = await page.request.get(`${base}/api/session`);
  expect(sessionResponse.ok()).toBe(true);
  const session = await sessionResponse.json();
  if (session.links?.engineering) {
    const engineering = new URL(session.links.engineering);
    expect(engineering.protocol).toBe("http:");
    expect(["localhost", "127.0.0.1"]).toContain(engineering.hostname);
    const engineeringPage = await context.newPage();
    engineeringPage.on("pageerror", error => errors.push(error.message));
    try {
      await engineeringPage.goto(engineering.href, { waitUntil: "domcontentloaded" });
      const engineeringNavigation = engineeringPage.getByRole("navigation", { name: "Engineering page navigation" });
      await expect(engineeringNavigation.getByRole("link", { name: "Health", exact: false })).toBeVisible();
      await expect(engineeringPage.getByRole("region", { name: "payments-platform", exact: true })).toBeVisible({ timeout: 15000 });
      await engineeringPage.getByRole("button", { name: "▦ Cards", exact: true }).click();
      await expect(engineeringPage.getByRole("button", { name: "▦ Cards", exact: true })).toHaveAttribute("aria-pressed", "true");
      await engineeringPage.evaluate(() => document.fonts.ready);
      const path = join(engineeringOutput, "engineering-overview.png");
      await engineeringPage.screenshot({ path, animations: "disabled" });
      screenshots.push(path);
    } finally { await engineeringPage.close(); }
  }

  expect(errors).toEqual([]);
  expect(mutations).toEqual([]);
  console.log(JSON.stringify({
    screenshots, errors, mutations,
    workspacePreview: `${base}/#view=initiatives&workspace=${commerce.id}`
  }, null, 2));
} finally {
  await browser.close();
}
