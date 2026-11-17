// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { git } from "../src/git-reader.ts";
import { hash } from "../src/util.ts";

type DemoEvent = { type: string; fields: Record<string, string> };
type Insertion = { before: string; unit?: string; events: DemoEvent[] };
const event = (type: string, fields: Record<string, string>): DemoEvent => ({ type, fields });
const unitPlan = (units: Array<[string, string, string[]]>) =>
  "# Unit dependency plan\n\nIllustrative demo plan.\n\n```yaml\nunits:\n" + units.map(([name, kind, dependencies]) =>
    `  - name: ${name}\n    kind: ${kind}\n    depends_on: [${dependencies.join(", ")}]\n`).join("") + "```\n";
const stagePlan = `# AI-DLC state

Illustrative demo scope. Dashboard progress is read from the committed audit.

## Stage Progress
### Initialization
- [x] state-init — EXECUTE
### Ideation
- [x] intent-capture — EXECUTE
- [S] market-research — SKIP: existing product
### Inception
- [x] delivery-planning — EXECUTE
### Construction
- [ ] functional-design — EXECUTE
- [S] nfr-requirements — SKIP: existing requirements
- [S] nfr-design — SKIP: existing design
- [ ] infrastructure-design — EXECUTE
- [ ] code-generation — EXECUTE
- [ ] build-and-test — EXECUTE
- [ ] ci-pipeline — EXECUTE
### Operation
- [ ] deployment-execution — EXECUTE
`;

function reviewPass(stage: string, unit: string | null, iteration: number, verdict: string, finding: {
  id: string; finding: string; required_action: string; status: string;
}) {
  const requestId = `demo-${stage}-${unit ?? "intent"}-${iteration}`;
  const fingerprint = "sha256:" + hash(requestId);
  const path = `.aidlc-engine/reviews/${stage}/${unit ?? "intent"}/${iteration}.json`;
  const body = JSON.stringify({ version: 1, example: true, stage, unit, workflow: null, attempt: 1, iteration,
    reviewer: "Design reviewer", verdict, request_id: requestId, artifact_fingerprint: fingerprint,
    findings: [{ ...finding, severity: "major", location: "Application design / handoff" }],
    body: verdict === "READY" ? "The requested change is documented. Ready to proceed." : finding.finding
  }, null, 2) + "\n";
  const fields = { Stage: stage, ...(unit ? { Unit: unit } : {}), Reviewer: "Design reviewer",
    Iteration: String(iteration), "Request Id": requestId, "Artifact Fingerprint": fingerprint, "Attempt Generation": "1" };
  return { path, body, events: [event("REVIEW_REQUESTED", fields), event("REVIEW_COMPLETED",
    { ...fields, Verdict: verdict, "Review Record": path, "Review Record Digest": "sha256:" + hash(body) })] };
}

