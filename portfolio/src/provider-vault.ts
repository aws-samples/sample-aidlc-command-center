// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWrite, fail, now, uid } from "./util.ts";

export type ProviderId = "github" | "gitlab" | "bitbucket" | "azure-devops";
export type AuthenticationMode = "token" | "github-cli" | "oauth" | "github-app";
export interface ProviderConnection {
  id: string; provider: ProviderId; host: string; namespace: string;
  authentication: AuthenticationMode; createdAt: string; updatedAt: string;
  // OAuth identity shown to administrators; never a credential.
  account?: string;
  // Set when a provider rejects the saved grant, so the UI can ask for sign-in again.
  status?: "active" | "reauthorize";
}
export interface ProviderSecret {
  token?: string; email?: string;
  refreshToken?: string; expiresAt?: number; scope?: string;
  appId?: string; installationId?: number; redirectUri?: string;
}
export interface ProviderApp {
  id: string; provider: ProviderId; host: string; kind: "oauth" | "github-app";
  clientId?: string; tenant?: string; appId?: string; slug?: string;
  createdAt: string; updatedAt: string;
}
export interface ProviderAppSecret { clientSecret?: string; privateKey?: string }
type Sealed = { iv: string; tag: string; ciphertext: string } | null;
interface Envelope extends ProviderConnection { version: 1; sealed: Sealed }
interface AppEnvelope extends ProviderApp { version: 1; sealed: Sealed }

const validId = (id: string) => {
  if (!/^connection-[a-f0-9-]{36}$/.test(id)) fail("connection_not_found", "Connection not found.", 404);
  return id;
};
const validAppId = (id: string) => {
  if (!/^app-[a-f0-9-]{36}$/.test(id)) fail("provider_app_not_found", "Provider application not found.", 404);
  return id;
};
const identity = (c: ProviderConnection) => JSON.stringify([c.id, c.provider, c.host, c.namespace, c.authentication]);
const appIdentity = (a: ProviderApp) => JSON.stringify(["app", a.id, a.provider, a.host, a.kind, a.clientId ?? null, a.appId ?? null]);

