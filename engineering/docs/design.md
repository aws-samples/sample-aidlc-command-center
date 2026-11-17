# AI-DLC Command Center — Engineering View (design)

[Command Center](../../README.md) › [Engineering](../README.md) › Design

**Status:** approved in brainstorm 2026-10-02. **Branch:** `feat/command-center` (from `main`).
**Scope of this spec:** the Engineering view, end to end, demoable against live local data.
The Leadership view is phase 2; its decisions are recorded in §10 so the architecture fits it.

---

## 1. Purpose

An engineer may run several AIDLC workspaces and intents at once from the terminal. The
Command Center is a local, read-only website that shows all of them in one place, live:
what needs the human now, where each intent is in the lifecycle, and — for review — every
decision, artifact, review, learning and timeline, reconstructed from files AIDLC already
writes. It adds no infrastructure and writes nothing into any project.

## 2. Constraints

1. **Read-only.** Never writes inside an `aidlc/` folder. The only file it writes is its own
   config (§7).
2. **No extra resources.** A local process that exists only while the dashboard is open.
   No database, no daemon, no hosted service, no AI calls, no outbound network in phase 1.
3. **Reads only what AIDLC writes** (audit shards, state, registry, questions files, review
   records, memory, usage ledger, artifacts, stage graph).
4. **Light and dark themes**, `☀ / ☾ / Auto` (Auto follows the OS). Every mockup and screen
   is designed for both.
5. **Honesty over estimation** (§6).

## 3. Delivery and stack

- A self-contained app in `command-center/` at the repo root: **Bun + TypeScript** server,
  **React + Vite** UI. The UI is built to static assets the server serves.
- Started by **`/aidlc dashboard`** (and `aidlc dashboard` in a shell), which launches the
  server on `127.0.0.1`, prints the URL, and opens the browser. During development:
  `bun command-center/bin/dashboard.ts`.
- Flags: `--port <n>` (0 = ephemeral, default), `--no-open`, `--root <dir>` / `--pin <dir>`
  (add to config for this run), `--json` (print `{url,port}`).

## 4. Architecture — eight units

| # | Unit | Responsibility | Interface |
|---|---|---|---|
| 1 | **Source** | Reach files | `list(prefix)`, `read(path)`, `stat(path)`, `watch(prefix, cb)`. Phase 1: `LocalFolderSource`. Phase 2 adds git-host adapters (no `watch`, adds `lastCommit()`). |
| 2 | **Discovery** | Find AIDLC projects | Input: config roots, pins, hidden. Output: workspaces (folders containing `aidlc/`). Re-scans roots on change (depth-limited, skips `node_modules`, `.git`, `dist`). |
| 3 | **Parsers** | One pure function per file type | audit shards; `aidlc-state.md`; `intents.json`; `*-questions.md`; review-record JSON (+ embedded `## Review` fallback); learnings (`cid:` lines + `RULE_LEARNED`); stage `memory.md`; `usage-ledger.json`; `stage-graph.json`. |
| 4 | **Stage catalog** | Stage → phase, name, lead agent, order | From the **project's own** `<harness>/tools/data/stage-graph.json` (`.claude`, `.kiro`, `.codex`, `.cursor`, `.aidlc`, …). Unknown → audit order, "phase unknown". |
| 5 | **Model builder** | Rebuild each intent | Phases, stages, units, needs-you items, story events, decision groups, artifacts with provenance, reviews, learnings, tokens, liveness. |
| 6 | **Server** | Localhost HTTP | `GET /api/home`, `GET /api/intent/:ws/:space/:intent`, lazy `GET /api/intent/…/{decisions,artifact,reviews,learnings,timeline,tokens}`, `GET /api/stream` (SSE deltas), config endpoints. |
| 7 | **UI** | Screens (§5) | React; themes via CSS variables. |
| 8 | **Config** | Persisted preferences | `~/.aidlc/dashboard.json` (§7). |

