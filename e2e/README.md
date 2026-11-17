# e2e

[Command Center](../README.md) › AI-DLC end-to-end check · [Guide](../docs/e2e-testing.md)

| File | Role |
| --- | --- |
| `run.ts` | Entry point for `bun run e2e:aidlc` |
| `env.ts` | Temporary project, isolated environment, engine and hook calls |
| `scenario.ts` | The directive loop, stage handlers, and designed events; returns the ledger |
| `ledger.ts` | Expected facts and comparison |
| `drift.ts` | Event and state-field drift |
| `check-engineering.ts`, `check-portfolio.ts` | Data-level checks |
| `browser.mjs` | Chrome pass |

Unit tests for the pure parts: `bun run test:e2e-tools`. Run `bun e2e/scenario.ts` to drive the scenario alone and print its ledger.