// Provider credentials never enter repository config, browser storage, or Git URLs.
// The local key and encrypted records are restricted to the dashboard's OS user.
export class ProviderVault {
  private directory: string;
  private appDirectory: string;
  private keyPath: string;
  constructor(private data: string) {
    this.directory = join(data, "provider-connections");
    this.appDirectory = join(data, "provider-apps");
    this.keyPath = join(data, "provider-secrets.key");
  }
  private key(create = false): Buffer {
    if (!existsSync(this.keyPath)) {
      if (!create || this.list().some(c => c.authentication !== "github-cli") || this.listApps().length) {
        fail("credentials_unavailable", "The connection key is unavailable. Restore it from your dashboard backup before reconnecting.", 503);
      }
      mkdirSync(this.data, { recursive: true, mode: 0o700 });
      try { writeFileSync(this.keyPath, randomBytes(32), { mode: 0o600, flag: "wx" }); }
      catch (error: any) { if (error.code !== "EEXIST") throw error; }
    }
    const key = readFileSync(this.keyPath);
    if (key.length !== 32) fail("credentials_unavailable", "The connection key is invalid. Restore it before reconnecting.", 503);
    chmodSync(this.keyPath, 0o600);
    return key;
  }
  private seal(value: unknown, aad: string): Sealed {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key(true), iv);
    cipher.setAAD(Buffer.from(aad));
    const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), ciphertext: ciphertext.toString("base64") };
  }
  private open<T>(sealed: Sealed, aad: string): T {
    if (!sealed) fail("credentials_unavailable", "Reconnect this organization to restore its credentials.", 503);
    try {
      const decipher = createDecipheriv("aes-256-gcm", this.key(), Buffer.from(sealed.iv, "base64"));
      decipher.setAAD(Buffer.from(aad));
      decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
      const bytes = Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext, "base64")), decipher.final()]);
      return JSON.parse(bytes.toString("utf8"));
    } catch { fail("credentials_unavailable", "The connection credentials could not be opened. Restore the connection key from your dashboard backup.", 503); }
  }
  private write(directory: string, id: string, value: unknown) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    const path = join(directory, id + ".json");
    atomicWrite(path, JSON.stringify(value));
    chmodSync(path, 0o600);
  }
  private read(id: string): Envelope {
    const path = join(this.directory, validId(id) + ".json");
    if (!existsSync(path)) fail("connection_not_found", "Connection not found.", 404);
    try {
      const value = JSON.parse(readFileSync(path, "utf8"));
      if (value.version !== 1 || value.id !== id) throw new Error("Invalid connection");
      return value;
    } catch { fail("connection_unavailable", "This saved connection could not be read. Reconnect the organization.", 503); }
  }
  private public(record: Envelope): ProviderConnection {
    const { id, provider, host, namespace, authentication, createdAt, updatedAt, account, status } = record;
    return { id, provider, host, namespace, authentication, createdAt, updatedAt,
      ...(account ? { account } : {}), status: status === "reauthorize" ? "reauthorize" : "active" };
  }
  list(): ProviderConnection[] {
    if (!existsSync(this.directory)) return [];
    return readdirSync(this.directory).filter(name => /^connection-[a-f0-9-]{36}\.json$/.test(name))
      .map(name => this.public(this.read(name.slice(0, -5))))
      .sort((a, b) => a.provider.localeCompare(b.provider) || a.namespace.localeCompare(b.namespace));
  }
  get(id: string): ProviderConnection { return this.public(this.read(id)); }
  secret(id: string): ProviderSecret | null {
    const record = this.read(id);
    if (record.authentication === "github-cli") return null;
    return this.open<ProviderSecret>(record.sealed, identity(record));
  }
  save(input: Omit<ProviderConnection, "id" | "createdAt" | "updatedAt" | "status">, secret: ProviderSecret | null): ProviderConnection {
    const previous = this.list().find(c => c.provider === input.provider && c.host === input.host &&
      c.namespace.toLowerCase() === input.namespace.toLowerCase());
    if (!previous && this.list().length >= 50) fail("connection_limit", "This dashboard supports up to 50 organization connections.");
    const { account, ...rest } = input;
    const connection: ProviderConnection = { ...rest, ...(account ? { account } : {}), id: previous?.id ?? uid("connection-"),
      createdAt: previous?.createdAt ?? now(), updatedAt: now(), status: "active" };
    let sealed: Sealed = null;
    if (input.authentication !== "github-cli") {
      if (input.authentication === "github-app" ? !secret?.installationId : !secret?.token) fail("token_required", "Enter an access token.");
      sealed = this.seal(secret, identity(connection));
    }
    this.write(this.directory, connection.id, { ...connection, version: 1, sealed });
    return connection;
  }
  // Rotated OAuth tokens replace the sealed secret without changing the connection identity.
  updateSecret(id: string, secret: ProviderSecret) {
    const record = this.read(id);
    if (record.authentication === "github-cli") fail("invalid_authentication", "This connection has no saved credentials.");
    this.write(this.directory, id, { ...record, status: "active", updatedAt: now(), sealed: this.seal(secret, identity(record)) });
  }
  markReauthorize(id: string) {
    const record = this.read(id);
    if (record.status !== "reauthorize") this.write(this.directory, id, { ...record, status: "reauthorize", updatedAt: now() });
  }

  private readApp(id: string): AppEnvelope {
    const path = join(this.appDirectory, validAppId(id) + ".json");
    if (!existsSync(path)) fail("provider_app_not_found", "Provider application not found.", 404);
    try {
      const value = JSON.parse(readFileSync(path, "utf8"));
      if (value.version !== 1 || value.id !== id) throw new Error("Invalid application");
      return value;
    } catch { fail("provider_app_unavailable", "This provider application could not be read. Configure it again.", 503); }
  }
  private publicApp(record: AppEnvelope): ProviderApp {
    const { id, provider, host, kind, clientId, tenant, appId, slug, createdAt, updatedAt } = record;
    return { id, provider, host, kind, createdAt, updatedAt,
      ...(clientId ? { clientId } : {}), ...(tenant ? { tenant } : {}), ...(appId ? { appId } : {}), ...(slug ? { slug } : {}) };
  }
  listApps(): ProviderApp[] {
    if (!existsSync(this.appDirectory)) return [];
    return readdirSync(this.appDirectory).filter(name => /^app-[a-f0-9-]{36}\.json$/.test(name))
      .map(name => this.publicApp(this.readApp(name.slice(0, -5))))
      .sort((a, b) => a.provider.localeCompare(b.provider) || a.host.localeCompare(b.host) || a.kind.localeCompare(b.kind));
  }
  findApp(provider: ProviderId, host: string, kind: ProviderApp["kind"]) {
    return this.listApps().find(a => a.provider === provider && a.host === host && a.kind === kind) ?? null;
  }
  getApp(id: string): ProviderApp { return this.publicApp(this.readApp(id)); }
  appSecret(id: string): ProviderAppSecret {
    const record = this.readApp(id);
    return this.open<ProviderAppSecret>(record.sealed, appIdentity(record));
  }
  saveApp(input: Omit<ProviderApp, "id" | "createdAt" | "updatedAt">, secret: ProviderAppSecret): ProviderApp {
    const previous = this.findApp(input.provider, input.host, input.kind);
    if (!previous && this.listApps().length >= 50) fail("provider_app_limit", "This dashboard supports up to 50 provider applications.");
    const app: ProviderApp = { ...input, id: previous?.id ?? uid("app-"), createdAt: previous?.createdAt ?? now(), updatedAt: now() };
    this.write(this.appDirectory, app.id, { ...app, version: 1, sealed: this.seal(secret, appIdentity(app)) });
    return this.publicApp({ ...app, version: 1, sealed: null });
  }
  removeApp(id: string) {
    const app = this.getApp(id);
    if (this.list().some(c => c.provider === app.provider && c.host === app.host &&
        (app.kind === "oauth" ? c.authentication === "oauth" : c.authentication === "github-app"))) {
      fail("provider_app_in_use", "Switch the connections using this application to another sign-in method first.", 409);
    }
    unlinkSync(join(this.appDirectory, id + ".json"));
  }
}
