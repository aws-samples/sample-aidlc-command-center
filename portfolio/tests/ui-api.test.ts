// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { api, ApiError, observeUnauthorized, post, setCsrf } from "../ui/src/api";

// The server rejects every state-changing request that lacks the CSRF token.
// The client used to attach it only when a request had a body, so bodiless
// DELETEs, removing a provider application among them, always got 403.
const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; setCsrf(undefined); });

function capture() {
  const seen: { method: string; headers: Record<string, string> }[] = [];
  globalThis.fetch = (async (_url: string, init: RequestInit = {}) => {
    seen.push({ method: init.method ?? "GET", headers: { ...(init.headers as Record<string, string>) } });
    return new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return seen;
}

test("a bodiless DELETE carries the CSRF token", async () => {
  const seen = capture();
  setCsrf("token-123");
  await api("/api/provider-apps/abc", { method: "DELETE" });
  expect(seen[0]!.headers["X-CSRF-Token"]).toBe("token-123");
  expect(seen[0]!.headers["Content-Type"]).toBeUndefined();
});

test("every mutating method carries the token, with or without a body", async () => {
  const seen = capture();
  setCsrf("token-123");
  await post("/api/x", { a: 1 });
  await api("/api/x", { method: "PATCH", body: "{}" });
  await api("/api/x", { method: "put" });
  for (const request of seen) expect(request.headers["X-CSRF-Token"]).toBe("token-123");
  expect(seen[0]!.headers["Content-Type"]).toBe("application/json");
});

test("reads never send the token", async () => {
  const seen = capture();
  setCsrf("token-123");
  await api("/api/session");
  await api("/api/x", { method: "HEAD" });
  for (const request of seen) expect(request.headers["X-CSRF-Token"]).toBeUndefined();
});

// A 401 means the session is gone, whichever view asked. The views that load
// their own data only showed it inline, so the reader was never signed out.
function respond(status: number) {
  const seen: string[] = [];
  globalThis.fetch = (async (url: string) => {
    seen.push(url);
    return new Response(JSON.stringify({ message: "nope" }), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return seen;
}

test("a 401 calls the unauthorized observer before the request rejects", async () => {
  respond(401);
  let calls = 0;
  const stop = observeUnauthorized(() => { calls += 1; });
  try {
    const failure = await api("/api/leadership/spaces/s1").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(401);
    expect(calls).toBe(1);
  } finally { stop(); }
});

test("a non-401 failure does not call the unauthorized observer", async () => {
  let calls = 0;
  const stop = observeUnauthorized(() => { calls += 1; });
  try {
    for (const status of [403, 404, 500]) {
      respond(status);
      await expect(api("/api/leadership/workspaces/w1")).rejects.toBeInstanceOf(ApiError);
    }
    expect(calls).toBe(0);
  } finally { stop(); }
});

test("the sign-in form's 401 stays the form's error, not a sign-out", async () => {
  respond(401);
  let calls = 0;
  const stop = observeUnauthorized(() => { calls += 1; });
  try {
    await expect(post("/api/session", { token: "wrong" })).rejects.toThrow("nope");
    expect(calls).toBe(0);
    // Any other request to the same path is still a lost session.
    await expect(api("/api/session")).rejects.toBeInstanceOf(ApiError);
    expect(calls).toBe(1);
  } finally { stop(); }
});

test("unregistering stops the observer", async () => {
  respond(401);
  let calls = 0;
  observeUnauthorized(() => { calls += 1; })();
  await expect(api("/api/x")).rejects.toBeInstanceOf(ApiError);
  expect(calls).toBe(0);
});
