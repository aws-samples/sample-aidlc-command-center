# Take a tour of the Engineering view

[Command Center](../../README.md) › [Engineering](../README.md) › Tour · [Guide](guide.md) · [Portfolio tour](../../portfolio/docs/demo.md)

Start the demo, then follow this tour in your browser. From the **repository root**:

```sh
bun install --frozen-lockfile --registry=https://registry.npmjs.org
bun run demo:engineering
```

The launcher builds the interface, seeds the demo, and opens Engineering. For both views, use `bun run demo` and choose Engineering in the shared header.

The demo has three illustrative AIDLC workspaces with 18 intents. Everything in it is synthetic: the names, files, decisions and token counts are made up for the tour. Timestamps are relative to first seeding. Restarting preserves demo settings and files; use `bun run demo:engineering --data .data-demo-fresh` for a fresh copy. The screenshots come from that demo in the light theme; times and dates will differ on your machine.

The launcher keeps the demo apart from your own settings: everything you change in the demo is saved to `.data-demo/engineering-demo/dashboard.json`.

## 1. See what needs you

Open **Home**. The **Needs you** strip at the top lists every open gate and unanswered question across all workspaces, oldest first. In the demo, **card-tokenization** has had a gate open in Application Design for about 40 minutes, and **offline-sync** has two unanswered questions in Requirements Analysis. The **2 needs you** button in the header shows the same count from any screen.

Choose **open →** on either row to go straight to that stage. Each card repeats the reason in its own status line, so you can also scan the cards: **? waiting on you**, **● active**, **◌ idle**, **■ ended**, or **✓ done**.

![Home with the Needs you strip, status chips, and intent cards for the field-ops-app and payments-platform workspaces.](images/home.png)

## 2. Find work at scale

The demo has 18 intents, so Home switches to the **Compact list** automatically once more than 15 are visible. Choose **Cards** or **Compact list** to override that, or **auto** to go back.

Use the status chips to narrow the list (for example, **Ended 4**), type in **Filter** to search names, stages and units, and use **Sort** and **Group** to reorder. The **warehouse-pipelines** workspace holds 13 lightweight intents; its completed ones fold under **Show 3 completed**. The lines under the toolbar show which folders the dashboard is watching, including an empty **sandbox** root with no projects yet.

![Home as a compact list: one row per intent with status, phase, stage, planned stages, units, tokens and last activity.](images/home-compact.png)

The **☀ / ☾ / Auto** switch in the header changes the theme. Status is always a glyph and a label as well as a colour, in both themes.

![The same Home in the dark theme.](images/home-dark.png)

## 3. Open an intent

Open **payments-platform → refund-automation**. The header shows **13 of 16** planned stages done, with **4 skipped by scope**: skipped stages never count toward progress. The phase stepper shows Construction running, and the rail on the left lists the three Construction units.

The agent is working on **ledger-sync · code-generation** right now, so the Story ends with **now · agent working…**. Below it, **Artifacts from this unit step** links each file the agent wrote.

![refund-automation with its KPIs, phase stepper, unit rail and the live Story of ledger-sync code generation.](images/intent.png)

## 4. Read the Story and replay it

Choose **Inception** in the phase stepper, then **application-design** in the rail. Its row says **1 redo**: the team jumped back from Units Generation to split the ledger writes into their own unit.

The Story shows the stage's outcome (agent time, calendar time, **2** iterations, the last review verdict and the stage's tokens), then every event in order: the decision, the first review and approval, the redo, the second review, and the final approval with the reviewer's note. Choose **Group by type** to sort the same events by kind.

To replay, click a point on the scrubber bar under the KPIs. The Story then shows only the events recorded by that moment, while the counts above stay current. Use **←** and **→** to step through events, and click the right edge of the bar to return to live.

![The application-design Story with its outcome KPIs and the full sequence of events, including the redo.](images/intent-story.png)

## 5. See every decision

Open **Decisions**, choose **show whole intent**, then **Collapse to answers**. Each questions file is one group. In Feasibility, **Q1** was a multi-select answered **C, D**, and **Q2** was answered with **X. Other** in the team's own words. The approval that closed the stage follows the questions.

