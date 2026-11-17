// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import { SAFE_FIELDS } from "../src/audit.ts";
import { FAMILIES } from "../src/model.ts";
import { atomicWrite } from "../src/util.ts";
import { join } from "node:path";

const str = { type: "string", maxLength: 512 };
const label = { type: "string", minLength: 1, maxLength: 180 };
const digest = { type: "string", pattern: "^[a-f0-9]{64}$" };
const timestamp = { type: "string", format: "date-time", pattern: "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$" };
const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });
const array = (items: object, maxItems = 100000) => ({ type: "array", items, maxItems });
const object = (properties: Record<string, object>, required = Object.keys(properties)) => ({ type: "object", additionalProperties: false, required, properties });
const milliseconds = nullable({ type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER });
const interval = object({
  family: { enum: ["stages", "gates", "parks", "sensors", "reviews", "sessions"] },
  id: digest, name: str, stage: nullable(str), unit: nullable(str), generation: nullable(str),
  start: nullable(timestamp), end: nullable(timestamp), durationMs: milliseconds, status: str, evidence: array(digest)
});
const schema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "urn:aidlc-dashboard:aidlc-evidence:v1",
  title: "AIDLC portable evidence v1",
  description: "Versioned evidence and reproducible lifecycle measurements. Structural validation must be followed by the semantic checks in src/contract.ts.",
  ...object({
    schema: { const: "aidlc-evidence/v1" },
    project: object({ id: label, name: label }),
    intent: object({ id: label, title: label, workItem: label }, ["id", "title"]),
    source: object({ id: label, adapter: { const: "native-audit/1.0" }, version: label, label }),
    capturedAt: timestamp,
    files: array(object({ id: digest, sha256: digest, bytes: { type: "integer", minimum: 0 }, complete: { type: "boolean" } }), 1000),
    events: array(object({
      id: digest, type: { type: "string", pattern: "^[A-Z][A-Z0-9_]+$", maxLength: 100 }, at: nullable(timestamp),
      stage: nullable(str), unit: nullable(str), session: nullable(str),
      fields: object(Object.fromEntries([...SAFE_FIELDS, "Note", "Artifacts"].map(k => [k, k === "Note" ? { enum: ["tool-unavailable", "script-error", "unverified-result"] } : str])), []),
      ref: object({ shard: digest, line: { type: "integer", minimum: 1 }, blockHash: digest })
    })),
    plans: array(object({
      id: label, revision: digest, recordedAt: nullable(timestamp), source: str,
      units: array(object({ id: label, name: label, dependencies: array(label, 5000), bolt: nullable(label) }), 5000)
    }), 100),
    coverage: object(Object.fromEntries(FAMILIES.map(f => [f, { enum: ["available", "partial", "not_recorded", "unsupported", "restricted"] }]))),
    findings: array(object({ code: { type: "string", maxLength: 100 }, severity: { enum: ["info", "warning", "error"] }, message: str, eventIds: array(digest) }), 300000),
    measurements: array(object({
      runId: digest, startedAt: nullable(timestamp), completedAt: nullable(timestamp), elapsedMs: milliseconds, openAgeMs: milliseconds,
      gateWaitMs: milliseconds, closedGateWaitMs: { type: "integer", minimum: 0 }, parkMs: milliseconds,
      eligible: { type: "boolean" }, intervals: array(interval)
    }))
  })
};
atomicWrite(join(import.meta.dir, "..", "schema", "aidlc-evidence.v1.schema.json"), JSON.stringify(schema, null, 2) + "\n");
console.log("Portable evidence schema generated.");
