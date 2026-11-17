// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterAll, beforeAll, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import type { SpaceDetail } from "../ui/src/views/SpacesView";

// App's five-second loop bumps a reload counter. The views that load their own
// data used to ignore it, so they never refreshed; now they take it as
// refreshKey. The vanilla loop re-rendered in place, so a refresh must keep the
// current page on screen until the new data arrives: no loading flash.

const GLOBALS = ["window", "document", "navigator", "HTMLElement", "Node", "Event", "MutationObserver", "IS_REACT_ACT_ENVIRONMENT"] as const;
const scope = globalThis as unknown as Record<string, unknown>;
const saved = new Map<string, unknown>();
const realFetch = globalThis.fetch;
let window: import("happy-dom").Window;

beforeAll(async () => {
  const { Window } = await import("happy-dom");
  window = new Window({ url: "http://localhost/#view=space&id=s1" });
  for (const name of GLOBALS) saved.set(name, scope[name]);
  const host = window as unknown as Record<string, unknown>;
  Object.assign(scope, {
    window, document: window.document, navigator: window.navigator, HTMLElement: host.HTMLElement,
    Node: host.Node, Event: host.Event, MutationObserver: host.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true,
  });
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  for (const [name, value] of saved) {
    if (value === undefined) delete scope[name];
    else scope[name] = value;
  }
  await window.happyDOM.close();
});

const space = (name: string): SpaceDetail => ({
  id: "s1", name, repositoryId: "r1", repositoryName: "repo", branch: "main", directory: ".",
  workspace: { id: "w1", name: "Workspace", directory: "." }, demo: false, lastSynced: null, lastAuditAt: null,
  syncFailed: false, pausedSync: false, issues: [], registry: { path: "aidlc", state: "available" }, memory: [],
  summary: { intents: 0, registeredIntents: 0, reportingIntents: 0, awaitingAudit: 0, completed: 0, needsAttention: 0, sessions: 0 },
  intents: [],
});

/** A fetch whose responses the test releases one at a time. */
function controlledFetch() {
  const pending: Array<{ url: string; resolve: (body: unknown, status?: number) => void }> = [];
  globalThis.fetch = ((url: string) => new Promise<Response>(done => {
    pending.push({
      url,
      resolve: (body, status = 200) => done(new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })),
    });
  })) as typeof fetch;
  return pending;
}

async function mount() {
  const { createRoot } = await import("react-dom/client");
  const { SpaceView } = await import("../ui/src/views/SpacesView");
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const root: Root = createRoot(container as unknown as Element);
  const params = new URLSearchParams("view=space&id=s1");
  let loads = 0;
  const render = (refreshKey: number) => act(() => {
    root.render(<SpaceView params={params} refreshKey={refreshKey} onLoaded={() => { loads += 1; }} />);
  });
  return { container, root, render, loads: () => loads };
}

const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

test("a refresh re-fetches the space and keeps the old page on screen until the new data lands", async () => {
  const pending = controlledFetch();
  const { container, root, render, loads } = await mount();

  await render(0);
  expect(pending).toHaveLength(1);
  expect(container.querySelector(".loading")).not.toBeNull();
  pending[0]!.resolve(space("First name"));
  await settle();
  expect(container.querySelector("h1")?.textContent).toBe("First name");
  expect(loads()).toBe(1);

  await render(1);
  expect(pending).toHaveLength(2);
  expect(pending[1]!.url).toBe("/api/leadership/spaces/s1");
  // The second request is still pending: the old content stays, no loading state.
  expect(container.querySelector(".loading")).toBeNull();
  expect(container.querySelector("h1")?.textContent).toBe("First name");

  pending[1]!.resolve(space("Second name"));
  await settle();
  expect(container.querySelector("h1")?.textContent).toBe("Second name");
  expect(loads()).toBe(2);

  // A failed refresh keeps the page rather than replacing it with the error.
  await render(2);
  pending[2]!.resolve({ message: "Service unavailable." }, 503);
  await settle();
  expect(container.querySelector("h1")?.textContent).toBe("Second name");
  expect(container.textContent).not.toContain("Service unavailable.");
  expect(loads()).toBe(2);

  await act(() => root.unmount());
});

test("a refresh on the same key does not re-fetch; a new id still shows the loading state", async () => {
  const pending = controlledFetch();
  const { createRoot } = await import("react-dom/client");
  const { SpaceView } = await import("../ui/src/views/SpacesView");
  const container = window.document.createElement("div");
  window.document.body.appendChild(container);
  const root: Root = createRoot(container as unknown as Element);

  await act(() => root.render(<SpaceView params={new URLSearchParams("id=s1")} refreshKey={4} />));
  pending[0]!.resolve(space("First name"));
  await settle();
  await act(() => root.render(<SpaceView params={new URLSearchParams("id=s1")} refreshKey={4} />));
  expect(pending).toHaveLength(1);

  await act(() => root.render(<SpaceView params={new URLSearchParams("id=s2")} refreshKey={4} />));
  expect(pending).toHaveLength(2);
  expect(container.querySelector(".loading")).not.toBeNull();
  expect(container.querySelector("h1")).toBeNull();

  await act(() => root.unmount());
});
