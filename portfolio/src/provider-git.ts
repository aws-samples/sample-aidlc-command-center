// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import type { AuthenticationMode, ProviderId } from "./provider-vault.ts";
import { credentialsFor, type ProviderCredentials } from "./provider-auth.ts";
import type { ProviderRepositoryRef } from "./provider-adapters.ts";
import { fail } from "./util.ts";

// `token` lets a fetch that the provider rejects request one replacement; it never reaches arguments, logs, or responses.
export interface ProviderGitAccess { args: string[]; env: Record<string, string>; token?: string }
// Repository synchronization obtains a fresh credential for every fetch, so
// expiring OAuth and GitHub App tokens never reach Git after they lapse.
export async function providerGitAccess(data: string, ref: ProviderRepositoryRef, location: string, options: { staleToken?: string } = {},
  credentials: ProviderCredentials = credentialsFor(data)): Promise<ProviderGitAccess> {
  const vault = credentials.vault, connection = vault.get(ref.connectionId);
  if (connection.provider !== ref.provider || connection.host !== ref.host || connection.namespace.toLowerCase() !== ref.namespace.toLowerCase() || ref.cloneUrl !== location) {
    fail("connection_mismatch", "The repository does not match its saved provider connection.", 403);
  }
  const url = new URL(location);
  if (url.origin !== connection.host || url.username || url.password || url.search || url.hash) fail("connection_mismatch", "The repository URL does not match its connection host.", 403);
  if (connection.authentication === "github-cli") return {
    args: ["-c", "credential.helper=", "-c", `credential.${connection.host}.helper=!gh auth git-credential`, "-c", "http.followRedirects=false"], env: {}
  };
  const repository = connection.authentication === "github-app" ? new URL(location).pathname.split("/").at(-1)!.replace(/\.git$/, "") : undefined;
  const secret = await credentials.resolve(connection.id, { ...options, repository });
  if (!secret?.token) fail("credentials_unavailable", "Reconnect this organization before syncing.", 503);
  const authorization = gitAuthorization(connection.provider, connection.authentication, secret.token);
  return {
    args: [],
    // Environment-only config avoids exposing tokens in arguments or writing them
    // into the bare repository. The header matches this repository URL only.
    env: { GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: `http.${location}.extraHeader`, GIT_CONFIG_VALUE_0: authorization,
      GIT_CONFIG_KEY_1: "http.followRedirects", GIT_CONFIG_VALUE_1: "false",
      GIT_CONFIG_KEY_2: "credential.helper", GIT_CONFIG_VALUE_2: "" },
    ...(["oauth", "github-app"].includes(connection.authentication) ? { token: secret.token } : {})
  };
}
// Each provider documents its own Git-over-HTTPS username for token types.
export function gitAuthorization(provider: ProviderId, authentication: AuthenticationMode, token: string) {
  if (provider === "azure-devops" && authentication === "oauth") return "Authorization: Bearer " + token;
  const username = provider === "github" ? "x-access-token" : provider === "gitlab" ? "oauth2" :
    provider === "bitbucket" ? authentication === "oauth" ? "x-token-auth" : "x-bitbucket-api-token-auth" : "";
  return "Authorization: Basic " + Buffer.from(username + ":" + token).toString("base64");
}
export function providerEvidenceUrl(ref: ProviderRepositoryRef, commit: string, path: string, line: number) {
  const file = path.split("/").map(encodeURIComponent).join("/");
  if (ref.provider === "github") return `${ref.webUrl}/blob/${commit}/${file}#L${line}`;
  if (ref.provider === "gitlab") return `${ref.webUrl}/-/blob/${commit}/${file}#L${line}`;
  if (ref.provider === "bitbucket") return `${ref.webUrl}/src/${commit}/${file}#lines-${line}`;
  return `${ref.webUrl}?${new URLSearchParams({ path: "/" + path, version: "GC" + commit, line: String(line), lineEnd: String(line + 1), lineStartColumn: "1", lineEndColumn: "1" })}`;
}