export async function seedDemoDelivery(repository: string, projectId: string) {
  if (!["demo-commerce", "demo-data", "demo-experience"].includes(projectId)) return;
  const marker = ".delivery-demo-version";
  if (existsSync(join(repository, marker))) return;
  const run = (args: string[]) => git(["-C", repository, "-c", "user.name=AIDLC demo",
    "-c", "user.email=demo@example.invalid", "-c", "commit.gpgsign=false", ...args]);
  if ((await run(["status", "--porcelain"])).trim()) throw new Error("Demo repository has working-tree changes. Delivery examples were not written.");
  const outputs = new Map<string, string>(), documents = new Set<string>();
  const add = (slug: string, path: string, text: string) => {
    const file = `aidlc/spaces/default/intents/${slug}/${path}`;
    outputs.set(file, text); documents.add(file);
  };
  const insert = (slug: string, insertions: Insertion[]) => {
    const file = `aidlc/spaces/default/intents/${slug}/audit/session.md`;
    const text = readFileSync(join(repository, file), "utf8");
    const pending = new Set(insertions);
    const changed = text.split(/^---[ \t]*\r?$/m).map(block => {
      const type = /^\*\*Event\*\*: ([A-Z_]+)$/m.exec(block)?.[1];
      const unit = /^\*\*Unit\*\*: (.+)$/m.exec(block)?.[1];
      const insertion = [...pending].find(row => row.before === type && (row.unit == null || row.unit === unit));
      if (!insertion) return block;
      pending.delete(insertion);
      const timestamp = /^\*\*Timestamp\*\*: (.+)$/m.exec(block)?.[1];
      const session = /^\*\*Session\*\*: (.+)$/m.exec(block)?.[1];
      if (!timestamp || !Number.isFinite(Date.parse(timestamp))) throw new Error("The demo audit has no usable insertion time.");
      const added = insertion.events.map((row, index) => {
        const fields = { Timestamp: new Date(Date.parse(timestamp) - (insertion.events.length - index) * 60_000).toISOString(),
          Event: row.type, ...(session ? { Session: session } : {}), ...row.fields };
        return `\n\n## ${row.type}\n${Object.entries(fields).map(([key, value]) => `**${key}**: ${value}`).join("\n")}\n\n---`;
      }).join("");
      return added + block;
    }).join("---");
    if (pending.size) throw new Error("A delivery demo insertion did not match the existing audit.");
    outputs.set(file, changed);
  };
  if (projectId === "demo-commerce") {
    const checkout = "261001-checkout-modernization";
    add(checkout, "inception/units-generation/unit-of-work-dependency.md", unitPlan([
      ["checkout-api", "service", []], ["payment-adapter", "library", ["checkout-api"]], ["checkout-web", "ui", ["checkout-api"]]
    ]));
    add(checkout, "aidlc-state.md", stagePlan);
    const finding = { id: "R1", finding: "The payment handoff needs an explicit timeout and retry boundary.",
      required_action: "Document the timeout and the duplicate-charge protection boundary.", status: "Open" };
    const first = reviewPass("functional-design", "checkout-api", 1, "NOT-READY", finding);
    const second = reviewPass("functional-design", "checkout-api", 2, "READY", { ...finding, status: "Resolved" });
    add(checkout, first.path, first.body); add(checkout, second.path, second.body);
    insert(checkout, [
      { before: "STAGE_COMPLETED", unit: "checkout-api", events: [...first.events, ...second.events] },
      { before: "UNIT_STARTED", unit: "payment-adapter", events: [
        event("UNIT_STARTED", { Stage: "build-and-test", Unit: "checkout-api" }),
        event("UNIT_COMPLETED", { Stage: "build-and-test", Unit: "checkout-api" })
      ] }
    ]);
    const recovery = "261002-payment-recovery";
    const path = "inception/application-design/application-design-questions.md";
    const rows = [
      { title: "Should failed payments retry automatically or require customer confirmation?",
        owner: "Payments product owner", context: "Implementation needs an agreed retry policy before application design can be approved.",
        options: ["Retry automatically, at increasing intervals, up to three attempts.", "Ask the customer to confirm before another attempt."] },
      { title: "How long should a failed payment remain recoverable?",
        owner: "Payments product owner", context: "The recovery window affects customer messaging and when an order is released.",
        options: ["Keep the recovery window open for seven days.", "Close the recovery window after 24 hours."] },
      { title: "Who should receive the final failure notification?",
        owner: "Customer experience", context: "A named recipient is needed for the notification and escalation flow.",
        options: ["Notify the account owner.", "Notify the billing administrator and copy the account owner."] }
    ];
    add(recovery, path, "# Payment recovery questions\n\nIllustrative demo questions. No answers are recorded yet.\n\n" +
      rows.map((row, i) => `## Q${i + 1}. ${row.title}\n\n${row.context}\n\nOwner: ${row.owner}\nNext step: Choose an option and record the answer in the workflow.\n\nA) ${row.options[0]}\nB) ${row.options[1]}\n\n[Answer]:\n`).join("\n"));
    insert(recovery, [{ before: "STAGE_AWAITING_APPROVAL", events: rows.map((row, i) => event("DECISION_RECORDED",
      { Stage: "application-design", Decision: `Q${i + 1}. ${row.title}`, "Question Id": `Q${i + 1}`,
        Options: "A, B", "Questions File": path, Owner: row.owner })) }]);
  }
  if (projectId === "demo-data") {
    const slug = "260928-customer-data-import";
    add(slug, "inception/units-generation/unit-of-work-dependency.md", unitPlan([
      ["import-worker", "service", []], ["customer-schema", "library", ["import-worker"]], ["import-monitor", "ui", ["import-worker"]]
    ]));
    add(slug, "aidlc-state.md", stagePlan);
    // The first construction STAGE_STARTED is build-and-test; earlier phases have their own stage starts.
    const file = `aidlc/spaces/default/intents/${slug}/audit/session.md`;
    const text = readFileSync(join(repository, file), "utf8");
    const block = text.split(/^---[ \t]*\r?$/m).find(block => block.includes("**Event**: STAGE_STARTED") && block.includes("**Stage**: build-and-test"))!;
    if (!block) throw new Error("The import build-and-test checkpoint is missing.");
    const timestamp = /^\*\*Timestamp\*\*: (.+)$/m.exec(block)![1];
    const additions = ["UNIT_STARTED", "UNIT_COMPLETED"].map((type, i) =>
      `\n\n## ${type}\n**Timestamp**: ${new Date(Date.parse(timestamp) - (2 - i) * 60_000).toISOString()}\n**Event**: ${type}\n**Session**: session-01\n**Stage**: code-generation\n**Unit**: import-worker\n\n---`).join("");
    outputs.set(file, text.replace(block, additions + block));
  }
  if (projectId === "demo-experience") {
    const slug = "260930-self-service-support";
    const pass = reviewPass("application-design", null, 1, "NOT-READY", {
      id: "R1", finding: "The design does not specify who takes over when an automated answer needs human help.",
      required_action: "Name the handoff owner, define the escalation path, and show the customer what happens next.", status: "Open"
    });
    add(slug, pass.path, pass.body);
    insert(slug, [{ before: "GATE_REJECTED", events: pass.events }]);
  }
  for (const file of documents) if (existsSync(join(repository, file))) throw new Error("A delivery demo document already exists; it was not overwritten.");
  outputs.set(marker, "1\n");
  for (const [file, text] of outputs) {
    mkdirSync(dirname(join(repository, file)), { recursive: true }); writeFileSync(join(repository, file), text);
  }
  await run(["add", "--", ...outputs.keys()]);
  await run(["commit", "--quiet", "--no-verify", "-m", "Publish illustrative unit plans, delivery milestones, open questions and review history"]);
}
