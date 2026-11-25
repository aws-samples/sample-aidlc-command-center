// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { startServer as startEngineering } from "../../engineering/server/index.ts";
import { loadConfig, saveConfig } from "../../engineering/server/config.ts";
import { startServer as startPortfolio } from "../../portfolio/src/server.ts";
import { checked, digest, writeJson, type RunCommand, type ViewMode } from "./runtime.ts";

export type Views = {
  engineeringUrl?: string; portfolioUrl?: string; engineeringPort?: number; portfolioPort?: number;
  stop(): void;
};

function portError(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "EADDRINUSE";
}

export async function startViews(options: {
  data: string; view?: ViewMode; config?: string; uiDir: string; portfolioUiDir?: string; roots?: string[]; pins?: string[];
  port?: number; engineeringPort?: number; engineeringToken?: string; background?: boolean; log(text: string): void;
}): Promise<Views> {
  const view = options.view ?? "both";
  let engineering: Awaited<ReturnType<typeof startEngineering>> | undefined;
  let portfolio: ReturnType<typeof startPortfolio> | undefined;
  if (view !== "portfolio") {
    if (!options.config) throw new Error("An Engineering settings path is required.");
    const loaded = await loadConfig(options.config);
    const config = { ...loaded, roots: [...loaded.roots], pins: [...loaded.pins] };
    let changed = false;
    for (const key of ["roots", "pins"] as const) {
      for (const path of options[key] ?? []) {
        if (!config[key].includes(path)) { config[key].push(path); changed = true; }
      }
    }
    if (changed) await saveConfig(config, options.config);
    const engineeringOptions = { config, configPath: options.config, uiDir: options.uiDir, token: options.engineeringToken };
    const port = options.engineeringPort ?? (view === "engineering" ? options.port : undefined);
    try {
      engineering = await startEngineering({ ...engineeringOptions, port: port ?? 4381 });
    } catch (error) {
      if (!portError(error) || port !== undefined) throw error;
      options.log("Engineering port 4381 is in use; choosing an available local port.");
      engineering = await startEngineering({ ...engineeringOptions, port: 0 });
    }
  }
  if (view !== "engineering") {
    try {
      const portfolioOptions = { data: options.data, engineeringUrl: engineering?.url, background: options.background, uiDir: options.portfolioUiDir };
      try {
        portfolio = startPortfolio({ ...portfolioOptions, port: options.port ?? 4380 });
      } catch (error) {
        if (!portError(error) || options.port !== undefined) throw error;
        options.log("Portfolio port 4380 is in use; choosing an available local port.");
        portfolio = startPortfolio({ ...portfolioOptions, port: 0 });
      }
    } catch (error) {
      engineering?.stop();
      throw error;
    }
  }
  let stopped = false;
  return {
    engineeringUrl: engineering?.url, engineeringPort: engineering?.port,
    portfolioUrl: portfolio ? `http://127.0.0.1:${portfolio.server.port}/` : undefined, portfolioPort: portfolio?.server.port,
    stop() { if (!stopped) { stopped = true; engineering?.stop(); portfolio?.stop(); } },
  };
}

/** Cache standalone and linked builds without changing engineering/ui/dist or the original UI source. */
export async function buildEngineering(root: string, uiDir: string, portfolioUrl: string | undefined, run: RunCommand, log: (text: string) => void) {
  const engineering = join(root, "engineering");
  const ui = join(engineering, "ui");
  const files = Array.from(new Bun.Glob("**/*").scanSync({ cwd: ui, onlyFiles: true, dot: true }))
    .filter(path => !path.startsWith("dist/") && !path.startsWith("node_modules/")).sort();
  const fingerprint = digest(JSON.stringify([Bun.version, portfolioUrl ?? "", readFileSync(join(root, "bun.lock"), "utf8"),
    readFileSync(join(engineering, "package.json"), "utf8"), readFileSync(join(engineering, "tsconfig.json"), "utf8"),
    ...files.map(path => [path, readFileSync(join(ui, path)).toString("base64")])]));
  const stamp = join(uiDir, ".build.json");
  try {
    if (JSON.parse(readFileSync(stamp, "utf8")).fingerprint === fingerprint && existsSync(join(uiDir, "index.html"))) {
      log("Using the saved Engineering build.");
      return;
    }
  } catch {}
  log(portfolioUrl ? "Preparing the Engineering / Portfolio view switch…" : "Preparing the Engineering interface…");
  await checked(run, [process.execPath, "run", "build:ui", "--outDir", uiDir], {
    cwd: engineering, env: { VITE_PORTFOLIO_URL: portfolioUrl ?? "" },
  });
  writeJson(stamp, { fingerprint });
}

/**
 * Build the Portfolio React UI into a launcher cache, keyed on its sources.
 * Unlike Engineering, nothing about the companion URL is baked in: Portfolio
 * learns the Engineering address at runtime from the server's session.
 */
export async function buildPortfolio(root: string, uiDir: string, run: RunCommand, log: (text: string) => void) {
  const portfolio = join(root, "portfolio");
  // Portfolio also imports the shared export control from Engineering.
  const sources = [join(portfolio, "ui"), join(root, "engineering/ui/src/components")];
  const files = sources.flatMap(dir => Array.from(new Bun.Glob("**/*").scanSync({ cwd: dir, onlyFiles: true, dot: true }))
    .filter(path => !path.startsWith("dist/") && !path.startsWith("node_modules/")).map(path => join(dir, path))).sort();
  const fingerprint = digest(JSON.stringify([Bun.version, readFileSync(join(root, "bun.lock"), "utf8"),
    readFileSync(join(portfolio, "package.json"), "utf8"), readFileSync(join(portfolio, "tsconfig.json"), "utf8"),
    ...files.map(path => [path.slice(root.length), readFileSync(path).toString("base64")])]));
  const stamp = join(uiDir, ".build.json");
  try {
    if (JSON.parse(readFileSync(stamp, "utf8")).fingerprint === fingerprint && existsSync(join(uiDir, "index.html"))) {
      log("Using the saved Portfolio build.");
      return;
    }
  } catch {}
  log("Preparing the Portfolio interface…");
  await checked(run, [process.execPath, "run", "build:ui", "--outDir", uiDir], { cwd: portfolio, env: {} });
  writeJson(stamp, { fingerprint });
}
