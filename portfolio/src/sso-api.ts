// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// OpenID Connect sign-in for the shared dashboard: authorization code flow
// with PKCE, a nonce, and a state that is single use and bound to the browser
// that started the sign-in.
import { timingSafeEqual } from "node:crypto";
import { OidcClient, challenge, randomToken, type OidcFetch } from "./oidc.ts";
import { PendingStates, type SessionRecord } from "./sessions.ts";
import { displayName, groupValues, hasOverage, loadSsoConfig, mapGroups, type SsoProvider } from "./sso-config.ts";
import type { Principal } from "./store.ts";
import { fail } from "./util.ts";

export const SSO_START_PATH = "/api/sso/start";
export const SSO_CALLBACK_PATH = "/api/sso/callback";
export const SSO_BINDING_COOKIE = "aidlc_sso";
const PENDING_MS = 10 * 60 * 1000;

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class SsoSignIn {
  private pending = new PendingStates();
  private client: OidcClient;
  constructor(private configPath: string, request?: OidcFetch) {
    this.client = new OidcClient(request);
    loadSsoConfig(configPath);
  }
  private provider(id: string | null): SsoProvider | undefined {
    return loadSsoConfig(this.configPath).providers.find(p => p.id === id);
  }
  /** What the sign-in card needs: ids and labels only. */
  list(): { id: string; label: string }[] {
    return loadSsoConfig(this.configPath).providers.map(p => ({ id: p.id, label: p.label }));
  }
  /** Returns the IdP authorization URL and the browser binding to set as a cookie. */
  async start(id: string | null, redirectUri: string): Promise<{ location: string; binding: string }> {
    const provider = this.provider(id);
    if (!provider) fail("not_found", "That sign-in option is not configured.", 404);
    const state = randomToken(), nonce = randomToken(), verifier = randomToken(), binding = randomToken();
    const location = await this.client.authorizeUrl(provider!, { state, nonce, challenge: challenge(verifier), redirectUri });
    this.pending.put(state, { provider: provider!.id, verifier, nonce, binding, expires: Date.now() + PENDING_MS });
    return { location, binding };
  }
  /** Completes the callback and returns the session to create. Any failure throws before the code is exchanged or a session exists. */
  async complete(url: URL, binding: string | undefined, redirectUri: string): Promise<Extract<SessionRecord, { kind: "sso" }>> {
    const state = url.searchParams.get("state");
    const pending = this.pending.take(state && state.length <= 128 ? state : null);
    if (!pending || !binding || !same(binding, pending.binding)) fail("sso_state", "This sign-in expired, was already used, or was started in another browser. Sign in again.", 400);
    if (url.searchParams.get("error")) fail("sso_denied", "Sign-in was cancelled or the identity provider denied access.", 401);
    const code = url.searchParams.get("code");
    if (!code || code.length > 4096) fail("sso_state", "The identity provider did not return a sign-in code. Sign in again.", 400);
    const provider = this.provider(pending!.provider);
    if (!provider) fail("sso_state", "That sign-in option is no longer configured.", 400);
    const idToken = await this.client.exchange(provider!, { code: code!, verifier: pending!.verifier, redirectUri });
    const claims = await this.client.verify(provider!, idToken, pending!.nonce) as Record<string, unknown>;
    if (hasOverage(claims)) fail("sso_groups", "Your account is in too many groups for the identity provider to list. Ask your administrator to filter the groups claim.", 403);
    const groups = groupValues(claims, provider!);
    if (!mapGroups(groups, provider!)) fail("sso_forbidden", "Your account is not in a group allowed to use this dashboard.", 403);
    const hours = loadSsoConfig(this.configPath).sessionHours;
    return { kind: "sso", provider: provider!.id, subject: String(claims.sub), name: displayName(claims, provider!), groups, expires: Date.now() + hours * 3_600_000 };
  }
  sessionSeconds(): number { return loadSsoConfig(this.configPath).sessionHours * 3600; }
  /** Maps the session's groups with the current configuration, so edits take effect on the next request. */
  principal(record: Extract<SessionRecord, { kind: "sso" }>): Principal | null {
    const provider = this.provider(record.provider);
    const access = provider ? mapGroups(record.groups, provider) : null;
    return access ? { name: record.name, ...access } : null;
  }
}
