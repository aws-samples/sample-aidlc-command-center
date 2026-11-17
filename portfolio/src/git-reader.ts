// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { AppError, fail } from "./util.ts";
import type { ProviderRepositoryRef } from "./provider-adapters.ts";
import { providerGitAccess, type ProviderGitAccess } from "./provider-git.ts";

const execute = promisify(execFile);
const OID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
export interface GitLocation { location: string; kind: "local" | "remote" }

export function normalizeLocation(input: unknown): GitLocation {
  if (typeof input !== "string" || !input.trim() || input.length > 2048 || /[\u0000-\u001f]/.test(input)) {
    fail("invalid_repository", "Enter a repository directory or an HTTPS / SSH Git URL.");
  }
  let location = input.trim();
  if (location.startsWith("file://")) {
    try { location = fileURLToPath(location); } catch { fail("invalid_repository", "The local repository URL is invalid."); }
  }
  if (/^(https|ssh):\/\//.test(location)) {
    let url: URL;
    try { url = new URL(location); } catch { fail("invalid_repository", "The repository URL is invalid."); }
    if (!url.hostname || url.search || url.hash || url.password || url.protocol === "https:" && url.username) {
      fail("invalid_repository", "Use a repository URL without passwords, tokens, query parameters, or fragments. Authentication uses your Git credentials.");
    }
    return { location, kind: "remote" };
  }
  if (/^[a-zA-Z0-9_.-]+@[a-zA-Z0-9.-]+:[a-zA-Z0-9_./-]+$/.test(location)) return { location, kind: "remote" };
  if (location.includes("://") || location.includes("::")) fail("invalid_repository", "Supported sources are local directories and HTTPS / SSH Git URLs.");
  location = resolve(location.startsWith("~/") ? join(homedir(), location.slice(2)) : location);
  if (!existsSync(location) || !statSync(location).isDirectory()) fail("missing_repository", "The repository directory does not exist on the dashboard server.");
  return { location: realpathSync(location), kind: "local" };
}

export async function git(args: string[], options: { cwd?: string; signal?: AbortSignal; maxBuffer?: number; env?: Record<string, string> } = {}) {
  return (await gitBytes(args, options)).toString("utf8");
}

export async function gitBytes(args: string[], options: { cwd?: string; signal?: AbortSignal; maxBuffer?: number; env?: Record<string, string> } = {}) {
  const env = { ...process.env, ...options.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1", LC_ALL: "C" };
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) delete (env as any)[key];
  const result = await execute("git", [
    "-c", "core.hooksPath=/dev/null", "-c", "protocol.ext.allow=never",
    "-c", "gc.auto=0", "-c", "maintenance.auto=false", ...args
  ], { cwd: options.cwd, signal: options.signal, env, encoding: "buffer", timeout: 45_000, maxBuffer: options.maxBuffer ?? 4 * 1024 * 1024 });
  return result.stdout;
}

