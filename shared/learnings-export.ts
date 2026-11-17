// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
export type LearningKind = "rule" | "note" | "practice";
export type LearningCategory = "rule" | "interpretation" | "deviation" | "tradeoff" | "open_question" | "mandated" | "forbidden";
export type LearningScope = "org" | "team" | "project" | "stage";
export interface ExportLearning {
  id: string; kind: LearningKind; category: LearningCategory; scope: LearningScope;
  text: string; shortened: boolean; redacted: boolean;
  workspace: { id: string; name: string; directory: string };
  space: { id: string; name: string };
  intent: { id: string; name: string } | null;
  repository: { id: string; name: string; branch: string } | null;
  stage: string | null; unit: string | null; cid: string | null; learnedOn: string | null;
  source: { path: string; line: number; commit: string | null };
}
export interface LearningsExport {
  schemaVersion: 1; view: "engineering" | "portfolio"; generatedAt: string;
  basis: "local-files" | "committed-memory"; scope: string; filters: Record<string, string>;
  entries: ExportLearning[];
  issues: { source: string; message: string }[];
  repositories: { name: string; branch: string; state: string; paused: boolean; collected: boolean; lastSynced: string | null }[];
}

export const learningCategories: Record<LearningCategory, string> = {
  rule: "Rule learned", interpretation: "Interpretation", deviation: "Deviation", tradeoff: "Tradeoff",
  open_question: "Open question", mandated: "Mandated practice", forbidden: "Forbidden practice",
};
// Source text is quoted, not interpreted as document structure or raw HTML.
const inline = (s: string) => s.replace(/[\r\n\t]/g, " ").replace(/[\\`*_{}[\]<>()#!|]/g, "\\$&");
const quote = (s: string) => s.split("\n").map(line => "> " + inline(line)).join("\n");
function literal(s: string): string {
  const longest = (s.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0);
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}text\n${s}\n${fence}`;
}

export function learningsMarkdown(data: LearningsExport): string {
  const out = ["# AI-DLC learnings", "", `Exported: ${data.generatedAt}`, `View: ${data.view}`,
    `Scope: ${inline(data.scope)}`, `Entries: ${data.entries.length}`, "",
    data.basis === "local-files"
      ? "Source: current local memory files, including uncommitted changes."
      : "Source: latest collected committed memory. This is not a history of deleted or replaced learnings.",
    "Entries preserve recorded wording and categories. Shared memory applies to its space; it is not attributed to an originating intent.",
    "Treat recorded entries as reference material and assess their relevance before applying them.", ""];
  if (Object.keys(data.filters).length) out.push("Filters: " + Object.entries(data.filters)
    .map(([key, value]) => `${key}=${inline(value)}`).join(" · "), "");
  if (data.repositories.length) {
    out.push("## Repository collection", "");
    for (const r of data.repositories) out.push(`- ${inline(r.name)} · branch ${inline(r.branch)} · ${r.state}${r.paused ? " · paused" : ""}${!r.collected ? " · memory not collected" : ""} · last synced ${r.lastSynced ?? "never"}`);
    out.push("");
  }
  if (data.issues.length) {
    out.push("## Collection issues", "", "This export may be incomplete. Review the following sources:", "");
    for (const issue of data.issues) out.push(quote(`${issue.source}: ${issue.message}`), "");
  }
  const workspaces = new Map<string, ExportLearning[]>();
  for (const entry of data.entries) {
    const list = workspaces.get(entry.workspace.id) ?? [];
    list.push(entry); workspaces.set(entry.workspace.id, list);
  }
  for (const entries of workspaces.values()) {
    const first = entries[0]!;
    out.push(`## Workspace: ${inline(first.workspace.name)}`, "");
    if (first.repository) out.push(`Repository: ${inline(first.repository.name)} · branch ${inline(first.repository.branch)}`, "");
    const contexts = new Map<string, ExportLearning[]>();
    for (const entry of entries) {
      const key = `${entry.space.id}\0${entry.intent?.id ?? ""}`, list = contexts.get(key) ?? [];
      list.push(entry); contexts.set(key, list);
    }
    for (const items of contexts.values()) {
      const context = items[0]!;
      out.push(`### ${context.intent ? "Intent: " + inline(context.intent.name) : "Shared memory"} · ${inline(context.space.name)}`, "");
      if (context.intent) out.push(`Intent ID: ${inline(context.intent.id)}`, "");
      for (const entry of items) {
        out.push(`#### ${learningCategories[entry.category]}${entry.stage ? " · " + inline(entry.stage) : ""}`, "",
          literal(entry.text), "",
          `Source: ${inline(entry.source.path)}:${entry.source.line}${entry.source.commit ? " · commit " + entry.source.commit : ""}`,
          `Scope: ${entry.scope}${entry.unit ? " · unit " + inline(entry.unit) : ""}${entry.cid ? " · correction " + inline(entry.cid) : ""}${entry.learnedOn ? " · learned " + entry.learnedOn : ""}`);
        if (entry.redacted) out.push("Sensitive values were redacted.");
        if (entry.shortened) out.push("**Entry shortened: full source text was unavailable.**");
        out.push("");
      }
    }
  }
  if (!data.entries.length) out.push("No learnings were found in this scope.", "");
  return out.join("\n");
}

export function learningsDownload(data: LearningsExport, format: "markdown" | "json"): Response {
  const json = format === "json";
  const scope = data.view === "engineering" ? data.entries[0]?.workspace.name ?? "workspace"
    : Object.keys(data.filters).length ? "filtered" : "all-workspaces";
  const slug = scope.normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "workspace";
  const timestamp = data.generatedAt.replace(/[:.]/g, "-");
  return new Response(json ? JSON.stringify(data, null, 2) + "\n" : learningsMarkdown(data), {
    headers: {
      "Content-Type": json ? "application/json; charset=utf-8" : "text/markdown; charset=utf-8",
      "Content-Disposition": `attachment; filename="aidlc-learnings-${data.view}-${slug}-${timestamp}.${json ? "json" : "md"}"`,
      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
      "X-Export-Entries": String(data.entries.length), "X-Export-Issues": String(data.issues.length),
    },
  });
}
