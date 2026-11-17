# Install and launch options

[Command Center](../README.md) › [Documentation](README.md) › Install and launch

Command Center has **one installation and three launch options**. Engineering reads live local files; Portfolio reads committed repository records. Choose the perspective you need when starting it.

## Install once

### With the installer (recommended)

The installer needs Git. It installs Bun 1.3.14 or later when Bun is missing or older, clones the repository to `~/.aidlc/command-center` (`%LOCALAPPDATA%\aidlc-command-center` on Windows), runs the dependency install, and adds a `command-center` command (`~/.local/bin/command-center`, or `command-center.cmd` on your user `PATH` on Windows).

**macOS, Linux, or WSL**

```sh
curl -fsSL https://raw.githubusercontent.com/aws-samples/sample-aidlc-command-center/main/install.sh | sh
```

**Windows PowerShell**

```powershell
irm https://raw.githubusercontent.com/aws-samples/sample-aidlc-command-center/main/install.ps1 | iex
```

**Review before running, or install from a clone.** Clone first, read `install.sh` or `install.ps1`, then run it from the clone. Run from inside a clone, the installer uses that clone as it is:

```sh
git clone --depth 1 https://github.com/aws-samples/sample-aidlc-command-center.git ~/.aidlc/command-center && sh ~/.aidlc/command-center/install.sh
```

```powershell
git clone --depth 1 https://github.com/aws-samples/sample-aidlc-command-center.git "$env:LOCALAPPDATA\aidlc-command-center"; powershell -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\aidlc-command-center\install.ps1"
```

**From a fork or another host.** The installers work with any GitHub or GitLab repository URL, HTTPS or SSH. Either clone it and run the installer as above, or, where raw files are public, pipe it and pass the repository:

```sh
curl -fsSL <raw URL of install.sh> | sh -s -- --repo <repository URL>
```

```powershell
& ([scriptblock]::Create((irm <raw URL of install.ps1>))) -Repo <repository URL>
```

On GitHub the raw URL is `https://raw.githubusercontent.com/<owner>/<repo>/main/install.sh`; on GitLab it is `https://<host>/<group>/<repo>/-/raw/main/install.sh`. Hosts that require sign-in to read files need the clone form.

| Installer option | Environment variable | Effect |
| --- | --- | --- |
| `--repo <url>` / `-Repo` | `COMMAND_CENTER_REPO` | Repository to clone. Not needed when installing from a clone. |
| `--ref <ref>` / `-Ref` | `COMMAND_CENTER_REF` | Branch or tag to install or update to; default `main`. |
| `--dir <path>` / `-Dir` | `COMMAND_CENTER_DIR` | Install folder. Passing it also updates that clone to `--ref` first. |
| `--bin-dir <path>` | `COMMAND_CENTER_BIN_DIR` | Where `command-center` goes on macOS, Linux, or WSL; default `~/.local/bin`. |
| `--no-install-bun` / `-NoInstallBun` | | Stop with a message instead of installing Bun. |

After installing:

