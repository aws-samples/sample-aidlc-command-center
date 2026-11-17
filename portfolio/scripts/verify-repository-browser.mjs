// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { chromium, expect } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

await mkdir("qa", { recursive: true });
const base = process.argv[2] ?? process.env.AIDLC_DASHBOARD_URL ?? "http://127.0.0.1:4380";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1512, height: 982 }, deviceScaleFactor: 1 });
const checks = [], errors = [];
let selectedPayload, connectionInput, createdInitiativeId;
const connections = [], scopeLabels = { github: "GitHub organization", gitlab: "GitLab group", bitbucket: "Bitbucket workspace", "azure-devops": "Azure DevOps organization" };
page.on("pageerror", error => errors.push(error.message));
page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
try {
  // Only provider metadata/authentication and the selection endpoint are mocked.
  // Portfolio, audit evidence, sessions, and local repository data are real.
  await page.route("**/api/providers", async route => {
    const response = await route.fetch(), data = await response.json();
    await route.fulfill({ response, json: { ...data, connections } });
  });
  await page.route("**/api/provider-connections**", async route => {
    const path = new URL(route.request().url()).pathname;
    let body;
    const rows = [
      { key: "checkout", name: "checkout", fullName: "example-team/checkout", private: true, description: "Checkout service", defaultBranch: "main", archived: false, disabled: false },
      { key: "catalog", name: "catalog", fullName: "example-team/catalog", private: true, description: "Catalog service", defaultBranch: "trunk", archived: false, disabled: false },
      { key: "empty", name: "empty", fullName: "example-team/empty", private: true, description: "Empty repository", defaultBranch: null, archived: false, disabled: false }
    ];
    if (path === "/api/provider-connections") {
      connectionInput = route.request().postDataJSON();
      const { provider, namespace, host, authentication } = connectionInput;
      const existing = connections.find(c => c.provider === provider && c.namespace === namespace);
      const connection = { id: existing?.id || "connection-11111111-2222-3333-4444-" + String(connections.length + 1).padStart(12, "0"), provider, namespace, host, authentication };
      if (!existing) connections.push(connection);
      body = { connection, repositories: rows, nextCursor: "next-test-page" };
    }
    else if (path.endsWith("/repositories")) {
      const connection = connections.find(c => path.includes(c.id));
      body = { connection, repositories: new URL(route.request().url()).searchParams.has("cursor") ?
        [{ key: "reporting", name: "reporting", fullName: "example-team/reporting", private: true, description: "Reporting", defaultBranch: "main" }] : rows,
        nextCursor: null };
    }
    else if (path.endsWith("/connect")) {
      selectedPayload = route.request().postDataJSON();
      const connection = connections.find(c => path.includes(c.id));
      body = { connection, results: selectedPayload.repositories.map(key => key === "catalog" ?
        { key, error: "Repository permissions changed. Update access and retry." } : { key, name: key, repositoryId: "repo-ui-fixture-" + key }) };
    } else throw new Error("Unexpected provider test request: " + path);
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  await page.goto(base, { waitUntil: "networkidle" });
  await expect(page.getByRole("heading", { name: "Portfolio home", exact: true })).toBeVisible();
  await expect(page.locator(".v-ring")).toHaveAttribute("aria-label", /^7 intents\./);
  await expect(page.getByRole("navigation", { name: "Portfolio views" }).getByRole("link")).toHaveCount(2);
  await expect(page.locator(".v-status-legend .v-legend-item").filter({ hasText: "Awaiting decision" }).locator("strong")).toHaveText("1");
  await expect(page.locator(".v-status-legend .v-legend-item").filter({ hasText: "Blocked" }).locator("strong")).toHaveText("1");
  await expect(page.locator(".v-big-fraction")).toContainText("3/ 4");
  await fits();
  await page.screenshot({ path: "qa/leadership-overview.png", fullPage: true });
  checks.push("Portfolio home renders seven committed intents across four repositories, with decisions, blockers, and reporting coverage");

  const nav = page.locator("#nav");
  const workspacesNav = nav.getByRole("link", { name: "Workspaces", exact: true });
  const allWork = page.getByRole("navigation", { name: "All portfolio work" });
  const workspaceCards = page.locator(".v-repository[data-workspace-card]");
  await expect(page.locator("#nav a").nth(2)).toHaveText("Workspaces");
  await expect(page.locator(".info-strip")).toContainText("1 committed intent is awaiting a readable audit");
  const workspaceShortcut = page.getByRole("link", { name: "View workspace records", exact: false });
  await workspaceShortcut.click();
  await expect(page.getByRole("heading", { name: "All workspaces", exact: true })).toBeVisible();
  await expect(workspacesNav).toHaveAttribute("aria-current", "page");
  await expect(workspaceCards).toHaveCount(3);
  await expect(allWork.getByRole("link", { name: /All workspaces/ })).toContainText("3");
  await expect(allWork.getByRole("link", { name: /All intents/ })).toContainText("7");
  await expect(page.getByRole("link", { name: "← All intents", exact: true })).toHaveCount(0);
  checks.push("Workspaces has its own primary navigation tab and a portfolio-home shortcut, with committed workspace and intent counts.");

  await page.setViewportSize({ width: 390, height: 844 });
  await nav.getByRole("link", { name: "Home", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Portfolio home", exact: true })).toBeVisible();
  await expect(workspacesNav).toBeInViewport({ ratio: 1 });
  await fits(); await page.screenshot({ path: "qa/spaces-discovery-mobile.png" });
  await workspaceShortcut.focus(); await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "All workspaces", exact: true })).toBeVisible();
  await expect(workspacesNav).toHaveAttribute("aria-current", "page");
  await fits(); await page.screenshot({ path: "qa/spaces-overview-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1512, height: 982 });
  await expect(page.locator(".v-intent-tile")).toHaveCount(7);
  checks.push("Workspaces navigation is visible on mobile without scrolling, and the home shortcut works from the keyboard.");

  await page.locator(".v-intent-tile").filter({ hasText: "Customer Data Import" }).locator(".v-intent-main").click();
  await expect(page.getByRole("heading", { name: "Customer Data Import", exact: true })).toBeVisible();
  await expect(page.locator("#content")).toContainText("Blocking check · schema-contract");
  await expect(page.locator(".intent-phases .underway")).toContainText("Construction");
  await expect(page.getByRole("heading", { name: "Published checkpoint", exact: true })).toBeVisible();
  await expect(page.locator(".checkpoint-time")).toHaveCount(3);
  await expect(page.locator("#publication")).toContainText("Audit committed");
  await fits();
  await page.screenshot({ path: "qa/leadership-intent.png", fullPage: true });
  checks.push("Intent detail separates phase progress, blockers, sessions, and the three publication clocks");
  await page.locator(".attention-detail-card").filter({ hasText: "Blocking check" }).getByRole("button", { name: "Explore details", exact: false }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Customer Data Import", exact: true })).toBeVisible();
  await expect(page.locator(".attention-timeline")).toContainText("Sensor Failed");
  await expect(page.locator(".attention-timeline")).toContainText("schema-contract");
  await expect(page.locator(".attention-event-facts")).toContainText(["Gate effectblocking", "Findings count2"]);
  await expect(page.locator(".attention-provenance").first()).toContainText("audit/session.md:");
  await page.screenshot({ path: "qa/leadership-evidence.png", fullPage: true });
  await page.keyboard.press("Escape"); await expect(page.getByRole("dialog")).toBeHidden();
  checks.push("Blocking status opens its reason and causal audit events, with committed files and line provenance");

  await page.locator(".preview-attention").click();
  await expect(page.getByRole("heading", { name: "Needs attention", exact: true })).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(4);
  await expect(page.locator("tbody")).toContainText("Analytics Export");
  await expect(page.locator("tbody")).toContainText("days without an audit update");
  checks.push("Attention view includes open decisions, blocking checks, requested revisions, and stale paused work");
  await allWork.getByRole("link", { name: /All intents/ }).click();
  await expect(page.getByRole("heading", { name: "All intents", exact: true })).toBeVisible();
  await page.getByLabel("Find an intent", { exact: true }).fill("checkout");
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await expect(page.locator("tbody")).toContainText("Checkout Modernization");
  await expect(page.locator("tbody")).toContainText("In progress");
  checks.push("Portfolio filtering finds the requested intent without changing its recorded status");

  await workspacesNav.click();
  await expect(page.getByRole("heading", { name: "All workspaces", exact: true })).toBeVisible();
  await expect(workspaceCards).toHaveCount(3);
  await fits(); await page.screenshot({ path: "qa/spaces-overview.png", fullPage: true });
  await workspaceCards.filter({ hasText: "Commerce platform" }).getByRole("link", { name: "Commerce platform", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Commerce platform", exact: true })).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.getByRole("navigation", { name: "Workspace sections" }).getByRole("link", { name: /Workspace details/ }).click();
  await expect(page.getByRole("heading", { name: "Intents in this workspace", exact: false })).toBeVisible();
  await expect(workspacesNav).toHaveAttribute("aria-current", "page");
  const nativeSpaces = page.locator(".space-how");
  await expect(nativeSpaces.locator("summary")).toHaveText("Workflow context · 3 native spaces");
  await expect(nativeSpaces.locator(".space-link")).toHaveText(["default →", "discovery-lab →", "payments-team →"]);
  checks.push("The Workspaces page lists three committed workspaces; a workspace discloses its three native spaces.");
  await nativeSpaces.locator("summary").click();
  await nativeSpaces.getByRole("link", { name: /payments-team/ }).click();
  await expect(page.getByRole("heading", { name: "payments-team", exact: true })).toBeVisible();
  await expect(workspacesNav).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Ready for the first intent", exact: true })).toBeVisible();
  await expect(page.locator(".space-stats .stat").first().locator(".stat-number")).toHaveText("0");
  await page.screenshot({ path: "qa/space-empty.png", fullPage: true });
  await page.getByRole("link", { name: "← Back to workspace", exact: true }).click();
  await expect(page.locator("tbody")).toContainText("Subscription Renewal");
  await expect(page.locator("tbody")).toContainText("Native space: discovery-lab");
  await expect(page.locator("tbody")).toContainText("Awaiting committed audit");
  await expect(page.locator("tbody")).toContainText("billing-api");
  await page.locator(".space-explore").getByRole("link", { name: "Portfolio map", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Portfolio home", exact: true })).toBeVisible();
  const commerceWorkspaceId = await page.getByLabel("Workspace", { exact: true }).inputValue();
  expect(commerceWorkspaceId).toBeTruthy();
  await expect(page.locator(".v-ring")).toHaveAttribute("aria-label", /^3 intents\./);
  await expect(page.locator(".info-strip")).toContainText("1 committed intent is awaiting a readable audit");
  checks.push("Empty spaces and registry-only intents are visible; a declared intent never fabricates an audit checkpoint.");
  await page.getByRole("navigation", { name: "Portfolio views" }).getByRole("link", { name: "Lifecycle board", exact: true }).click();
  await expect(page.locator(".v-intent-tile")).toHaveCount(2);
  await expect(page.locator(".v-intent-tile")).not.toContainText(["Customer Data Import"]);
  await expect(page.locator(".v-completed-tray")).toContainText("Catalog Search");
  await expect(page.getByLabel("Workspace", { exact: true })).toHaveValue(commerceWorkspaceId);
  await page.locator(".v-intent-tile").filter({ hasText: "Checkout Modernization" }).locator(".v-intent-main").click();
  await expect(page.locator(".intent-space-context")).toContainText("checkout-api");
  await expect(page.locator(".intent-space-context")).toContainText("checkout-web");
  await expect(page.locator("#content")).toContainText("Native intent ID");
  await page.getByRole("link", { name: "← Back to portfolio", exact: true }).click();
  await expect(page.getByLabel("Workspace", { exact: true })).toHaveValue(commerceWorkspaceId);
  checks.push("Workspace scope persists across both portfolio views and intent drill-down; one intent can declare two code repositories.");
  await workspacesNav.click();
  await allWork.getByRole("link", { name: /All intents/ }).click();
  await expect(page.getByRole("heading", { name: "All intents", exact: true })).toBeVisible();
  await page.getByLabel("Workspace", { exact: true }).selectOption(commerceWorkspaceId);
  await page.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await page.goto(base + "/#view=workspace&id=" + commerceWorkspaceId);
  await expect(page.locator(".space-stats .stat").first().locator(".stat-number")).toHaveText("4");
  await page.screenshot({ path: "qa/space-detail.png", fullPage: true });
  await page.getByRole("navigation", { name: "Workspace sections" }).getByRole("link", { name: /Sessions/ }).click();
  await expect(page.locator("tbody tr")).toHaveCount(4);
  await expect(page.getByLabel("Workspace", { exact: true })).toHaveValue(commerceWorkspaceId);
  await page.goto(base + "/#view=workspace&id=" + commerceWorkspaceId);
  await page.locator(".space-how summary").click();
  await page.locator(".space-how").getByRole("link", { name: /^default/ }).click();
  await expect(page.getByRole("heading", { name: "default", exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await fits(); await page.screenshot({ path: "qa/space-detail-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1512, height: 982 });
  checks.push("Intents and sessions share Workspace filtering; native space detail fits mobile.");
  await allWork.getByRole("link", { name: /All initiatives/ }).click();
  await expect(page.getByRole("heading", { name: "All initiatives", exact: true })).toBeVisible();
  await expect(page.locator(".initiative-card").filter({ hasText: "Customer onboarding" })).toBeVisible();
  await page.screenshot({ path: "qa/initiatives-overview.png", fullPage: true });
  await page.getByRole("button", { name: "Create initiative", exact: false }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByLabel("Initiative name", { exact: true }).fill("Customer activation");
  await page.getByLabel("Outcome or description", { exact: false }).fill("Connect account setup, customer data, and checkout across teams.");
  await page.locator('[form="initiative-editor"]').click();
  await expect(page.locator("#initiative-error")).toContainText("Select at least one intent");
  const workspaceFilter = page.locator("#initiative-workspace-filter");
  const commerceRepositoryName = await page.locator("#initiative-repo-filter").getByRole("option", { name: /^Commerce platform/ }).textContent();
  await workspaceFilter.selectOption({ label: "Commerce platform" });
  await expect(page.locator("#initiative-choices")).toContainText("Subscription Renewal");
  await expect(page.locator("#initiative-choices")).toContainText("Awaiting committed audit");
  await expect(page.locator("#initiative-choices")).not.toContainText("Customer Data Import");
  await page.getByLabel("Filter by repository", { exact: true }).selectOption({ label: commerceRepositoryName });
  await page.getByRole("checkbox", { name: "Checkout Modernization · " + commerceRepositoryName, exact: true }).check();
  await workspaceFilter.selectOption({ label: "Data services" });
  await page.getByLabel("Filter by repository", { exact: true }).selectOption({ label: "Data services" });
  await page.getByRole("checkbox", { name: "Customer Data Import · Data services", exact: true }).check();
  await page.getByLabel("Search intents", { exact: true }).fill("no-such-intent");
  await expect(page.locator("#initiative-choices")).toContainText("No matching intents");
  await expect(page.locator("#initiative-selection")).toHaveText("2 intents selected across 2 repositories");
  await page.getByLabel("Search intents", { exact: true }).fill("");
  await workspaceFilter.selectOption("");
  await page.getByLabel("Filter by repository", { exact: true }).selectOption({ label: "Customer experience" });
  await page.getByRole("checkbox", { name: "Account Onboarding · Customer experience", exact: true }).check();
  await expect(page.locator("#initiative-selection")).toHaveText("3 intents selected across 3 repositories");
  await expect(page.locator("#initiative-error")).toHaveText("");
  await page.screenshot({ path: "qa/initiative-create.png" });
  await page.locator('[form="initiative-editor"]').click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("heading", { name: "Customer activation", exact: true })).toBeVisible();
  createdInitiativeId = new URLSearchParams(new URL(page.url()).hash.slice(1)).get("id");
  expect(createdInitiativeId).toMatch(/^initiative-/);
  await expect(page.locator("[data-initiative-member]")).toHaveCount(3);
  await expect(page.locator(".initiative-stats .stat").nth(1)).toContainText("3");
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("[data-initiative-member]")).toHaveCount(3);
  await fits(); await page.screenshot({ path: "qa/initiative-detail.png", fullPage: true });
  checks.push("Users create a persistent initiative across three repositories; hidden search results do not discard selected intents.");
  checks.push("The Initiative picker browses workspaces, includes registered intents awaiting audits, and retains selection across workspace filters.");

  await page.getByRole("navigation", { name: "Initiative visual views" }).getByRole("link", { name: "Portfolio map", exact: false }).click();
  await expect(page.locator(".v-ring")).toHaveAttribute("aria-label", /^3 intents\./);
  await expect(page.getByLabel("Initiative", { exact: true })).toHaveValue(createdInitiativeId);
  await page.getByRole("navigation", { name: "Portfolio views" }).getByRole("link", { name: "Lifecycle board", exact: true }).click();
  await expect(page.locator(".v-intent-tile")).toHaveCount(3);
  await expect(page.getByLabel("Initiative", { exact: true })).toHaveValue(createdInitiativeId);
  await page.getByLabel("Repository", { exact: true }).selectOption({ label: "Data services" });
  const initiativeRepositoryId = await page.getByLabel("Repository", { exact: true }).inputValue();
  await expect(page.locator(".v-intent-tile")).toHaveCount(1);
  await page.locator(".v-intent-tile .v-intent-main").click();
  await expect(page.getByRole("heading", { name: "Customer Data Import", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "← Back to portfolio", exact: true }).click();
  await expect(page.locator(".v-intent-tile")).toHaveCount(1);
  await expect(page.getByLabel("Initiative", { exact: true })).toHaveValue(createdInitiativeId);
  await expect(page.getByLabel("Repository", { exact: true })).toHaveValue(initiativeRepositoryId);
  checks.push("Initiative filtering works across map and board, combines with repository scope, and survives intent drill-down.");

  await page.goto(base + "/#view=initiative&id=" + createdInitiativeId);
  await page.getByRole("button", { name: "Edit initiative", exact: true }).click();
  await page.getByLabel("Initiative name", { exact: true }).fill("Customer activation · launch");
  await page.getByRole("button", { name: "Remove Checkout Modernization from selection", exact: true }).click();
  await page.getByRole("checkbox", { name: "Catalog Search · " + commerceRepositoryName, exact: true }).check();
  await page.locator('[form="initiative-editor"]').click();
  await expect(page.getByRole("heading", { name: "Customer activation · launch", exact: true })).toBeVisible();
  await expect(page.locator(".initiative-stats .stat").nth(2)).toContainText("1 of 3");
  await expect(page.locator("[data-initiative-member]")).toHaveCount(3);
  await expect(page.locator(".initiative-members")).not.toContainText("Checkout Modernization");
  await page.locator(".initiative-members").getByRole("link", { name: "Catalog Search", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Catalog Search", exact: true })).toBeVisible();
  await expect(page.locator(".intent-group-memberships")).toContainText("Self-service experience");
  await expect(page.locator(".intent-group-memberships")).toContainText("Customer activation · launch");
  await page.getByRole("link", { name: "← Back to initiative", exact: true }).click();
  await expect(page.locator("[data-initiative-member]")).toHaveCount(3);
  checks.push("Editing initiative names and membership updates explicit completion counts; an intent can appear in multiple groups.");

  await page.setViewportSize({ width: 390, height: 844 });
  await fits(); await page.screenshot({ path: "qa/initiative-detail-mobile.png", fullPage: true });
  await page.getByRole("button", { name: "Edit initiative", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await fits();
  expect(await page.getByRole("dialog").evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth + 1)).toBe(true);
  await expect(page.locator('[form="initiative-editor"]')).toBeInViewport();
  await page.screenshot({ path: "qa/initiative-edit-mobile.png" });
  await page.getByRole("button", { name: "Remove initiative", exact: true }).click();
  await expect(page.getByRole("dialog")).toContainText("Its 3 intents, repositories, and committed audit evidence remain available");
  await page.getByRole("button", { name: "Remove grouping", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByRole("heading", { name: "All initiatives", exact: true })).toBeVisible();
  await expect(page.locator(".initiative-card").filter({ hasText: "Customer activation" })).toHaveCount(0);
  createdInitiativeId = null;
  await fits(); await page.screenshot({ path: "qa/initiatives-mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1512, height: 982 });
  await page.goto(base + "/#view=portfolio&layout=map");
  await expect(page.locator(".v-ring")).toHaveAttribute("aria-label", /^7 intents\./);
  await expect(page.getByLabel("Initiative", { exact: true })).toHaveValue("");
  checks.push("Initiative creation, editing, and detail fit mobile; removing the group preserves all seven intents and their audit evidence.");

  await page.goto(base + "/#view=sessions");
  await expect(page.getByRole("heading", { name: "Sessions", exact: true })).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(8);
  await expect(page.locator("tbody .tag").filter({ hasText: "End not recorded" })).toHaveCount(2);
  await expect(page.locator("#content")).toContainText("A session can end while an intent continues");
  await fits(); await page.screenshot({ path: "qa/leadership-sessions.png", fullPage: true });
  checks.push("Sessions distinguish recorded endings from missing end events, without claiming live activity");

  const settingsMenu = page.locator('[data-header-menu="settings"]');
  await settingsMenu.locator("summary").click();
  await settingsMenu.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: /^Connections/ }).click();
  await expect(page.getByRole("heading", { name: "Repositories", exact: true })).toBeVisible();
  await expect(page.locator(".source-card")).toHaveCount(4);
  await expect(page.locator("#content")).toContainText("No Audits Found");
  await page.getByRole("button", { name: "Connect a repository", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("Repository directory or URL", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  checks.push("Repository management exposes missing audits, sync state, branch scope, and an accessible connection dialog");

  await page.getByRole("button", { name: "＋ Connect organization", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Connect your repositories", exact: true })).toBeVisible();
  await expect(page.locator(".provider-card")).toHaveCount(5);
  await fits(); await page.screenshot({ path: "qa/provider-choices.png", fullPage: true });
  await page.locator('.provider-card[href*="provider=github"]').click();
  await page.getByLabel(scopeLabels.github, { exact: true }).fill("example-team");
  await page.getByLabel("Access token", { exact: true }).fill("browser-fixture-token");
  await page.getByRole("button", { name: "Find repositories", exact: true }).click();
  await expect(page.locator(".repo-choice")).toHaveCount(3);
  await expect(page.locator('input[data-provider-repo="empty"]')).toBeDisabled();
  await page.locator('input[data-provider-repo="checkout"]').check();
  await expect(page.locator("#selection-count")).toHaveText("1");
  await expect(page.locator("#content")).not.toContainText("browser-fixture-token");
  await page.getByLabel("Filter loaded repositories", { exact: true }).fill("checkout");
  await expect(page.locator(".repo-choice:visible")).toHaveCount(1);
  await page.getByRole("button", { name: "Load more repositories", exact: true }).click();
  await expect(page.locator(".repo-choice")).toHaveCount(4);
  await expect(page.locator("#selection-count")).toHaveText("1");
  await expect(page.getByLabel("Filter loaded repositories", { exact: true })).toHaveValue("checkout");
  await fits(); await page.screenshot({ path: "qa/leadership-github-setup.png", fullPage: true });
  await page.getByRole("button", { name: "Connect selected repositories", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Tracked repositories", exact: true })).toBeVisible();
  expect(selectedPayload).toEqual({ repositories: ["checkout"] });
  expect(connectionInput.provider).toBe("github");
  checks.push("Provider selector offers four organization integrations and generic Git; GitHub selection preserves search and checked repositories across pagination");

  for (const provider of ["gitlab", "bitbucket", "azure-devops"]) {
    await page.getByRole("button", { name: "＋ Connect organization", exact: true }).click();
    await page.locator(`.provider-card[href*="provider=${provider}"]`).click();
    await page.getByLabel(scopeLabels[provider], { exact: true }).fill(provider === "gitlab" ? "example-team/platform" : "example-team");
    if (provider === "gitlab") {
      await page.getByLabel("GitLab host", { exact: true }).fill("https://git.company.example");
      await page.getByLabel("Access token", { exact: true }).fill("browser-fixture-token");
    } else if (provider === "bitbucket") {
      await page.getByLabel("Atlassian account email", { exact: true }).fill("builder@example.invalid");
      await page.getByLabel("Bitbucket API token", { exact: true }).fill("browser-fixture-token");
    } else await page.getByLabel("Access token", { exact: true }).fill("browser-fixture-token");
    await fits();
    await page.screenshot({ path: `qa/provider-${provider}-setup.png`, fullPage: true });
    await page.getByRole("button", { name: "Find repositories", exact: true }).click();
    await expect(page.locator(".repo-choice")).toHaveCount(3);
    expect(connectionInput.provider).toBe(provider);
    if (provider === "gitlab") { expect(connectionInput.host).toBe("https://git.company.example"); expect(connectionInput.namespace).toBe("example-team/platform"); }
    if (provider === "bitbucket") expect(connectionInput.email).toBe("builder@example.invalid");
    await page.locator('input[data-provider-repo="checkout"]').check();
    await page.getByRole("button", { name: "Connect selected repositories", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Tracked repositories", exact: true })).toBeVisible();
    expect(selectedPayload).toEqual({ repositories: ["checkout"] });
    checks.push(`${provider} connection collects provider-specific access, browses repositories, and submits only selected repository keys`);
  }
  await page.getByRole("button", { name: "＋ Connect organization", exact: true }).click();
  await expect(page.locator(".saved-connection")).toHaveCount(4);
  await page.screenshot({ path: "qa/provider-connected-organizations.png", fullPage: true });
  await page.locator(".saved-connection").filter({ hasText: "GitHub" }).getByRole("link", { name: "Update access", exact: true }).click();
  await expect(page.getByLabel("GitHub organization", { exact: true })).toHaveValue("example-team");
  await expect(page.getByLabel("Access token", { exact: true })).toHaveValue("");
  await page.getByLabel("Sign-in method", { exact: true }).selectOption("github-cli");
  await expect(page.getByLabel("Access token", { exact: true })).toBeHidden();
  await expect(page.locator('[data-auth-only="github-cli"]')).toBeVisible();
  await expect(page.locator('[data-auth-only="github-cli"]')).toContainText("gh auth login");
  await page.getByRole("button", { name: "Find repositories", exact: true }).click();
  await expect(page.locator(".repo-choice")).toHaveCount(3);
  expect(connectionInput.authentication).toBe("github-cli");
  expect(connectionInput.token).toBeUndefined();
  await page.getByRole("button", { name: "Select visible", exact: true }).click();
  await expect(page.locator("#selection-count")).toHaveText("2");
  await page.getByRole("button", { name: "Connect selected repositories", exact: true }).click();
  await expect(page.locator("#provider-error")).toContainText("permissions changed");
  await expect(page.locator('input[data-provider-repo="checkout"]')).toBeDisabled();
  await expect(page.locator('input[data-provider-repo="catalog"]')).toBeChecked();
  await expect(page.locator("#selection-count")).toHaveText("1");
  checks.push("Four organizations coexist; access updates never refill credentials; GitHub CLI is supported and partial failures preserve failed selections");
  await page.locator(".provider-other").click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByLabel("Repository directory or URL", { exact: true })).toBeVisible();
  await expect(page.getByRole("dialog")).toContainText("HTTPS and SSH");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/#view=connect");
  await expect(page.locator(".saved-connection")).toHaveCount(4);
  await fits(); await page.screenshot({ path: "qa/provider-mobile.png", fullPage: true });
  await page.locator('.provider-card[href*="provider=bitbucket"]').click();
  await expect(page.getByLabel("Atlassian account email", { exact: true })).toBeVisible();
  await fits(); await page.screenshot({ path: "qa/provider-mobile-form.png", fullPage: true });
  await page.setViewportSize({ width: 1512, height: 982 });
  checks.push("Other Git host opens the HTTPS/SSH connection form; provider selection, saved connections, and credential forms fit mobile screens");

  await settingsMenu.locator("summary").click();
  await settingsMenu.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: /^About the data/ }).click();
  await expect(page.getByRole("heading", { name: "About this data", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Freshness and coverage", exact: true })).toBeVisible();
  await expect(page.locator("#content")).toContainText("Code-only commits do not renew an audit’s freshness");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("link", { name: "↓ Export portfolio", exact: true }).click();
  await (await downloadPromise).saveAs("qa/leadership-portfolio.csv");
  checks.push("The data guide explains committed coverage and exports the leadership portfolio as CSV");

  await page.locator("#nav").getByRole("link", { name: "Home", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Portfolio home", exact: true })).toBeVisible();
  await expect(page.locator("#toast")).not.toHaveClass(/visible/, { timeout: 6000 });
  await fits(); await page.screenshot({ path: "qa/leadership-mobile.png", fullPage: true });
  checks.push("Mobile portfolio home fits the viewport without page-level horizontal overflow");
  expect(errors).toEqual([]);
  checks.push("No browser runtime or console errors");
} finally {
  if (createdInitiativeId) {
    const session = await (await page.request.get(base + "/api/session")).json();
    const current = await page.request.get(base + "/api/leadership/initiatives/" + createdInitiativeId);
    if (current.ok()) {
      const group = await current.json();
      await page.request.delete(base + "/api/leadership/initiatives/" + createdInitiativeId, { headers: { "X-CSRF-Token": session.csrf }, data: { version: group.version } });
    }
  }
  await writeFile("qa/leadership-browser.json", JSON.stringify({
    checkedAt: new Date().toISOString(), browser: "Chrome", checks, errors,
    organizationValidation: "Provider catalog is served by the app; all four providers' authentication, metadata, and selection requests use controlled fixtures. No customer organization was supplied or connected."
  }, null, 2) + "\n");
  await browser.close();
}
console.log(JSON.stringify({ passed: checks.length, checks, errors }, null, 2));
