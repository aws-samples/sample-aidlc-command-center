# Portable evidence contract

[Command Center](../../README.md) › [Portfolio](../README.md) › Evidence contract · [Portable audit reporting](audit-reference.md)

`portfolio/schema/aidlc-evidence.v1.schema.json` describes `aidlc-evidence/v1`. Generate it from the implementation with `bun portfolio/scripts/write-schema.ts`. `src/contract.ts` adds semantic validation that JSON Schema alone cannot express.

A report contains project/intent/source identity, canonical UTC capture time, a source-file inventory, normalized events, optional plan history, coverage for ten evidence families, quality findings, and derived lifecycle measurements. `native-audit/1.0` is the implemented adapter.

## Identity and provenance

The project and intent IDs are explicit and stable. Source registration gets its own ID. Event identity is derived from intent ID, the logical shard name hash, raw block hash, and occurrence count within that shard. Paths in the source inventory are hashes of logical relative shard names; absolute machine paths are excluded.

Run identity uses project identity, intent identity, and the recorded workflow-start event. Run identity survives capture, collection, resumed sessions, and moving the checkout while retaining the same logical source names and project/intent IDs. Missing start boundaries produce an explicitly unattributed run.

Each event preserves its original symbol, canonical timestamp or null, allowed structured fields, attributed stage/unit/session, shard ID, source line, and block hash. Invalid, unclassified, and unknown records remain discoverable. Causal order is not inferred from equal timestamps across different shards.

## Timing

`measurements[]` exposes, per run:

- Recorded start and completion.
- Completed workflow elapsed milliseconds.
- Open age as of capture.
- Closed gate-wait interval union and an available complete gate-wait total.
- Explicit workflow-park union, distinct from unit/worktree pauses.
- Stage, gate, park, sensor, review, and session intervals with original boundary record IDs.
- Eligibility for clean completed-workflow timing aggregates.

Unknown values are null, not zero. A skipped stage is not a successful zero-duration stage. Parallel stage intervals do not sum to workflow duration. Overlapping waits and parks are unioned within their appropriate scopes; they are not subtracted to invent active effort.

The collector recomputes all measurements and rejects mismatched arithmetic or attribution. Sensor source durations with explicit millisecond units can be retained independently of second-resolution audit timestamp differences.

## Field and coverage policy

Allowed fields are enumerated in the schema and `src/audit.ts`. Raw conversation, code, commands, unrestricted findings, and arbitrary context are excluded. Paths and recognizable credential/secret patterns are redacted before serialization. Imported fields outside this policy are rejected.

Coverage states are `available`, `partial`, `not_recorded`, `unsupported`, and `restricted`. A restricted family must be removed before transfer; declaring restriction does not make included records inaccessible by itself. HTTP project authorization applies separately to every collection view.

Every plan revision carries its input hash and source mapping reference. Cyclic dependencies, duplicate unit identities, and missing dependency targets are rejected. Plan history remains distinct from executed units.

## File commit and publication

Write JSON to a temporary file, fsync, and rename it. Commit the checksum sidecar last. A transfer is eligible only when both files are complete and the SHA-256 matches the exact JSON bytes.

The collector retains validated packages in SQLite. It selects a history that dominates the retained event/plan evidence for the same project and intent. Otherwise it preserves the previous selection and records a conflict. Arrival time alone never determines truth.

All derived rows for a changed intent are published in one SQLite transaction. A collection revision identifies the dataset. Unchanged packages add no facts or artificial source activity. Capture, transfer receipt, and publication timestamps are separate observations.

No source credentials, raw audit file, signature key, or vendor service dependency is required by this contract.
