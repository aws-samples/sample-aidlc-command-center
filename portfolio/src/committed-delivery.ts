// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { YAML } from "bun";
import { posix } from "node:path";
import type { AuditEvent, Plan } from "./model.ts";
import type { GitTreeFile } from "./committed-spaces.ts";
import { git, gitBytes } from "./git-reader.ts";
import { hash, iso, safeDocument, safeText } from "./util.ts";

export interface DeliveryDocument {
  path: string; oid: string; line: number; kind: "plan" | "questions" | "review";
}
export interface PlannedUnit { id: string; name: string; kind: string | null; dependencies: string[] }
export interface DeliveryQuestion {
  id: string; key: string; title: string; context: string; options: Array<{ key: string; text: string }>;
  answer: string | null; owner: string | null; impact: string | null; nextStep: string | null;
  stage: string | null; unit: string | null; since: string | null;
  path: string; line: number; evidence: string[];
}
export interface DeliveryReviewRecord {
  eventId: string; path: string; line: number; body: string;
  findings: Array<{ id: string; severity: string; location: string; description: string; action: string; status: string }>;
}
export interface CommittedDelivery {
  workflowStart: string | null;
  unitPlan: { path: string; line: number; units: PlannedUnit[]; plan: Plan } | null;
  stagePlan: { path: string; line: number; stages: Array<{ stage: string; execute: boolean }> } | null;
  questions: DeliveryQuestion[];
  reviews: DeliveryReviewRecord[];
  documents: DeliveryDocument[];
  publication: { sha: string; at: string } | null;
  issues: string[];
}

const stageNames = new Set([
  "workspace-scaffold", "workspace-detection", "state-init", "intent-capture", "market-research", "feasibility",
  "scope-definition", "team-formation", "rough-mockups", "approval-handoff", "reverse-engineering",
  "practices-discovery", "requirements-analysis", "user-stories", "application-design", "domain-design",
  "contract-design", "refined-mockups", "units-generation", "delivery-planning", "functional-design",
  "nfr-requirements", "nfr-design", "infrastructure-design", "code-generation", "build-and-test",
  "ci-pipeline", "deployment-pipeline", "environment-provisioning", "deployment-execution",
  "observability-setup", "performance-validation", "incident-response", "feedback-optimization"
]);
const unitName = (value: unknown): value is string => typeof value === "string" &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,99}$/.test(value) && ![".", ".."].includes(value);
const plain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const clean = (text: string, limit = 2000) => safeText(text.replace(/\\n/g, "\n").replace(/\*\*|__/g, "").trim(), limit);
const safeRelative = (path: string) => !!path && !path.startsWith("/") && !/^[a-z]+:/i.test(path) &&
  !/[<>\u0000-\u001f]/.test(path) && !path.split("/").includes("..");
const within = (path: string, directory: string) => directory === "." || path.startsWith(directory + "/");

/** Read only the documented machine-readable unit DAG, never a prose estimate. */
export function parseUnitPlan(text: string, path: string, _oid: string): CommittedDelivery["unitPlan"] {
  const blocks = [...text.matchAll(/^```(?:yaml|yml)\s*\r?\n([\s\S]*?)^```\s*$/gm)]
    .filter(match => /^units\s*:/m.test(match[1]));
  if (blocks.length !== 1) return null;
  let parsed: unknown;
  try { parsed = YAML.parse(blocks[0][1]); } catch { return null; }
  if (!plain(parsed) || !Array.isArray(parsed.units) || parsed.units.length > 500) return null;
  const units: PlannedUnit[] = [];
  for (const row of parsed.units) {
    if (!plain(row) || !unitName(row.name) || !Array.isArray(row.depends_on) ||
      row.depends_on.length > 500 || !row.depends_on.every(unitName)) return null;
    if (row.kind != null && !["service", "spec", "ui", "packaging", "library"].includes(String(row.kind))) return null;
    units.push({ id: row.name, name: row.name, kind: row.kind == null ? null : String(row.kind),
      dependencies: [...new Set(row.depends_on)] });
  }
  const byId = new Map(units.map(unit => [unit.id, unit]));
  if (byId.size !== units.length || units.some(unit => unit.dependencies.some(id => !byId.has(id) || id === unit.id))) return null;
  // Kahn's algorithm validates cycles without recursing through untrusted input.
  const remaining = new Set(byId.keys());
  while (remaining.size) {
    const ready = [...remaining].filter(id => byId.get(id)!.dependencies.every(dep => !remaining.has(dep)));
    if (!ready.length) return null;
    for (const id of ready) remaining.delete(id);
  }
  const line = text.slice(0, blocks[0].index).split("\n").length;
  return { path, line, units, plan: { id: hash(path), revision: hash(text), source: path, recordedAt: null,
    units: units.map(unit => ({ id: unit.id, name: unit.name, dependencies: unit.dependencies, bolt: null })) } };
}

