// Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: MIT-0
// Copied from awslabs/aidlc-workflows, core/tools/aidlc-lib.ts.
// Baseline 3e614b6e55963a2d2390c4d8b0877c5a8a33bb2f (MIT-0).
// Retains the native first-field semantics for historical duplicate timestamps.
export function auditBlockField(block: string, fieldName: string): string | null {
  const prefix = `**${fieldName}**:`;
  for (const raw of block.split("\n")) {
    const line = raw.startsWith("- ") ? raw.slice(2) : raw;
    if (line.startsWith(prefix)) return line.slice(prefix.length).trim();
  }
  return null;
}
