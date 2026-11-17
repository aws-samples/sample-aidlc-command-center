// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { parseLearnings } from "../../engineering/server/parse/learnings.ts";
import { parseStageMemory } from "../../engineering/server/parse/memory.ts";
import type { AuditRepository } from "./committed-audits.ts";
import { spaceContext, type CommittedSpace, type GitTreeFile, type SpaceContext, type SpaceIntent } from "./committed-spaces.ts";
import { gitBytes } from "./git-reader.ts";
import { AppError, fail, hash, safeDocument } from "./util.ts";

export type LearningKind = "rule" | "note" | "practice";
export type LearningCategory = "rule" | "interpretation" | "deviation" | "tradeoff" | "open_question" | "mandated" | "forbidden";
export interface CommittedLearning {
  id: string; kind: LearningKind; category: LearningCategory;
  text: string; shortened: boolean; redacted: boolean;
  scope: "org" | "team" | "project" | "stage";
  stage: string | null; cid: string | null; learnedOn: string | null; unit: string | null;
  space: SpaceContext; intentId: string | null; intentSlug: string | null;
  source: { path: string; commit: string; oid: string; line: number };
}
export interface LearningIssue {
  workspaceId: string; spaceId: string; intentId: string | null;
  path: string; code: string; message: string;
}
export interface CommittedLearnings {
  entries: CommittedLearning[];
  files: Array<{ path: string; workspaceId: string; spaceId: string; intentId: string | null; entries: number }>;
  issues: LearningIssue[];
}
type ParsedEntry = Pick<CommittedLearning, "kind" | "category" | "stage" | "cid" | "learnedOn"> & { text: string; line: number };
const noteCategories = {
  interpretations: "interpretation", deviations: "deviation", tradeoffs: "tradeoff", openQuestions: "open_question"
} as const;
const MAX_FILE_BYTES = 2 * 1024 * 1024, MAX_REPOSITORY_BYTES = 16 * 1024 * 1024;

/** Use Engineering's parsers. The additional fields locate their entries in Git. */
export function parseLearningFile(text: string, scope: CommittedLearning["scope"], stage: string | null): ParsedEntry[] {
  const entries: ParsedEntry[] = [], lines = text.split("\n");
  let heading = "", practice: "mandated" | "forbidden" | null = null;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index], trimmed = line.trim(), lineNumber = index + 1;
    if (scope !== "stage") {
      for (const rule of parseLearnings({ memory: line })) entries.push({
        kind: "rule", category: "rule", text: rule.text, stage: rule.stage,
        cid: rule.cid, learnedOn: rule.date, line: lineNumber
      });
      // Engineering counts practices in team.md and project.md, not org.md.
      if (scope === "team" || scope === "project") {
        const h = /^##\s+(.*)$/.exec(trimmed);
        if (h) {
          const title = h[1].toLowerCase();
          practice = title.startsWith("mandated") ? "mandated" : title.startsWith("forbidden") ? "forbidden" : null;
        }
        if (/^---/.test(trimmed)) practice = null;
        if (practice && (/^(never|always)\b/i.test(trimmed) || trimmed.startsWith("- "))) entries.push({
          kind: "practice", category: practice, text: trimmed.replace(/^- /, ""),
          stage: null, cid: null, learnedOn: null, line: lineNumber
        });
      }
    } else {
      if (/^##\s+/.test(line)) heading = line;
      // Feed the original heading and line through the same parser rather than
      // classifying the note's prose or interpreting its meaning.
      if (!/^- /.test(line)) continue;
      const notes = parseStageMemory(`${heading}\n${line}`);
      for (const key of Object.keys(noteCategories) as Array<keyof typeof noteCategories>) {
        for (const text of notes[key]) entries.push({
          kind: "note", category: noteCategories[key], text, stage,
          cid: null, learnedOn: null, line: lineNumber
        });
      }
    }
  }
  return entries;
}

/** Read only the native memory files that Engineering's Learnings lens uses. */
export async function readCommittedLearnings(cache: string, repository: AuditRepository, head: string,
  tree: GitTreeFile[], spaces: CommittedSpace[], signal?: AbortSignal): Promise<CommittedLearnings> {
  const result: CommittedLearnings = { entries: [], files: [], issues: [] };
  const bySpace = new Map(spaces.map(space => [space.id, space]));
  let bytesRead = 0, fileCount = 0;
  for (const file of tree) {
    if (!/\/(?:memory|org|team|project)\.md$/.test(file.path)) continue;
    const context = spaceContext(repository, file.path), space = context && bySpace.get(context.id);
    if (!space || !context) continue;
    const relative = file.path.slice(space.directory.length + 1);
    const shared = /^memory\/(org|team|project)\.md$/.exec(relative);
    let intent: SpaceIntent | undefined, stage: string | null = null, unit: string | null = null;
    if (!shared) {
      intent = space.intents.find(i => i.directory && file.path.startsWith(i.directory + "/"));
      if (!intent?.directory || !file.path.endsWith("/memory.md")) continue;
      const parts = file.path.slice(intent.directory.length + 1).split("/");
      if (parts.length < 2) continue;
      stage = parts.at(-2)!;
      if (parts.length === 4 && parts[0] === "construction") unit = parts[1];
    }
    const scope = (shared?.[1] ?? "stage") as CommittedLearning["scope"];
    try {
      fileCount++;
      if (fileCount > 1000) fail("learning_limit", "Memory collection exceeds 1,000 files per repository.");
      if (file.type !== "blob" || !["100644", "100755"].includes(file.mode))
        fail("learning_file", "Memory must be a regular committed file. Symbolic links are not followed.");
      if (!Number.isSafeInteger(file.bytes) || file.bytes < 0 || file.bytes > MAX_FILE_BYTES ||
        bytesRead + file.bytes > MAX_REPOSITORY_BYTES)
        fail("learning_limit", "Memory exceeds the 2 MiB per file or 16 MiB per repository read limit.");
      bytesRead += file.bytes;
      const bytes = await gitBytes(["--git-dir", cache, "cat-file", "blob", file.oid], { signal, maxBuffer: file.bytes + 1024 });
      if (bytes.length !== file.bytes) fail("learning_file", "The committed memory file could not be read completely.");
      let text: string;
      try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch { fail("learning_encoding", "The committed memory file is not valid UTF-8."); }
      const parsed = parseLearningFile(text, scope, stage);
      if (result.entries.length + parsed.length > 20_000) fail("learning_limit", "Memory collection exceeds 20,000 entries per repository.");
      for (const entry of parsed) {
        const safe = safeDocument(entry.text);
        result.entries.push({
          id: hash([repository.id, file.path, entry.line, entry.kind, entry.category].join("\0")),
          ...entry, text: safe.slice(0, 16_000), shortened: safe.length > 16_000, redacted: safe !== entry.text,
          scope, unit, space: context, intentId: intent?.id ?? null, intentSlug: intent?.slug ?? null,
          source: { path: file.path, commit: head, oid: file.oid, line: entry.line }
        });
      }
      result.files.push({ path: file.path, workspaceId: space.workspace.id, spaceId: space.id,
        intentId: intent?.id ?? null, entries: parsed.length });
    } catch (error) {
      if (signal?.aborted || !(error instanceof AppError)) throw error;
      result.issues.push({ workspaceId: space.workspace.id, spaceId: space.id, intentId: intent?.id ?? null,
        path: file.path, code: error.code, message: error.message });
      // One issue describes the remaining global file limit, rather than
      // filling the published result with thousands of repeated warnings.
      if (fileCount > 1000) break;
    }
  }
  return result;
}