| Command | Effect |
| --- | --- |
| `command-center [launch flags]` | Same as `bun start` from the clone; all [launch flags](#launch-flags) apply. |
| `command-center update` | Fast-forwards the clone to the latest `--ref` and reinstalls dependencies. Refuses if the clone has uncommitted changes. |
| `command-center version` | Shows the installed commit or tag. |
| `command-center uninstall` | Removes the clone, including its `.data/`, after confirmation (macOS, Linux, WSL). |

If `~/.local/bin` is not on your `PATH`, the installer prints the line to add to your shell profile.

### From a clone you manage

Requires Git and Bun **1.3.14 or later**. From your clone's root:

```sh
bun install --frozen-lockfile --registry=https://registry.npmjs.org
```

The root Bun workspace includes Engineering (`engineering/`) and Portfolio (`portfolio/`). There is one root `bun.lock`, and no second install inside either folder. Rerun this install after pulling updates.

## Choose one of three options

Run one command. With the installer, `command-center` replaces `bun start` (for example `command-center --view engineering --demo`). From a clone, run these from the repository root:

| Option | Your projects | Sample demo |
| --- | --- | --- |
| **1. Engineering only** | `bun run start:engineering` | `bun run demo:engineering` |
| **2. Portfolio only** | `bun run start:portfolio` | `bun run demo:portfolio` |
| **3. Both views** | `bun start` | `bun run demo` |

Each command opens the selected view in your browser. **Both** opens Portfolio and enables the **Engineering / Portfolio** switch. The launcher starts only the selected server(s); **Ctrl+C** stops them. To change options, stop and run another command. Your data remains in place.

The three choices also work through `bun start --view engineering`, `bun start --view portfolio`, and `bun start --view both`. Add `--demo` for sample data.

### Engineering only

Engineering builds its interface automatically and opens its original standalone header and pages. It reads the same local files, uses the same parsers, and retains its existing settings.

To discover your projects:

```sh
bun run start:engineering --root /path/to/projects
# Or pin a single project:
bun run start:engineering --pin /path/to/project
```

Folders are saved in `~/.aidlc/dashboard.json`, unless `--config` or `AIDLC_DASHBOARD_CONFIG` selects another settings file. You can also add folders in **Workspaces & settings**. See the [Engineering guide](../engineering/docs/guide.md).

### Portfolio only

Portfolio opens with your saved repository connections and initiatives in `.data/`. On first run, connect your publishing repositories through **Workspaces → All workspaces → Connect your organization**. See [provider setup](../portfolio/docs/provider-connections.md).

Adding a local folder to Engineering does not connect its Git repository to Portfolio. Portfolio needs the repository and branch that publish the AI-DLC audit and supporting files.

### Both views

Both servers run in one terminal. The launcher builds the Engineering link using Portfolio's actual port and gives Portfolio Engineering's current access URL. There is no URL or token to copy between terminals.

The top row contains **Engineering / Portfolio**, search, attention, **Light / Dark / Auto**, and settings. Page navigation sits below it. Switching carries your theme and returns to the page you last visited in that view. Each view keeps its own data, search results, attention counts, and settings.

Engineering continues reading local files; Portfolio continues reading committed repository records. The switch does not copy one view's data into the other.

## Demo data

The launcher seeds only the selected demos, then starts them. Engineering's three workspaces and 18 intents live in `.data-demo/engineering-demo/`. Portfolio's local Git repositories and stored checkpoints live elsewhere under `.data-demo/`.

The datasets are illustrative and independent, so intent names and totals differ. No organization credentials, model credentials, or AI-DLC workflow installation are needed.

Restarting a demo preserves settings and initiative edits. Starting with one view and later selecting **both** seeds the missing demo without resetting the first. For a fresh copy, choose a new directory:

```sh
bun run demo --data .data-demo-fresh
```

To simulate live Engineering events, leave its demo running and use another terminal from the repository root:

```sh
bun run demo:live .data-demo/engineering-demo
```

For another demo directory, pass that directory's `engineering-demo` child instead.

## Launch flags

Add these flags to any launch or demo command where applicable:

| Flag | Effect |
| --- | --- |
| `--view engineering\|portfolio\|both` | Select the view(s); the default is both. |
| `--data <directory>` | Launcher cache and Portfolio storage. Defaults to `.data/` for projects or `.data-demo/` for demos. |
| `--config <file>` | Engineering settings file for your projects. |
| `--root <directory>` | Add an Engineering discovery root; repeatable. |
| `--pin <directory>` | Pin an Engineering project; repeatable. |
| `--port <n>` | Portfolio port, or Engineering port when running Engineering alone. Use `0` to select an available port. |
| `--engineering-port <n>` | Engineering port when running both; use `0` for an available port. |
| `--no-open` | Print the URL(s) without opening a browser. |
| `--json` | Print one ready JSON record with the selected view(s) and their URLs. Progress goes to stderr. |
| `--help` | Show commands and options. |

Project folder and config flags require Engineering. Demo mode uses its own settings and cannot be combined with `--root`, `--pin`, or `--config`.

The normal local ports are **4381** for Engineering and **4380** for Portfolio. If a default port is busy, an available port is selected automatically. An explicitly requested busy port reports an error instead. All launcher listeners bind to `127.0.0.1`.

For a long-running service whose Engineering URL should survive restarts, set `AIDLC_ENGINEERING_TOKEN_FILE` to a file that holds the access token: one line of at least 32 letters, digits, `_` or `-`, readable only by you (`chmod 600`). The launcher stops with an error if the file is missing, weaker, or readable by others. Without it, Engineering creates a new token on every start. With a fixed token, the plain Engineering URL keeps working across restarts in any browser that has opened the `?t=…` link once.

The Engineering build is cached in `<data>/.launcher/engineering-ui/`. Changes to its UI, installed dependency lockfile, Bun version, or companion URL trigger a rebuild on startup.

## Troubleshooting

| Problem | Action |
| --- | --- |
| Dependencies are missing | Run `command-center update`, or the single root install above from a clone, then retry. |
| `command-center: command not found` | Add the folder the installer printed (default `~/.local/bin`) to your `PATH`, or open a new terminal on Windows. |
| The installer cannot clone | Check the URL and your access: an SSH key for `git@…` URLs, or HTTPS credentials. |
| Bun cannot read the lockfile | Check `bun --version`; use 1.3.14 or later and install from the repository root. |
| A launcher is already using this data directory | Stop its terminal with Ctrl+C before selecting another view, or use a different `--data` directory. |
| A demo directory already contains unrelated data | Choose a new `--data` directory. The launcher leaves the existing files intact. |
| Engineering has newer information than Portfolio | Commit and publish the corresponding audit and supporting records, then sync Portfolio. |
| The browser does not open | Use the printed URL. Engineering needs its complete `?t=…` token. |

## Advanced and hosted use

The original entry points remain available after the same root installation:

```sh
# Portfolio's full server CLI, including authenticated hosting options:
bun run serve:portfolio --data .data

# Seed Portfolio without starting either server:
bun run demo:seed .data-readme

# Build and run the original Engineering CLI directly:
bun run build:engineering
bun engineering/bin/dashboard.ts --root /path/to/projects
```

For a team-hosted Portfolio, follow the [deployment guide](deployment.md#2-team-hosted-portfolio), which uses `serve:portfolio` with the [authenticated access options](../portfolio/docs/audit-reference.md#access-and-deployment). The local Engineering companion link is not exposed in shared deployments.