Expand **Agent decisions** to see what the agent asked in chat. **Questions 4–5** was one batched ask with two questions, and each answer is matched to its own option. The Application Design ask was answered in free text that matches none of the options, so it is shown verbatim as the **Recorded answer** instead of being guessed.

![Decisions with collapsed questions, a multi-select answer, an Other answer, and agent decisions including a batched ask and a verbatim answer.](images/decisions.png)

## 6. Open artifacts and reviews

Open **Artifacts** and choose **show whole intent**. The tree mirrors the intent's folder by phase, unit and stage; a blue **●** marks a file written in the last 10 minutes. Select **code-summary.md** under **ledger-sync / code-generation** to read it with its provenance: the stage that produced it, the lead agent, when it was created, and how many writes the audit recorded.

![The artifact tree with the ledger-sync code summary open beside it.](images/artifacts.png)

Open **Reviews** and choose **show whole intent**. It shows **10 READY** and **2 NOT-READY** verdicts, findings by severity, and the stages that had no review. In **Findings**, the code-generation findings come from a resolution table: the Critical and the Major one show **✓ resolved**, and the Minor one shows **NOT-RESOLVED**. Findings without a recorded status show **—**. Select a verdict to open that stage's Story, or a finding to open its artifact.

![Reviews with verdict counts, findings by severity, recent verdicts, and findings with their resolution status.](images/reviews.png)

## 7. Units, learnings, timeline and tokens

Open **Units**. **refund-api** is built and tested. **ledger-sync** is running code generation. **notification-worker** has an **inferred** Functional Design cell: it has a READY review and an artifact but no unit events, so the dashboard marks it inferred instead of done. Its NFR Requirements cell is **paused**, waiting on a sign-off.

![The Units matrix with done, running, inferred and paused cells.](images/units.png)

Open **Learnings**. The five rules this space learned are listed with the stage that taught them, and the agents' notes from each stage's `memory.md` (open questions, deviations, tradeoffs and interpretations) follow below.

![Learnings with rules learned per stage, the rule list, and agent notes from stage memory.](images/learnings.png)

Open **Timeline** and choose **show whole intent**. Each stage and unit is a bar from its first to last event. The dotted lines are compressed idle gaps, including the night the intent was parked; the markers below show gates, asks, parks and NOT-READY reviews. Switch to **Wall clock** to see real elapsed time.

![The timeline with stage and unit bars, compressed idle gaps, and markers for gates, parks and NOT-READY reviews.](images/timeline.png)

Open **Tokens**. It shows input, output and cache tokens from the workspace's usage ledger, broken down **by phase**, **by stage**, **by model** or **by agent**. Token counts are all it shows: no costs or estimates. Open **warehouse-pipelines → usage-metrics-export** to compare: that workspace's harness records no ledger, so its tokens show **—** with the reason.

![The Tokens lens with input, output and cache totals and the by-phase breakdown.](images/tokens.png)

## 8. Manage workspaces

Choose **⚙** in the header to open **Workspaces & settings**. To add a local folder, use **Add a project folder** at the top: choose **📁 Choose a folder…** or paste a full path. A folder with its own `aidlc/` is added as a single project; any other folder is watched as a folder of projects, so every AIDLC project inside it (and every new one) is listed. The confirmation says which it was and offers **Undo**.

The demo's settings cover every kind of entry:

| Table | In the demo |
| --- | --- |
| **Folders of projects** | `workspaces/`, with its three projects, and an empty `sandbox/` root that finds nothing yet |
| **Single projects** | `retired-billing`, which no longer exists, so it shows **⚠ not found** with **Locate…** |
| **Remote repositories** (under **More settings**) | Two saved URLs, one GitHub and one GitLab-style; they are saved only and never fetched |
| **Hidden** | `legacy-reporting`, a project that exists under the root but is not shown on Home |

Changes are saved as you make them; there is no Save button. The dialog always names `~/.aidlc/dashboard.json`, but because the demo was started with `--config`, its changes go to `.data-demo/dashboard.json`. Tick rows to act on several at once, and use **Undo** if you remove something by mistake.

![Workspaces & settings with discovery roots, a missing pinned folder, saved repository URLs and a hidden project.](images/settings.png)

