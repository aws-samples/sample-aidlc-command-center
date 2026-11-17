// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, dirname, join } from "node:path";

export type CommandResult = { code: number; stdout: string; stderr: string };
export type ViewMode = "engineering" | "portfolio" | "both";
export type RunCommand = (command: string[], options?: {
  cwd?: string; env?: Record<string, string | undefined>; live?: boolean; timeoutMs?: number;
}) => Promise<CommandResult>;
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** Keep build and demo-seeding children under the same Ctrl+C lifecycle as the servers. */
export function commandRunner(signal: AbortSignal): RunCommand {
  return async (command, options = {}) => {
    signal.throwIfAborted();
    const child = Bun.spawn(command, {
      cwd: options.cwd, env: { ...process.env, PATH: dirname(process.execPath) + delimiter + (process.env.PATH ?? ""), ...options.env },
      stdin: "ignore", stdout: "pipe", stderr: "pipe",
    });
    let timedOut = false;
    let force: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      child.kill("SIGTERM");
      force = setTimeout(() => { if (child.exitCode === null) child.kill("SIGKILL"); }, 2_000);
      force.unref();
    };
    signal.addEventListener("abort", stop, { once: true });
    const timeout = setTimeout(() => { timedOut = true; stop(); }, options.timeoutMs ?? 180_000);
    const read = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder();
      let text = "";
      for await (const chunk of stream) {
        const part = decoder.decode(chunk, { stream: true });
        text += part;
        if (options.live) process.stderr.write(part);
      }
      return text + decoder.decode();
    };
    try {
      const [code, stdout, stderr] = await Promise.all([child.exited, read(child.stdout), read(child.stderr)]);
      signal.throwIfAborted();
      if (timedOut) throw new Error(`${command[0]} timed out. Retry the command after checking its output.`);
      return { code, stdout, stderr };
    } finally {
      clearTimeout(timeout);
      if (force) clearTimeout(force);
      signal.removeEventListener("abort", stop);
    }
  };
}

export async function checked(run: RunCommand, command: string[], options: Parameters<RunCommand>[1] = {}) {
  const result = await run(command, options);
  if (result.code) {
    throw new Error(`${command.slice(0, 3).join(" ")} exited with code ${result.code}.\n${result.stderr || result.stdout}`);
  }
  return result;
}

export function writeJson(path: string, value: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
}

export function ensureDependencies(root: string) {
  const workspaces = [
    { directory: join(root, "portfolio"), packages: ["ajv", "ajv-formats"] },
    { directory: join(root, "engineering"), packages: ["vite", "react", "react-dom", "@vitejs/plugin-react"] },
  ];
  for (const workspace of workspaces) {
    const require = createRequire(join(workspace.directory, "package.json"));
    try {
      for (const name of workspace.packages) require.resolve(name);
    } catch {
      throw new Error("Command Center dependencies are missing. From the repository root, run:\n  bun install --frozen-lockfile --registry=https://registry.npmjs.org\nThis single install includes Engineering and Portfolio.");
    }
  }
}

/** One launcher per data directory, including while demos and cached UI are being prepared. */
export function acquireLock(data: string) {
  const directory = join(data, ".launcher");
  const path = join(directory, "running.json");
  mkdirSync(directory, { recursive: true });
  if (existsSync(path)) {
    let pid: number;
    try { pid = JSON.parse(readFileSync(path, "utf8")).pid; }
    catch { throw new Error(`Cannot read ${path}. Check that no launcher is running before removing this lock.`); }
    if (!Number.isInteger(pid) || pid < 1) throw new Error(`Invalid launcher lock: ${path}`);
    let live = true;
    try { process.kill(pid, 0); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") live = false; }
    if (live) throw new Error(`A dashboard launcher is already using ${data} (process ${pid}). Stop it with Ctrl+C first.`);
    rmSync(path);
  }
  try { writeFileSync(path, JSON.stringify({ pid: process.pid }), { flag: "wx", mode: 0o600 }); }
  catch { throw new Error(`Another launcher is starting in ${data}. Use its terminal or choose a different --data directory.`); }
  return () => { rmSync(path, { force: true }); };
}

export async function openBrowser(url: string, log: (text: string) => void) {
  const command = process.platform === "darwin" ? ["open", url] :
    process.platform === "win32" ? ["cmd", "/c", "start", "", url] : ["xdg-open", url];
  try {
    const child = Bun.spawn(command, { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    if (await child.exited) log("The browser could not be opened. Use the URL printed above.");
  } catch { log("Open the URL printed above in your browser."); }
}
