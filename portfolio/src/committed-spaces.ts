// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { gitBytes } from "./git-reader.ts";
import type { AuditRepository, CommittedAudit } from "./committed-audits.ts";
import { AppError, fail, hash, label } from "./util.ts";

export interface GitTreeFile { path: string; oid: string; bytes: number; mode: string; type: string }
export interface WorkspaceContext { id: string; name: string; directory: string }
export interface SpaceContext {
  id: string; name: string; directory: string;
  workspace: WorkspaceContext;
}
export interface IntentIdentity { workspaceId: string; nativeId: string; intentId: string }
export interface SpaceIntent {
  id: string; nativeId: string | null; slug: string; directory: string | null;
  scope: string | null; repositories: string[]; registryStatus: string | null;
  registered: boolean;
}
export interface CommittedSpace extends SpaceContext {
  head: string;
  registry: { path: string; state: "available" | "missing" | "unreadable" };
  memory: Array<{ scope: "org" | "team" | "project"; path: string }>;
  intents: SpaceIntent[];
}
export interface SpaceIssue { spaceId: string; directory: string; code: string; message: string }
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const segment = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 255 &&
  !/[/\\\0-\x1f\x7f]/.test(s) && s !== "." && s !== "..";

export function workspaceContext(repository: Pick<AuditRepository, "id" | "name">, directory: string): WorkspaceContext {
  return { id: hash([repository.id, "workspace", directory].join("\0")),
    name: directory === "." ? repository.name : directory, directory };
}

/** Source-qualified: unrelated `default` spaces and copied UUIDs stay separate. */
export function spaceContext(repository: Pick<AuditRepository, "id" | "name">, path: string): SpaceContext | null {
  const match = /^(.*?)aidlc\/spaces\/([^/]+)(?:\/|$)/.exec(path);
  if (!match || match[1] && !match[1].endsWith("/")) return null;
  const prefix = match[1], name = match[2], directory = prefix.replace(/\/$/, "") || ".";
  const workspace = workspaceContext(repository, directory);
  return { id: hash([workspace.id, "space", name].join("\0")), name, directory: `${prefix}aidlc/spaces/${name}`, workspace };
}
export function sourceSpace(repository: Pick<AuditRepository, "id" | "name">, source: CommittedAudit) {
  return source.space ?? spaceContext(repository, source.directory);
}
/** A workspace is the project root, not its native child space or audit folder. */
export function sourceWorkspace(repository: Pick<AuditRepository, "id" | "name">,
  source: Pick<CommittedAudit, "directory" | "space">): WorkspaceContext {
  const native = source.space ?? spaceContext(repository, source.directory);
  if (native) return native.workspace;
  const directory = source.directory.replace(/(?:^|\/)(?:aidlc-docs|\.aidlc)$/i, "") || ".";
  return workspaceContext(repository, directory);
}
export async function committedTree(cache: string, head: string, signal?: AbortSignal): Promise<GitTreeFile[]> {
  const bytes = await gitBytes(["--git-dir", cache, "ls-tree", "-r", "-l", "-z", head], { signal, maxBuffer: 24 * 1024 * 1024 });
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes).split("\0").filter(Boolean).map(record => {
    const tab = record.indexOf("\t"), [mode, type, oid, size] = record.slice(0, tab).trim().split(/\s+/);
    return { path: record.slice(tab + 1), mode, type, oid, bytes: Number(size) };
  });
}

