// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { Config } from "./config";
import type { PickResult } from "./folders";
import { discover } from "./discovery";
import { handle, type ServerCtx } from "./http";
import { LiveHub } from "./live";
/** A caller-supplied access token must be at least as strong as the generated one: 32+ base64url characters. */
export const STRONG_TOKEN = /^[A-Za-z0-9_-]{32,}$/;
export async function startServer(o: { port?: number; token?: string; config: Config; configPath?: string; uiDir?: string; now?: () => Date; pick?: () => Promise<PickResult>; transcriptsRoot?: string; traceDir?: string | null }) {
  if (o.token !== undefined && !STRONG_TOKEN.test(o.token)) throw new Error("The Engineering access token must be at least 32 base64url characters.");
  const token = o.token ?? randomBytes(24).toString("base64url");
  const ctx: ServerCtx = { token, config: o.config, configPath: o.configPath, uiDir: o.uiDir ?? join(import.meta.dir, "../ui/dist"), now: o.now ?? (() => new Date()), found: await discover(o.config), port: 0, hub: null as unknown as LiveHub, pick: o.pick,
    transcriptsRoot: o.transcriptsRoot, traceDir: o.traceDir === undefined ? process.env.AIDLC_HOOK_TRACE_DIR ?? null : o.traceDir };
  const server = Bun.serve({ hostname: "127.0.0.1", port: o.port ?? 0, idleTimeout: 0, fetch: (req) => handle(req, ctx) });
  ctx.port = server.port!;
  ctx.hub = new LiveHub(ctx); ctx.hub.start();
  return { url: `http://127.0.0.1:${ctx.port}/?t=${token}`, port: ctx.port, token, hub: ctx.hub, stop: () => { ctx.hub.stop(); server.stop(true); } };
}
