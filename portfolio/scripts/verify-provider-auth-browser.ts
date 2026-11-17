// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Browser check for provider sign-in: OAuth application setup, the provider
// round trip, and GitHub App setup. Provider APIs are replaced with local fakes;
// the provider's authorize page is simulated by redirecting back with a code.
import { chromium, expect } from "@playwright/test";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProviderAdapters } from "../src/provider-adapters.ts";
import type { AuthTransport } from "../src/provider-auth.ts";
import { startServer } from "../src/server.ts";

const transport: AuthTransport = async (url, init) => {
  const path = new URL(url).pathname;
  if (init.method === "POST" && path === "/oauth/token") return { status: 200, body: { access_token: "fake-access", refresh_token: "fake-refresh", expires_in: 7200 } };
  if (path === "/api/v4/user") return { status: 200, body: { username: "pat.builder" } };
  return { status: 404, body: null };
};
const adapters = new ProviderAdapters(async () => ({ headers: new Headers(), body: [
  { id: 41, name: "checkout", path_with_namespace: "acme/checkout", default_branch: "main", visibility: "private" },
  { id: 42, name: "catalog", path_with_namespace: "acme/platform/catalog", default_branch: "main", visibility: "private" }
] }));
const app = startServer({ data: mkdtempSync(join(tmpdir(), "aidlc-provider-auth-")), port: 0, background: false, providerAdapters: adapters, providerAuthTransport: transport });
const base = app.server.url.href.replace(/\/$/, "");
mkdirSync("qa", { recursive: true });
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1500, height: 1100 } });
const errors: string[] = [];
page.on("pageerror", error => errors.push(error.message));
try {
  // Simulate the provider consent page: return to the registered callback with a code.
  await page.route("https://gitlab.com/oauth/authorize**", route => {
    const request = new URL(route.request().url());
    const back = new URL(request.searchParams.get("redirect_uri")!);
    back.searchParams.set("code", "fake-code"); back.searchParams.set("state", request.searchParams.get("state")!);
    return route.fulfill({ status: 302, headers: { Location: back.href } });
  });
  await page.goto(base + "/#view=connect&provider=gitlab", { waitUntil: "networkidle" });
  await page.selectOption("#provider-auth", "oauth");
  await expect(page.getByText("One-time setup")).toBeVisible();
  await expect(page.locator("#provider-oauth-app code")).toHaveText(base + "/api/provider-oauth/callback");
  await expect(page.locator("#provider-token")).toBeHidden();
  await page.fill("#provider-namespace", "acme");
  await page.fill("#oauth-client-id", "fake-client");
  await page.fill("#oauth-client-secret", "fake-client-secret");
  await page.screenshot({ path: "qa/provider-oauth-setup.png" });
  await page.getByRole("button", { name: "Sign in with GitLab" }).click();
  await expect(page.getByRole("heading", { name: "acme repositories" })).toBeVisible();
  await expect(page.getByText("Access verified")).toBeVisible();
  await expect(page.getByText("acme/platform/catalog")).toBeVisible();
  await page.screenshot({ path: "qa/provider-oauth-picker.png" });
  await page.goto(base + "/#view=connect", { waitUntil: "networkidle" });
  await expect(page.getByText("OAuth sign-in · pat.builder")).toBeVisible();
  await page.goto(base + "/#view=connect&provider=gitlab", { waitUntil: "networkidle" });
  await page.selectOption("#provider-auth", "oauth");
  await expect(page.getByText("OAuth application ready")).toBeVisible();

  await page.goto(base + "/#view=connect&oauthError=" + encodeURIComponent("Sign-in was cancelled or the provider denied access."), { waitUntil: "networkidle" });
  await expect(page.getByRole("alert")).toHaveText("Sign-in was cancelled or the provider denied access.");

  await page.goto(base + "/#view=connect&provider=github", { waitUntil: "networkidle" });
  await page.selectOption("#provider-auth", "github-app");
  await page.fill("#github-app-id", "1234");
  await page.fill("#github-app-slug", "aidlc-portfolio");
  await page.fill("#github-app-key", generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs1", format: "pem" }).toString());
  await page.fill("#provider-namespace", "acme");
  await page.getByRole("button", { name: "Find repositories" }).click();
  await expect(page.getByText("GitHub App ready")).toBeVisible();
  await expect(page.getByRole("link", { name: /Install it on your organization/ })).toHaveAttribute("href", "https://github.com/apps/aidlc-portfolio/installations/new");
  await page.screenshot({ path: "qa/provider-github-app.png" });
  if (errors.length) throw new Error("Page errors: " + errors.join("; "));
  const listing = JSON.stringify(await (await page.request.get(base + "/api/providers")).json());
  for (const secret of ["fake-access", "fake-refresh", "fake-client-secret", "PRIVATE KEY"]) if (listing.includes(secret)) throw new Error("Secret exposed: " + secret);
  console.log("Provider sign-in browser check passed.");
} finally {
  await browser.close(); app.stop();
}