interface RegistryRow { uuid: string; slug: string; dirName?: string; scope?: string; repos?: string[]; status: string }
function registryRows(value: unknown): RegistryRow[] {
  if (!Array.isArray(value) || value.length > 10_000) fail("space_registry", "The intent registry must be an array of at most 10,000 intents.");
  const uuids = new Set<string>(), directories = new Set<string>();
  for (const row of value) {
    if (!row || typeof row !== "object" || typeof row.uuid !== "string" || !UUID.test(row.uuid) ||
      !segment(row.slug) || row.dirName !== undefined && !segment(row.dirName) ||
      typeof row.status !== "string" || !["in-flight", "complete", "archived"].includes(row.status) ||
      row.scope !== undefined && (typeof row.scope !== "string" || row.scope.length > 500) ||
      row.repos !== undefined && (!Array.isArray(row.repos) || row.repos.length > 200 || row.repos.some((r: unknown) => !segment(r)))) {
      fail("space_registry", "An intent registry row has an invalid UUIDv7, directory, scope, repository list, or lifecycle status.");
    }
    const uuid = row.uuid.toLowerCase();
    if (uuids.has(uuid) || row.dirName && directories.has(row.dirName))
      fail("space_registry", "The intent registry has duplicate UUIDs or directories. Resolve the ambiguity before attributing intent metadata.");
    uuids.add(uuid); if (row.dirName) directories.add(row.dirName);
  }
  return value as RegistryRow[];
}
function matches(row: RegistryRow, dirName: string) {
  if (row.dirName) return row.dirName === dirName;
  const suffix = dirName.slice(row.slug.length + 1);
  // Native pre-date-prefix records use the trailing hex digits of the UUID.
  return dirName.startsWith(row.slug + "-") && /^[a-f0-9]{1,32}$/.test(suffix) &&
    row.uuid.replace(/-/g, "").toLowerCase().endsWith(suffix);
}

