// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git } from "../src/git-reader.ts";

type Counts = [number, number, number, number];
const examples: Record<string, Counts> = {
  "state-init": [18_000, 2400, 50_000, 5000],
  "intent-capture": [450_000, 60_000, 1_600_000, 110_000],
  "delivery-planning": [1_200_000, 140_000, 5_000_000, 250_000],
  "functional-design": [480_000, 66_000, 2_300_000, 120_000],
  "code-generation": [3_700_000, 510_000, 18_000_000, 870_000],
  "deployment-execution": [230_000, 35_000, 900_000, 76_000]
};
const compact = (n: number) => n >= 1e6 ? `${Number((n / 1e6).toFixed(1))}M` : n >= 1000 ? `${Number((n / 1000).toFixed(1))}k` : String(n);
function fields(counts: Counts) {
  const split = (share: number) => counts.map(n => compact(Math.round(n * share))).join("/");
  return ["Tokens In", "Tokens Out", "Cache Read", "Cache Write"].map((key, i) => `**${key}**: ${counts[i]}`).join("\n") +
    `\n**Tokens By Model**: claude-sonnet= ${split(.7)}; claude-opus= ${split(.3)}` +
    `\n**Tokens By Agent**: main= ${split(.6)}; developer= ${split(.4)}\n`;
}
export async function seedDemoUsage(repository: string, projectId: string) {
  const slugs = projectId === "demo-commerce" ? ["261001-checkout-modernization", "261002-payment-recovery", "260919-catalog-search"] :
    projectId === "demo-data" ? ["260928-customer-data-import"] : [];
  const marker = join(repository, ".usage-demo-version");
  if (!slugs.length || existsSync(marker)) return;
  const run = (args: string[]) => git(["-C", repository, "-c", "user.name=AIDLC demo",
    "-c", "user.email=demo@example.invalid", "-c", "commit.gpgsign=false", ...args]);
  if ((await run(["status", "--porcelain"])).trim()) throw new Error("Demo repository has working-tree changes. Usage examples were not written.");
  const files: string[] = [];
  for (const slug of slugs) {
    const file = `aidlc/spaces/default/intents/${slug}/audit/session.md`;
    const text = readFileSync(join(repository, file), "utf8");
    const totals = new Map<string, Counts>();
    const changed = text.split(/^---[ \t]*\r?$/m).map(block => {
      const type = /^\*\*Event\*\*: ([A-Z_]+)$/m.exec(block)?.[1];
      const stage = /^\*\*Stage\*\*: (.+)$/m.exec(block)?.[1];
      if (block.includes("**Tokens In**:")) throw new Error("Demo usage is already present; existing counts were not overwritten.");
      if (type === "STAGE_COMPLETED" && stage && examples[stage]) {
        totals.set(stage, examples[stage]);
        return block.trimEnd() + "\n" + fields(examples[stage]) + "\n";
      }
      if (type === "WORKFLOW_COMPLETED") {
        // Includes usage outside completed stages, as a native workflow rollup can.
        const values: Counts = [128_000, 15_000, 600_000, 45_000];
        for (const stageCounts of totals.values()) for (let i = 0; i < 4; i++) values[i] += stageCounts[i];
        return block.trimEnd() + "\n" + fields(values) + "\n";
      }
      return block;
    }).join("---");
    writeFileSync(join(repository, file), changed);
    files.push(file);
  }
  writeFileSync(marker, "1\n");
  await run(["add", "--", ...files, ".usage-demo-version"]);
  await run(["commit", "--quiet", "--no-verify", "-m", "Publish illustrative token usage in native audit rollups"]);
}
