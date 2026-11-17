// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { git } from "../src/git-reader.ts";
import { RepositoryService } from "../src/repositories.ts";
import { LOCAL_ADMIN } from "../src/store.ts";
import { seedDemoAttention } from "./demo-attention.ts";
import { seedDemoDelivery } from "./demo-delivery.ts";
import { seedDemoUsage } from "./demo-usage.ts";
import { seedDemoLearnings } from "./demo-learnings.ts";
import { hash } from "../src/util.ts";

const data = resolve(process.argv[2] ?? ".data");
const base = Math.floor(Date.now() / 3_600_000) * 3_600_000;
type Event = { type: string; fields?: Record<string, string> };
const e = (type: string, fields?: Record<string, string>): Event => ({ type, fields });
const stage = (name: string) => [e("STAGE_STARTED", { Stage: name }), e("STAGE_COMPLETED", { Stage: name })];
function phasesThrough(phase: "ideation" | "inception" | "construction" | "operation"): Event[] {
  const phases = ["initialization", "ideation", "inception", "construction", "operation"];
  const examples = ["state-init", "intent-capture", "delivery-planning", "code-generation", "deployment-execution"];
  const events = [e("SESSION_STARTED", { Session: "session-01" }), e("WORKFLOW_STARTED", { Scope: "service-build" })];
  for (let i = 0; i <= phases.indexOf(phase); i++) {
    events.push(e("PHASE_STARTED", { Phase: phases[i], "Stage count": "1", Scope: "service-build" }));
    if (phases[i] === phase) break;
    events.push(...stage(examples[i]), e("PHASE_COMPLETED", { "From phase": phases[i], "To phase": phases[i + 1], "Stages completed": "1" }));
  }
  return events;
}
const checkpoint = (events: Event[], publishedAt: number) => {
  let session: string | undefined;
  return "# AI-DLC Audit Log\n\n" + events.map((event, i) => {
    if (event.type === "SESSION_STARTED") session = event.fields?.Session;
    const fields = { Timestamp: new Date(publishedAt - (events.length - i + 1) * 300_000).toISOString(),
      Event: event.type, ...(session ? { Session: session } : {}), ...event.fields };
    if (event.type === "SESSION_ENDED") session = undefined;
    return `## ${event.type}\n${Object.entries(fields).map(([k, v]) => `**${k}**: ${v}`).join("\n")}\n\n---\n`;
  }).join("\n");
};
const sensor = { Stage: "build-and-test", Unit: "import-worker", "Sensor ID": "schema-contract",
  "Fire id": "contract-01", "Output path": "construction/import-worker/schema-report.json", "Gate effect": "blocking" };
const checkout = [...phasesThrough("construction"),
  e("STAGE_STARTED", { Stage: "functional-design", Unit: "checkout-api" }),
  e("STAGE_COMPLETED", { Stage: "functional-design", Unit: "checkout-api" }),
  e("SESSION_ENDED", { Session: "session-01" }),
  e("SESSION_STARTED", { Session: "session-02" }),
  e("UNIT_STARTED", { Stage: "code-generation", Unit: "checkout-api", Session: "session-02" }),
  e("UNIT_COMPLETED", { Stage: "code-generation", Unit: "checkout-api", Session: "session-02" }),
  e("UNIT_STARTED", { Stage: "code-generation", Unit: "payment-adapter", Session: "session-02" })];
const recovery = [...phasesThrough("inception"), e("STAGE_STARTED", { Stage: "application-design" }),
  e("STAGE_AWAITING_APPROVAL", { Stage: "application-design" }), e("SESSION_ENDED", { Session: "session-01" })];
const catalog = [...phasesThrough("operation"), ...stage("deployment-execution"),
  e("PHASE_COMPLETED", { "From phase": "operation", "Stages completed": "1" }),
  e("WORKFLOW_COMPLETED", { Scope: "service-build" }), e("SESSION_ENDED", { Session: "session-01" })];
const customerImport = [...phasesThrough("construction"), e("STAGE_STARTED", { Stage: "build-and-test" }),
  e("UNIT_STARTED", { Stage: "build-and-test", Unit: "import-worker" }),
  e("SENSOR_FIRED", sensor), e("SENSOR_FAILED", { ...sensor, "Findings count": "2", "Duration ms": "4100" }),
  e("PLAN_APPROVAL_BLOCKED", { Stage: "build-and-test", "Plan Target": "import-plan", "Blocking Sensor IDs": "schema-contract" }),
  e("SESSION_ENDED", { Session: "session-01" })];