Units 3–5 are pure and unit-tested; Source and Server are thin.

## 5. Screens

### 5.1 Site chrome
68 px header: logo + "AI-DLC Command Center" / "Engineering view · local"; nav **Home ·
Learnings · Workspaces · Leadership (soon)**; search (⌘K: intents, stages, decisions);
**Needs-you pill**; `☀ / ☾ / Auto`; settings. Sub-bar: breadcrumb, freshness label
(`● LIVE · 2s ago` / `◌ IDLE · last event 3h ago` / `⏸ REPLAY · <time>` / `Disconnected —
reconnecting`), live-rail toggle. Tab title carries the needs-you count: `(2) AI-DLC …`;
favicon badge likewise. Alerts are **in-app only** (no OS notifications).

### 5.2 Home (attention-first)
1. **Needs you** strip — every open gate, question batch and plan approval across all
   intents, oldest first, with wait time; click → that intent at that moment.
2. **Workspace groups** — "Discovered under <root>" and "Pinned". One card per intent:
   name, title, status (`● active` / `◌ idle` / `? waiting on you` / `⏸ parked` / `✓ done`),
   current phase · stage · unit, five mini phase bars, "**13 of 21 planned stages · 11
   skipped** · units 2/18 · tokens 638M in", inline needs-you line.
3. Per workspace: **"What AIDLC has learned here"** strip (space-level rules count + one).
4. Error cards: `⚠ Folder not found` (Locate… / Hide / Remove), `⚠ Partial`, "Initialized,
   no intents yet".
5. Right **live rail** (collapsible): Needs you + merged live activity, newest first.

### 5.3 Focused intent
- **Header:** name, title, chips (workspace, scope, depth, started, autonomy toggles);
  KPIs: Progress (done ÷ planned, skipped shown), Units, Agent time, Reviews (READY /
  NOT-READY), Tokens.
- **Time scrubber:** phase-coloured segments over compressed time; idle gaps > 2 h marked
  `┆┆`. Click = replay that moment (view frozen to events ≤ t, "Back to live ▸"). Right edge
  label shows LIVE or IDLE truthfully.
- **Phase stepper:** five steps, always visible, each with count and progress bar
  (Construction counts units). Selecting a phase scopes the rail **and every lens**.
- **Rail:** stages of the selected phase (skipped struck through, redo count). Construction
  lists units by batch; a unit expands into its seven construction stages.
- **Lenses** (tabs): Story · Decisions · Artifacts · Reviews · Units · Learnings · Timeline ·
  Tokens.
- **Right rail:** Needs you (this intent) + live activity (this intent).

### 5.4 Lenses
| Lens | Content |
|---|---|
| **Story** (default) | Narrative timeline of the selected stage (or unit × stage): start, questions asked/answered, artifacts drafted, review verdicts, errors, parks, redos, gate. Stage outcome header (agent time, calendar, iterations, review, tokens). Live stage shows "now · agent working…". Toggle **Group by type**. Artifact list links to the Artifacts lens. |
| **Decisions** | Grouped by questions file (stage · unit). Each question is a card listing **all options**; the chosen one highlighted with `✓ CHOSEN` (not colour alone); "X. Other" shows the free text. "Context already decided — carried forward" block. Newest group expanded; older collapse to "✓ A … +N other options ▾". Gate / plan approval closes each group. Filter chips: Questions, Gates, Plan approvals, Agent decisions, "Other" only. |
| **Artifacts** | Tree mirroring the folder on disk (● = written in last 10 min) + rendered preview (Markdown; HTML in a sandboxed iframe). Provenance chips: producing stage, agent, created, edit count, consumed-by, review verdict. Review findings anchored. "Compare versions" only when the folder is a git repo, else disabled with the reason. "Open in editor". |
| **Reviews** | Verdict counts; findings by severity (Critical/Major/Minor) with glyphs; findings table with status; click → artifact at location. Stages without a reviewer say so. |
| **Units** | Unit × construction-stage matrix: ✓ / ▶ / ? / ⏸ / — n/a / ○; cells derived without a `UNIT_*` event are marked *inferred*. |
| **Learnings** | KPIs (rules learned by layer, practices mandated/forbidden, open questions); rules-per-stage bars; ① rules learned (stage · cid · date · text · destination); ② agent notes from `memory.md` (open questions highlighted, deviations, tradeoffs); ③ practices. No "declined" count. |
| **Timeline** | Gantt per stage / unit over compressed active time (toggle wall clock); lanes for gates/asks, parks, not-ready/errors. |
| **Tokens** | **Token counts only — no dollars.** Input / output / cache; by phase · stage · model · agent. Warnings for unsplit Construction and zero cache. "Tokens not recorded by this harness" where the ledger is absent. |