## 9. Watch it live

Leave the server running and open a second terminal in `engineering/`:

```sh
bun run demo:live .data-demo/engineering-demo
```

Every four seconds it appends one entry to **refund-automation**'s audit, and prints what it wrote: a unit starts, an artifact is written, a review comes back READY, the agent asks a question and it is answered, a gate opens and is approved, and the unit completes. Then it repeats. Watch **Live activity** on the right fill in, the **needs you** count change while the gate is open, and the intent's Story follow along. Press **Ctrl+C** to stop.

![Home while demo:live runs: a third Needs you item for refund-automation's gate, and the live activity rail listing the new events.](images/live.png)

## 10. See what needs fixing

Choose **Health** in the header. Its badge counts what needs fixing across every workspace: open hard stops and failures, plus refusals that repeat three or more times or are terminal. The summary chips split the open items by group (**🔴 Hard stop**, **🟠 Failure**, **🟡 Refused**, **⚪ Bypass**, and **☑ Accepted at gate** for non-blocking checks that still failed when their stage passed its gate, listed but not counted) and count the **✓ Resolved** ones; click a chip to filter. In the demo:

| Group | In the demo |
| --- | --- |
| **🔴 Hard stop** | **usage-metrics-export**: its hooks stopped firing about 35 minutes before the workflow last advanced, so AIDLC would refuse to go on. **card-tokenization**: a guard refused the same review three times and has no remedy the agent can run, so it is waiting on a person (the fix is AIDLC's own remedy text). |
| **🟠 Failure** | **refund-automation**: an internal error (`ENOENT: …`), a sensor that did not run (`tool-unavailable`), a verification run that aborted (`SIGABRT`, with the last lines it printed), and hook drops, where a hook swallowed a failure and let the call through (a lost audit row, a sensor subprocess that failed). **technician-scheduling**: an unattended run that stalled at the Stop hook's cap, a verification checkpoint that crashed mid-run, and a check that reported findings. |
| **🟡 Refused** | Commands AIDLC refused as designed, such as a call with the wrong arguments. |
| **⚪ Bypass** | A guard that was switched off, and a guard that stood aside for a reviewer subagent three times. |
| **✓ Resolved** | A check that failed and then passed, an invalid state at compaction that recovery repaired, and an orphaned marker AIDLC cleaned up. |

Below the log, the **Hooks** table lists each hook with the event it runs on (**Pre**, **Post**, **Stop**, **SessionStart** and so on), when it last ran, its state and its drops. Healthy rows are folded away; choose **show all … hooks** to see every one. A record whose hooks all stopped is one row. Only each workspace's active intent (its `active-intent` cursor) can be a hooks hard stop: the other intents show "no heartbeats here — normal for a clone or another machine", as information. A guard refusal that AIDLC both recorded and logged appears once, with the log entry as evidence. The note above it is there on purpose: AIDLC does not record a hook that crashes, so the page can only show crashes when you turn on **Read hook failures from Claude Code transcripts** in **Workspaces & settings**, or set `AIDLC_HOOK_TRACE_DIR` before starting your harness.

Below the toolbar (**Find an issue**, **Time range**, **Workspace**, **State**) and the group chips, the page is an issue log: **Recorded issues**, newest first, on the left, and the selected entry's detail on the right. Each row shows when it was recorded (in your local time zone, named under the list), its group, the issue in plain words with its stage and unit (or hook and phase) underneath, the workspace and intent, its state (**○ Open**, **✓ Resolved** or **☑ Accepted at gate**) and how many identical occurrences were folded into it. Click a row, or move with **↑**/**↓** (or **←**/**→**); **Enter** opens that intent's **Issues** tab at the entry, **Space** ticks it and **Esc** clears the ticks. **Download CSV** and **Copy report** take the ticked rows, or every visible row when none is ticked; both are built in your browser.

The detail panel shows the workspace, the intent (a link to it), the stage and unit (dotted when inferred) and the hook and phase or tool; the **Original message** in AIDLC's words; how often and when it was recorded and whether it recovers; then **Cause (from the records)**. A cause is only ever what AIDLC wrote down: a sensor's findings from its detail file, the note of a check that did not run, a guard refusal's blocked action, invariant, codes and remedies, a crashed command's errno, a checkpoint's exit code, signal and the last lines of its output, a hook drop's own line, the heartbeat and stage times behind "hooks not running", or the Stop hook's block count against its cap. When there is no such record, it says **No cause recorded — AIDLC wrote only the message above.** Under it are the **Recorded remedy** (labelled **AIDLC** when it is AIDLC's own text, **Hint** when it is a short documented hint), the **Resolution**, and the **Source evidence**: the exact lines of the audit entry (or file) with their real line numbers, the entry's first line in the failure colour, and the supporting files AIDLC wrote with it. **Open audit file** and **View file →** open them read-only at that line.

In the demo, select **Type check failed** (technician-scheduling): its cause lists the three type errors from the sensor's detail file, and the detail file is listed as a supporting file.

![The Health page as an issue log: the toolbar, group chips, recorded issues newest first and the selected entry's detail with its cause and source evidence.](images/health.png)

![A failed type check: the findings AIDLC recorded, the audit entry with its line numbers, and the sensor's detail file as a supporting file.](images/issue-cause.png)

![A supporting file opened read-only from View file.](images/issue-file.png)

Open **refund-automation → Issues**. It is the same log for one intent: the second column is the stage instead of the workspace, and the intent's hooks are below. The tab's count is what needs fixing in this intent. On **Timeline**, the **✗ issues** lane marks the same open items at the time they happened; click a mark to jump to it here.

![The Issues tab of refund-automation with an internal error selected: its ENOENT, the command that crashed, and the audit lines it was read from.](images/issues.png)

Both views follow the theme: here is the Health page, the cause view and the Issues tab in dark.

![The Health page in the dark theme.](images/health-dark.png)

![The cause view in the dark theme.](images/issue-cause-dark.png)

![The Issues tab in the dark theme.](images/issues-dark.png)

When you are ready for your own work, see [Run it](../README.md#run-it).

## Common startup questions

| Symptom | What to do |
| --- | --- |
| `bun: command not found` | Install [Bun](https://bun.com/docs/installation) 1.3.14 or later, open a new terminal, and check `bun --version`. |
| The browser shows **Not found** | Run `bun run demo:engineering` from the repository root; it builds the UI automatically. If using the original CLI directly, run `bun run build:engineering` first. |
| Home shows your own projects instead of the demo | Use `bun run demo:engineering`. `bun run start:engineering` uses your own `~/.aidlc/dashboard.json`. |
| Nothing is **active** | The active intent goes idle two minutes after its last event. Keep `bun run demo:live .data-demo/engineering-demo` running, or choose a fresh demo directory. |
| `demo:live` says there is no seeded demo | Start `bun run demo:engineering` first, then point `demo:live` at `.data-demo/engineering-demo`. For custom demo data, use its `engineering-demo` child. |
| `demo` refuses the folder | Choose a new or empty `--data` folder. Existing unrelated files are kept. |
| The browser does not open | Copy the URL the server prints, including its `?t=…` token. After one visit the plain URL works in that browser; other requests without the token are refused. |

## Refresh these screenshots

For maintainers: the capture script drives your installed Google Chrome over the DevTools protocol, as the smoke test does; it needs no other dependency. Seed into a short neutral folder so no personal path appears in the images, and capture straight away, while the demo's active intent is still active:

```sh
# Terminal 1, from the repository root; use a fresh directory
bun run demo:engineering --data /tmp/aidlc-demo-capture --no-open
```

```sh
# Terminal 2, from engineering/, with the URL the server printed
bun run capture "http://127.0.0.1:<port>/?t=<token>"
```

The script checks that the server is showing the seeded demo (its three workspaces, more than 15 intents, and an active intent) and fails otherwise. It writes the PNGs to `docs/images/` at 1440 pixels wide in the light theme, plus `home-dark.png`, `health-dark.png`, `issue-cause-dark.png` and `issues-dark.png`, and fails on any page error. It captures in the UTC time zone, so no image carries the capturing machine's own. Every shot is read-only except the last: for `live.png` it runs `demo:live` for six entries. Set `CHROME` if Chrome is installed somewhere else. Inspect every image before you commit it.
