# AI-DLC Command Center

AI-DLC Command Center is a local web dashboard for browsing AI-DLC state, audit logs, memory, and knowledge in Git workspaces.

- **Engineering view:** inspect a workspace's current stage, audit history, decisions, and open questions.
- **Portfolio view:** follow committed delivery and learnings across repositories.

Both views use React and build automatically at launch. Command Center does not call AI models; displayed model names come from workflow records. The local-workspace setup makes no AWS service calls.

## Quickstart

You need **Git**, **[Bun 1.4.0](https://bun.com/docs/installation)** on your `PATH`, and a local Git workspace containing AI-DLC files.

### 1. Clone and install

```sh
git clone https://github.com/aws-samples/sample-aidlc-command-center.git
cd sample-aidlc-command-center
bun --version
```

Check that Bun reports `1.4.0`. From the clone's root, run the installer for your platform:

**macOS, Linux, or WSL**

```sh
sh install.sh --no-install-bun
```

**Windows PowerShell**

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\install.ps1 -NoInstallBun
```

The installer sets up both views and adds the `command-center` launcher. The commands below run directly from the clone.

### 2. Connect a workspace and start both views

From the clone's root, run these commands with your workspace's full path. In PowerShell, use a path such as `C:\projects\my-project`.

```sh
bun run aidlc-dashboard connect --repository "/absolute/path/to/workspace"
bun start --pin "/absolute/path/to/workspace"
```

`connect` imports committed records into Portfolio and tracks the repository's current branch; use `--branch <branch>` to select another. `--pin` adds the workspace to Engineering. Repeat `connect` for each repository and `--pin` for each workspace.

Portfolio opens in your browser. Use **Engineering / Portfolio** in the header to switch views, or open the URLs printed in the terminal. Use the complete Engineering URL, including its access token.

Keep the terminal running. Press **Ctrl+C** to stop both views.

### 3. Run one view when needed

After stopping the app, choose one command from the clone's root:

| View | Command |
| --- | --- |
| Engineering | `bun run start:engineering --pin "/absolute/path/to/workspace"` |
| Portfolio | `bun run start:portfolio` |
| Both | `bun start` |

## Working with your data

Engineering reads local files, including uncommitted changes. Portfolio reads committed records from each connected repository's tracked branch. Commit new workflow records to make them available at the next repository sync.

Adding a workspace to Engineering does not connect it to Portfolio; use both setup commands above.

See the [Engineering guide](engineering/docs/guide.md) and [Portfolio guide](portfolio/README.md) for details.

## Security

Both views bind to `127.0.0.1` by default; Engineering is restricted to localhost.

> [!WARNING]
> Read this before you run Portfolio with `--host 0.0.0.0`. That makes it reachable from every network your machine is on, and it serves workflow records from every connected repository to anyone who holds a valid token. Portfolio refuses to start that way unless you pass `--auth-file` and an HTTPS `--public-origin`, but it does not terminate TLS itself, and it has no single sign-on: access is controlled only by the tokens in your `users.json`. Prefer keeping it on `127.0.0.1` behind a TLS reverse proxy on the same host. Follow the [deployment guide](docs/deployment.md) and read the [threat model](THREAT_MODEL.md) first.

The local-workspace quickstart requires no repository-provider credentials. Command Center does not request or store AWS or model credentials. Keep the complete Engineering access URL private.

Report vulnerabilities as described in [SECURITY.md](SECURITY.md).

## Documentation

- [Install and launch options](docs/linked-views.md)
- [Terminology](docs/terminology.md)
- [All documentation](docs/README.md)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## License

Licensed under MIT-0. See [LICENSE](LICENSE).
