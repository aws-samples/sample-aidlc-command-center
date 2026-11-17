// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { createHash } from "node:crypto";
import { lstat, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import type { LearningScope, LearningsExport } from "../../shared/learnings-export";
import { safeDocument } from "../../shared/redaction";
import { parseLearningFile } from "./parse/learning-file";
import { listIntents, type IntentRef } from "./parse/registry";
import { contain } from "./paths";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const MAX_FILE = 2 * 1024 * 1024, MAX_BYTES = 16 * 1024 * 1024;

/** All native spaces and listed intents in an already authorized workspace. Reads no workflow state into the export. */
export async function exportWorkspaceLearnings(root: string, now: Date, signal?: AbortSignal): Promise<LearningsExport> {
  signal?.throwIfAborted();
  const workspace = { id: hash(root), name: basename(root), directory: "." };
  const result: LearningsExport = {
    schemaVersion: 1, view: "engineering", basis: "local-files", generatedAt: now.toISOString(),
    scope: `All intents in workspace ${workspace.name}`, filters: {}, entries: [], issues: [], repositories: [],
  };
  let bytes = 0, files = 0, visited = 0, stopped = false;
  const issue = (source: string, message: string) => result.issues.push({ source, message });
  const limit = (path: string, message: string) => { if (!stopped) issue(path, message); stopped = true; };
  const base = join(root, "aidlc");
  try {
    if (!(await lstat(base)).isDirectory() || !await contain(root, base)) {
      issue("aidlc", "Workflow memory must be a directory inside the workspace; symbolic links are not exported.");
      return result;
    }
  } catch { issue("aidlc", "Workflow memory directory could not be read."); return result; }
  const refs = await listIntents(root);
  const read = async (path: string, space: string, scope: LearningScope, ref: IntentRef | null, stage: string | null, unit: string | null) => {
    signal?.throwIfAborted();
    if (stopped) return;
    let info;
    try { info = await lstat(join(root, path)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") issue(path, "Memory file could not be read."); return; }
    const contained = await contain(base, join(root, path));
    if (!info.isFile() || !contained) { issue(path, "Memory must be a regular file inside the workspace; symbolic links are not exported."); return; }
    if (++files > 1000) { limit(path, "Export exceeds 1,000 memory files. Remaining files were not read."); return; }
    if (info.size > MAX_FILE) { issue(path, "Memory exceeds the 2 MiB per-file limit."); return; }
    if (bytes + info.size > MAX_BYTES) { limit(path, "Export exceeds the 16 MiB read limit. Remaining files were not read."); return; }
    try {
      // Bound the actual read too, in case a local writer grows the file after lstat.
      const buffer = await Bun.file(contained).slice(0, MAX_FILE + 1).arrayBuffer();
      signal?.throwIfAborted();
      bytes += buffer.byteLength;
      if (buffer.byteLength > MAX_FILE || bytes > MAX_BYTES) { limit(path, "Memory changed beyond the export read limits. Remaining files were not read."); return; }
      const text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
      if (text.includes("\0")) { issue(path, "Memory is not a supported text file."); return; }
      const parsed = parseLearningFile(text, scope, stage, true);
      if (result.entries.length + parsed.length > 20_000) { limit(path, "Export exceeds 20,000 entries. Remaining files were not read."); return; }
      for (const entry of parsed) {
        const safe = safeDocument(entry.text);
        result.entries.push({
          ...entry, id: hash([root, path, entry.line, entry.kind, entry.category].join("\0")),
          text: safe, shortened: false, redacted: safe !== entry.text, scope, unit, workspace,
          space: { id: hash(root + "\0" + space), name: space },
          intent: ref ? { id: ref.uuid ?? `${space}/${ref.dir}`, name: ref.slug } : null,
          repository: null, source: { path, line: entry.line, commit: null },
        });
      }
    } catch { signal?.throwIfAborted(); issue(path, "Memory could not be read as UTF-8 text."); }
  };
  const walk = async (path: string, ref: IntentRef, relative: string[] = []) => {
    signal?.throwIfAborted();
    if (stopped) return;
    if (++visited > 20_000) { limit(path, "Export directory scan limit reached. Remaining directories were not read."); return; }
    if (relative.length > 32) { issue(path, "Memory directory exceeds the supported depth."); return; }
    try {
      const info = await lstat(join(root, path));
      if (!info.isDirectory() || !await contain(base, join(root, path))) {
        issue(path, "Intent directory is unavailable or is a symbolic link."); return;
      }
      const entries = (await readdir(join(root, path), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (stopped) break;
        if (entry.name.startsWith(".") || entry.name === "audit") continue;
        const child = `${path}/${entry.name}`;
        if (entry.isDirectory()) await walk(child, ref, [...relative, entry.name]);
        else if (entry.name === "memory.md" && relative.length) {
          await read(child, ref.space, "stage", ref, relative.at(-1)!, relative.length === 3 && relative[0] === "construction" ? relative[1]! : null);
        } else if (entry.isSymbolicLink()) issue(child, "Symbolic links are not exported.");
      }
    } catch { signal?.throwIfAborted(); issue(path, "Intent directory could not be read."); }
  };
  const spacesPath = "aidlc/spaces";
  try {
    if (!(await lstat(join(root, spacesPath))).isDirectory() || !await contain(base, join(root, spacesPath))) {
      issue(spacesPath, "Workflow spaces must be a directory inside the workspace."); return result;
    }
    const spaces = (await readdir(join(root, spacesPath), { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const space of spaces) {
      signal?.throwIfAborted();
      if (stopped) break;
      if (!space.isDirectory()) {
        if (space.isSymbolicLink()) issue(`${spacesPath}/${space.name}`, "Symbolic links are not exported.");
        continue;
      }
      const memory = `${spacesPath}/${space.name}/memory`;
      // A memory directory symlink is never traversed, even if its target is inside aidlc.
      try {
        if ((await lstat(join(root, memory))).isDirectory()) {
          for (const scope of ["org", "team", "project"] as const) await read(`${memory}/${scope}.md`, space.name, scope, null, null, null);
        } else issue(memory, "Shared memory must be a directory; symbolic links are not exported.");
      } catch (error) { signal?.throwIfAborted(); if ((error as NodeJS.ErrnoException).code !== "ENOENT") issue(memory, "Shared memory could not be read."); }
      const intents = `${spacesPath}/${space.name}/intents`;
      try {
        if (!(await lstat(join(root, intents))).isDirectory()) { issue(intents, "Intent directories cannot be symbolic links."); continue; }
        for (const ref of refs.filter(ref => ref.space === space.name)) await walk(`${intents}/${ref.dir}`, ref);
      } catch (error) { signal?.throwIfAborted(); if ((error as NodeJS.ErrnoException).code !== "ENOENT") issue(intents, "Intent directory could not be read."); }
    }
  } catch { signal?.throwIfAborted(); issue(spacesPath, "Workflow spaces could not be read."); }
  signal?.throwIfAborted();
  return result;
}
