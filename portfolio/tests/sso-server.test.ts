// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../src/server.ts";
import { basic, fixture, temp } from "./helpers.ts";
import { atomicWrite, hash } from "../src/util.ts";
import { loadSsoConfig, mapGroups } from "../src/sso-config.ts";
import { CLIENT_ID, ISSUER, idClaims, mockIdp } from "./oidc-helpers.ts";

const apps: ReturnType<typeof startServer>[] = [];
afterEach(() => { for (const app of apps.splice(0)) app.stop(); });

const providerConfig = (secretFile: string, patch: Record<string, unknown> = {}) => ({
  sessionHours: 2,
  providers: [{
    id: "test", label: "Sign in with Test", issuer: ISSUER, clientId: CLIENT_ID, clientSecretFile: secretFile,
    mappings: [{ anyOf: ["admins"], role: "admin", projects: ["*"] }, { anyOf: ["readers"], role: "viewer", projects: ["p1"] }],
    ...patch
  }]
});

async function setup(options: { authFile?: boolean } = {}) {
  const data = temp(), idp = await mockIdp();
  const secretFile = join(data, "sso-secret"), ssoConfig = join(data, "sso.json");
  writeFileSync(secretFile, "test-only-client-secret"); chmodSync(secretFile, 0o600);
  atomicWrite(ssoConfig, JSON.stringify(providerConfig(secretFile)));
  const authFile = join(data, "users.json");
  if (options.authFile) atomicWrite(authFile, JSON.stringify({ users: [{ id: "admin", name: "Admin", role: "admin", projects: ["*"], tokenSha256: hash("test-admin-secret") }] }));
  const uiDir = temp(); writeFileSync(join(uiDir, "index.html"), "<!doctype html><title>AIDLC</title>");
  const app = startServer({ data, port: 0, background: false, uiDir, ssoConfig, ssoFetch: idp.fetch, ...(options.authFile ? { authFile } : {}) });
  apps.push(app);
  app.store.ingest(fixture(basic, "visible", "p1")); app.store.ingest(fixture(basic, "hidden", "p2"));
  return { app, idp, url: app.server.url.toString(), ssoConfig, secretFile };
}

