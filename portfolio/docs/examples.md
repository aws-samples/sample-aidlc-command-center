# Example workflows

[Command Center](../../README.md) › [Portfolio](../README.md) › Example workflows · [Portable audit reporting](audit-reference.md)

Run `bun run demo:audit` from the repository root to load nine clearly labeled synthetic workflows across four example projects. The supplied real Scientific Calculator audit remains a separate project.

These are invented audit histories for exploration. No agent sessions are launched, no features are built, and the recorded approvals and checks are simulated. The examples pass through the same exporter, checksum validation, collector, and derived views as real audits.

In **Delivery overview**, clear previous filters and select an example project. Click a workflow to explore its tabs.

| Project | Workflow | What to inspect |
| --- | --- | --- |
| Example workspace (synthetic) | Checkout API | Open approval gate, stale review, verified/failed/unverified/budget-exceeded sensors, explicit unit dependencies |
| Example workspace (synthetic) | Catalog search | Parked workflow and a recorded session end; neither supplies a completion time |
| Example workspace (synthetic) | Notification worker | Completed workflow spanning two sessions; 38m 20s elapsed |
| Commerce examples (synthetic) | Inventory sync | Completed feature, three stages, three units, current review, passing checks; 1h 15m elapsed and 8m approval waiting |
| Commerce examples (synthetic) | Customer portal | Two units working in parallel after shared contracts, with integration still unobserved |
| Identity examples (synthetic) | Account recovery | Rejected gate, changes-requested review, second code-generation attempt, failed check followed by a pass; revision remains open |
| Data platform examples (synthetic) | Partner data import | Failed blocking sensor, paused validation unit, parked workflow, ended session |
| Data platform examples (synthetic) | Report export | Three sessions, a recorded 2h park, 4h total elapsed, 8m 30s approval waiting; another session gap is not inferred to be a pause |
| Data platform examples (synthetic) | Partial audit import | Missing lifecycle starts, unpaired sensor result, unavailable elapsed time, exclusion from completed timing aggregates |

In **Timing reports**, compare the completed examples and inspect which workflows are excluded. In **Audit**, open evidence behind an interval or a quality observation.

Example timestamps are fixed on September 29, 2026 so repeated seeding preserves workflow and event identities. Open examples show age at capture relative to that date. These histories do not advance by themselves. New real milestones appear automatically when a connected AIDLC source writes them and the dashboard is running.

Rerunning `bun run demo:audit` restores the generated example files and recollects them without duplicating workflows or events. Keep edits and experiments in a separate source file if you want to preserve them.

For real sessions, connect an existing intent's audit directory through **Sources & collection → Connect source**. A new real AIDLC session is useful when you have actual work to perform; it is not required to explore dashboard features.
