// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { InterfaceChanged, Interrupted, tokenize, type Directive, type EngineCall } from "./directive.ts";

export type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number };

const GUARD_SKIPS = {
  AIDLC_SKIP_HUMAN_PRESENCE_GUARD: "1", AIDLC_SKIP_ARTIFACT_GUARD: "1",
  AIDLC_SKIP_SUMMARY_CONFIRMATION_GUARD: "1", AIDLC_SKIP_REVISION_BACKSTOP: "1",
};

/** Inherit only the machine basics; never the outer Claude Code session or the user's AI-DLC switches. */
export function scenarioEnv(base: NodeJS.ProcessEnv, project: string, session: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(base)) {
    if (value === undefined || key.startsWith("AIDLC_") || key.startsWith("CLAUDE") || key === "AWS_AIDLC_DEFAULT_SCOPE") continue;
    env[key] = value;
  }
  return { ...env, ...GUARD_SKIPS, CLAUDE_PROJECT_DIR: project, CLAUDE_SESSION_ID: session, CLAUDE_CODE_SESSION_ID: session };
}

const aidlcHome = () => join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local/share"), "aidlc");
const MACHINE_KEY = /bypass|guard|disable|skip|policy/i;

/** Every key, at any depth, whose name suggests it loosens AI-DLC's checks. */
export function flaggedSettingKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(flaggedSettingKeys);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, inner]) => [...(MACHINE_KEY.test(key) ? [key] : []), ...flaggedSettingKeys(inner)]);
}

/** Machine-level AI-DLC settings (`<install root>/aidlc.settings.json`) apply to every project, including the scenario's. */
export function machineSettings(): { path: string; present: boolean; settings: unknown; flagged: string[]; error?: string } {
  const path = join(aidlcHome(), "aidlc.settings.json");
  if (!existsSync(path)) return { path, present: false, settings: null, flagged: [] };
  try {
    const settings = JSON.parse(readFileSync(path, "utf8"));
    return { path, present: true, settings, flagged: flaggedSettingKeys(settings) };
  } catch (error) {
    return { path, present: true, settings: null, flagged: [], error: String((error as Error).message) };
  }
}

export function installedRuntime(): { version: string; shell: string } {
  const result = Bun.spawnSync(["aidlc", "version"], { stdout: "pipe", stderr: "pipe" });
  const text = result.stdout.toString();
  const version = text.match(/^aidlc (\S+)/)?.[1];
  if (result.exitCode !== 0 || !version) throw new Error(`aidlc version failed: ${text}${result.stderr.toString()}`);
  const home = aidlcHome();
  const active = readFileSync(join(home, "active-version"), "utf8").trim();
  const shell = join(home, "versions", active, "runtime/claude");
  if (active !== version) throw new Error(`aidlc reports ${version} but the active release folder is ${active}.`);
  if (!existsSync(join(shell, ".claude/settings.json"))) throw new Error(`No Claude project shell at ${shell}.`);
  return { version, shell };
}

export class ScenarioProject {
  readonly session = "e2e-session-1";
  readonly transcript: string;
  readonly calls: EngineCall[] = [];
  private usageLines = 0;
  private constructor(readonly dir: string, private env: Record<string, string>) {
    this.transcript = join(dir, ".e2e-transcript.jsonl");
    writeFileSync(this.transcript, "");
  }

  static create(shell: string): ScenarioProject {
    const dir = mkdtempSync(join(tmpdir(), "aidlc-e2e-project-"));
    try {
      cpSync(shell, dir, { recursive: true });
      const project = new ScenarioProject(dir, scenarioEnv(process.env, dir, "e2e-session-1"));
      project.git(["init", "-q", "-b", "main"]);
      return project;
    } catch (error) {
      rmSync(dir, { recursive: true, force: true }); // our own mkdtemp dir; the caller never got it
      throw error;
    }
  }

