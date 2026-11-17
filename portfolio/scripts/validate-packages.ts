// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import schema from "../schema/aidlc-evidence.v1.schema.json";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { atomicWrite, hash, stableRead } from "../src/util.ts";
import { validateSnapshot } from "../src/contract.ts";
import { MAX_PACKAGE_BYTES } from "../src/model.ts";

const inbox = resolve(process.argv[2] ?? ".data/outbox");
const ajv = new Ajv2020({ allErrors: true }); addFormats(ajv);
const validate = ajv.compile(schema);
let packages = 0;
for (const name of readdirSync(inbox).filter(f => f.endsWith(".json"))) {
  const file = join(inbox, name), bytes = stableRead(file, MAX_PACKAGE_BYTES);
  if (hash(bytes) !== stableRead(file + ".sha256", 256).toString("utf8").trim()) throw new Error("Checksum failure");
  const report = JSON.parse(bytes.toString("utf8"));
  if (!validate(report)) throw new Error(JSON.stringify(validate.errors));
  validateSnapshot(report); packages++;
}
const result = { at: new Date().toISOString(), schema: "aidlc-evidence/v1", validatedPackages: packages,
  independentValidator: "Ajv 8.17.1 / JSON Schema 2020-12", semanticValidation: true, checksumFailures: 0 };
atomicWrite(join(import.meta.dir, "..", "qa", "contract-validation.json"), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
