// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { createHash, randomBytes } from "node:crypto";
import { createLocalJWKSet, errors, jwtVerify, type JWTPayload } from "jose";
import type { SsoProvider } from "./sso-config.ts";
import { AppError, fail } from "./util.ts";

export type OidcFetch = (url: string, init: RequestInit) => Promise<Response>;
interface Discovery { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string; token_endpoint_auth_methods_supported?: string[] }
type KeySet = ReturnType<typeof createLocalJWKSet>;

const DISCOVERY_TTL = 3_600_000, REFETCH_INTERVAL = 60_000, MAX_BYTES = 1 << 20;
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const challenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");
const unavailable = (): never => fail("sso_unavailable", "The identity provider is unavailable. Try again shortly.", 502);
const rejected = (): never => fail("sso_token", "The identity provider's response could not be verified.", 401);

// Reads at most MAX_BYTES, so a body without (or lying about) Content-Length cannot exhaust memory.
async function readCapped(response: Response): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) { await reader.cancel().catch(() => {}); return unavailable(); }
      chunks.push(value);
    }
  } catch (error) { if (error instanceof AppError) throw error; return unavailable(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

export class OidcClient {
  private discoveries = new Map<string, { at: number; value: Discovery }>();
  private keySets = new Map<string, { uri: string; refreshedAt: number; keys: KeySet }>();
  constructor(private request: OidcFetch = (url, init) => fetch(url, init)) {}

  private async call(url: string, init: RequestInit = {}): Promise<{ status: number; body: any }> {
    let response: Response;
    try { response = await this.request(url, { ...init, redirect: "error", signal: AbortSignal.timeout(10_000) }); }
    catch { return unavailable(); }
    if (Number(response.headers.get("Content-Length") ?? 0) > MAX_BYTES) unavailable();
    const bytes = await readCapped(response);
    let body: any = null;
    try { body = JSON.parse(new TextDecoder().decode(bytes)); } catch {}
    return { status: response.status, body };
  }
  private async discover(provider: SsoProvider): Promise<Discovery> {
    const cached = this.discoveries.get(provider.id);
    if (cached && cached.value.issuer === provider.issuer && Date.now() - cached.at < DISCOVERY_TTL) return cached.value;
    const { status, body } = await this.call(provider.issuer.replace(/\/$/, "") + "/.well-known/openid-configuration");
    const endpoints = [body?.authorization_endpoint, body?.token_endpoint, body?.jwks_uri];
    if (status !== 200 || body?.issuer !== provider.issuer || !endpoints.every(u => typeof u === "string" && u.startsWith("https://"))) unavailable();
    this.discoveries.set(provider.id, { at: Date.now(), value: body });
    return body;
  }
  // An unknown key id may mean the IdP rotated keys: refetch, but at most once a minute.
  private async keys(provider: SsoProvider, discovery: Discovery, refresh: boolean): Promise<KeySet> {
    const cached = this.keySets.get(provider.id);
    if (cached && cached.uri === discovery.jwks_uri && (!refresh || Date.now() - cached.refreshedAt < REFETCH_INTERVAL)) return cached.keys;
    const { status, body } = await this.call(discovery.jwks_uri);
    if (status !== 200 || !Array.isArray(body?.keys)) unavailable();
    const keys = createLocalJWKSet(body);
    this.keySets.set(provider.id, { uri: discovery.jwks_uri, refreshedAt: refresh ? Date.now() : 0, keys });
    return keys;
  }

  async authorizeUrl(provider: SsoProvider, a: { state: string; nonce: string; challenge: string; redirectUri: string }): Promise<string> {
    const url = new URL((await this.discover(provider)).authorization_endpoint);
    const params = { response_type: "code", client_id: provider.clientId, scope: provider.scopes.join(" "), redirect_uri: a.redirectUri,
      state: a.state, nonce: a.nonce, code_challenge: a.challenge, code_challenge_method: "S256" };
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.href;
  }
  async exchange(provider: SsoProvider, a: { code: string; verifier: string; redirectUri: string }): Promise<string> {
    const discovery = await this.discover(provider), methods = discovery.token_endpoint_auth_methods_supported;
    const form = new URLSearchParams({ grant_type: "authorization_code", code: a.code, redirect_uri: a.redirectUri, code_verifier: a.verifier });
    const headers: Record<string, string> = { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" };
    if (provider.clientSecret && (!methods || methods.includes("client_secret_basic")))
      headers.Authorization = "Basic " + Buffer.from(`${encodeURIComponent(provider.clientId)}:${encodeURIComponent(provider.clientSecret)}`).toString("base64");
    else {
      form.set("client_id", provider.clientId);
      if (provider.clientSecret) form.set("client_secret", provider.clientSecret);
    }
    const { status, body } = await this.call(discovery.token_endpoint, { method: "POST", headers, body: form.toString() });
    if (status >= 500) unavailable();
    if (status !== 200 || typeof body?.id_token !== "string") fail("sso_exchange", "The identity provider did not accept the sign-in.", 401);
    return body.id_token;
  }
  async verify(provider: SsoProvider, idToken: string, nonce: string): Promise<JWTPayload> {
    const discovery = await this.discover(provider);
    const options = { issuer: provider.issuer, audience: provider.clientId, algorithms: ["RS256", "ES256"], clockTolerance: 60, requiredClaims: ["exp", "iat", "sub"] };
    const attempt = async (refresh: boolean) => (await jwtVerify(idToken, await this.keys(provider, discovery, refresh), options)).payload;
    let payload: JWTPayload;
    try { payload = await attempt(false); }
    catch (error) {
      if (error instanceof AppError) throw error;
      if (!(error instanceof errors.JWKSNoMatchingKey)) return rejected();
      try { payload = await attempt(true); }
      catch (retry) { if (retry instanceof AppError) throw retry; return rejected(); }
    }
    if (typeof payload.sub !== "string" || !payload.sub || payload.nonce !== nonce) rejected();
    // jose checks exp and nbf but not iat; a token issued in the future means a bad clock or a forged token.
    if (typeof payload.iat !== "number" || payload.iat > Date.now() / 1000 + options.clockTolerance) rejected();
    if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== provider.clientId) rejected();
    return payload;
  }
}
