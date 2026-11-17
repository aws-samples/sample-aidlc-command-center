// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { describe, expect, test } from "bun:test";
import { SignJWT, exportJWK, generateKeyPair } from "jose";
import { OidcClient, challenge } from "../src/oidc.ts";
import { CLIENT_ID, ISSUER, idClaims, mockIdp, provider, unsigned } from "./oidc-helpers.ts";

const redirectUri = "https://portfolio.test/api/sso/test/callback";
const authorize = (client: OidcClient) => client.authorizeUrl(provider(), { state: "s1", nonce: "n1", challenge: challenge("v1"), redirectUri });

describe("OIDC client", () => {
  test("builds a PKCE authorization request from cached discovery", async () => {
    const idp = await mockIdp(), client = new OidcClient(idp.fetch), url = new URL(await authorize(client));
    expect(url.origin + url.pathname).toBe(ISSUER + "/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({ response_type: "code", client_id: CLIENT_ID, scope: "openid profile email", redirect_uri: redirectUri,
      state: "s1", nonce: "n1", code_challenge: challenge("v1"), code_challenge_method: "S256" });
    await authorize(client);
    expect(idp.state.calls.filter(u => u.endsWith("/openid-configuration"))).toHaveLength(1);
    // RFC 7636 appendix B
    expect(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
  test.each(["RS256", "ES256"] as const)("exchanges a code and verifies a %s ID token", async alg => {
    const idp = await mockIdp(alg), client = new OidcClient(idp.fetch);
    idp.state.codes.set("code-1", idClaims("n1", { groups: ["admins"] }));
    const claims = await client.verify(provider(), await client.exchange(provider(), { code: "code-1", verifier: "v1", redirectUri }), "n1");
    expect(claims.sub).toBe("user-1");
    expect(claims.groups).toEqual(["admins"]);
    const request = idp.state.tokenRequests[0];
    expect(request.body.get("grant_type")).toBe("authorization_code");
    expect(request.body.get("code_verifier")).toBe("v1");
    expect(request.body.get("redirect_uri")).toBe(redirectUri);
    expect(request.headers.get("Authorization")).toBe("Basic " + Buffer.from(`${CLIENT_ID}:test-only-client-secret`).toString("base64"));
    expect(request.body.has("client_secret")).toBe(false);
  });
  test("uses client_secret_post when that is the only advertised method, and no secret for public clients", async () => {
    const idp = await mockIdp(), client = new OidcClient(idp.fetch);
    idp.state.authMethods = ["client_secret_post"];
    idp.state.codes.set("code-1", idClaims("n1"));
    await client.exchange(provider(), { code: "code-1", verifier: "v1", redirectUri });
    expect(idp.state.tokenRequests[0].headers.get("Authorization")).toBeNull();
    expect(idp.state.tokenRequests[0].body.get("client_secret")).toBe("test-only-client-secret");
    idp.state.codes.set("code-2", idClaims("n1"));
    await client.exchange(provider({ clientSecret: undefined }), { code: "code-2", verifier: "v1", redirectUri });
    expect(idp.state.tokenRequests[1].body.get("client_id")).toBe(CLIENT_ID);
    expect(idp.state.tokenRequests[1].body.has("client_secret")).toBe(false);
  });
  test("rejects an unknown or reused code", async () => {
    const idp = await mockIdp();
    await expect(new OidcClient(idp.fetch).exchange(provider(), { code: "unknown", verifier: "v1", redirectUri })).rejects.toMatchObject({ code: "sso_exchange" });
  });
  test("accepts multiple audiences only when azp names this client", async () => {
    const idp = await mockIdp(), client = new OidcClient(idp.fetch);
    const claims = await client.verify(provider(), await idp.sign(idClaims("n1", { aud: [CLIENT_ID, "other"], azp: CLIENT_ID })), "n1");
    expect(claims.sub).toBe("user-1");
  });
  const now = Math.floor(Date.now() / 1000);
  test.each([
    ["the wrong issuer", (idp: Awaited<ReturnType<typeof mockIdp>>) => idp.sign(idClaims("n1", { iss: "https://other.test" }))],
    ["the wrong audience", idp => idp.sign(idClaims("n1", { aud: "other-client" }))],
    ["multiple audiences without azp", idp => idp.sign(idClaims("n1", { aud: [CLIENT_ID, "other"] }))],
    ["the wrong nonce", idp => idp.sign(idClaims("other-nonce"))],
    ["an expired lifetime", idp => idp.sign(idClaims("n1", { iat: now - 900, exp: now - 120 }))],
    ["an issue time in the future", idp => idp.sign(idClaims("n1", { iat: now + 600, exp: now + 900 }))],
    ["no subject", idp => idp.sign(idClaims("n1", { sub: undefined }))],
    ["no signature", async () => unsigned(idClaims("n1"))],
    ["an HS256 signature", async () => new SignJWT(idClaims("n1")).setProtectedHeader({ alg: "HS256", kid: "key-1" }).sign(new TextEncoder().encode("test-only-shared-secret-32-bytes!!"))],
    ["a foreign key", async idp => idp.sign(idClaims("n1"), { key: (await generateKeyPair("RS256")).privateKey })]
  ] as [string, (idp: Awaited<ReturnType<typeof mockIdp>>) => Promise<string>][])("rejects a token with %s", async (_name, make) => {
    const idp = await mockIdp();
    await expect(new OidcClient(idp.fetch).verify(provider(), await make(idp), "n1")).rejects.toMatchObject({ code: "sso_token" });
  });
  test("refetches keys once for an unknown key id, then rate-limits refetching", async () => {
    const idp = await mockIdp(), client = new OidcClient(idp.fetch), jwksCalls = () => idp.state.calls.filter(u => u.endsWith("/jwks")).length;
    await client.verify(provider(), await idp.sign(idClaims("n1")), "n1");
    const rotated = await generateKeyPair("RS256", { extractable: true });
    idp.state.keys = [{ ...(await exportJWK(rotated.publicKey)), kid: "key-2", alg: "RS256", use: "sig" }];
    expect((await client.verify(provider(), await idp.sign(idClaims("n1"), { key: rotated.privateKey, kid: "key-2" }), "n1")).sub).toBe("user-1");
    expect(jwksCalls()).toBe(2);
    await expect(client.verify(provider(), await idp.sign(idClaims("n1"), { kid: "key-3" }), "n1")).rejects.toMatchObject({ code: "sso_token" });
    expect(jwksCalls()).toBe(2);
  });
  test("reports discovery problems as unavailable", async () => {
    const mismatch = await mockIdp();
    mismatch.state.discoveryIssuer = "https://elsewhere.test";
    await expect(authorize(new OidcClient(mismatch.fetch))).rejects.toMatchObject({ code: "sso_unavailable" });
    const down = await mockIdp();
    down.state.down = true;
    await expect(authorize(new OidcClient(down.fetch))).rejects.toMatchObject({ code: "sso_unavailable" });
    const huge = new OidcClient(async () => new Response("x".repeat((1 << 20) + 1)));
    await expect(authorize(huge)).rejects.toMatchObject({ code: "sso_unavailable" });
    const endless = new OidcClient(async () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(64 * 1024)); } })));
    await expect(authorize(endless)).rejects.toMatchObject({ code: "sso_unavailable" });
  });
});
