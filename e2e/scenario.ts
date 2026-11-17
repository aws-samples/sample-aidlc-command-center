// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { InterfaceChanged, tokenize, type Directive } from "./directive.ts";
import type { ScenarioProject, Tokens } from "./env.ts";
import { deriveUnits, type Ledger } from "./ledger.ts";

const DESCRIPTION = "Add a greeting endpoint and a page that shows it";
const REJECT_STAGE = "requirements-analysis";
const REJECT_REASON = "Add error handling requirements";
const LEARNING_STAGE = "delivery-planning";
const LEARNING_TEXT = "Keep the greeting text in one constant so the API and the page stay in step";
// Usage is recorded on gated approvals only; per-unit/bolt completions carry none.
const USAGE: Tokens = { input: 1000, output: 100, cacheRead: 2000, cacheWrite: 50 };
const UNITS = ["greeting-api", "greeting-ui"];

const doc = (title: string) =>
  `# ${title}\n\n## Summary\n\nScripted end-to-end content.\n\n## Details\n\nNo agent wrote this file.\n\n## Assumptions & Open Questions\n\nNone.\n`;
const QUESTIONS = "# Questions\n\n## Question 1\nProceed with the default?\n\nA. Yes\nB. No\nX. Other (please specify)\n\n[Answer]: A\n";
const titleOf = (path: string) => path.split("/").pop()!.replace(/\.md$/, "").replace(/-/g, " ").replace(/\b\w/g, c => c.toUpperCase());
const unitArgs = (d: Directive) => (d.unit ? ["--unit", String(d.unit)] : []);