export async function resolveBranch(source: GitLocation, input?: unknown, signal?: AbortSignal) {
  let branch = typeof input === "string" ? input.trim().replace(/^refs\/heads\//, "") : "";
  if (!branch) {
    try {
      const refs = await git(["ls-remote", "--symref", "--", source.location, "HEAD"], { signal });
      branch = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(refs)?.[1] ?? "";
    } catch { fail("repository_unavailable", "Cannot read this repository. Check its path or URL and the server's Git access."); }
    if (!branch) fail("branch_required", "The default branch could not be determined. Enter the branch name explicitly.");
  }
  if (branch.length > 200 || /[\u0000-\u0020]/.test(branch)) fail("invalid_branch", "Enter a valid Git branch name.");
  try { await git(["check-ref-format", `refs/heads/${branch}`], { signal }); }
  catch { fail("invalid_branch", "Enter a valid Git branch name."); }
  return branch;
}

export async function fetchHistory(data: string, repository: GitLocation & { id: string; branch: string; historyLimit: number; head: string | null; github?: { organization: string; name: string }; provider?: ProviderRepositoryRef }, signal?: AbortSignal) {
  const cache = join(data, "git-cache", repository.id + ".git");
  let access = repository.provider ? await providerGitAccess(data, repository.provider, repository.location) : {
    args: repository.github ? ["-c", "credential.helper=", "-c", "credential.https://github.com.helper=!gh auth git-credential"] : [], env: {}
  } as ProviderGitAccess;
  // An expiring credential the provider rejects early is replaced once, then the network step is retried.
  const remote = async <T>(step: (access: ProviderGitAccess) => Promise<T>): Promise<T> => {
    try { return await step(access); }
    catch (error: any) {
      if (!repository.provider || !access.token || !/HTTP 401|Authentication failed|could not read Username/i.test(String(error?.stderr ?? ""))) throw error;
      access = await providerGitAccess(data, repository.provider, repository.location, { staleToken: access.token });
      return step(access);
    }
  };
  if (!existsSync(cache)) {
    const refs = await remote(a => git([...a.args, "ls-remote", "--heads", "--", repository.location, `refs/heads/${repository.branch}`], { signal, env: a.env }));
    const remoteHead = refs.split(/\s/)[0];
    if (!OID.test(remoteHead)) fail("branch_unavailable", "The configured branch has no readable commits.");
    mkdirSync(cache, { recursive: true, mode: 0o700 });
    await git(["-c", "init.templateDir=", "init", "--bare", "--quiet", `--object-format=${remoteHead.length === 64 ? "sha256" : "sha1"}`, cache], { signal });
  }
  const run = (args: string[]) => git(["--git-dir", cache, ...args], { signal });
  await remote(a => git(["--git-dir", cache, ...a.args, "fetch", "--quiet", "--no-tags", "--no-recurse-submodules", "--no-auto-maintenance", "--update-shallow",
    "--", repository.location, `+refs/heads/${repository.branch}:refs/heads/aidlc-tracked`], { signal, env: a.env }));
  const head = (await run(["rev-parse", "--verify", "refs/heads/aidlc-tracked^{commit}"])).trim();
  if (!OID.test(head)) fail("invalid_commit", "The repository did not return a valid commit.");
  const [revisionText, totalText, shallowText] = await Promise.all([
    run(["rev-list", "--topo-order", `--max-count=${repository.historyLimit}`, head, "--"]),
    run(["rev-list", "--count", head, "--"]), run(["rev-parse", "--is-shallow-repository"])
  ]);
  const revisions = revisionText.trim().split("\n").filter(Boolean);
  if (revisions.some(sha => !OID.test(sha))) fail("invalid_history", "The repository returned an invalid commit history.");
  const total = Number(totalText.trim());
  let rewritten = false;
  if (repository.head && repository.head !== head) {
    try { await run(["merge-base", "--is-ancestor", repository.head, head]); }
    catch (error: any) {
      if (error.code === 1 || error.code === 128) rewritten = true;
      else throw error;
    }
  }
  return { cache, head, revisions, total, shallow: shallowText.trim() === "true", truncated: total > revisions.length, rewritten };
}

export function gitError(error: unknown): string {
  if (error instanceof AppError) return error.message;
  const e = error as { code?: string; killed?: boolean; stderr?: string };
  if (e?.code === "ENOENT") return "Git is not installed or is not available to the dashboard process.";
  if (e?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return "The repository file inventory or audit input exceeds the supported read limit. The previous audit view is retained.";
  if (e?.killed) return "Repository synchronization timed out. Retry, or check repository connectivity.";
  if (/couldn't find remote ref|not our ref/i.test(e?.stderr ?? "")) return "The configured branch is unavailable. Check that it still exists in the repository.";
  return "Repository synchronization failed. Check the repository address, branch, and the server's Git credentials. The last successful audit view is retained.";
}