## 6. Honesty rules

1. Five states never look alike: **value**, **zero**, **not recorded** (`—` + reason),
   **skipped** (struck + reason), **inferred** (dotted underline + hover explanation).
2. Every derived figure explains itself on hover.
3. No estimates, projections, health scores or dollar figures in phase 1.
4. Status = glyph + label + colour; WCAG AA in both themes.
5. When sources disagree, follow the audit and show the disagreement ("state file lags
   the audit").
6. Unparseable audit blocks are counted and listed in a diagnostics panel.

## 7. Config

`~/.aidlc/dashboard.json` — `{ version, roots[], pins[], hidden[], theme }` (phase 2 adds
`repos[]`, `teams`, `thresholds`). Written atomically on every change; no Save button.
First run with no roots/pins shows a setup screen; launching from inside an AIDLC project
adds that project automatically. Secrets (phase 2 host tokens) live in the OS keychain,
never in this file.

## 8. Data rules (the reconstruction)

| Element | Source | Rule |
|---|---|---|
| Intents | `aidlc/spaces/<sp>/intents/intents.json` + unregistered record dirs | status in-flight / complete / archived |
| Plan | `aidlc-state.md` Stage Progress (`[x] [-] [ ] [?] [R] [S]` + `— EXECUTE/SKIP`) | progress = done ÷ EXECUTE; SKIP listed separately |
| Stage status & times | audit `STAGE_STARTED/COMPLETED/AWAITING_APPROVAL/REVISING/JUMPED`, `GATE_*` | audit wins; start = **first** STAGE_STARTED; redo = STAGE_JUMPED backward count |
| Current position | `.aidlc-engine/active-directive.json` (legacy `.aidlc-active-directive.json`) + latest events | state file can lag |
| Unit × stage | `UNIT_STARTED/COMPLETED/PAUSED/RESUMED`; else artifacts present + READY `REVIEW_COMPLETED` with that Unit | inferred cells flagged |
| Needs you | open directive of kind ask / present-gate / plan approval; or `STAGE_AWAITING_APPROVAL` with no later `GATE_*` for that stage/unit | wait = directive mtime |
| Story | all audit events for stage (+unit) | fold SENSOR_PASSED, hook heartbeats into counts |
| Decisions | `*-questions.md` (`## Q…`, `- A.` … `- X.`, `[Answer]:`), timed by `QUESTION_ANSWERED`; `GATE_*`, `PLAN_APPROVAL_*`, `DECISION_RECORDED` | answer letter matched to option; free text kept |
| Artifacts | record tree (exclude dotfiles, `audit/`, state, runtime graph) + `ARTIFACT_CREATED/UPDATED` (`File`, count) + stage-graph produces/consumes | paths resolved relative to `aidlc/` |
| Reviews | `.aidlc-engine/reviews/**/<iter>.json`; fallback embedded `## Review` table | — |
| Learnings | `memory/*.md` lines with `<!-- cid:<stage>:<id> -->`; `RULE_LEARNED`; stage `memory.md` four headings | space-level |
| Tokens | `aidlc/.aidlc-sessions/usage-ledger.json` `workflows["intent:<uuid>"]`; fallback `STAGE_COMPLETED` token fields | absent → "not recorded" |
| Liveness | newest audit timestamp + `.aidlc-engine/hooks-health/*.last` + `SESSION_*` | Active ≤ 2 min; Idle; Ended |

Audit parsing: glob `audit/*.md`, split on `\n---\n`, hold back an unterminated tail,
tolerate blocks with no `**Event**` (append-raw), use the first `**Timestamp**`, merge
shards by timestamp (stable). Absolute paths inside entries are rewritten relative to the
project's `aidlc/` folder.

## 9. Live behaviour

- `fs.watch` per workspace `aidlc/` (recursive); fall back to 10 s polling where watching
  fails, and say so on the card.
- On change: re-read only the touched file; audit read incrementally from a byte cursor
  (rewind on truncation). Recompute the affected intent; push a **delta** over SSE within
  ~1 s.
- Home holds a lightweight summary per intent; intent detail and lens payloads load lazily
  and are cached by file fingerprint.
- Disconnected → banner, all live markers greyed; reconnect with backoff and resync.
- Replay is client-side: the intent payload carries the event list; the UI filters ≤ t.

## 10. Security

ARCC was queried through the `arcc` CLI fallback (`search_arcc` not registered); the search
returned no hits, so standard practice applies:
loopback bind only; per-run random token required on `/` and `/api/*` (not on static
assets); `Host` header must be `127.0.0.1:<port>` or `localhost:<port>` (DNS-rebinding);
every file read is `realpath`-contained inside a registered workspace's `aidlc/` (or the
project root for artifacts) — reject `..`, symlinks escaping, absolute paths; CSP
`default-src 'self'`, artifact HTML preview in a sandboxed iframe with no scripts; no
outbound requests in phase 1.

