# Source compatibility

[Command Center](../../README.md) › [Portfolio](../README.md) › Source compatibility

The adapter's inspected native design baseline is `awslabs/aidlc-workflows` 2.9.0, commit `3e614b6e55963a2d2390c4d8b0877c5a8a33bb2f`. The source-version label on each export is declared metadata, not a claim that the exporter identified the emitting runtime. A newer AI-DLC version is verified for this machine when `bun run e2e:aidlc` passes; its report is saved under `qa/e2e/<version>/`. See the [end-to-end check](../../docs/e2e-testing.md).

| Input | Support | Evidence limits |
| --- | --- | --- |
| Native intent `audit/*.md` | Implemented | First Timestamp field; closed `---` blocks; shard identity and original symbols retained |
| Standalone historical native audit | Implemented | Project/intent supplied at registration; absent source families shown explicitly |
| Native space/intent discovery | Implemented | `aidlc/spaces/*/intents/*/aidlc-state.md` and `audit/`; flat layouts also supported |
| Native stage, gate, session, sensor, artifact, learning events | Implemented | Only observed records; no arbitrary narrative |
| Native unit/worktree execution events | Implemented where identity is explicit | Per-stage/runtime activity never asserts planned-bolt completion |
| `aidlc-plan/v1` mapping | Implemented | Explicit unit membership and dependencies; revision history retained |
| Arbitrary native planning Markdown / runtime graph versions | Not automatically parsed | Use the explicit mapping; no guessed DAG or completion denominator |
| Collaborative AI-DLC hosted sample | Design reference, no source adapter | A matching UI label does not prove compatible event semantics |
| Generic agent chat logs | Unsupported | Requires a defined adapter and identity/lifecycle contract |
| Earlier timing-only draft reports | Unsupported by this collector | Export the complete `aidlc-evidence/v1` contract |
| Newer or other native/harness versions | Not certified | Unknown symbols remain visible; inspect compatibility before operational adoption |

An unavailable tool or script-error note on `SENSOR_PASSED` remains unverified. Correlation uses Fire ID, stage, unit, output, and attempt generation; missing or ambiguous invocation evidence is not paired by array position. When native evidence lacks configured severity or actual gate effect, those values remain “not recorded.”

Review matching preserves request identity, scope, reviewer, iteration, and artifact fingerprint. Freshness is relative to the latest observed capture; the dashboard cannot certify unrecorded filesystem changes.

Artifacts retain references and observed revision history. The basic capture does not copy artifact bodies, code, raw prompts, reviewer narratives, or learning text. There is no unrestricted evidence-file download endpoint.

Tested host: macOS arm64, Bun 1.3.14. The implementation uses Bun, SQLite, and standard filesystem APIs and is intended to be portable; Linux/Windows and additional browsers require explicit release validation. Google Chrome is used for this delivery's browser checks.

Command Center's single root workspace install was verified on this runtime with no preinstalled project dependencies. Engineering-only, Portfolio-only, and combined demos were launched and checked in Chrome. The combined launcher was also checked with both default ports occupied, including navigation, theme handoff, and shutdown. See [install and launch options](../../docs/linked-views.md).

Limits: 32 MiB per audit file, 64 MiB combined audit input, 64 MiB JSON package, 100,000 events per intent capture, 1,000 shards, 100 retained plan revisions, 5,000 units per plan, and 512 characters per exported scalar field. Metadata truncation produces a quality finding. Input/package limit failures are visible, not silent truncations. Collection directory traversal is limited to six levels and skips symlinks and hidden folders.
