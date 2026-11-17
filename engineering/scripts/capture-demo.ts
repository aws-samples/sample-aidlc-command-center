#!/usr/bin/env bun
// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Capture the docs/demo.md screenshots from a running, freshly seeded demo, without changing its data.
// Drives installed Google Chrome over the DevTools protocol (the same approach as tests/smoke.ts; no extra dependency).
// Usage: bun scripts/capture-demo.ts <url printed by the dashboard, with ?t=…> [out dir]   (`bun run capture <url>`)
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { HomePayload } from "../server/types";
import { ACTIVE_INTENT, DEMO_WORKSPACES } from "./seed-demo";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const W = 1440, H = 900;
const TIMEOUT_MS = 30_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Same readiness rule as the smoke test: lens roots carry `data-loaded`; Home and Settings wait for their content. */
const READY = `(() => {
  const h = location.hash;
  if (/^#\\/i\\/[^/]+\\/[^/]+\\/[^/]+\\/[^/]+/.test(h)) return document.querySelector("[data-loaded]")?.getAttribute("data-loaded") ?? null;
  if (/settings=1/.test(h)) return document.querySelector(".dlg.settings-dlg[data-loaded]") ? "" : null;
  if (h.startsWith("#/health")) return document.querySelector(".hl-page[data-loaded], .panel[data-loaded=error]")?.getAttribute("data-loaded") ?? null;
  if (h.startsWith("#/i/")) return document.querySelector(".tabs") ? "" : null;
  return document.querySelector(".ws, .card, .needs") ? "" : null;
})()`;
const WHOLE = `[...document.querySelectorAll("button.linkbtn")].find((b) => b.textContent === "show whole intent")?.click()`;
const CARDS = `localStorage.setItem("cc-home-view", "cards"); sessionStorage.removeItem("cc-home-prefs"); location.reload()`;
const AUTO = `localStorage.removeItem("cc-home-view"); sessionStorage.removeItem("cc-home-prefs"); location.reload()`;
/** Scrolls `sel` to just under the sticky top bar. */
const scrollTo = (sel: string, pad = 84) => `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - ${pad}); })()`;
/** Clicks the first `sel` whose text contains `text`. */
const click = (sel: string, text: string) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((el) => el.textContent.includes(${JSON.stringify(text)}))?.click()`;
const TABS = scrollTo(".tabs");

/** `live`: once the view is ready, run the live simulator for that many entries, then shoot. */
interface Shot { name: string; hash: string; dark?: boolean; height?: number; prep?: string[]; live?: number }

async function main(): Promise<void> {
  const arg = process.argv[2];
  if (!arg) { console.error("Usage: bun run capture <url printed by the dashboard> [out dir]"); process.exit(2); }
  const url = new URL(arg); const token = url.searchParams.get("t");
  if (!token) throw new Error("the URL needs its ?t=… access token (copy it from the dashboard's start-up line)");
  const base = `${url.origin}/?t=${encodeURIComponent(token)}`;
  const out = resolve(process.argv[3] ?? join(import.meta.dir, "../docs/images"));

  // The source must be the seeded demo: its three workspaces, more than 15 intents, and the active intent still active.
  const res = await fetch(`${url.origin}/api/home?t=${encodeURIComponent(token)}`);
  if (!res.ok) throw new Error(`GET /api/home → ${res.status}`);
  const home = (await res.json()) as HomePayload;
  const labels = home.workspaces.filter((w) => w.status === "ok").map((w) => w.label).sort();
  if (JSON.stringify(labels) !== JSON.stringify([...DEMO_WORKSPACES].sort())) throw new Error(`not the seeded demo: workspaces are ${labels.join(", ") || "none"}`);
  const intents = home.workspaces.flatMap((w) => w.intents);
  if (intents.length <= 15) throw new Error(`not the seeded demo: ${intents.length} intents`);
  const ws = home.workspaces.find((w) => w.label === ACTIVE_INTENT.ws)!;
  const active = ws.intents.find((i) => i.dir === ACTIVE_INTENT.dir);
  if (!active) throw new Error("not the seeded demo: the active intent is missing");
  if (active.liveness !== "active") throw new Error("the demo's active intent has gone idle; start `bun run demo:engineering --data <fresh-dir>` from the repository root (or keep `bun run demo:live <demo-dir>/engineering-demo` running), then capture again");
  const intent = `#/i/${encodeURIComponent(ws.path)}/default/${encodeURIComponent(ACTIVE_INTENT.dir)}`;

  const shots: Shot[] = [
    { name: "home.png", hash: "#/", prep: [CARDS] },
    { name: "home-compact.png", hash: "#/", prep: [AUTO] },
    { name: "intent.png", hash: intent },
    // The redone Application Design stage: its outcome, two reviews, the redo and the gate.
    { name: "intent-story.png", hash: intent, prep: [click(".stepper .step", "✓ Inception"), click(".st", "application-design")], height: 1000 },
    { name: "decisions.png", hash: `${intent}/decisions`, prep: [WHOLE, click("button.linkbtn", "Collapse to answers"), click("button.linkbtn", "expand"), TABS], height: 1250 },
    { name: "artifacts.png", hash: `${intent}/artifacts`, prep: [WHOLE] },
    { name: "reviews.png", hash: `${intent}/reviews`, prep: [WHOLE, TABS], height: 1000 },
    { name: "units.png", hash: `${intent}/units` },
    { name: "learnings.png", hash: `${intent}/learnings`, prep: [WHOLE, TABS], height: 1000 },
    { name: "timeline.png", hash: `${intent}/timeline`, prep: [WHOLE] },
    { name: "tokens.png", hash: `${intent}/tokens`, prep: [WHOLE] },
    { name: "settings.png", hash: "#/?settings=1" },
    { name: "settings-dark.png", hash: "#/?settings=1", dark: true },
    { name: "home-dark.png", hash: "#/", dark: true, prep: [CARDS] },
    // What needs fixing: every workspace, then the active intent's Issues tab (with the first issue opened).
    // The issue log: newest first beside the detail panel; then a sensor failure with the findings AIDLC recorded.
    { name: "health.png", hash: "#/health", height: 1250 },
    { name: "health-dark.png", hash: "#/health", dark: true, height: 1250 },
    { name: "issue-cause.png", hash: "#/health", prep: [click(".il-table tbody tr", "Type check failed")], height: 1640 },
    // The supporting file opened read-only, from "View file →".
    { name: "issue-file.png", hash: "#/health", prep: [click(".il-table tbody tr", "Type check failed"), click(".il-support button", "View file")], height: 1000 },
    { name: "issue-cause-dark.png", hash: "#/health", dark: true, prep: [click(".il-table tbody tr", "Type check failed")], height: 1640 },
    { name: "issues.png", hash: `${intent}/issues`, prep: [WHOLE, click(".il-table tbody tr", "Internal error"), TABS], height: 1250 },
    { name: "issues-dark.png", hash: `${intent}/issues`, dark: true, prep: [WHOLE, click(".il-table tbody tr", "Internal error"), TABS], height: 1250 },
    // Last, because it is the one shot that changes the demo: six live entries arrive while Home is open.
    { name: "live.png", hash: "#/", prep: [CARDS], live: 6 },
  ];
  // The demo folder the server reads: <dir>/workspaces/<workspace>.
  const demoDir = dirname(dirname(ws.path));

  await mkdir(out, { recursive: true });
  const profile = await mkdtemp(join(tmpdir(), "cc-capture-"));
  const p = Bun.spawn([CHROME, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", `--user-data-dir=${profile}`,
    "--remote-debugging-port=0", `--window-size=${W},${H}`, "about:blank"], { stderr: "pipe", stdout: "ignore" });
  const errors: string[] = []; const written: string[] = [];
  try {
    let log = ""; let wsUrl: string | null = null; const t0 = Date.now();
    const dec = new TextDecoder(); const rd = p.stderr.getReader();
    while (!wsUrl && Date.now() - t0 < TIMEOUT_MS) {
      const { value, done } = await rd.read(); if (done) break;
      log += dec.decode(value); wsUrl = /DevTools listening on (ws:\/\/\S+)/.exec(log)?.[1] ?? null;
    }
    void (async () => { try { for (;;) { const { done } = await rd.read(); if (done) break; } } catch { /* closed */ } })();
    if (!wsUrl) throw new Error(`Chrome did not start (looked for ${CHROME}; set CHROME to override)`);
    const browser = new WebSocket(wsUrl); await new Promise((r, j) => { browser.onopen = r; browser.onerror = j; });
    let id = 0; let session = ""; const pend = new Map<number, (v: any) => void>(); let current = "";
    browser.onmessage = (ev) => {
      const m = JSON.parse(String(ev.data));
      if (m.id && pend.has(m.id)) { pend.get(m.id)!(m.result ?? { error: m.error }); pend.delete(m.id); return; }
      if (m.method === "Runtime.exceptionThrown") errors.push(`${current}: uncaught ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`);
      if (m.method === "Runtime.consoleAPICalled" && ["error", "warning", "assert"].includes(m.params.type)) errors.push(`${current}: console.${m.params.type}: ${m.params.args.map((a: any) => a.value ?? a.description).join(" ")}`);
      if (m.method === "Network.requestWillBeSent" && !["GET", "HEAD"].includes(m.params.request.method)) errors.push(`${current}: unexpected ${m.params.request.method} ${new URL(m.params.request.url).pathname}`);
    };
    const send = (method: string, params: object = {}) => new Promise<any>((r) => { const i = ++id; pend.set(i, r); browser.send(JSON.stringify({ id: i, method, params, ...(session ? { sessionId: session } : {}) })); });
    const evalv = async (expression: string) => (await send("Runtime.evaluate", { expression, returnByValue: true })).result?.value ?? null;
    const ready = async () => {
      const t = Date.now();
      while (Date.now() - t < TIMEOUT_MS) {
        const s = await evalv(READY);
        if (s === "error") throw new Error(`${current}: the lens payload failed to load`);
        if (s !== null) return;
        await sleep(150);
      }
      throw new Error(`${current}: the view never finished loading`);
    };
    for (const s of shots) {
      current = s.name;
      // A fresh tab per shot: closing the last one also closes its live-event stream, so streams never pile up
      // against the browser's per-host connection limit. Storage is shared through the profile.
      session = "";
      const { targetId } = await send("Target.createTarget", { url: "about:blank" });
      session = (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
      await send("Runtime.enable"); await send("Page.enable"); await send("Network.enable");
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: s.dark ? "dark" : "light" }] });
      // A neutral time zone, so the images never carry the capturing machine's own.
      await send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
      await send("Emulation.setDeviceMetricsOverride", { width: W, height: s.height ?? H, deviceScaleFactor: 1, mobile: false });
      await send("Page.navigate", { url: `${base}${s.hash}` });
      await sleep(300); await ready();
      for (const step of s.prep ?? []) { await evalv(step); await sleep(500); await ready(); }
      if (s.live) {
        console.log(`    appending ${s.live} live entries to ${ACTIVE_INTENT.dir} (bun run demo:live)`);
        const sim = Bun.spawn(["bun", join(import.meta.dir, "demo-live.ts"), demoDir], { env: { ...process.env, DEMO_LIVE_MS: "1000", DEMO_LIVE_STEPS: String(s.live) }, stdout: "ignore", stderr: "inherit" });
        if ((await sim.exited) !== 0) throw new Error(`${s.name}: the live simulator failed`);
        await sleep(1_800); // the server debounces changes for up to a second before it pushes them
      }
      await evalv("document.fonts.ready.then(() => true)");
      await sleep(700); // let live-clock text and late layout settle
      const shot = await send("Page.captureScreenshot", { format: "png" });
      if (!shot.data) throw new Error(`${s.name}: no screenshot`);
      const path = join(out, s.name); await Bun.write(path, Buffer.from(shot.data, "base64")); written.push(path);
      console.log(`ok  ${s.name}`);
      session = ""; await send("Target.closeTarget", { targetId });
    }
    browser.close();
  } finally {
    p.kill(9); await p.exited;
    await rm(profile, { recursive: true, force: true });
  }
  if (errors.length) throw new Error(`the page reported problems:\n${errors.join("\n")}`);
  console.log(`Wrote ${written.length} screenshots to ${out}. Inspect them before committing.`);
}

if (import.meta.main) {
  main().catch((e) => { console.error(`capture: ${(e as Error).message}`); process.exit(1); });
}