export function runScenario(p: ScenarioProject, version: string): Ledger {
  const ledger: Ledger = {
    aidlcVersion: version, project: p.dir, intentDir: "", scope: "classic", plannedStages: 0, totalStages: 0, doneStages: 0, skippedStages: 0,
    completed: [], units: [], rejected: [], sensor: { stage: REJECT_STAGE, id: "required-sections", failedThenPassed: false },
    questionsAnswered: 0, reviewsReady: 0, learning: { stage: LEARNING_STAGE, text: LEARNING_TEXT },
    tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, commit: "",
  };
  const expectOk = (d: Directive, step: string, test: (d: Directive) => boolean) => {
    if (!test(d)) throw new InterfaceChanged(step, JSON.stringify(d).slice(0, 1500), p.calls.at(-1) ?? null);
    return d;
  };
  /** A mutating engine call: the step must exit 0, answer with JSON, and report no error. */
  const engineOk = (args: string[], step: string): Directive => {
    const call = p.engineRaw(args);
    const text = call.stdout.trim() || call.stderr.trim();
    if (call.code !== 0) throw new InterfaceChanged(step, `exited with ${call.code}: ${text.slice(0, 1000)}`, call);
    let answer: Directive;
    try { answer = JSON.parse(text); } catch { throw new InterfaceChanged(step, "the engine did not answer with JSON", call); }
    if (answer.kind === "error" || answer.error) throw new InterfaceChanged(step, text.slice(0, 1500), call);
    return answer;
  };
  const writeProduced = (d: Directive) => {
    for (const path of (d.produces ?? []) as string[]) {
      if (existsSync(join(p.dir, path)) && PRE[d.stage]) continue; // a stage handler already wrote this file
      if (path.endsWith(".json")) p.write(path, "{}\n");
      else if (path.includes("questions")) { p.write(path, QUESTIONS); ledger.questionsAnswered++; }
      else p.write(path, doc(titleOf(path)));
    }
  };
  const fulfilReview = (request: Directive) => {
    const file = request.reviewFile as string | undefined; const verdict = request.recordVerdict as string | undefined;
    if (!file || !verdict) throw new InterfaceChanged("log review", JSON.stringify(request).slice(0, 1500));
    const reviewer = verdict.match(/--reviewer (\S+)/)?.[1]; const iteration = verdict.match(/--iteration (\d+)/)?.[1];
    const challenge = request.reviewChallenge ?? request.requestChallenge;
    p.write(file, `**Reviewer:** ${reviewer}\n**Iteration:** ${iteration}\n${challenge ? `**Request Challenge:** ${challenge}\n` : ""}**Verdict:** READY\n\n### Findings\n\nNone.\n`);
    const recorded = p.engine(tokenize(verdict.replace("'<READY|NOT-READY>'", "READY").replace("<READY|NOT-READY>", "READY")));
    expectOk(recorded, "record review verdict", r => JSON.stringify(r).includes("REVIEW_COMPLETED"));
    ledger.reviewsReady++;
  };
  const review = (command: string) => fulfilReview(p.engine(tokenize(command)));
  /** awaiting-approval, satisfying review requests the gate names. */
  const awaitApproval = (d: Directive) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      const a = p.engine(["orchestrate", "report", "--stage", d.stage, "--result", "awaiting-approval", ...unitArgs(d)]);
      if (JSON.stringify(a).includes("Recorded awaiting")) return;
      const remedy = (a.remedies ?? []).find((r: any) => r.op === "request-review");
      const command = remedy?.action?.match(/`(aidlc engine log review[^`]*)`/)?.[1];
      if (!command) throw new InterfaceChanged(`awaiting-approval ${d.stage}`, JSON.stringify(a).slice(0, 1500));
      review(command);
    }
    throw new InterfaceChanged(`awaiting-approval ${d.stage}`, "still refused after four review rounds");
  };
  const approve = (d: Directive, extra: string[] = []) => {
    p.usage(USAGE);
    for (const k of Object.keys(USAGE) as (keyof Tokens)[]) ledger.tokens[k] += USAGE[k];
    const args = ["orchestrate", "report", "--stage", d.stage, "--result", "approved", ...unitArgs(d), ...extra];
    p.foldBefore(`aidlc engine ${args.join(" ")}`);
    const done = expectOk(p.engine(args), `approve ${d.stage}`, r => r.kind === "done");
    const overall = String(done.narration ?? "").match(/\((\d+)\/(\d+) overall\)/);
    if (overall) ledger.totalStages = Number(overall[2]);
  };
  const auditHas = (event: string, stage: string, sensor?: string) =>
    p.auditText().split("\n---").some(block => block.includes(`**Event**: ${event}`) && block.includes(stage) && (!sensor || block.includes(sensor)));

  const PRE: Record<string, (d: Directive) => void> = {
    "units-generation": d => {
      const base = dirname(((d.produces ?? []) as string[]).find(x => x.endsWith("unit-of-work-dependency.md")) ?? d.produces[0]);
      p.write(`${base}/unit-of-work.md`, `# Units of Work\n\n## Unit: greeting-api\n\nHTTP endpoint returning the greeting.\n\n## Unit: greeting-ui\n\nPage that shows the greeting.\n\n## Assumptions & Open Questions\n\nNone.\n`);
      p.write(`${base}/unit-of-work-dependency.md`, "# Unit Dependencies\n\n## Graph\n\n```yaml\nunits:\n  - name: greeting-api\n    kind: service\n    depends_on: []\n  - name: greeting-ui\n    kind: ui\n    depends_on: [greeting-api]\n```\n\n## Notes\n\nTwo units.\n\n## Assumptions & Open Questions\n\nNone.\n");
      p.hook("rebuild-stage-graph", { hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "write units" } });
    },
    "code-generation": d => {
      if (!d.unit) return;
      const base = dirname(d.produces[0]); const src = `src/${d.unit}/index.ts`;
      p.write(src, "export const greeting = (): string => \"Hello, world\";\n");
      p.write(`${base}/source-manifest.json`, JSON.stringify({ stage: "code-generation", unit: d.unit, version: 1, writes: [{ path: src }] }, null, 2) + "\n");
    },
  };
  const BEFORE_APPROVE: Record<string, (d: Directive) => string[]> = {
    "practices-discovery": d => {
      const base = dirname(d.produces[0]);
      p.write(`${base}/team-practices.md`, doc("Team Practices")); p.write(`${base}/discovered-rules.md`, doc("Discovered Rules"));
      expectOk(p.engine(["state", "practices-promote", "--team-practices", `${base}/team-practices.md`, "--discovered-rules", `${base}/discovered-rules.md`, "--affirming-user", "e2e"]),
        "practices-promote", r => r.kind !== "error" && !r.error);
      p.humanTurn("Approve");
      return ["--user-input", "Approve"];
    },
    [LEARNING_STAGE]: d => {
      const memory = d.memory_path as string; const now = p.engineRaw(["now"]).stdout.trim();
      const current = readFileSync(join(p.dir, memory), "utf8");
      const entry = `- ${now} — ${LEARNING_TEXT}`;
      const heading = /(## Tradeoffs\n(?:<!--.*-->\n)?)/;
      if (!heading.test(current)) throw new InterfaceChanged("stage memory", "the delivery-planning memory file has no Tradeoffs heading");
      p.write(memory, current.replace(heading, `$1${entry}\n`));
      const surfaced = p.engine(["learnings", "surface", "--slug", d.stage]);
      const candidate = surfaced.candidates?.[0]?.id ?? surfaced.candidates?.[0]?.candidate_id;
      if (!candidate) throw new InterfaceChanged("learnings surface", JSON.stringify(surfaced).slice(0, 1500));
      const selections = join(p.dir, ".e2e-selections.json");
      writeFileSync(selections, JSON.stringify({ stage_slug: d.stage, space: "default", intent: ledger.intentDir,
        selections: [{ candidate_id: candidate, type: "learning", scope: "project", heading: "Corrections", text: LEARNING_TEXT }] }));
      expectOk(p.engine(["learnings", "persist", "--slug", d.stage, "--selections-json", selections]), "learnings persist",
        () => readFileSync(join(p.dir, "aidlc/spaces/default/memory/project.md"), "utf8").includes(LEARNING_TEXT));
      return [];
    },
  };

  const rejectAndRevise = (d: Directive) => {
    const requirements = ((d.produces ?? []) as string[]).find(x => x.endsWith("requirements.md"))!;
    p.write(requirements, "# Requirements\n\n## Functional requirements\n\n- FR-1: GET /hello returns Hello, world.\n");
    awaitApproval(d);
    if (!auditHas("SENSOR_FAILED", d.stage, ledger.sensor.id)) throw new InterfaceChanged("designed sensor failure", "required-sections did not fail on a one-heading document");
    p.humanTurn(`Request Changes: ${REJECT_REASON}`);
    expectOk(p.engine(["orchestrate", "report", "--stage", d.stage, "--result", "rejected", "--reason", REJECT_REASON]), "reject", r => JSON.stringify(r).includes("Recorded rejected"));
    ledger.rejected.push({ stage: d.stage, reason: REJECT_REASON });
    p.write(requirements, doc("Requirements") + "\n- FR-2: errors return a JSON body with a message.\n");
    const revise = () => p.engine(["orchestrate", "report", "--stage", d.stage, "--result", "revised"]);
    let revised = revise();
    if (!JSON.stringify(revised).includes("Recorded revised")) {
      // A revision needs its own review round before the gate reopens.
      fulfilReview(p.engine(["log", "review", "--stage", d.stage, "--reviewer", "aidlc-product-lead-agent", "--iteration", "1"]));
      revised = revise();
    }
    expectOk(revised, "revise", r => JSON.stringify(r).includes("Recorded revised"));
    ledger.sensor.failedThenPassed = auditHas("SENSOR_PASSED", d.stage, ledger.sensor.id);
  };

  const verification = (d: Directive) => {
    const record = `aidlc/spaces/default/intents/${ledger.intentDir}`;
    p.write(`${record}/verification-command.txt`, "true\n");
    engineOk(["log", "decision", "--stage", d.stage, "--checkpoint", "verification-command", "--command-file", "verification-command.txt",
      "--decision", "Use this command to verify each completed Unit?", "--options", "Approve,Request Changes"], "log verification decision");
    p.humanTurn("Approve");
    engineOk(["log", "answer", "--stage", d.stage, "--checkpoint", "verification-command", "--command-file", "verification-command.txt", "--details", "Approve"], "log verification answer");
    engineOk(["state", "set-construction-verification-command", "--command-file", "verification-command.txt"], "set verification command");
  };
  const checkpoint = (d: Directive) => {
    const c = d.construction_checkpoint; const base = ["bolt", "checkpoint", "--unit", c.unit, "--kind", c.kind];
    if (!c.verified) engineOk([...base.slice(0, 2), "--action", "verify", ...base.slice(2)], `bolt checkpoint verify ${c.unit}`);
    const approve = [...base.slice(0, 2), "--action", "approve", ...base.slice(2)];
    if (c.human_required) { engineOk([...base.slice(0, 2), "--action", "ask", ...base.slice(2)], `bolt checkpoint ask ${c.unit}`); p.humanTurn("Approve"); approve.push("--user-input", "Approve"); }
    engineOk(approve, `bolt checkpoint approve ${c.unit}`);
  };

  // Start: Claude Code opens, the person asks for a classic workflow.
  p.hook("session-start", { hook_event_name: "SessionStart", source: "startup" });
  p.humanTurn(`/aidlc --scope classic ${DESCRIPTION}`);
  const offer = p.engine(["orchestrate", "next", "--scope", "classic", DESCRIPTION]);
  const create = String(offer.message ?? "").match(/`(aidlc engine intent create[^`]*)`/)?.[1];
  if (!create) throw new InterfaceChanged("start intent", JSON.stringify(offer).slice(0, 1500));
  const created = p.engineRaw(tokenize(create.replace("<2-3 word kebab essence>", "greeting e2e")));
  ledger.intentDir = created.stdout.match(/Intent created: (\S+)/)?.[1] ?? "";
  ledger.plannedStages = Number(created.stdout.match(/classic scope, (\d+) stages/)?.[1] ?? 0);
  if (!ledger.intentDir || !ledger.plannedStages) throw new InterfaceChanged("intent create", "unexpected output", created);
  if (created.code !== 0) throw new InterfaceChanged("intent create", `exited with ${created.code}`, created);
  const switched = p.engineRaw(["intent", "switch", ledger.intentDir]);
  if (switched.code !== 0) throw new InterfaceChanged("intent switch", `exited with ${switched.code}: ${(switched.stdout + switched.stderr).slice(0, 1000)}`, switched);

  let last = ""; let repeats = 0;
  for (let step = 0; step < 200; step++) {
    const d = p.engine(["orchestrate", "next"]);
    const signature = JSON.stringify(d);
    repeats = signature === last ? repeats + 1 : 0; last = signature;
    if (repeats >= 2) throw new InterfaceChanged("orchestrate next", `the same step came back three times: ${signature.slice(0, 1500)}`);
    const cc = d.construction_checkpoint;
    if (d.kind === "run-stage" && d.gate === "unresolved") { engineOk(["orchestrate", "report", "--skeleton-stance", "off"], "skeleton stance"); continue; }
    if (d.kind === "run-stage" && String(d.gate_note ?? "").includes("verification-command") && !cc?.command_authorized) { verification(d); continue; }
    if (d.kind === "run-stage" && cc?.command_authorized && !cc.approved && cc.ready) { checkpoint(d); continue; }
    if (d.kind === "run-stage" && d.construction_policy_note) { engineOk(["bolt", "set-autonomy", "--mode", "autonomous"], "set autonomy"); continue; }
    if (d.kind === "run-stage" && d.gate === false) { PRE[d.stage]?.(d); writeProduced(d); continue; }
    if (d.kind === "run-stage") {
      PRE[d.stage]?.(d); writeProduced(d);
      if (d.stage === REJECT_STAGE && !ledger.rejected.length) rejectAndRevise(d); else awaitApproval(d);
      approve(d, BEFORE_APPROVE[d.stage]?.(d) ?? []);
      continue;
    }
    if (d.kind === "ask" && d.ask_type === "plan-approval") {
      const units = ((d.plan_approval?.targets ?? []) as any[]).map(t => t.unit).filter(Boolean);
      p.humanTurn("Approve Plan");
      engineOk(["log", "answer", "--stage", d.stage ?? "code-generation", "--checkpoint", "plan-approval", "--details", "Approve Plan",
        ...(units.length > 1 ? ["--units", units.join(",")] : units.length ? ["--unit", units[0]] : [])], "plan approval answer");
      continue;
    }
    if (d.kind === "print") {
      const message = String(d.message ?? "");
      const reviewCommand = message.match(/`(aidlc engine log review[^`]*)`/)?.[1];
      if (reviewCommand) { review(reviewCommand); continue; }
      const commands = [...message.matchAll(/`(aidlc engine [^`]*)`/g)].map(m => m[1]!).filter(c => !c.includes("<") && !c.includes("orchestrate next"));
      if (!commands.length) throw new InterfaceChanged("print step", message.slice(0, 1500));
      for (const command of commands) engineOk(tokenize(command), `print step ${command.slice(0, 80)}`);
      continue;
    }
    if (d.kind === "done") { if (d.workflow_continues) continue; break; }
    throw new InterfaceChanged(`unhandled step "${d.kind}"`, signature.slice(0, 1500));
  }
  if (!p.auditText().includes("**Event**: WORKFLOW_COMPLETED")) throw new InterfaceChanged("finish", "the workflow did not reach WORKFLOW_COMPLETED within 200 steps");
  // Per-unit stages complete through bolt commands, not our approve(); the audit log is the full record.
  ledger.completed = p.auditText().split("\n---").filter(block => block.includes("**Event**: STAGE_COMPLETED") && block.includes("approved by gate"))
    .map(block => `${block.match(/\*\*Stage\*\*: (\S+)/)![1]!}${block.match(/\*\*Unit\*\*: (\S+)/)?.[1] ? `@${block.match(/\*\*Unit\*\*: (\S+)/)![1]}` : ""}`);
  // Per-unit stages never appear as gate-approved STAGE_COMPLETED rows; the engine records them as UNIT_COMPLETED blocks that name the Unit.
  const unitCompletions = p.auditText().split("\n---").filter(block => block.includes("**Event**: UNIT_COMPLETED"))
    .map(block => `${block.match(/\*\*Stage\*\*: (\S+)/)?.[1] ?? "unit"}@${block.match(/\*\*Unit\*\*: (\S+)/)?.[1] ?? ""}`);
  ledger.units = deriveUnits(unitCompletions, UNITS);
  // Done and skipped come from the engine's state file (its "n/m overall" narration stops updating once unit stages finish through bolt commands); they must add up to the engine's total.
  const state = readFileSync(join(p.dir, "aidlc/spaces/default/intents", ledger.intentDir, "aidlc-state.md"), "utf8");
  ledger.doneStages = (state.match(/^- \[x\] \S+ — /gm) ?? []).length;
  ledger.skippedStages = (state.match(/^- \[ \] \S+ — SKIP$/gm) ?? []).length;
  if (!ledger.totalStages || !ledger.doneStages) throw new InterfaceChanged("finish", `no progress recorded (done ${ledger.doneStages}, total ${ledger.totalStages})`);
  if (ledger.doneStages + ledger.skippedStages !== ledger.totalStages) throw new InterfaceChanged("finish", `state file shows ${ledger.doneStages} done + ${ledger.skippedStages} skipped, but the engine's total is ${ledger.totalStages}`);
  p.hook("session-end", { hook_event_name: "SessionEnd", reason: "exit" });
  ledger.commit = p.commit("AI-DLC e2e scenario");
  return ledger;
}

if (import.meta.main) {
  const { installedRuntime, ScenarioProject } = await import("./env.ts");
  const runtime = installedRuntime();
  const project = ScenarioProject.create(runtime.shell);
  try { console.log(JSON.stringify(runScenario(project, runtime.version), null, 2)); }
  catch (error) { console.error(error); console.error(`Project kept at ${project.dir}`); process.exit(1); }
}