## 11. Phase 2 — Leadership view (decided, not built here)

Runs locally on the leader's machine; adds remote repos by URL through **Source adapters**
(GitHub/GHE, GitLab, Bitbucket Cloud/DC, Azure DevOps, Gitea; fallback: shallow
`aidlc/`-only temp fetch, deleted after read); tokens in OS keychain; "as of last push"
freshness. Zoom Org → Team → Session; teams from repo namespace with leader overrides in
the portfolio file; health from explainable rules with tunable thresholds; owner name shown
as context, never ranked; team/org aggregates only.

## 12. `/aidlc dashboard`

Register a public dispatcher route `dashboard` in `core/tools/aidlc.ts` with
`visibility: public`, `projectRequirement: optional`, `pinPolicy: active`,
`networkPolicy: forbidden` (loopback serving is not outbound), `mutationScope: machine`
(it writes only `~/.aidlc/dashboard.json`), `outputModes: human, json`. The route is
long-lived (it serves until Ctrl-C); if the registry has no lifetime dimension, add one
rather than special-casing the verb. Map it to the
command-center launcher; add the orchestrator SKILL.md handling for `/aidlc dashboard`
in each harness via `{{INVOKE}}`; assertions in `t230-dispatcher-routes`; regenerate
`dist/` and pass `bun scripts/package.ts --check`. Docs: `docs/guide/` page + README line.

## 13. Testing

- **Parsers / model builder:** unit tests over fixtures copied from the two real runs
  (trimmed; absolute paths kept to exercise rewriting). Pinned traps: SKIP denominator
  (13/21 not 13/32), first-start-not-redo-start, missing UNIT_* → inferred cells, state
  lagging the audit, unterminated audit tail, block without `**Event**`, multi-shard merge.
- **Server:** start on port 0, fetch home/intent, append an audit block to a temp fixture,
  assert an SSE delta arrives; token, Host and path-containment refusals.
- **UI:** headless-browser smoke render of Home and every lens in both themes; no console
  errors.
- **Demo check:** run against `<sample workspace root>` while a live AIDLC session
  writes; observe needs-you and story updates.
