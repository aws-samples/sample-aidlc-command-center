# AI-DLC Command Center — Engineering view

[Command Center](../README.md) › Engineering · [Documentation](#documentation) · Other view: [Portfolio](../portfolio/README.md)

A local, read-only, live website for the person running AI-DLC. It shows every
AIDLC workspace and intent on your machine in one place: what needs you now,
where each intent is in the lifecycle, and the decisions, artifacts, reviews,
learnings, timeline and token use behind it. It rebuilds everything from the
files AIDLC already writes, so it adds no database, daemon or hosted service,
and it makes no AI calls.

Engineering and [Portfolio](../portfolio/README.md) share one [Command Center installation](../README.md).
Engineering reads local folders live; Portfolio reads audits committed to Git
across teams and repositories. You can launch Engineering only, Portfolio only,
or both. Engineering's readers, pages, and saved settings are the same in either
launch mode.

## Try the demo

From the **repository root**, install once and open the Engineering demo,
then follow the [tour](docs/demo.md):

```sh
bun install --frozen-lockfile --registry=https://registry.npmjs.org
bun run demo:engineering
```

The demo is fully synthetic: three workspaces and 18 intents in every status.
Run `bun run demo:live .data-demo/engineering-demo` from the root in a second
terminal to watch it update live. Use `bun run demo` to open both views with
their linked header, or `bun run demo:portfolio` for Portfolio alone.

## Run it

You need Git and [Bun](https://bun.com/docs/installation) 1.3.14 or later.
After the root install, run:

```sh
bun run start:engineering --root /path/to/folder/with/aidlc/projects
```

It starts a server on `127.0.0.1`, prints a URL with a one-time access token,
and opens your browser. Opening that URL saves the token in an HttpOnly cookie
and drops it from the address bar, so the plain URL works in that browser until
the token changes. Press **Ctrl+C** to stop. Folders you add with
`--root` / `--pin`, or in **⚙ Workspaces & settings**, are saved to
`~/.aidlc/dashboard.json`, so next time `bun run start:engineering` is enough.
The launcher builds the interface automatically. Use `bun start` to run both
Engineering and Portfolio in the same terminal. No second install is needed.

Full usage, flags and how to read the numbers: [docs/guide.md](docs/guide.md).
The [three launch options](../docs/linked-views.md) cover custom ports,
demo storage, and the original standalone CLI. Engineering is local-only; see
[deployment](../docs/deployment.md#remote-development-machine) for using it on a remote machine.

## What's in it

| Screen | What it shows |
|---|---|
| **Home** | A *Needs you* strip (open gates and unanswered questions, oldest first), every intent grouped by workspace, status chips, search, sort, group-by, and a compact list above 15 intents |
| **Health** | What needs fixing across every workspace, as an issue log: hard stops, failures, refusals and bypasses from AIDLC's own records, each with the cause AIDLC recorded and the exact source lines; the hooks' heartbeats and drops, and what the page cannot see (hook crashes) |
| **Intent** | Phase stepper, stage and unit rail, a time scrubber with replay, and nine lenses: Story, Decisions, Artifacts, Reviews, Issues, Units, Learnings, Timeline, Tokens |
| **Workspaces & settings** | One **Add a project folder** panel (choose a folder or paste a path; it works out whether the folder is one project or holds several), then tables for folders of projects (one row per project), single projects and hidden projects, with bulk actions and Undo; saved repository URLs and one opt-in diagnostic (read hook failures from Claude Code transcripts) under **More settings** |

Light, dark and Auto themes. Status is always a glyph and a label as well as a
colour.

## Guarantees

- **Read-only.** It never writes inside a project. The only file it writes is
  its settings file.
- **Local only.** It binds to `127.0.0.1`, requires the per-run token, checks
  the `Host` header, and makes no outbound requests.
- **Contained.** Every file read is realpath-contained inside a registered
  project; `..`, absolute paths and escaping symlinks are refused. The only
  exception is the opt-in transcript scan, which reads only AIDLC-named
  transcripts inside `~/.claude/projects/` and keeps only hook-failure fields.
- **Honest.** Unknown values show `—` with a reason, never a guess. Skipped
  stages never count toward progress. Decision answers are marked only when
  certain; otherwise your recorded text is shown verbatim.

## Layout

This folder holds only the Engineering view. Portfolio lives in `../portfolio/`;
the shared launcher and docs live at the repository root.

```text
bin/dashboard.ts   CLI launcher (flags, saved config, opens the browser)
server/            Bun HTTP server: parsers, model builders, lenses, live SSE
ui/                React + Vite app (built to ui/dist, served by the server)
tests/             bun test suites, a headless-Chrome smoke test, an opt-in real-data test
scripts/           demo seeder, live-event simulator, screenshot capture for docs/demo.md
docs/              guide, demo tour (with images/), design, implementation plan
```

## Develop

After the single root install, run these commands from `engineering/`:

```sh
bun test              # unit, model, server, live and DOM tests
bun run typecheck
bun run build:ui
bun run smoke         # headless Chrome renders every view in both themes (needs Google Chrome)
AIDLC_CC_REAL=/path/to/aidlc/projects bun test tests/real.test.ts   # read-only check against real runs
```

Test fixtures are synthetic. Never commit real project data.

## Documentation

| Guide | What it covers |
| --- | --- |
| [Tour](docs/demo.md) | Every screen of the demo, with screenshots |
| [Guide](docs/guide.md) | Workflow integration, local folders, settings, and reading the views |
| [Design](docs/design.md) | Original design |

Shared: [Install and launch](../docs/linked-views.md) · [Deployment](../docs/deployment.md) · [Terminology](../docs/terminology.md) · [All documentation](../docs/README.md)

## Origin

Built in the [AI-DLC workflows](https://github.com/awslabs/aidlc-workflows)
repository as `command-center/` and moved here so all dashboard work lives in
one repository. The `aidlc dashboard` command in AI-DLC can launch it: set
`AIDLC_COMMAND_CENTER_HOME` to this folder.