  engineRaw(args: string[], stdin?: string): EngineCall {
    const result = Bun.spawnSync(["aidlc", "engine", ...args], {
      cwd: this.dir, env: this.env, stdin: stdin === undefined ? "ignore" : Buffer.from(stdin), stdout: "pipe", stderr: "pipe",
    });
    // A child killed by a signal (Ctrl-C reaches it too) has no exit code; that is an interrupt, not a changed interface.
    if (result.exitCode === null || result.signalCode) throw new Interrupted(args.join(" "));
    const call = { args, code: result.exitCode, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
    this.calls.push(call);
    return call;
  }

  /** One engine step as JSON, following load-steering receipts the way the skill does. */
  engine(args: string[]): Directive {
    for (let hop = 0; hop < 20; hop++) {
      const call = this.engineRaw(args);
      const text = (call.stdout.trim() || call.stderr.trim());
      let directive: Directive;
      try { directive = JSON.parse(text); } catch { throw new InterfaceChanged(args.join(" "), "the engine did not answer with JSON", call); }
      if (directive.kind === "load-steering") { args = tokenize(String(directive.next)); continue; }
      delete directive.rules_content; delete directive.conductor_persona;
      return directive;
    }
    throw new InterfaceChanged(args.join(" "), "load-steering did not end after 20 parts");
  }

  hook(name: string, payload: Record<string, unknown>): EngineCall {
    const body = { session_id: this.session, cwd: this.dir, transcript_path: this.transcript, ...payload };
    const call = this.engineRaw(["hook", name], JSON.stringify(body));
    if (call.code !== 0) throw new InterfaceChanged(`hook ${name}`, `exited with ${call.code}`, call);
    return call;
  }

  /** Write a file the way an agent's Write tool does, including the PostToolUse hooks. */
  write(rel: string, content: string) {
    const path = isAbsolute(rel) ? rel : join(this.dir, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    const payload = { hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: path, content }, tool_response: { filePath: path, success: true } };
    for (const name of ["write-audit-log", "run-sensors", "fold-usage"]) this.hook(name, payload);
  }

  humanTurn(prompt: string) {
    this.hook("record-human-turn", { hook_event_name: "UserPromptSubmit", prompt });
  }

  /** Record one assistant message's usage in the transcript and fold it. */
  usage(t: Tokens) {
    this.usageLines++;
    appendFileSync(this.transcript, JSON.stringify({
      type: "assistant", uuid: `u${this.usageLines}`, sessionId: this.session, timestamp: new Date().toISOString(),
      message: { id: `msg_${this.usageLines}`, role: "assistant", model: "claude-sonnet-4-5",
        usage: { input_tokens: t.input, output_tokens: t.output, cache_read_input_tokens: t.cacheRead, cache_creation_input_tokens: t.cacheWrite } },
    }) + "\n");
    this.hook("fold-usage", { hook_event_name: "PostToolUse", tool_name: "Write", tool_input: { file_path: this.transcript } });
  }

  /** The boundary fold Claude Code performs just before a Bash call runs. */
  foldBefore(command: string) {
    this.hook("fold-usage", { hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } });
  }

  git(args: string[]) {
    const result = Bun.spawnSync(["git", "-c", "user.email=e2e@example.test", "-c", "user.name=AI-DLC e2e", ...args], { cwd: this.dir, stdout: "pipe", stderr: "pipe" });
    if (result.exitCode === null || result.signalCode) throw new Interrupted(`git ${args.join(" ")}`);
    if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
    return result.stdout.toString().trim();
  }

  commit(message: string): string {
    this.git(["add", "-A"]);
    this.git(["commit", "-q", "-m", message]);
    return this.git(["rev-parse", "HEAD"]);
  }

  /** Every audit shard of every intent, concatenated. */
  auditText(): string {
    const intents = join(this.dir, "aidlc/spaces/default/intents");
    let text = "";
    for (const intent of existsSync(intents) ? readdirSync(intents) : []) {
      const audit = join(intents, intent, "audit");
      if (!existsSync(audit)) continue;
      for (const shard of readdirSync(audit).filter(name => name.endsWith(".md")).sort()) text += readFileSync(join(audit, shard), "utf8") + "\n";
    }
    return text;
  }
}
