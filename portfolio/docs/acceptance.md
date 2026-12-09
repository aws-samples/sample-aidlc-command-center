# Original portable reporting acceptance reference

[Command Center](../../README.md) › [Portfolio](../README.md) › Acceptance checks

This document records the original portable reporting work. The current leadership release is described in the README, with its current verification receipts in `portfolio/qa/`. Learnings is excluded from the leadership release.

| PRD scenario | Implemented verification |
| --- | --- |
| AC-01 Local to dashboard | Register/capture/collect path and real calculator audit; browser navigation uses collected data |
| AC-02 During work and completion | Manual, milestone, and timer tests; session end independent of completion |
| AC-03 Historical and resumed work | Multiple workflow runs, moved checkout, native discovery, and session continuation tests |
| AC-04 Calculator benchmark | Checked against supplied audit; raw audit excluded from shared test fixtures |
| AC-05 Rework and concurrency | Revalidation, rejection/reopen, repeated stages, parallel gates, and interval unions |
| AC-06 Capture and delivery | Closed-block capture, partial writes, stable read, symlink rejection, pending/checksum-repair cases |
| AC-07 Duplicate/conflicting inputs | Idempotent delivery, late subset protection, divergence, dominating export, preserved publication |
| AC-08 Portfolio/navigation | Complete-result pagination and project filters; browser click-through checks |
| AC-09 Units/plans | Populated mapping, dependencies, plan revisions, repeated unit attempt support; no inferred completion percentage |
| AC-10 Checks/gates/reviews | Verified pass, failure, unavailable tool, budget exception, open gates, and stale artifact review |
| AC-11 Session and source evidence | Independent session endings, explicit pauses, incomplete sessions, artifact revisions, and source metadata |
| AC-12 Evidence/permissions | Scoped counts, details, events, reports, CSV, API, revoked membership, and source administration |
| AC-13 Freshness/recovery | Separate freshness observations, retained publication, retryable delivery, transactional rebuild |
| AC-14 Contract completeness | All evidence families represented; raw-field rejection, coverage states, unknown symbols, unusable clocks, arithmetic validation |
| AC-15 Usability/operations | Automated local reference performance, Chrome checks, clean-start path, operations instructions; human pilot targets remain unmeasured |

Remaining release validation includes:

- Five-user status/evidence-finding pilot and measured clean-install onboarding time.
- Validation of [single sign-on](single-sign-on.md) against each customer's identity provider, and production deployment.
- Explicit support certification for additional source versions, harnesses, operating systems, and browsers.
- Customer field-policy review, operational ownership, backup/retention decisions, and representative workload testing.
- Native planning adapters beyond the documented `aidlc-plan/v1` mapping, and optional authorized resolvers for external artifact/source-operation links.

See `portfolio/qa/` for measured outcomes and the scope of each check. No customer raw audit is bundled into public fixtures.
