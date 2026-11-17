// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { join, posix } from "node:path";
import type { Attention } from "./attention.ts";
import type { CommittedAudit } from "./committed-audits.ts";
import type { AuditEvent } from "./model.ts";
import { gitBytes } from "./git-reader.ts";
import { AppError, fail, hash, safeDocument } from "./util.ts";

export interface AttentionFile {
  id: string; repositoryId: string; commit: string;
  kind: "audit" | "artifact"; path: string; line: number;
  candidates: string[]; evidence: string[];
}
const usablePath = (path: string) => !!path && !path.startsWith("/") && !/^[a-z]+:/i.test(path) &&
  !/[<>\u0000-\u001f]/.test(path) && !path.split("/").includes("..");

export function attentionFiles(repositoryId: string, source: CommittedAudit,
  attention: Pick<Attention, "evidence"> & Partial<Pick<Attention, "sourceFiles">>, events: AuditEvent[]): AttentionFile[] {
  const records = new Map(events.map(e => [e.id, e])), files = new Map<string, AttentionFile>();
  const add = (kind: AttentionFile["kind"], path: string, line: number, candidates: string[], eventId: string) => {
    const key = kind + "\0" + path;
    if (files.has(key)) { files.get(key)!.evidence.push(eventId); return; }
    files.set(key, { id: hash([source.id, source.head, kind, path, line].join("\0")),
      repositoryId, commit: source.head, kind, path, line, candidates: [...new Set(candidates)], evidence: [eventId] });
  };
  for (const file of attention.sourceFiles ?? []) {
    if (usablePath(file.path) && source.delivery?.documents.some(document => document.path === file.path))
      add("artifact", file.path, file.line, [file.path], "");
  }
  for (const id of attention.evidence) {
    const event = records.get(id);
    if (!event) continue;
    const audit = source.files.find(f => f.id === event.ref.shard);
    if (audit) add("audit", audit.path, event.ref.line, [audit.path], event.id);
    const paths = ["Output path", "Detail path", "File", "Path", "Target", "Plan Target", "Questions File", "Review File", "Review Record"]
      .map(field => event.fields[field]);
    paths.push(...(event.fields.Artifacts?.split(",") ?? []));
    for (const value of paths) {
      const raw = value?.trim().replace(/^`([^`]+)`$/, "$1");
      if (!raw) continue;
      const match = /^(.*?)(?:#L(\d+))?$/.exec(raw)!;
      const path = match[1], line = Math.max(1, Number(match[2]) || 1);
      if (!usablePath(path) || !/\.(?:md|markdown|json|txt|yaml|yml|log|csv)$/i.test(path)) continue;
      const workspace = source.space?.workspace.directory ?? ".";
      const candidates = path.startsWith("aidlc/") || path.startsWith("aidlc-docs/") || path.startsWith(source.directory + "/")
        ? [path, posix.join(workspace, path)] : [posix.join(source.directory, path), posix.join(workspace, path), path];
      add("artifact", path, line, candidates.filter(usablePath), event.id);
    }
  }
  return [...files.values()].sort((a, b) => Number(a.kind === "audit") - Number(b.kind === "audit"));
}

export async function readAttentionFile(data: string, source: AttentionFile, signal?: AbortSignal) {
  if (!/^repo-[a-f0-9-]+$/.test(source.repositoryId) || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(source.commit) ||
    !source.candidates.length || source.candidates.some(path => !usablePath(path))) fail("source_unavailable", "This committed file reference is unavailable.", 410);
  const cache = join(data, "git-cache", source.repositoryId + ".git");
  try {
    // Paths come only from the authorized intent's recorded evidence, never query parameters.
    const tree = await gitBytes(["--git-dir", cache, "ls-tree", "-l", "-z", source.commit, "--", ...source.candidates], {
      signal, maxBuffer: 1024 * 1024
    });
    const rows = new TextDecoder("utf-8", { fatal: true }).decode(tree).split("\0").filter(row =>
      row.includes("\t") && source.candidates.includes(row.slice(row.indexOf("\t") + 1)));
    if (!rows.length) fail("source_not_committed", "The audit references this file, but it is not committed at this checkpoint.", 404);
    if (rows.length > 1) fail("source_ambiguous", "This relative path matches several committed files. The audit needs a more specific file path.", 409);
    const row = rows[0], path = row.slice(row.indexOf("\t") + 1);
    const [mode, type, oid, size] = row.slice(0, row.indexOf("\t")).trim().split(/\s+/), bytes = Number(size);
    const limit = source.kind === "audit" ? 32 * 1024 * 1024 : 2 * 1024 * 1024;
    if (!["100644", "100755"].includes(mode) || type !== "blob" || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid) ||
      !Number.isSafeInteger(bytes) || bytes < 0 || bytes > limit) fail("source_unavailable", "This reference is not a supported committed text file.", 410);
    const buffer = await gitBytes(["--git-dir", cache, "cat-file", "blob", oid], { signal, maxBuffer: bytes + 1024 });
    if (buffer.length !== bytes) fail("source_unavailable", "The committed file could not be read completely.", 410);
    const original = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    const content = safeDocument(original);
    return { source: { ...source, path }, content, redacted: content !== original.replace(/\r\n/g, "\n") };
  } catch (error) {
    if (signal?.aborted || error instanceof AppError) throw error;
    fail("source_unavailable", "This committed file is unavailable. The recorded audit evidence is still shown above.", 410);
  }
}

export function attentionFilePage(document: Awaited<ReturnType<typeof readAttentionFile>>, start: string | null) {
  const lines = document.content.split("\n"), requested = Number(start), size = 100;
  const first = Math.max(1, Math.min(lines.length, Number.isSafeInteger(requested) && requested > 0 ? requested : Math.max(1, document.source.line - 5)));
  const visible = lines.slice(first - 1, first - 1 + size).map((text, index) => ({
    number: first + index, text: text.slice(0, 8000), shortened: text.length > 8000, highlight: first + index === document.source.line
  }));
  const { candidates: _candidates, ...source } = document.source;
  return { source, redacted: document.redacted, lines: visible, totalLines: lines.length,
    firstLine: first, lastLine: first + visible.length - 1,
    previousLine: first > 1 ? Math.max(1, first - size) : null,
    nextLine: first - 1 + size < lines.length ? first + size : null };
}
