// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { expect, test } from "bun:test";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { Badge, Card, Empty, PageHeading, Stat } from "../ui/src/chrome/Primitives";

// This is the property the migration away from innerHTML exists to establish.
// The vanilla portfolio built HTML strings and assigned them to innerHTML, so
// safety depended on a human calling esc() at all 99 interpolation points. A
// static scan reported 62 HIGH XSS findings against that pattern because it
// cannot prove the calls are all there. React interpolates values as text
// nodes, which makes the guarantee structural instead of remembered.

const PAYLOADS = [
  `<script>alert(1)</script>`,
  `" onmouseover="alert(1)`,
  `'><img src=x onerror=alert(1)>`,
  `</div><script>fetch("//evil")</script>`,
  `<svg/onload=alert(1)>`,
];

test("hostile text passed to the shared primitives renders inert", async () => {
  // Substring checks are the wrong tool here. A payload like
  // '><img src=x onerror=alert(1)> renders as &lt;img src=x onerror=alert(1)&gt;,
  // which still contains the literal text "onerror=" because those characters
  // need no escaping. That text is inert inside a text node. The property
  // worth asserting is structural: no element and no event-handler attribute
  // came into existence, so parse the result and inspect the tree.
  const { Window } = await import("happy-dom");

  for (const payload of PAYLOADS) {
    const markup = renderToStaticMarkup(
      <>
        <PageHeading title={payload} description={payload} />
        <Card title={payload} description={payload}>{payload}</Card>
        <Empty title={payload} description={payload} />
        <Stat name={payload} value={payload} text={payload} />
        <Badge>{payload}</Badge>
      </>,
    );

    const window = new Window();
    const host = window.document.createElement("div");
    host.innerHTML = markup;

    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("svg")).toBeNull();
    expect(host.querySelector("iframe")).toBeNull();

    for (const element of host.querySelectorAll("*")) {
      for (const attribute of Array.from(element.attributes)) {
        expect(attribute.name.toLowerCase().startsWith("on")).toBe(false);
      }
    }

    // And the payload survived as readable text rather than being dropped.
    expect(host.textContent).toContain(payload);
  }
});

test("the payload still reaches the page as readable text", () => {
  // Escaping must not silently drop content: a workspace named with angle
  // brackets should still display its name.
  const markup = renderToStaticMarkup(<Badge>{`a < b & c > d`}</Badge>);
  expect(markup).toContain("a &lt; b &amp; c &gt; d");
});

function sourceFilesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFilesUnder(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

// One reintroduced innerHTML assignment or dangerouslySetInnerHTML prop puts
// the whole finding class back, and neither tsc nor any behavioural test would
// object. Comments mentioning them are fine; code is not.
test("no module under portfolio/ui assigns innerHTML or uses the dangerous prop", () => {
  const offenders: string[] = [];
  for (const path of sourceFilesUnder(join(import.meta.dir, "..", "ui", "src"))) {
    const code = readFileSync(path, "utf8")
      .split("\n")
      .filter(line => {
        const t = line.trim();
        return !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*");
      })
      .join("\n");
    if (/\.innerHTML\s*=/.test(code)) offenders.push(`${path}: assigns innerHTML`);
    if (/dangerouslySetInnerHTML/.test(code)) offenders.push(`${path}: dangerouslySetInnerHTML`);
  }
  expect(offenders).toEqual([]);
});