/** State supplies the declared scope only. Its completion checkboxes are ignored. */
export function parseStagePlan(text: string, path: string): CommittedDelivery["stagePlan"] {
  const match = /^## Stage Progress[^\n]*\n([\s\S]*?)(?=^## (?!#)|$(?![\s\S]))/m.exec(text);
  if (!match) return null;
  const stages = [...match[1].matchAll(/^[ \t]*- \[[ xX?RS-]\]\s+`?([a-z][a-z0-9-]+)`?\s*(?:—|–|--|-)\s*(EXECUTE|SKIP)\b[^\n]*$/gm)]
    .map(row => ({ stage: row[1], execute: row[2] === "EXECUTE" }));
  if (!stages.length || stages.length > 150 || new Set(stages.map(row => row.stage)).size !== stages.length) return null;
  return { path, line: text.slice(0, match.index).split("\n").length, stages };
}

function fileScope(path: string, directory: string, events: AuditEvent[]) {
  const parts = posix.relative(directory, path).split("/");
  const filenameStage = parts.at(-1)!.replace(/-questions\.(?:md|markdown)$/i, "");
  const knownStages = new Set([...stageNames, ...events.map(e => e.stage).filter((s): s is string => !!s)]);
  const stage = knownStages.has(filenameStage) ? filenameStage : [...parts].reverse().find(p => knownStages.has(p)) ?? null;
  const construction = parts.indexOf("construction");
  const unit = construction >= 0 && parts[construction + 1] && parts[construction + 1] !== stage &&
    !knownStages.has(parts[construction + 1]) && construction + 2 < parts.length ? parts[construction + 1] : null;
  return { stage, unit };
}
const field = (body: string, name: string) => {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`^[ \\t]*(?:[-*][ \\t]+)?(?:\\*\\*)?\\[?${escaped}\\]?(?:\\*\\*)?[ \\t]*:(?:\\*\\*)?[ \\t]*(.*?)[ \\t]*$`, "im").exec(body);
  return match?.[1]?.trim() ? clean(match[1], 1000) : null;
};
function visibleMarkdown(text: string) {
  // Examples in fences and commented-out questions are not active questions.
  let fence: string | null = null, comment = false;
  return text.split("\n").map(line => {
    const marker = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (marker) { if (!fence) fence = marker[0]; else if (marker[0] === fence) fence = null; return ""; }
    if (fence) return "";
    if (comment) { if (line.includes("-->")) comment = false; return ""; }
    if (line.includes("<!--")) { if (!line.includes("-->")) comment = true; return ""; }
    return line;
  }).join("\n");
}

