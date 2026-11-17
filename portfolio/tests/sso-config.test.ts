// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { describe, expect, test } from "bun:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { displayName, groupValues, hasOverage, loadSsoConfig, mapGroups } from "../src/sso-config.ts";
import { temp } from "./helpers.ts";
import { provider } from "./oidc-helpers.ts";

const entra = { id: "entra", label: "Sign in with Microsoft", issuer: "https://login.example.test/tenant/v2.0", clientId: "client",
  mappings: [{ anyOf: ["aidlc-admins"], role: "admin", projects: ["*"] }] };
const base = { providers: [entra] };
const withProvider = (patch: Record<string, unknown>) => ({ providers: [{ ...entra, ...patch }] });
function write(config: unknown) {
  const dir = temp(), path = join(dir, "sso.json");
  writeFileSync(path, JSON.stringify(config), { mode: 0o600 });
  return { dir, path };
}

describe("single sign-on configuration", () => {
  test("applies defaults", () => {
    const config = loadSsoConfig(write(base).path), p = config.providers[0];
    expect(config.sessionHours).toBe(8);
    expect(p.scopes).toEqual(["openid", "profile", "email"]);
    expect(p.claims).toEqual({ subject: "sub", name: "name", email: "email", groups: "groups" });
    expect(p.clientSecret).toBeUndefined();
    expect(p.required).toBeUndefined();
  });
  test.each([
    ["no providers", { providers: [] }],
    ["a bad id", withProvider({ id: "Bad ID" })],
    ["an http issuer", withProvider({ issuer: "http://login.example.test" })],
    ["no openid scope", withProvider({ scopes: ["profile"] })],
    ["an unknown role", withProvider({ mappings: [{ anyOf: ["x"], role: "owner", projects: ["*"] }] })],
    ["empty mappings", withProvider({ mappings: [] })],
    ["an empty required list", withProvider({ required: { anyOf: [] } })],
    ["long sessions", { ...base, sessionHours: 48 }],
    ["duplicate ids", { providers: [entra, entra] }]
  ])("rejects %s", (_name, config) => {
    expect(() => loadSsoConfig(write(config).path)).toThrow(/Single sign-on configuration is invalid/);
  });
  test("rejects unreadable JSON", () => {
    const { path } = write(base);
    writeFileSync(path, "{");
    expect(() => loadSsoConfig(path)).toThrow(/Single sign-on configuration is invalid/);
  });
  test("reads a private client secret file and rejects a shared one", () => {
    const { dir, path } = write(base), secret = join(dir, "client.secret");
    writeFileSync(secret, "test-only-client-secret\n");
    chmodSync(secret, 0o600);
    writeFileSync(path, JSON.stringify(withProvider({ clientSecretFile: secret })));
    expect(loadSsoConfig(path).providers[0].clientSecret).toBe("test-only-client-secret");
    chmodSync(secret, 0o644);
    expect(() => loadSsoConfig(path)).toThrow(/client secret file/);
  });
});

describe("claim mapping", () => {
  const p = provider({
    claims: { subject: "sub", name: "name", email: "email", groups: "realm_access.roles" },
    mappings: [{ anyOf: ["leads"], role: "reviewer", projects: ["p1"] }, { anyOf: ["staff"], role: "viewer", projects: ["p2"] }, { anyOf: ["admins"], role: "admin", projects: ["*"] }]
  });
  test("reads dotted, namespaced, and string group claims", () => {
    expect(groupValues({ realm_access: { roles: ["leads", 7, "leads"] } }, p)).toEqual(["leads"]);
    const namespaced = provider({ claims: { ...p.claims, groups: "https://example.test/roles" } });
    expect(groupValues({ "https://example.test/roles": "staff" }, namespaced)).toEqual(["staff"]);
    expect(groupValues({}, p)).toEqual([]);
  });
  test("takes the highest role and the union of projects", () => {
    expect(mapGroups(["leads", "staff"], p)).toEqual({ role: "reviewer", projects: ["p1", "p2"] });
    expect(mapGroups(["staff", "admins"], p)).toEqual({ role: "admin", projects: ["*"] });
  });
  test("denies when no rule matches or a required group is missing", () => {
    expect(mapGroups(["other"], p)).toBeNull();
    const gated = { ...p, required: { anyOf: ["aidlc-users"] } };
    expect(mapGroups(["staff"], gated)).toBeNull();
    expect(mapGroups(["staff", "aidlc-users"], gated)).toEqual({ role: "viewer", projects: ["p2"] });
  });
  test("detects Entra group overage and picks a display name", () => {
    expect(hasOverage({ _claim_names: { groups: "src1" } })).toBe(true);
    expect(hasOverage({ groups: ["a"] })).toBe(false);
    expect(displayName({ sub: "s", name: "Ada" }, p)).toBe("Ada");
    expect(displayName({ sub: "s", email: "ada@example.test" }, p)).toBe("ada@example.test");
    expect(displayName({ sub: "s" }, p)).toBe("s");
  });
});
