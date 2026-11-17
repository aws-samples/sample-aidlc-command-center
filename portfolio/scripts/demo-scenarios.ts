// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import type { PlanUnit } from "../src/model.ts";
import type { FixtureEvent } from "../tests/helpers.ts";

export interface DemoScenario {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  events: FixtureEvent[];
  units?: PlanUnit[];
}

const event = (type: string, second: number, fields?: Record<string, string>): FixtureEvent => ({ type, second, fields });
const stage = (type: string, second: number, name: string, fields?: Record<string, string>) =>
  event(type, second, { Stage: name, ...fields });
const session = (type: string, second: number, id: string) => event(type, second, { Session: id });
const sensor = (type: string, second: number, fire: string, id: string, name: string, path: string, fields?: Record<string, string>) =>
  event(type, second, { "Fire id": fire, "Sensor ID": id, "Stage slug": name, "Output path": path, ...fields });
const unit = (type: string, second: number, id: string, fields?: Record<string, string>) =>
  stage(type, second, "code-generation", { Unit: id, ...fields });
const fingerprint = (digit: string) => "sha256:" + digit.repeat(64);
const review = (type: string, second: number, id: string, name: string, digit: string, fields?: Record<string, string>) =>
  stage(type, second, name, { "Request Id": id, Reviewer: "Example reviewer", Iteration: "1", "Artifact Fingerprint": fingerprint(digit), ...fields });
const commerce = { projectId: "synthetic-commerce", projectName: "Commerce examples (synthetic)" };
const identity = { projectId: "synthetic-identity", projectName: "Identity examples (synthetic)" };
const dataPlatform = { projectId: "synthetic-data", projectName: "Data platform examples (synthetic)" };

