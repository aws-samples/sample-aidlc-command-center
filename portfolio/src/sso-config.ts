// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { readFileSync, statSync } from "node:fs";
import type { Principal } from "./store.ts";
import { fail, label } from "./util.ts";

export type Role = Principal["role"];
export interface SsoMapping { anyOf: string[]; role: Role; projects: string[] }
export interface SsoClaims { subject: string; name: string; email: string; groups: string }
export interface SsoProvider {
  id: string; label: string; issuer: string; clientId: string; clientSecret?: string; scopes: string[];
  claims: SsoClaims; required?: { anyOf: string[] }; mappings: SsoMapping[];
}
export interface SsoConfig { sessionHours: number; providers: SsoProvider[] }

const RANK: Record<Role, number> = { viewer: 0, reviewer: 1, admin: 2 };
const DEFAULT_CLAIMS: SsoClaims = { subject: "sub", name: "name", email: "email", groups: "groups" };
const invalid = (detail: string): never => fail("invalid_sso", `Single sign-on configuration is invalid: ${detail}.`, 503);
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;
const strings = (v: unknown, max = 200): v is string[] => Array.isArray(v) && v.length > 0 && v.length <= max && v.every(s => text(s, 256));
const https = (v: string) => { try { return new URL(v).protocol === "https:"; } catch { return false; } };

function secret(id: string, path: unknown): string {
  if (!text(path, 4096)) return invalid(`${id}: clientSecretFile must be a path`);
  let value = "";
  try {
    const stat = statSync(path);
    if (stat.isFile() && (stat.mode & 0o077) === 0) value = readFileSync(path, "utf8").trim();
  } catch {}
  if (!value || value.length > 4096) invalid(`${id}: the client secret file must be a private regular file (chmod 600)`);
  return value;
}

// Re-read on every sign-in and SSO request so edits apply immediately, like users.json.
export function loadSsoConfig(path: string): SsoConfig {
  let raw: any;
  try { raw = JSON.parse(readFileSync(path, "utf8")); } catch { return invalid("the file is not readable JSON"); }
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.providers) || !raw.providers.length || raw.providers.length > 10) invalid("list one to ten providers");
  const sessionHours = raw.sessionHours ?? 8;
  if (!Number.isInteger(sessionHours) || sessionHours < 1 || sessionHours > 24) invalid("sessionHours must be 1 to 24");
  const ids = new Set<string>();
  const providers = raw.providers.map((p: any): SsoProvider => {
    if (!p || typeof p !== "object" || typeof p.id !== "string" || !/^[a-z0-9-]{1,32}$/.test(p.id)) invalid("provider ids must be 1-32 lowercase letters, digits, or dashes");
    if (ids.has(p.id)) invalid(`duplicate provider id ${p.id}`);
    ids.add(p.id);
    if (!text(p.label, 80)) invalid(`${p.id}: label is required`);
    if (!text(p.issuer, 512) || !https(p.issuer)) invalid(`${p.id}: issuer must be an https URL`);
    if (!text(p.clientId, 256)) invalid(`${p.id}: clientId is required`);
    const scopes = p.scopes ?? ["openid", "profile", "email"];
    if (!strings(scopes, 20) || !scopes.includes("openid")) invalid(`${p.id}: scopes must include openid`);
    if (p.claims !== undefined && (typeof p.claims !== "object" || p.claims === null)) invalid(`${p.id}: claims must be an object`);
    const claims = Object.fromEntries((Object.keys(DEFAULT_CLAIMS) as (keyof SsoClaims)[]).map(k => [k, p.claims?.[k] ?? DEFAULT_CLAIMS[k]])) as unknown as SsoClaims;
    if (!Object.values(claims).every(c => typeof c === "string" && /^[\x21-\x7e]{1,200}$/.test(c))) invalid(`${p.id}: claim names must be printable text`);
    if (p.required !== undefined && !strings(p.required?.anyOf)) invalid(`${p.id}: required.anyOf must list group values`);
    if (!Array.isArray(p.mappings) || !p.mappings.length || p.mappings.length > 100 ||
      !p.mappings.every((m: any) => m && strings(m.anyOf) && Object.hasOwn(RANK, m.role) && strings(m.projects))) invalid(`${p.id}: mappings need anyOf, a viewer, reviewer, or admin role, and projects`);
    return {
      id: p.id, label: p.label, issuer: p.issuer, clientId: p.clientId, scopes, claims,
      ...(p.clientSecretFile !== undefined ? { clientSecret: secret(p.id, p.clientSecretFile) } : {}),
      ...(p.required !== undefined ? { required: { anyOf: p.required.anyOf } } : {}),
      mappings: p.mappings.map((m: any) => ({ anyOf: m.anyOf, role: m.role, projects: m.projects }))
    };
  });
  return { sessionHours, providers };
}

// An exact claim name wins, so namespaced claims like "https://example.com/roles" work; otherwise the path is dotted.
export function claim(claims: Record<string, unknown>, path: string): unknown {
  if (Object.hasOwn(claims, path)) return claims[path];
  return path.split(".").reduce<unknown>((v, k) => v && typeof v === "object" && Object.hasOwn(v, k) ? (v as Record<string, unknown>)[k] : undefined, claims);
}
export function groupValues(claims: Record<string, unknown>, provider: SsoProvider): string[] {
  const value = claim(claims, provider.claims.groups);
  const list = typeof value === "string" ? [value] : Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  return [...new Set(list)].slice(0, 500);
}
// Entra replaces the groups claim with a Graph pointer when a user is in more than 200 groups.
export function hasOverage(claims: Record<string, unknown>): boolean {
  const names = claims._claim_names;
  return !!names && typeof names === "object" && Object.hasOwn(names, "groups");
}
export function mapGroups(groups: string[], provider: SsoProvider): { role: Role; projects: string[] } | null {
  const has = new Set(groups);
  if (provider.required && !provider.required.anyOf.some(g => has.has(g))) return null;
  const matched = provider.mappings.filter(m => m.anyOf.some(g => has.has(g)));
  if (!matched.length) return null;
  const role = matched.reduce<Role>((best, m) => RANK[m.role] > RANK[best] ? m.role : best, "viewer");
  const projects = [...new Set(matched.flatMap(m => m.projects))];
  return { role, projects: projects.includes("*") ? ["*"] : projects };
}
export function displayName(claims: Record<string, unknown>, provider: SsoProvider): string {
  const pick = [provider.claims.name, provider.claims.email, provider.claims.subject].map(k => claim(claims, k)).find(v => typeof v === "string" && v.trim());
  return label(String(pick ?? "Signed-in user"), 120);
}