export async function readCommittedSpaces(cache: string, repository: AuditRepository, head: string, tree: GitTreeFile[],
  previous: CommittedAudit[] = [], identities: IntentIdentity[] = [], signal?: AbortSignal) {
  const spaces = new Map<string, { context: SpaceContext; files: GitTreeFile[]; directories: Set<string> }>();
  const issues: SpaceIssue[] = [];
  for (const file of tree) {
    const context = spaceContext(repository, file.path);
    if (!context) continue;
    const relative = file.path.slice(context.directory.length + 1);
    // Navigation cursors and runtime/session files never create a reporting space.
    const persistent = /^(?:memory|knowledge|codekb)\/.+/.test(relative) ||
      relative === "intents/intents.json" ||
      /^intents\/[^/]+\/.+/.test(relative) && !/\/(?:runtime-graph\.json|\.aidlc[^/]*)(?:\/|$)/.test(relative);
    if (!persistent || file.type !== "blob") continue;
    const group = spaces.get(context.id) ?? { context, files: [], directories: new Set<string>() };
    group.files.push(file);
    const intent = /^intents\/([^/]+)\//.exec(relative);
    if (intent) group.directories.add(intent[1]);
    spaces.set(context.id, group);
    if (spaces.size > 1000) fail("space_limit", "More than 1,000 committed spaces were found. The previous repository view is retained.");
  }
  const result: CommittedSpace[] = [], bindings = [...identities];
  for (const source of previous) {
    const context = sourceSpace(repository, source);
    if (context && source.nativeIntentId) bindings.push({ workspaceId: context.workspace.id, nativeId: source.nativeIntentId, intentId: source.id });
  }
  let bytesRead = 0;
  // Native UUID identity is workspace-scoped. A UUID duplicated across spaces in
  // the same workspace is ambiguous and must never collapse two audit streams.
  const claims = new Set<string>();
  const candidates: Array<{ space: CommittedSpace; rows: RegistryRow[]; directories: Set<string> }> = [];
  for (const { context, files, directories } of spaces.values()) {
    const path = context.directory + "/intents/intents.json", file = files.find(f => f.path === path);
    const space: CommittedSpace = { ...context, head, registry: { path, state: file ? "available" : "missing" },
      memory: (["org", "team", "project"] as const).flatMap(scope => {
        const path = context.directory + `/memory/${scope}.md`;
        return files.some(f => f.path === path && ["100644", "100755"].includes(f.mode)) ? [{ scope, path }] : [];
      }), intents: [] };
    let rows: RegistryRow[] = [];
    if (file) {
      try {
        if (!["100644", "100755"].includes(file.mode)) fail("space_registry", "The intent registry must be a regular committed file. Symbolic links are not followed.");
        if (!Number.isSafeInteger(file.bytes) || file.bytes > 2 * 1024 * 1024 || bytesRead + file.bytes > 16 * 1024 * 1024)
          fail("space_registry", "Intent registries exceed the 2 MiB per file or 16 MiB per repository read limit.");
        bytesRead += file.bytes;
        const bytes = await gitBytes(["--git-dir", cache, "cat-file", "blob", file.oid], { signal, maxBuffer: file.bytes + 1024 });
        let parsed: unknown;
        try { parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
        catch { fail("space_registry", "The committed intent registry is not valid UTF-8 JSON."); }
        rows = registryRows(parsed);
      } catch (error) {
        if (signal?.aborted || !(error instanceof AppError)) throw error;
        space.registry.state = "unreadable";
        issues.push({ spaceId: context.id, directory: path, code: error.code, message: error.message });
      }
    }
    candidates.push({ space, rows, directories });
  }
  const duplicates = new Set<string>();
  for (const { space, rows } of candidates) for (const row of rows) {
    const key = space.workspace.id + "/" + row.uuid.toLowerCase();
    if (claims.has(key)) duplicates.add(key);
    claims.add(key);
  }
  for (const { space, rows, directories } of candidates) {
    const claimedDirectories = new Set<string>();
    const resolved = rows.map(row => ({ row, directories: [...directories].filter(d => matches(row, d)) }));
    const owners = new Map<string, number>();
    for (const r of resolved) for (const dir of r.directories) owners.set(dir, (owners.get(dir) ?? 0) + 1);
    for (const { row, directories: dirs } of resolved) {
      const nativeId = row.uuid.toLowerCase();
      if (duplicates.has(space.workspace.id + "/" + nativeId) || dirs.length > 1 || dirs.some(d => owners.get(d)! > 1)) {
        space.registry.state = "unreadable";
        issues.push({ spaceId: space.id, directory: space.registry.path, code: "space_registry",
          message: "An intent UUID or directory is claimed more than once in this workspace. Ambiguous registry metadata is not attributed." });
        continue;
      }
      const dirName = dirs[0] ?? row.dirName ?? null;
      const directory = dirName ? space.directory + "/intents/" + dirName : null;
      const known = bindings.find(b => b.workspaceId === space.workspace.id && b.nativeId === nativeId);
      const prior = directory ? previous.find(s => s.directory === directory && (!s.nativeIntentId || s.nativeIntentId === nativeId)) : undefined;
      // Adopt the dashboard ID of an already collected directory when its UUID
      // first becomes available. Existing groups, run IDs and learning receipts survive.
      const id = known?.intentId ?? prior?.id ?? hash([repository.id, space.workspace.id, "intent", nativeId].join("\0"));
      space.intents.push({ id, nativeId, slug: label(row.slug), directory, scope: row.scope ? label(row.scope, 500) : null,
        repositories: [...new Set(row.repos ?? [])], registryStatus: row.status, registered: true });
      if (directory) claimedDirectories.add(directory);
    }
    for (const dir of directories) {
      const directory = space.directory + "/intents/" + dir;
      if (claimedDirectories.has(directory)) continue;
      const prior = previous.find(s => s.directory === directory);
      space.intents.push({ id: prior?.id ?? hash(repository.id + "\0" + directory), nativeId: prior?.nativeIntentId ?? null,
        slug: dir, directory, scope: null, repositories: [], registryStatus: null, registered: false });
    }
    space.intents.sort((a, b) => a.slug.localeCompare(b.slug));
    result.push(space);
  }
  return { spaces: result.sort((a, b) => a.workspace.name.localeCompare(b.workspace.name) || a.name.localeCompare(b.name)), issues };
}