const analytics = [...phasesThrough("inception"), e("STAGE_STARTED", { Stage: "requirements-analysis" }),
  e("WORKFLOW_PARKED", { Stage: "requirements-analysis" }), e("SESSION_ENDED", { Session: "session-01" })];
const onboarding = [...phasesThrough("ideation"), ...stage("scope-definition"),
  e("STAGE_STARTED", { Stage: "rough-mockups", Session: "session-01" })];
const support = [...phasesThrough("inception"), e("STAGE_STARTED", { Stage: "application-design" }),
  e("STAGE_AWAITING_APPROVAL", { Stage: "application-design" }),
  e("GATE_REJECTED", { Stage: "application-design" }), e("STAGE_REVISING", { Stage: "application-design", "Revision count": "1" }),
  e("SESSION_ENDED", { Session: "session-01" })];
const commercePath = existsSync(join(data, "demo-commits/commerce/.git")) ?
  join(data, "demo-commits/commerce") : join(data, "demo-audits/commerce");
const demos = [
  { name: "Commerce platform", project: "demo-commerce", path: commercePath, intents: [
    { slug: "261001-checkout-modernization", ageHours: 2, events: checkout },
    { slug: "261002-payment-recovery", ageHours: 5, events: recovery },
    { slug: "260919-catalog-search", ageHours: 48, events: catalog }
  ] },
  { name: "Data services", project: "demo-data", path: join(data, "demo-audits/data"), intents: [
    { slug: "260928-customer-data-import", ageHours: 3, events: customerImport },
    { slug: "260915-analytics-export", ageHours: 240, events: analytics }
  ] },
  { name: "Customer experience", project: "demo-experience", path: join(data, "demo-audits/experience"), intents: [
    { slug: "261004-account-onboarding", ageHours: 6, events: onboarding },
    { slug: "260930-self-service-support", ageHours: 24, events: support }
  ] },
  { name: "Platform foundations", project: "demo-platform", path: join(data, "demo-audits/platform"), intents: [] }
];
async function seedDemoSpaces(demo: typeof demos[number]) {
  if (!demo.intents.length || existsSync(join(demo.path, ".space-demo-version"))) return;
  const run = (args: string[]) => git(["-C", demo.path, "-c", "user.name=AIDLC demo", "-c",
    "user.email=demo@example.invalid", "-c", "commit.gpgsign=false", ...args]);
  if ((await run(["status", "--porcelain"])).trim()) throw new Error("Demo repository has working-tree changes. Space examples were not written.");
  const scopes: Record<string, string[]> = {
    "261001-checkout-modernization": ["checkout-api", "checkout-web"], "261002-payment-recovery": ["payments-api"],
    "260919-catalog-search": ["catalog-api"], "260928-customer-data-import": ["import-worker", "customer-schema"],
    "260915-analytics-export": ["analytics-api"], "261004-account-onboarding": ["account-web", "identity-api"],
    "260930-self-service-support": ["support-web"]
  };
  const nativeId = (slug: string) => "0199542c-b680-7000-8000-" + hash(demo.project + "/" + slug).slice(0, 12);
  const rows = demo.intents.map(i => ({ uuid: nativeId(i.slug), slug: i.slug.replace(/^\d{6}-/, ""), dirName: i.slug,
    scope: "service-build", repos: scopes[i.slug] ?? [], status: i.events.some(e => e.type === "WORKFLOW_COMPLETED") ? "complete" : "in-flight" }));
  const outputs: Record<string, string> = {
    "aidlc/spaces/default/intents/intents.json": JSON.stringify(rows, null, 2) + "\n",
    ".space-demo-version": "1\n"
  };
  if (demo.project === "demo-commerce") {
    outputs["aidlc/spaces/payments-team/memory/org.md"] = "# Demo space baseline\n\nIllustrative fresh space. No intents or learned practices have been recorded here yet.\n";
    outputs["aidlc/spaces/discovery-lab/intents/intents.json"] = JSON.stringify([{
      uuid: nativeId("subscription-renewal"), slug: "subscription-renewal", dirName: "261006-subscription-renewal",
      scope: "service-build", repos: ["billing-api", "account-web"], status: "in-flight"
    }], null, 2) + "\n";
    outputs["aidlc/spaces/discovery-lab/memory/org.md"] = "# Demo space baseline\n\nIllustrative registered intent awaiting its first committed audit.\n";
  }
  for (const path of Object.keys(outputs)) if (existsSync(join(demo.path, path))) throw new Error("A demo space output already exists; it was not overwritten.");
  for (const [path, text] of Object.entries(outputs)) {
    mkdirSync(dirname(join(demo.path, path)), { recursive: true }); writeFileSync(join(demo.path, path), text);
  }
  await run(["add", "--", ...Object.keys(outputs)]);
  await run(["commit", "--quiet", "--no-verify", "-m", "Publish illustrative spaces and native intent registry; audits unchanged"]);
}
const service = new RepositoryService(data);
try {
  for (const demo of demos) {
    mkdirSync(demo.path, { recursive: true });
    if (!existsSync(join(demo.path, ".git"))) await git(["init", "--quiet", "--initial-branch=main", demo.path]);
    const marker = join(demo.path, ".leadership-demo-version");
    const run = (args: string[], at = base) => git(["-C", demo.path, "-c", "user.name=AIDLC demo", "-c",
      "user.email=demo@example.invalid", "-c", "commit.gpgsign=false", ...args], {
      env: { GIT_AUTHOR_DATE: new Date(at).toISOString(), GIT_COMMITTER_DATE: new Date(at).toISOString() }
    });
    if (!existsSync(marker) || readFileSync(marker, "utf8").trim() !== "2") {
      if ((await run(["status", "--porcelain"])).trim()) throw new Error(`Demo repository has working-tree changes: ${demo.path}`);
      for (const intent of demo.intents.slice().sort((a, b) => b.ageHours - a.ageHours)) {
        const publishedAt = base - intent.ageHours * 3_600_000;
        const path = join(demo.path, "aidlc/spaces/default/intents", intent.slug, "audit/session.md");
        mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, checkpoint(intent.events, publishedAt));
        await run(["add", "--all"]);
        await run(["commit", "--quiet", "--no-verify", "-m", "Publish AIDLC checkpoint: " + intent.slug], publishedAt);
      }
      writeFileSync(marker, "2\n");
      writeFileSync(join(demo.path, "leadership-demo.md"), "# Leadership demo\n\nIllustrative native AIDLC audit records. No customer data or actual delivery claims.\n");
      await run(["add", "--all"]); await run(["commit", "--quiet", "--no-verify", "-m", "Update demo documentation; audit checkpoints unchanged"], base - 3_600_000);
    }
    await seedDemoSpaces(demo);
    await seedDemoAttention(demo.path, demo.project);
    await seedDemoDelivery(demo.path, demo.project);
    await seedDemoUsage(demo.path, demo.project);
    await seedDemoLearnings(demo.path, demo.project);
    const record = await service.register({ location: demo.path, branch: "main", name: demo.name, projectId: demo.project, demo: true }, LOCAL_ADMIN);
    const synced = await service.sync(record.repository.id);
    if (synced.status.state !== "ready" || synced.audit?.issues.length || synced.audit?.spaceIssues?.length)
      throw new Error(synced.status.error || JSON.stringify({ audits: synced.audit?.issues, spaces: synced.audit?.spaceIssues }));
  }
  const intents = service.store.intents(LOCAL_ADMIN).filter(i => i.demo);
  for (const example of [
    { key: "onboarding", name: "Customer onboarding", description: "Bring account setup, customer data, and checkout into one connected journey.",
      slugs: ["261001-checkout-modernization", "260928-customer-data-import", "261004-account-onboarding"] },
    { key: "self-service", name: "Self-service experience", description: "Help customers discover products, get started, and resolve questions independently.",
      slugs: ["260919-catalog-search", "260930-self-service-support", "261004-account-onboarding"] }
  ]) {
    // Mark each example once so rerunning the demo never recreates a group the
    // user deleted, or overwrites their edits to the example.
    const key = "demo_initiative_v1_" + example.key;
    service.store.db.transaction(() => {
      if (service.store.db.query("SELECT value FROM progress_metadata WHERE key=?").get(key)) return;
      const group = service.store.groups.create({ name: example.name, description: example.description,
        intentIds: intents.filter(i => example.slugs.includes(i.intent)).map(i => i.intentId) }, LOCAL_ADMIN);
      service.store.db.query("INSERT INTO progress_metadata VALUES (?,?)").run(key, group.id);
    })();
  }
  const { initiatives: legacyCount, matchingInitiatives: legacyMatching, ...summary } = service.store.overview(LOCAL_ADMIN).summary;
  console.log(JSON.stringify({ demo: true, data, ...summary, initiatives: service.store.groups.list(LOCAL_ADMIN).initiatives.length }, null, 2));
} finally { service.stop(); }
