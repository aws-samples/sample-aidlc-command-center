// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { git } from "../src/git-reader.ts";

const examples: Record<string, {
  intent: string; fields: Record<string, Record<string, string>>; documents: Record<string, string>;
}> = {
  "demo-data": {
    intent: "260928-customer-data-import",
    fields: {
      SENSOR_FAILED: {
        Reason: "Incoming customer records omit customer_id and send created_at as free text. The import cannot pass its schema contract.",
        Impact: "The import-worker unit cannot complete build and test until both contract findings are resolved.",
        Owner: "Data services",
        "Next step": "Update the customer_id mapping and normalize created_at, then rerun the schema-contract check."
      },
      PLAN_APPROVAL_BLOCKED: {
        Reason: "The import plan is blocked by two unresolved schema-contract findings.",
        Owner: "Data services", File: "construction/import-worker/import-plan.md",
        "Next step": "Resolve the schema-contract findings, commit a passing check, and record approval of the import plan."
      }
    },
    documents: {
      "construction/import-worker/schema-report.json": JSON.stringify({
        example: true, check: "schema-contract", unit: "import-worker", result: "failed",
        findings: [
          { field: "customer_id", expected: "Non-empty stable customer identifier", observed: "Missing for imported legacy records",
            action: "Map legacy_customer_key to customer_id and reject records without either identifier." },
          { field: "created_at", expected: "ISO 8601 timestamp", observed: "Free-form date text",
            action: "Normalize source dates before validation and report unparseable values." }
        ]
      }, null, 2) + "\n",
      "construction/import-worker/import-plan.md": "# Customer import plan\n\nIllustrative demo artifact.\n\n## Approval condition\n\nThe schema-contract check must pass before the import plan is approved.\n\n## Required changes\n\n- Map a stable customer_id for every source record.\n- Normalize created_at to an ISO 8601 timestamp.\n- Re-run the contract checks and commit the report.\n\n## Owner\n\nData services\n"
    }
  },
  "demo-commerce": {
    intent: "261002-payment-recovery",
    fields: {
      STAGE_AWAITING_APPROVAL: {
        Reason: "The payment recovery design needs a product decision on retry behavior before it can be approved.",
        "Decision needed": "Should failed payments retry automatically up to three times, or require customer confirmation before retrying?",
        Owner: "Payments product owner",
        Impact: "Application design is waiting; payment recovery implementation has not been approved.",
        "Next step": "Choose a retry policy and record approval or requested changes in the workflow.",
        File: "inception/application-design/payment-recovery-decision.md"
      }
    },
    documents: {
      "inception/application-design/payment-recovery-decision.md": "# Payment recovery decision\n\nIllustrative demo artifact. Decision remains open.\n\n## Question\n\nShould failed payments retry automatically up to three times, or require customer confirmation before retrying?\n\n## Option A — Automatic retries\n\nRetry at increasing intervals, with a maximum of three attempts. Notify the customer after each failure. This reduces customer effort but requires agreement on retry timing and duplicate-charge protection.\n\n## Option B — Customer confirmation\n\nAsk the customer to confirm before another attempt. This gives customers direct control but can increase abandoned recoveries.\n\n## Decision owner\n\nPayments product owner\n\n## Blocking stage\n\nApplication design\n\n## Recorded answer\n\nNot yet recorded.\n"
    }
  },
  "demo-experience": {
    intent: "260930-self-service-support",
    fields: {
      GATE_REJECTED: {
        Reason: "The support design does not explain how low-confidence answers are escalated to a person.",
        "Requested change": "Add an escalation path, an ownership rule, and a customer-visible handoff message.",
        Owner: "Customer experience", File: "inception/application-design/review-feedback.md"
      },
      STAGE_REVISING: {
        Owner: "Customer experience",
        "Next step": "Update the escalation and handoff design, then submit it for another approval review."
      }
    },
    documents: {
      "inception/application-design/review-feedback.md": "# Support design review\n\nIllustrative demo artifact.\n\n## Review outcome\n\nChanges requested. The current design does not explain what happens when the automated answer has low confidence.\n\n## Required revisions\n\n1. Define the escalation path to a person.\n2. Identify which team owns the handoff.\n3. Show the customer that the handoff has started and what happens next.\n\n## Follow-up\n\nCustomer experience updates the design and requests another review. No later approval is recorded in this example.\n"
    }
  }
};

export async function seedDemoAttention(repository: string, projectId: string) {
  const example = examples[projectId], marker = join(repository, ".attention-demo-version");
  if (!example || existsSync(marker)) return;
  const run = (args: string[]) => git(["-C", repository, "-c", "user.name=AIDLC demo",
    "-c", "user.email=demo@example.invalid", "-c", "commit.gpgsign=false", ...args]);
  if ((await run(["status", "--porcelain"])).trim()) throw new Error("Demo repository has working-tree changes. Attention examples were not written.");
  const intent = "aidlc/spaces/default/intents/" + example.intent;
  const audit = intent + "/audit/session.md";
  if (!existsSync(join(repository, audit))) throw new Error("The expected demo audit is missing.");
  const seen = new Set<string>();
  const text = readFileSync(join(repository, audit), "utf8").split(/^---[ \t]*\r?$/m).map(block => {
    const event = /^\*\*Event\*\*: ([A-Z_]+)$/m.exec(block)?.[1];
    if (!event || !example.fields[event]) return block;
    seen.add(event);
    const additions = Object.entries(example.fields[event]).filter(([key]) => !block.includes(`**${key}**:`));
    return additions.length ? block.trimEnd() + "\n" + additions.map(([key, value]) => `**${key}**: ${value}`).join("\n") + "\n\n" : block;
  }).join("---");
  if (seen.size !== Object.keys(example.fields).length) throw new Error("Demo attention events did not match the expected checkpoint.");
  const documents = Object.entries(example.documents).map(([path, text]) => [intent + "/" + path, text]);
  if (documents.some(([path]) => existsSync(join(repository, path)))) throw new Error("An attention demo artifact already exists; it was not overwritten.");
  writeFileSync(join(repository, audit), text);
  for (const [path, content] of documents) {
    mkdirSync(dirname(join(repository, path)), { recursive: true });
    writeFileSync(join(repository, path), content);
  }
  writeFileSync(marker, "1\n");
  await run(["add", "--", audit, ".attention-demo-version", ...documents.map(([path]) => path)]);
  await run(["commit", "--quiet", "--no-verify", "-m", "Publish illustrative attention reasons, open decision, and supporting artifacts"]);
}