export function parseQuestions(text: string, path: string, directory: string, events: AuditEvent[]): DeliveryQuestion[] {
  const visible = visibleMarkdown(text);
  const headings = [...visible.matchAll(/^(#{2,5})[ \t]+(?:\*\*)?(?:Q(?:uestion)?[ \t]*)?(\d+)[ \t]*[.):—–-][ \t]*(.+?)(?:\*\*)?[ \t]*$/gim)];
  const scope = fileScope(path, directory, events), questions: DeliveryQuestion[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < headings.length; index++) {
    const heading = headings[index], key = "Q" + Number(heading[2]);
    if (seen.has(key)) return []; // Ambiguous numbering cannot identify a question.
    seen.add(key);
    const start = heading.index! + heading[0].length;
    let body = visible.slice(start, headings[index + 1]?.index);
    const nextSection = /^#{1,2}\s+/m.exec(body);
    if (nextSection) body = body.slice(0, nextSection.index);
    const answers = [...body.matchAll(/^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?\[Answer\](?:\*\*)?[ \t]*:(?:\*\*)?[ \t]*(.*?)[ \t]*$/gm)];
    if (answers.length !== 1) continue;
    const answerText = clean(answers[0][1]);
    const answer = /^(?:|TBD|pending|not recorded|\[(?:unanswered|pending|not answered|to be filled)\]|-+)$/i.test(answerText) ? null : answerText;
    const options: DeliveryQuestion["options"] = [];
    const context: string[] = [];
    for (const line of body.slice(0, answers[0].index).split("\n")) {
      if (/^\s*(?:[-*]\s+)?(?:\*\*)?\[?(?:Owner|Decision owner|Impact|Next step)\]?(?:\*\*)?\s*:/i.test(line)) continue;
      const option = /^\s*(?:[-*]\s+)?(?:\*\*)?([A-Z])[.):]\s*(?:\*\*)?\s*(.+)$/.exec(line);
      if (option) options.push({ key: option[1], text: clean(option[2], 1800) });
      else if (options.length && line.trim()) options.at(-1)!.text = clean(options.at(-1)!.text + " " + line.trim(), 1800);
      else if (line.trim()) context.push(line);
    }
    const title = clean(heading[3], 500);
    const related = events.filter(event => event.stage === scope.stage && event.unit === scope.unit &&
      event.type === "DECISION_RECORDED" && (
        event.fields["Question Id"] === key || event.fields["Question ID"] === key ||
        clean(event.fields.Decision ?? "") === title || clean(event.fields.Question ?? "") === title ||
        new RegExp(`^${key}(?:\\b|[.):-])`, "i").test(event.fields.Decision ?? "")
      ));
    const event = related[0];
    questions.push({
      id: hash(path + "\0" + key + "\0" + title), key, title, context: clean(context.join("\n"), 4000),
      options: options.slice(0, 20), answer,
      owner: field(body, "Owner") ?? field(body, "Decision owner") ?? event?.fields.Owner ?? event?.fields["Decision owner"] ?? null,
      impact: field(body, "Impact") ?? null, nextStep: field(body, "Next step") ?? null,
      ...scope, since: event?.at ?? null, path,
      line: visible.slice(0, heading.index).split("\n").length, evidence: related.map(e => e.id)
    });
  }
  return questions.slice(0, 200);
}

export async function readCommittedDelivery(cache: string, head: string, directory: string, workspace: string,
  tree: GitTreeFile[], events: AuditEvent[], signal?: AbortSignal): Promise<CommittedDelivery> {
  const ordered = events.filter(e => e.at && !e.fields.Workflow?.startsWith("single-stage:"))
    .sort((a, b) => a.at!.localeCompare(b.at!));
  let startIndex = -1;
  for (let i = 0; i < ordered.length; i++) if (ordered[i].type === "WORKFLOW_STARTED") startIndex = i;
  const start = startIndex < 0 ? undefined : ordered[startIndex];
  const current = startIndex < 0 ? ordered : ordered.slice(startIndex);
  const result: CommittedDelivery = { workflowStart: start?.id ?? null, unitPlan: null, stagePlan: null,
    questions: [], reviews: [], documents: [], publication: null, issues: [] };
  const files = new Map(tree.filter(file => within(file.path, directory)).map(file => [file.path, file]));
  let usedBytes = 0;
  const read = async (file: GitTreeFile) => {
    if (file.type !== "blob" || !["100644", "100755"].includes(file.mode) || file.bytes > 2 * 1024 * 1024 ||
      !Number.isSafeInteger(file.bytes) || file.bytes < 0 || usedBytes + file.bytes > 16 * 1024 * 1024) {
      result.issues.push(safeText(`Could not read delivery document ${file.path}.`)); return null;
    }
    usedBytes += file.bytes;
    try {
      const bytes = await gitBytes(["--git-dir", cache, "cat-file", "blob", file.oid], { signal, maxBuffer: file.bytes + 1024 });
      if (bytes.length !== file.bytes) return null;
      return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes), digest: "sha256:" + hash(bytes) };
    } catch (error) {
      if (signal?.aborted) throw error;
      result.issues.push(safeText(`Could not read delivery document ${file.path}.`)); return null;
    }
  };
  const document = (file: GitTreeFile, kind: DeliveryDocument["kind"], line = 1) => {
    if (!result.documents.some(doc => doc.path === file.path)) result.documents.push({ path: file.path, oid: file.oid, line, kind });
  };
  const unitPath = posix.join(directory, "inception/units-generation/unit-of-work-dependency.md");
  const unitFile = files.get(unitPath);
  if (unitFile) {
    const content = await read(unitFile);
    if (content) {
      result.unitPlan = parseUnitPlan(content.text, unitFile.path, unitFile.oid);
      document(unitFile, "plan", result.unitPlan?.line);
      if (!result.unitPlan) result.issues.push("The committed unit dependency plan could not supply a unit total.");
    }
  }
  const stateFile = files.get(posix.join(directory, "aidlc-state.md"));
  if (stateFile) {
    const content = await read(stateFile);
    if (content) {
      result.stagePlan = parseStagePlan(content.text, stateFile.path);
      if (result.stagePlan) document(stateFile, "plan", result.stagePlan.line);
    }
  }
  const questions = [...files.values()].filter(file => /-questions\.(?:md|markdown)$/i.test(file.path)).slice(0, 100);
  for (const file of questions) {
    const content = await read(file);
    if (!content) continue;
    const parsed = parseQuestions(safeDocument(content.text), file.path, directory, current);
    result.questions.push(...parsed); document(file, "questions", parsed[0]?.line);
  }
  result.questions = result.questions.slice(0, 2000);
  // New-format review findings are joined only to their exact immutable receipt.
  for (const event of current.filter(e => e.type === "REVIEW_COMPLETED" && e.fields["Review Record"]).slice(-100)) {
    const raw = event.fields["Review Record"].replace(/^`([^`]+)`$/, "$1");
    if (!safeRelative(raw)) continue;
    const candidates = [...new Set([raw, posix.join(directory, raw), posix.join(workspace, raw)])]
      .map(path => files.get(path)).filter((file): file is GitTreeFile => !!file);
    if (candidates.length !== 1) continue;
    const file = candidates[0], content = await read(file);
    if (!content) continue;
    document(file, "review");
    if (content.digest !== event.fields["Review Record Digest"]) continue;
    let record: unknown;
    try { record = JSON.parse(content.text); } catch { continue; }
    if (!plain(record) || record.version !== 1 || record.stage !== event.stage || (record.unit ?? null) !== event.unit ||
      record.request_id !== event.fields["Request Id"] || record.artifact_fingerprint !== event.fields["Artifact Fingerprint"] ||
      record.verdict !== event.fields.Verdict || record.reviewer !== event.fields.Reviewer ||
      String(record.iteration) !== event.fields.Iteration ||
      (event.fields["Attempt Generation"] != null && String(record.attempt) !== event.fields["Attempt Generation"]) ||
      (record.workflow ?? null) !== (event.fields.Workflow ?? null) || !Array.isArray(record.findings)) continue;
    const findings: DeliveryReviewRecord["findings"] = [];
    for (const finding of record.findings.slice(0, 200)) {
      if (!plain(finding) || typeof finding.finding !== "string" || typeof finding.required_action !== "string") continue;
      findings.push({ id: safeText(String(finding.id ?? "")), severity: safeText(String(finding.severity ?? "")),
        location: safeText(String(finding.location ?? "")), description: clean(finding.finding, 3000),
        action: clean(finding.required_action, 3000), status: safeText(String(finding.status ?? "Not recorded")) });
    }
    result.reviews.push({ eventId: event.id, path: file.path, line: 1,
      body: typeof record.body === "string" ? safeDocument(record.body).slice(0, 12000) : "", findings });
  }
  if (result.documents.length) {
    const text = await git(["--git-dir", cache, "log", "--first-parent", "-1", "--format=%H%x00%cI", head, "--",
      ...result.documents.map(doc => `:(literal)${doc.path}`)], { signal, maxBuffer: 4096 });
    const [sha, timestamp] = text.trim().split("\0"), at = iso(timestamp);
    if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(sha ?? "") && at) result.publication = { sha, at };
  }
  return result;
}