// These are invented audit histories, not executed agent work or human decisions.
// Fixed clocks keep repeat seeding stable and preserve existing evidence IDs.
export const additionalScenarios: DemoScenario[] = [
  {
    ...commerce, id: "inventory-sync", title: "Inventory sync · synthetic example",
    units: [
      { id: "ingest", name: "Inventory ingestion", bolt: "Data foundation", dependencies: [] },
      { id: "mapping", name: "Product mapping", bolt: "Integration", dependencies: ["ingest"] },
      { id: "checks", name: "Contract verification", bolt: "Verification", dependencies: ["mapping"] }
    ],
    events: [
      session("SESSION_STARTED", 0, "inventory-one"),
      event("WORKFLOW_STARTED", 0, { Scope: "service-build" }),
      stage("STAGE_STARTED", 10, "requirements-analysis"),
      stage("ARTIFACT_CREATED", 300, "requirements-analysis", { File: "inception/requirements-analysis/requirements.md", Fingerprint: fingerprint("1") }),
      stage("STAGE_AWAITING_APPROVAL", 400, "requirements-analysis"),
      stage("GATE_APPROVED", 700, "requirements-analysis"),
      stage("STAGE_COMPLETED", 710, "requirements-analysis"),
      stage("STAGE_STARTED", 720, "code-generation"),
      unit("UNIT_STARTED", 730, "ingest"),
      unit("UNIT_COMPLETED", 1300, "ingest"),
      unit("UNIT_STARTED", 1310, "mapping"),
      unit("UNIT_COMPLETED", 2100, "mapping"),
      unit("UNIT_STARTED", 2110, "checks"),
      unit("UNIT_COMPLETED", 2600, "checks"),
      stage("ARTIFACT_CREATED", 2610, "code-generation", { File: "construction/code-generation/inventory-design.md", Fingerprint: fingerprint("2") }),
      sensor("SENSOR_FIRED", 2620, "11110001", "type-check", "code-generation", "src/inventory.ts", { "Configured severity": "blocking" }),
      sensor("SENSOR_PASSED", 2622, "11110001", "type-check", "code-generation", "src/inventory.ts", { "Duration ms": "2000", "Gate effect": "satisfied" }),
      review("REVIEW_REQUESTED", 2630, "review:" + "1".repeat(32), "code-generation", "2"),
      review("REVIEW_COMPLETED", 2800, "review:" + "1".repeat(32), "code-generation", "2", { Verdict: "READY" }),
      stage("STAGE_AWAITING_APPROVAL", 2810, "code-generation"),
      stage("GATE_APPROVED", 2990, "code-generation"),
      stage("STAGE_COMPLETED", 3000, "code-generation"),
      stage("STAGE_STARTED", 3010, "build-and-test"),
      sensor("SENSOR_FIRED", 3200, "11110002", "contract-tests", "build-and-test", "tests/inventory.test.ts", { "Configured severity": "blocking" }),
      sensor("SENSOR_PASSED", 3245, "11110002", "contract-tests", "build-and-test", "tests/inventory.test.ts", { "Duration ms": "45000", "Gate effect": "satisfied" }),
      stage("ARTIFACT_CREATED", 4200, "build-and-test", { File: "construction/build-and-test/test-report.md", Fingerprint: fingerprint("3") }),
      stage("STAGE_COMPLETED", 4400, "build-and-test"),
      stage("RULE_LEARNED", 4450, "build-and-test", { Destination: "memory/project.md", Heading: "Inventory contracts" }),
      event("WORKFLOW_COMPLETED", 4500),
      session("SESSION_ENDED", 4501, "inventory-one")
    ]
  },
  {
    ...commerce, id: "customer-portal", title: "Customer portal · synthetic example",
    units: [
      { id: "foundation", name: "Shared contracts", bolt: "Foundation", dependencies: [] },
      { id: "api", name: "Customer API", bolt: "Portal", dependencies: ["foundation"] },
      { id: "ui", name: "Customer web interface", bolt: "Portal", dependencies: ["foundation"] },
      { id: "integration", name: "End-to-end integration", bolt: "Verification", dependencies: ["api", "ui"] }
    ],
    events: [
      session("SESSION_STARTED", 3600, "portal-one"),
      event("WORKFLOW_STARTED", 3600, { Scope: "feature" }),
      stage("STAGE_STARTED", 3610, "domain-design"),
      stage("ARTIFACT_CREATED", 4000, "domain-design", { File: "inception/domain-design/customer-model.md", Fingerprint: fingerprint("4") }),
      stage("STAGE_AWAITING_APPROVAL", 4100, "domain-design"),
      stage("GATE_APPROVED", 4400, "domain-design"),
      stage("STAGE_COMPLETED", 4410, "domain-design"),
      stage("STAGE_STARTED", 4420, "code-generation", { Unit: "foundation" }),
      unit("UNIT_STARTED", 4430, "foundation"),
      unit("UNIT_COMPLETED", 5000, "foundation"),
      stage("STAGE_COMPLETED", 5010, "code-generation", { Unit: "foundation" }),
      stage("STAGE_STARTED", 5020, "code-generation", { Unit: "api" }),
      unit("UNIT_STARTED", 5030, "api"),
      stage("STAGE_STARTED", 5040, "code-generation", { Unit: "ui" }),
      unit("UNIT_STARTED", 5050, "ui"),
      stage("ARTIFACT_CREATED", 5400, "code-generation", { Unit: "api", File: "construction/code-generation/customer-api.md", Fingerprint: fingerprint("5") }),
      stage("ARTIFACT_CREATED", 5500, "code-generation", { Unit: "ui", File: "construction/code-generation/customer-ui.md", Fingerprint: fingerprint("6") }),
      sensor("SENSOR_FIRED", 5600, "22220001", "type-check", "code-generation", "src/customer-api.ts", { Unit: "api", "Configured severity": "blocking" }),
      sensor("SENSOR_PASSED", 5603, "22220001", "type-check", "code-generation", "src/customer-api.ts", { Unit: "api", "Duration ms": "3000", "Gate effect": "satisfied" }),
      sensor("SENSOR_FIRED", 5610, "22220002", "accessibility", "code-generation", "src/customer-ui.tsx", { Unit: "ui", "Configured severity": "advisory" }),
      sensor("SENSOR_PASSED", 5614, "22220002", "accessibility", "code-generation", "src/customer-ui.tsx", { Unit: "ui", "Duration ms": "4000", "Gate effect": "advisory" }),
      stage("ARTIFACT_UPDATED", 6000, "code-generation", { Unit: "ui", File: "construction/code-generation/customer-ui.md", Fingerprint: fingerprint("7") })
    ]
  },
  {
    ...identity, id: "account-recovery", title: "Account recovery · synthetic example",
    units: [
      { id: "recovery", name: "Account recovery flow", bolt: "Recovery", dependencies: [] },
      { id: "tests", name: "Abuse prevention tests", bolt: "Verification", dependencies: ["recovery"] }
    ],
    events: [
      session("SESSION_STARTED", 7200, "recovery-one"),
      event("WORKFLOW_STARTED", 7200, { Scope: "security-patch" }),
      stage("STAGE_STARTED", 7210, "code-generation", { "Attempt Generation": "1" }),
      unit("UNIT_STARTED", 7220, "recovery", { "Attempt Generation": "1" }),
      stage("ARTIFACT_CREATED", 8000, "code-generation", { File: "construction/code-generation/recovery-design.md", Fingerprint: fingerprint("8") }),
      sensor("SENSOR_FIRED", 8100, "33330001", "rate-limit-check", "code-generation", "src/recovery.ts", { "Attempt Generation": "1", "Configured severity": "blocking" }),
      sensor("SENSOR_FAILED", 8110, "33330001", "rate-limit-check", "code-generation", "src/recovery.ts", { "Attempt Generation": "1", "Duration ms": "10000", "Findings count": "2", "Gate effect": "blocked" }),
      unit("UNIT_COMPLETED", 8200, "recovery", { "Attempt Generation": "1" }),
      review("REVIEW_REQUESTED", 8210, "review:" + "3".repeat(32), "code-generation", "8", { "Attempt Generation": "1" }),
      review("REVIEW_COMPLETED", 8500, "review:" + "3".repeat(32), "code-generation", "8", { "Attempt Generation": "1", Verdict: "CHANGES_REQUESTED" }),
      stage("STAGE_AWAITING_APPROVAL", 8510, "code-generation", { "Attempt Generation": "1" }),
      stage("GATE_REJECTED", 8810, "code-generation", { "Attempt Generation": "1" }),
      stage("STAGE_COMPLETED", 8820, "code-generation", { "Attempt Generation": "1" }),
      stage("STAGE_REVISING", 8830, "code-generation", { "Revision count": "1" }),
      stage("STAGE_STARTED", 8840, "code-generation", { "Attempt Generation": "2" }),
      unit("UNIT_STARTED", 8850, "recovery", { "Attempt Generation": "2" }),
      stage("ARTIFACT_UPDATED", 9300, "code-generation", { File: "construction/code-generation/recovery-design.md", Fingerprint: fingerprint("9") }),
      sensor("SENSOR_FIRED", 9500, "33330002", "rate-limit-check", "code-generation", "src/recovery.ts", { "Attempt Generation": "2", "Configured severity": "blocking" }),
      sensor("SENSOR_PASSED", 9512, "33330002", "rate-limit-check", "code-generation", "src/recovery.ts", { "Attempt Generation": "2", "Duration ms": "12000", "Gate effect": "satisfied" }),
      review("REVIEW_REQUESTED", 9600, "review:" + "4".repeat(32), "code-generation", "9", { "Attempt Generation": "2", Iteration: "2" })
    ]
  },
  {
    ...dataPlatform, id: "partner-data-import", title: "Partner data import · synthetic example",
    units: [
      { id: "extract", name: "Partner file reader", bolt: "Ingestion", dependencies: [] },
      { id: "validate", name: "Schema validation", bolt: "Ingestion", dependencies: ["extract"] },
      { id: "publish", name: "Validated data publisher", bolt: "Publishing", dependencies: ["validate"] }
    ],
    events: [
      session("SESSION_STARTED", 10800, "import-one"),
      event("WORKFLOW_STARTED", 10800, { Scope: "feature" }),
      stage("STAGE_STARTED", 10810, "code-generation"),
      unit("UNIT_STARTED", 10820, "extract"),
      stage("ARTIFACT_CREATED", 11200, "code-generation", { Unit: "extract", File: "construction/code-generation/partner-reader.md", Fingerprint: fingerprint("a") }),
      unit("UNIT_COMPLETED", 11400, "extract"),
      unit("UNIT_STARTED", 11410, "validate"),
      sensor("SENSOR_FIRED", 11500, "44440001", "schema-compatibility", "code-generation", "schemas/partner.json", { Unit: "validate", "Configured severity": "blocking" }),
      sensor("SENSOR_FAILED", 11520, "44440001", "schema-compatibility", "code-generation", "schemas/partner.json", { Unit: "validate", "Duration ms": "20000", "Findings count": "3", "Gate effect": "blocked" }),
      stage("PLAN_APPROVAL_BLOCKED", 11530, "code-generation", { "Blocking Sensor IDs": "schema-compatibility" }),
      unit("UNIT_PAUSED", 11600, "validate"),
      stage("WORKFLOW_PARKED", 11610, "code-generation"),
      session("SESSION_ENDED", 11611, "import-one")
    ]
  },
  {
    ...dataPlatform, id: "report-export", title: "Report export · synthetic example",
    events: [
      session("SESSION_STARTED", 14400, "export-one"),
      event("WORKFLOW_STARTED", 14400, { Scope: "feature" }),
      stage("STAGE_STARTED", 14410, "requirements-analysis"),
      stage("ARTIFACT_CREATED", 14700, "requirements-analysis", { File: "inception/requirements-analysis/export-contract.md", Fingerprint: fingerprint("b") }),
      stage("STAGE_AWAITING_APPROVAL", 14800, "requirements-analysis"),
      stage("GATE_APPROVED", 15100, "requirements-analysis"),
      stage("STAGE_COMPLETED", 15110, "requirements-analysis"),
      stage("STAGE_STARTED", 15120, "code-generation"),
      stage("ARTIFACT_CREATED", 15600, "code-generation", { File: "construction/code-generation/export-design.md", Fingerprint: fingerprint("c") }),
      stage("WORKFLOW_PARKED", 16200, "code-generation"),
      session("SESSION_ENDED", 16201, "export-one"),
      session("SESSION_RESUMED", 23400, "export-two"),
      event("WORKFLOW_UNPARKED", 23400),
      stage("ARTIFACT_UPDATED", 24400, "code-generation", { File: "construction/code-generation/export-design.md", Fingerprint: fingerprint("d") }),
      sensor("SENSOR_FIRED", 24800, "55550001", "type-check", "code-generation", "src/export.ts", { "Configured severity": "blocking" }),
      sensor("SENSOR_PASSED", 24804, "55550001", "type-check", "code-generation", "src/export.ts", { "Duration ms": "4000", "Gate effect": "satisfied" }),
      review("REVIEW_REQUESTED", 24810, "review:" + "5".repeat(32), "code-generation", "d"),
      review("REVIEW_COMPLETED", 25000, "review:" + "5".repeat(32), "code-generation", "d", { Verdict: "READY" }),
      stage("STAGE_AWAITING_APPROVAL", 25010, "code-generation"),
      stage("GATE_APPROVED", 25220, "code-generation"),
      stage("STAGE_COMPLETED", 25230, "code-generation"),
      session("SESSION_ENDED", 25400, "export-two"),
      session("SESSION_RESUMED", 26900, "export-three"),
      stage("STAGE_STARTED", 26910, "build-and-test"),
      sensor("SENSOR_FIRED", 28000, "55550002", "csv-contract", "build-and-test", "tests/export.test.ts", { "Configured severity": "blocking" }),
      sensor("SENSOR_PASSED", 28030, "55550002", "csv-contract", "build-and-test", "tests/export.test.ts", { "Duration ms": "30000", "Gate effect": "satisfied" }),
      stage("STAGE_COMPLETED", 28700, "build-and-test"),
      stage("RULE_LEARNED", 28720, "build-and-test", { Destination: "memory/project.md", Heading: "CSV compatibility" }),
      stage("SENSOR_PROPOSED", 28730, "build-and-test", { "Sensor ID": "spreadsheet-safety", Path: "sensors/spreadsheet-safety.md" }),
      event("WORKFLOW_COMPLETED", 28800),
      session("SESSION_ENDED", 28801, "export-three")
    ]
  },
  {
    ...dataPlatform, id: "partial-audit-import", title: "Partial audit import · synthetic example",
    events: [
      // Intentionally missing workflow, stage, sensor, and session starts.
      stage("ARTIFACT_UPDATED", 32400, "build-and-test", { File: "construction/build-and-test/migration-report.md", Fingerprint: fingerprint("e") }),
      sensor("SENSOR_PASSED", 32410, "66660001", "migration-check", "build-and-test", "tests/migration.test.ts", { "Duration ms": "2000" }),
      stage("STAGE_COMPLETED", 32420, "build-and-test"),
      event("WORKFLOW_COMPLETED", 32430),
      session("SESSION_ENDED", 32431, "migration-one")
    ]
  }
];
