// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Run against an illustrative launcher demo. Only demo theme preferences may change.
// Usage: node scripts/verify-launcher-browser.mjs <printed-url> [engineering|portfolio|both]
import { chromium, expect } from "@playwright/test";
import { mkdir } from "node:fs/promises";

const base = new URL(process.argv[2] ?? "http://127.0.0.1:4380");
const mode = process.argv[3] ?? "both";
if (!["engineering", "portfolio", "both"].includes(mode)) throw new Error("Choose engineering, portfolio, or both.");
if (base.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(base.hostname)) {
  throw new Error("Use the loopback URL printed by the launcher.");
}
const output = `qa/launcher/${mode}`;
await mkdir(output, { recursive: true });
let engineering = mode === "engineering" ? base : null;
if (mode !== "engineering") {
  const session = await (await fetch(new URL("/api/session", base))).json();
  if (mode === "both") {
    expect(session.links?.engineering).toBeTruthy();
    engineering = new URL(session.links.engineering);
  } else expect(session.links?.engineering).toBeUndefined();
}
if (engineering) expect(engineering.searchParams.get("t")).toBeTruthy();
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: "light" });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
try {
  const switcher = () => page.getByRole("navigation", { name: "Application view" });
  const checkEngineering = async () => {
    await expect(page.getByRole("navigation", { name: "Engineering page navigation" }).getByRole("link", { name: "Home", exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "payments-platform", exact: true })).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: `${output}/engineering.png`, animations: "disabled" });
  };
  if (mode === "engineering") {
    await page.goto(base.href);
    await checkEngineering();
    await expect(switcher()).toHaveCount(0);
  } else {
    await page.goto(new URL("/#view=workspaces", base).href);
    await expect(page.getByRole("heading", { name: "Explore by workspace", exact: true })).toBeVisible();
    const returnHash = new URL(page.url()).hash;
    await page.screenshot({ path: `${output}/portfolio.png`, animations: "disabled" });
    if (mode === "portfolio") {
      await expect(switcher().getByRole("link", { name: "Engineering", exact: true })).toBeHidden();
    } else {
      await page.getByRole("radio", { name: "Dark", exact: true }).click();
      await switcher().getByRole("link", { name: "Engineering", exact: true }).click();
      await expect(page).toHaveURL(url => url.origin === engineering.origin);
      await expect(switcher().getByRole("link", { name: "Engineering", exact: true })).toHaveAttribute("aria-current", "page");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await checkEngineering();
      await page.getByRole("radio", { name: "Light", exact: true }).click();
      // Engineering persists theme choices before updating the companion link.
      await expect(page.getByRole("radio", { name: "Light", exact: true })).toHaveAttribute("aria-checked", "true");
      await expect(switcher().getByRole("link", { name: "Portfolio", exact: true })).toHaveAttribute("href", /cc_theme=light/);
      await switcher().getByRole("link", { name: "Portfolio", exact: true }).click();
      await expect(page).toHaveURL(url => url.origin === base.origin && url.hash === returnHash);
      await expect(switcher().getByRole("link", { name: "Portfolio", exact: true })).toHaveAttribute("aria-current", "page");
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    }
  }
  expect(errors).toEqual([]);
  console.log(`PASS: ${mode} renders without page errors${mode === "both" ? "; the switch carries theme and restores the Portfolio page using the current Engineering token" : "; no companion link is advertised"}.`);
} finally { await browser.close(); }
