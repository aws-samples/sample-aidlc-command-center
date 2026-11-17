// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { RepositoryService } from "./repositories.ts";
import type { Principal } from "./store.ts";
import { AppError, fail } from "./util.ts";

const execute = promisify(execFile);
export type GitHubRequest = (path: string) => Promise<any>;
export const githubRequest: GitHubRequest = async path => {
  try {
    const { stdout } = await execute("gh", ["api", "--hostname", "github.com", "--method", "GET",
      "-H", "Accept: application/vnd.github+json", path], {
      encoding: "utf8", timeout: 30_000, maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, GH_PROMPT_DISABLED: "1" }
    });
    return JSON.parse(stdout);
  } catch (error: any) {
    if (error.code === "ENOENT") fail("github_cli_missing", "Install GitHub CLI on the dashboard server, then sign in to connect your organization.", 503);
    if (/HTTP 40[13]|auth login|not logged|authentication/i.test(error.stderr ?? "")) {
      fail("github_auth_required", "GitHub access is unavailable. Sign in on the dashboard server and authorize access to your organization, including SSO if it is required.", 503);
    }
    if (/HTTP 404/.test(error.stderr ?? "")) fail("github_not_found", "This organization or repository was not found, or your GitHub account cannot access it.", 404);
    fail("github_unavailable", "GitHub could not be reached. Check the server's GitHub connection and try again.", 503);
  }
};
const organizationName = (value: unknown) => {
  if (typeof value !== "string" || !/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i.test(value)) fail("invalid_organization", "Enter the GitHub organization name, without a URL.");
  return value;
};
const repositoryName = (value: unknown) => {
  if (typeof value !== "string" || !/^[a-z\d._-]{1,100}$/i.test(value) || value === "." || value === "..") fail("invalid_repository", "Invalid GitHub repository name.");
  return value;
};
export class GitHubOrganizations {
  constructor(private request: GitHubRequest = githubRequest) {}
  async connection() {
    try {
      const user = await this.request("user");
      const orgs = await this.request("user/orgs?per_page=100");
      return { connected: true, account: user.login, authentication: "github-cli",
        organizations: orgs.map((o: any) => ({ name: o.login, description: o.description ?? "" })),
        organizationsLimited: orgs.length === 100 };
    } catch (error) {
      return { connected: false, account: null, authentication: "github-cli", organizations: [], organizationsLimited: false,
        error: error instanceof AppError ? error.message : "GitHub access is unavailable." };
    }
  }
  async repositories(organization: unknown, pageInput: unknown = 1) {
    const org = organizationName(organization), page = Math.max(1, Math.min(10_000, Math.trunc(Number(pageInput)) || 1));
    const rows = await this.request(`orgs/${org}/repos?type=all&sort=pushed&direction=desc&per_page=50&page=${page}`);
    return { organization: org, page, hasMore: rows.length === 50,
      repositories: rows.map((r: any) => ({
        name: r.name, fullName: r.full_name, description: r.description ?? "", private: !!r.private,
        archived: !!r.archived, fork: !!r.fork, disabled: !!r.disabled, defaultBranch: r.default_branch,
        pushedAt: r.pushed_at, url: r.html_url
      })) };
  }
  async connect(input: any, principal: Principal, service: RepositoryService) {
    const org = organizationName(input?.organization);
    if (!Array.isArray(input.repositories) || !input.repositories.length || input.repositories.length > 50) {
      fail("select_repositories", "Select between 1 and 50 repositories to connect.");
    }
    const names = [...new Set((input.repositories as unknown[]).map(repositoryName))];
    const results: Array<{ name: string; repositoryId?: string; error?: string }> = [];
    for (const name of names) {
      try {
        const r = await this.request(`repos/${org}/${name}`);
        if (String(r.owner?.login).toLowerCase() !== org.toLowerCase() || r.owner?.type !== "Organization" ||
            String(r.name).toLowerCase() !== name.toLowerCase()) fail("organization_mismatch", "The repository no longer belongs to this organization.");
        if (r.disabled || !r.default_branch) fail("repository_inactive", "This repository is disabled or has no default branch.");
        const record = await service.register({ location: `https://github.com/${r.owner.login}/${r.name}.git`,
          branch: r.default_branch, name: `${r.owner.login}/${r.name}`, github: { organization: r.owner.login, name: r.name },
          intervalSeconds: 60, historyLimit: 500 }, principal);
        void service.sync(record.repository.id).catch(() => {});
        results.push({ name, repositoryId: record.repository.id });
      } catch (error) {
        results.push({ name, error: error instanceof AppError ? error.message : "This repository could not be connected." });
      }
    }
    return { organization: org, results };
  }
}

export async function githubApi(req: Request, url: URL, principal: Principal, service: RepositoryService, github: GitHubOrganizations) {
  if (!url.pathname.startsWith("/api/github/")) return null;
  // Organization discovery exposes repository names. Only a workspace admin
  // can discover and grant projects; project-scoped viewers use existing grants.
  if (principal.role !== "admin" || !principal.projects.includes("*")) fail("forbidden", "Workspace administrator access is required to connect a GitHub organization.", 403);
  const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
  if (req.method === "GET" && url.pathname === "/api/github/connection") return response(await github.connection());
  const match = /^\/api\/github\/organizations\/([^/]+)\/repositories$/.exec(url.pathname);
  if (req.method === "GET" && match) return response(await github.repositories(decodeURIComponent(match[1]), url.searchParams.get("page")));
  if (req.method === "POST" && url.pathname === "/api/github/connect") return response(await github.connect(await req.json(), principal, service), 202);
  return response({ error: "not_found", message: "GitHub endpoint not found." }, 404);
}
