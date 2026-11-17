// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { SignJWT, exportJWK, generateKeyPair, type JWK } from "jose";
import type { SsoProvider } from "../src/sso-config.ts";

export const ISSUER = "https://idp.test";
export const CLIENT_ID = "portfolio-client";

export const idClaims = (nonce: string, extra: Record<string, unknown> = {}) => {
  const now = Math.floor(Date.now() / 1000);
  return { iss: ISSUER, aud: CLIENT_ID, sub: "user-1", name: "Test User", email: "user@example.test", iat: now, exp: now + 300, nonce, ...extra };
};

export const provider = (patch: Partial<SsoProvider> = {}): SsoProvider => ({
  id: "test", label: "Sign in with Test", issuer: ISSUER, clientId: CLIENT_ID, clientSecret: "test-only-client-secret",
  scopes: ["openid", "profile", "email"], claims: { subject: "sub", name: "name", email: "email", groups: "groups" },
  mappings: [{ anyOf: ["admins"], role: "admin", projects: ["*"] }, { anyOf: ["readers"], role: "viewer", projects: ["p1"] }],
  ...patch
});

export const unsigned = (claims: Record<string, unknown>) => {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none" })}.${part(claims)}.`;
};

// An in-process IdP reached through an injected fetch. Token-endpoint codes map to the claims to sign.
export async function mockIdp(alg: "RS256" | "ES256" = "RS256") {
  const { privateKey, publicKey } = await generateKeyPair(alg, { extractable: true });
  const state = {
    keys: [{ ...(await exportJWK(publicKey)), kid: "key-1", alg, use: "sig" }] as JWK[],
    codes: new Map<string, Record<string, unknown>>(),
    calls: [] as string[],
    tokenRequests: [] as { headers: Headers; body: URLSearchParams }[],
    discoveryIssuer: ISSUER,
    authMethods: undefined as string[] | undefined,
    down: false
  };
  const sign = (claims: Record<string, unknown>, options: { kid?: string; key?: CryptoKey } = {}) =>
    new SignJWT(claims).setProtectedHeader({ alg, kid: options.kid ?? "key-1" }).sign(options.key ?? privateKey);
  const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  const fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    state.calls.push(url);
    if (state.down) throw new TypeError("network unavailable");
    if (url === ISSUER + "/.well-known/openid-configuration") return respond({
      issuer: state.discoveryIssuer, authorization_endpoint: ISSUER + "/authorize", token_endpoint: ISSUER + "/token", jwks_uri: ISSUER + "/jwks",
      ...(state.authMethods ? { token_endpoint_auth_methods_supported: state.authMethods } : {})
    });
    if (url === ISSUER + "/jwks") return respond({ keys: state.keys });
    if (url === ISSUER + "/token") {
      const body = new URLSearchParams(String(init.body));
      state.tokenRequests.push({ headers: new Headers(init.headers), body });
      const code = body.get("code") ?? "", claims = state.codes.get(code);
      state.codes.delete(code);
      if (!claims) return respond({ error: "invalid_grant" }, 400);
      return respond({ access_token: "test-only-access-token", token_type: "Bearer", id_token: await sign(claims) });
    }
    return respond({ error: "not_found" }, 404);
  };
  return { state, fetch, sign, privateKey };
}