const cookie = (response: Response, name: string) => {
  for (const line of response.headers.getSetCookie()) if (line.startsWith(name + "=")) return line;
  return null;
};
const value = (line: string | null) => line?.split(";")[0] ?? "";
const ssoError = (response: Response) => new URLSearchParams((response.headers.get("Location") ?? "").replace(/^\/#/, "")).get("ssoError") ?? "";

// Drives the browser half of the flow: start, the IdP's redirect, and the callback.
async function signIn(env: Awaited<ReturnType<typeof setup>>, groups: unknown = ["readers"]) {
  const start = await fetch(env.url + "api/sso/start?provider=test", { redirect: "manual" });
  const binding = cookie(start, "aidlc_sso");
  const authorize = new URL(start.headers.get("Location") ?? "");
  const state = authorize.searchParams.get("state")!, nonce = authorize.searchParams.get("nonce")!;
  env.idp.state.codes.set("code-1", idClaims(nonce, { groups }));
  const callback = await fetch(env.url + `api/sso/callback?code=code-1&state=${encodeURIComponent(state)}`, {
    redirect: "manual", headers: { Cookie: value(binding) }
  });
  return { start, binding, authorize, state, callback, session: value(cookie(callback, "aidlc_session")) };
}

describe("single sign-on", () => {
  test("the session endpoint lists providers without exposing configuration", async () => {
    const env = await setup();
    const session = await (await fetch(env.url + "api/session")).json() as any;
    expect(session.authenticated).toBe(false);
    expect(session.mode).toBe("shared");
    expect(session.sso).toEqual([{ id: "test", label: "Sign in with Test" }]);
    expect(JSON.stringify(session)).not.toContain("test-only-client-secret");
  });

  test("a mapped user signs in with PKCE, a nonce, and a browser-bound state", async () => {
    const env = await setup();
    const { start, binding, authorize, callback, session } = await signIn(env);
    expect(start.status).toBe(303);
    expect(authorize.origin + authorize.pathname).toBe(ISSUER + "/authorize");
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.get("redirect_uri")).toBe(env.url + "api/sso/callback");
    expect(binding).toContain("HttpOnly");
    expect(binding).toContain("SameSite=Lax");
    expect(callback.status).toBe(303);
    expect(callback.headers.get("Location")).toBe("/");
    expect(cookie(callback, "aidlc_session")).toContain("SameSite=Strict");
    expect(cookie(callback, "aidlc_session")).toContain("Max-Age=7200");
    expect(value(cookie(callback, "aidlc_sso"))).toBe("aidlc_sso=");
    expect(env.idp.state.tokenRequests[0]!.body.get("code_verifier")).toBeTruthy();

    const me = await (await fetch(env.url + "api/session", { headers: { Cookie: session } })).json() as any;
    expect(me.principal).toEqual({ name: "Test User", role: "viewer", projects: ["p1"] });
    const runs = await (await fetch(env.url + "api/runs", { headers: { Cookie: session } })).json() as any;
    expect(runs.summary.total).toBe(1);
  });

  test("state is single use", async () => {
    const env = await setup();
    const first = await signIn(env);
    env.idp.state.codes.set("code-1", idClaims(first.authorize.searchParams.get("nonce")!, { groups: ["readers"] }));
    const replay = await fetch(env.url + `api/sso/callback?code=code-1&state=${encodeURIComponent(first.state)}`, {
      redirect: "manual", headers: { Cookie: value(first.binding) }
    });
    expect(replay.headers.get("Location")).toStartWith("/#ssoError=");
    expect(cookie(replay, "aidlc_session")).toBeNull();
  });

  test("a callback from a different browser is rejected", async () => {
    const env = await setup();
    const start = await fetch(env.url + "api/sso/start?provider=test", { redirect: "manual" });
    const authorize = new URL(start.headers.get("Location")!);
    env.idp.state.codes.set("code-1", idClaims(authorize.searchParams.get("nonce")!, { groups: ["admins"] }));
    for (const headers of [{}, { Cookie: "aidlc_sso=attacker-binding" }] as Record<string, string>[]) {
      const callback = await fetch(env.url + `api/sso/callback?code=code-1&state=${authorize.searchParams.get("state")}`, { redirect: "manual", headers });
      expect(callback.headers.get("Location")).toStartWith("/#ssoError=");
      expect(cookie(callback, "aidlc_session")).toBeNull();
    }
    // The failed attempt consumed the state, and the code was never exchanged.
    expect(env.idp.state.tokenRequests).toHaveLength(0);
  });

  test("users outside every mapped group are refused", async () => {
    const env = await setup();
    const { callback } = await signIn(env, ["contractors"]);
    expect(ssoError(callback)).toContain("not in a group");
    expect(cookie(callback, "aidlc_session")).toBeNull();
  });

  test("an IdP error and an unknown provider do not create sessions", async () => {
    const env = await setup();
    const unknown = await fetch(env.url + "api/sso/start?provider=other", { redirect: "manual" });
    expect(ssoError(unknown)).toContain("not configured");
    env.idp.state.down = true;
    const down = await fetch(env.url + "api/sso/start?provider=test", { redirect: "manual" });
    expect(ssoError(down)).toContain("unavailable");
    expect(cookie(down, "aidlc_sso")).toBeNull();
    env.idp.state.down = false;
    const start = await fetch(env.url + "api/sso/start?provider=test", { redirect: "manual" });
    const state = new URL(start.headers.get("Location")!).searchParams.get("state");
    const denied = await fetch(env.url + `api/sso/callback?error=access_denied&error_description=<script>&state=${state}`, {
      redirect: "manual", headers: { Cookie: value(cookie(start, "aidlc_sso")) }
    });
    expect(ssoError(denied)).toContain("cancelled");
    expect(denied.headers.get("Location")).not.toContain("script");
  });

  test("group mappings are re-read, so removing a mapping ends access", async () => {
    const env = await setup();
    const { session } = await signIn(env);
    expect((await fetch(env.url + "api/runs", { headers: { Cookie: session } })).status).toBe(200);
    atomicWrite(env.ssoConfig, JSON.stringify(providerConfig(env.secretFile, { mappings: [{ anyOf: ["admins"], role: "admin", projects: ["*"] }] })));
    expect((await fetch(env.url + "api/runs", { headers: { Cookie: session } })).status).toBe(401);
  });

  test("sign-out ends an SSO session", async () => {
    const env = await setup();
    const { session } = await signIn(env);
    const csrf = (await (await fetch(env.url + "api/session", { headers: { Cookie: session } })).json() as any).csrf;
    const out = await fetch(env.url + "api/session", { method: "DELETE", headers: { Cookie: session, "X-CSRF-Token": csrf } });
    expect(out.status).toBe(200);
    expect((await fetch(env.url + "api/runs", { headers: { Cookie: session } })).status).toBe(401);
  });

  test("access tokens keep working alongside single sign-on", async () => {
    const env = await setup({ authFile: true });
    expect((await fetch(env.url + "api/runs", { headers: { Authorization: "Bearer test-admin-secret" } })).status).toBe(200);
    expect((await fetch(env.url + "api/runs")).status).toBe(401);
  });

  test("an invalid configuration stops the server from starting", async () => {
    const data = temp(), ssoConfig = join(data, "sso.json");
    atomicWrite(ssoConfig, JSON.stringify({ providers: [] }));
    expect(() => startServer({ data, port: 0, background: false, ssoConfig })).toThrow("Single sign-on configuration is invalid");
  });

  test("sign-in attempts are rate limited", async () => {
    const env = await setup();
    const responses: Response[] = [];
    for (let i = 0; i < 12; i++) responses.push(await fetch(env.url + "api/sso/start?provider=test", { redirect: "manual" }));
    expect(responses.slice(0, 10).every(r => r.headers.get("Location")!.startsWith(ISSUER))).toBe(true);
    expect(ssoError(responses.at(-1)!)).toContain("Too many sign-in attempts");
  });

  test("the documented example configuration is valid", async () => {
    const data = temp(), secretFile = join(data, "secret"), path = join(data, "sso.json");
    writeFileSync(secretFile, "test-only-client-secret"); chmodSync(secretFile, 0o600);
    const example = JSON.parse(await Bun.file(join(import.meta.dir, "..", "docs", "sso.example.json")).text());
    example.providers[0].clientSecretFile = secretFile;
    atomicWrite(path, JSON.stringify(example));
    const provider = loadSsoConfig(path).providers[0]!;
    expect(mapGroups(["aidlc-portfolio-users", "payments-reviewers"], provider)).toEqual({ role: "reviewer", projects: ["payments-platform", "identity-service"] });
    expect(mapGroups(["payments-reviewers"], provider)).toBeNull();
  });
});
