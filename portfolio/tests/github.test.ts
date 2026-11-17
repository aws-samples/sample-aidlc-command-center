// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { GitHubOrganizations, githubApi } from "../src/github.ts";
import { AppError } from "../src/util.ts";
import { LOCAL_ADMIN } from "../src/store.ts";

test("organization discovery reports inaccessible accounts and paginates only accessible repositories", async () => {
  const missing = new GitHubOrganizations(async () => { throw new AppError("github_auth_required", "Sign in first."); });
  expect((await missing.connection()).connected).toBe(false);
  const calls: string[] = [];
  const github = new GitHubOrganizations(async path => {
    calls.push(path);
    if (path === "user") return { login: "builder" };
    if (path.startsWith("user/orgs")) return [{ login: "example-org" }];
    return [{ name: "payments", full_name: "example-org/payments", private: true, default_branch: "main" }];
  });
  expect((await github.connection()).organizations[0].name).toBe("example-org");
  const repositories = await github.repositories("example-org", 2);
  expect(repositories.repositories[0].private).toBe(true);
  expect(calls.at(-1)).toContain("page=2");
  await expect(github.repositories("../other")).rejects.toThrow("organization name");
});
test("connecting an organization fetches only selected repository metadata and preserves partial failures", async () => {
  const calls: string[] = [], registered: any[] = [], synced: string[] = [];
  const github = new GitHubOrganizations(async path => {
    calls.push(path);
    if (path.endsWith("/blocked")) throw new AppError("not_found", "No access.");
    return { name: "payments", owner: { login: "example-org", type: "Organization" }, default_branch: "trunk", private: true };
  });
  const service = {
    async register(input: any) { registered.push(input); return { repository: { id: "repo-selected" } }; },
    async sync(id: string) { synced.push(id); }
  } as any;
  const result = await github.connect({ organization: "example-org", repositories: ["payments", "blocked", "payments"] }, LOCAL_ADMIN, service);
  expect(calls).toEqual(["repos/example-org/payments", "repos/example-org/blocked"]);
  expect(registered).toHaveLength(1);
  expect(registered[0].branch).toBe("trunk");
  expect(registered[0].location).toBe("https://github.com/example-org/payments.git");
  expect(synced).toEqual(["repo-selected"]);
  expect(result.results[1].error).toBe("No access.");
});
test("organization enumeration is forbidden for project-scoped administrators and viewers", async () => {
  const request = new Request("http://localhost/api/github/connection"), url = new URL(request.url);
  const github = new GitHubOrganizations(async () => { throw new Error("Must not call GitHub"); });
  for (const role of ["admin", "viewer"] as const) {
    await expect(githubApi(request, url, { name: "Scoped", role, projects: ["payments"] }, {} as any, github)).rejects.toThrow("Workspace administrator");
  }
});
