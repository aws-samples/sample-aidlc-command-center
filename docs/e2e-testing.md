# AI-DLC end-to-end check

[Command Center](../README.md) › [Documentation](README.md) › AI-DLC end-to-end check · [Deployment](deployment.md)

`bun run e2e:aidlc` answers one question: does the AI-DLC installed on this machine still produce records that Engineering and Portfolio read correctly?

## When to run it

- After `aidlc update`.
- Before merging a change to either view's readers.

A full run takes about 7 to 10 minutes.

## What it needs

Git, Node, Bun 1.3.14 or later, Google Chrome, and the `aidlc` command. Without Google Chrome, set `E2E_BROWSER_CHANNEL=chromium` to use Playwright's bundled Chromium. After `bun install`, download it with `./node_modules/.bin/playwright install chromium`, which runs the Playwright version pinned in `package.json` (`@playwright/test` 1.58.2) rather than resolving a new release. No model credentials, no AWS, no network beyond what `aidlc` does on its own.

## What it does

It copies the installed release's Claude project files into a temporary folder and drives a `classic` workflow through `aidlc engine`. The script plays Claude Code, firing the project's real hooks, and plays the agent, writing each stage's files. The workflow includes one rejected gate, one sensor that fails and then passes, two units, one saved learning, and recorded token usage. Then it checks both views against what it did.

| Check | Fails when |
| --- | --- |
| preflight | `git`, `aidlc`, `node`, or the release's project files are missing, or Chrome cannot be launched (exit 2) |
| machine settings | Never fails. WARN when the machine-level `aidlc.settings.json` in the AI-DLC install folder sets a bypass, guard, disable, skip, or policy key, because it applies to the scenario too |
| scenario | AI-DLC refuses a step it used to accept: **AI-DLC's interface changed** |
| format drift | A lifecycle event or a state field the views rely on is new, renamed, or missing |
| engineering | Engineering's model disagrees with what the scenario did |
| portfolio | Portfolio's synced intent disagrees, or its own summary and delivery numbers disagree |
| browser | A key page does not show the intent, or a page error occurs |

The report is written to `qa/e2e/<version>/report.json` (gitignored). The exit code is 0 when every check passes, 1 when a check fails, 2 when preflight fails, and 130 when you interrupt the run with Ctrl-C (the table shows `run  interrupted`; an interrupt is never reported as an AI-DLC interface change).

## Reading a failure

- **scenario:** `qa/e2e/<version>/report.json` → `scenarioError` holds the engine command and its output. The engine's message names what it now expects. Update `e2e/scenario.ts` for the new contract, then rerun. A failure outside the checks themselves is recorded as `runError`.
- **format drift:** the report lists each unknown event or missing field. Teach the reader in `engineering/server/parse/` or `portfolio/src/` about it, then refresh `portfolio/src/native-events.ts`.
- **engineering / portfolio:** each mismatch shows the field, the expected value from the scenario, and the value the view showed. Fix the reader. Never change an expected value only to make the check pass.
- **browser:** open `qa/e2e/<version>/browser-failure.png`.

Use `bun run e2e:aidlc --keep` to keep the temporary project and Portfolio data for inspection; the kept paths are printed at the end, even when the run fails. The run never touches `~/.aidlc/dashboard.json`, `.data/`, or your projects.

The pure parts of the tooling have unit tests: `bun run test:e2e-tools`.

## First run

AI-DLC 2.11.1-preview.20261011.1, 2026-10-21, exit 1.

| Check | Result |
| --- | --- |
| preflight | PASS |
| scenario | PASS (14 gate approvals; units `greeting-api` and `greeting-ui`) |
| format drift | PASS |
| browser | PASS (10 pages, no page errors) |
| engineering | FAIL, two mismatches (below) |
| portfolio | FAIL, three mismatches (below) |

| Check | Field | Expected | Got | Classification |
| --- | --- | --- | --- | --- |
| engineering | `unitsComplete` | 2 | 0 | **dashboard finding**: both units keep their `build-and-test` and `ci-pipeline` cells as todo after the workflow completes. |
| engineering | `learningFound` | true | false | **dashboard finding**: the CID pattern in `engineering/server/parse/learnings.ts` expects `cid:<stage>:<hash>`, but AI-DLC 2.11 writes `cid:<intent>:<stage>:<hash>`, so Engineering parses no saved rules. This also affects real workspaces. |
| portfolio | `unitsComplete` (`delivery.unitsBuilt`) | 2 | 0 | **dashboard finding** |
| portfolio | `questionsAnswered` (`delivery.answeredQuestions`) | 3 | 0 | **dashboard finding** |
| portfolio | `stagesSkipped`, summary vs delivery | equal | summary 0, delivery 16 | **dashboard finding** |

All five are dashboard findings, to be fixed in a follow-up. None is a check bug.
