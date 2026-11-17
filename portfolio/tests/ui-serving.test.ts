// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../src/server.ts";
import { temp } from "./helpers.ts";

// The server serves the React build from a ui folder. These tests use a
// fixture folder so they do not depend on running vite first. The Engineering
// companion link itself is covered by linked-apps.test.ts.
const apps: ReturnType<typeof startServer>[] = [];
afterEach(() => { while (apps.length) apps.pop()!.stop(); });

function fixtureUi() {
  const dir = temp();
  mkdirSync(join(dir, "assets"));
  writeFileSync(join(dir, "index.html"), `<!doctype html><div id="root"></div><script type="module" src="/assets/index-abc.js"></script>`);
  writeFileSync(join(dir, "assets", "index-abc.js"), "console.log('ui')");
  writeFileSync(join(dir, "assets", "index-abc.css"), "body{}");
  return dir;
}

function start(uiDir = fixtureUi()) {
  const app = startServer({ data: temp(), port: 0, background: false, uiDir });
  apps.push(app);
  return app;
}

test("the page shell is served with the content security policy intact", async () => {
  const app = start();
  const response = await fetch(app.server.url);
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Type")).toContain("text/html");
  expect(await response.text()).toContain('id="root"');
  // The bundle is same-origin with no inline script, so script-src 'self'
  // must survive the move to a built UI unchanged.
  expect(response.headers.get("Content-Security-Policy")).toContain("script-src 'self'");
});

test("hashed assets are served with a long cache and their own type", async () => {
  const app = start();
  const js = await fetch(new URL("/assets/index-abc.js", app.server.url));
  expect(js.status).toBe(200);
  expect(js.headers.get("Content-Type")).toContain("javascript");
  expect(js.headers.get("Cache-Control")).toContain("immutable");
  const css = await fetch(new URL("/assets/index-abc.css", app.server.url));
  expect(css.headers.get("Content-Type")).toContain("css");
});

test("an asset path cannot climb out of the assets folder", async () => {
  const app = start();
  // Literal dot segments are resolved by URL parsing before a request is sent,
  // so "/assets/../x" never reaches the server as traversal. Encoded slashes
  // survive parsing and are decoded by the handler, so they are the case that
  // has to be refused.
  for (const path of ["/assets/..%2f..%2fpackage.json", "/assets/..%2f..%2f..%2f..%2fetc%2fpasswd", "/assets/%2e%2e%2findex.html", "/assets/missing.js"]) {
    expect((await fetch(new URL(path, app.server.url))).status).toBe(404);
  }
});

test("a raw request with dot segments cannot read outside the UI folder", async () => {
  // Bypass client-side URL normalisation entirely by writing the request line.
  const app = start();
  const status = await new Promise<number>((resolve, reject) => {
    let reply = "";
    Bun.connect({
      hostname: "127.0.0.1", port: app.server.port!,
      socket: {
        open(socket) { socket.write("GET /assets/../../../../package.json HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"); },
        data(_socket, chunk) { reply += chunk.toString(); },
        close() { resolve(Number(reply.split(" ")[1])); },
        error(_socket, error) { reject(error); },
      },
    }).catch(reject);
  });
  expect(status).not.toBe(200);
});

test("the retired per-file routes are gone", async () => {
  const app = start();
  for (const path of ["/repository-app.js", "/repository.css", "/provider-connections.js", "/app.js"]) {
    expect((await fetch(new URL(path, app.server.url))).status).toBe(404);
  }
});

test("an unbuilt UI answers with a clear instruction instead of a blank page", async () => {
  const app = start(temp());
  const response = await fetch(app.server.url);
  expect(response.status).toBe(503);
  expect(((await response.json()) as { message: string }).message).toContain("build:ui");
});
