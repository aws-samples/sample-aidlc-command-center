<!-- Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. -->
<!-- SPDX-License-Identifier: MIT-0 -->

# Threat model

AI-DLC Command Center is a dashboard you run on your own machine. It reads
files from git workspaces you point it at and serves them as web pages. This
document describes what it trusts, what it does not, and where the risk sits.

## What it does and does not do

The app reads local files and git repositories and serves HTML and JSON over
HTTP.

It does not call AWS. There is no AWS SDK in the dependency tree, and it creates
no cloud resources. It does not ask for AWS or model credentials.

The only outbound network traffic comes from Portfolio repository connections
you set up yourself. To sync a connected repository, Portfolio calls that
provider's API (GitHub, GitLab, Bitbucket or Azure DevOps, or the self-hosted
GitHub or GitLab host you configure) and fetches the repository with `git`. The local-workspace quickstart makes no
outbound calls.

When you connect a repository through a provider's OAuth sign-in, Portfolio
stores the provider token on disk in the data directory, encrypted with
AES-256-GCM. The key is `provider-secrets.key` in the same directory, created
with `0600` permissions. Anyone who can read the data directory can decrypt
those tokens, so protect it like a credential store and grant the OAuth
application only the read scopes it needs.

Runtime dependencies are `react`, `react-dom`, and `jose`. Everything else in
`package.json` is build or test tooling.

## Trust boundary

Both views bind to `127.0.0.1` by default. Engineering only ever listens on
localhost. Portfolio listens on another interface only when you pass `--host`
yourself, and it refuses to start on a non-loopback address unless you also
pass `--auth-file` or `--sso-config`, and an `https://` `--public-origin`.

It reads only the workspace paths you configure. One person runs it for
themselves, or a team runs a shared Portfolio with per-user access tokens.

Everything inside a configured workspace is trusted as data. Everything outside
one is unreachable by design.

## Risks and what handles them

### Reading outside the configured workspaces

An attacker who can influence a path the app discovers could try to walk out of
the workspace root and read arbitrary files. Containment is enforced in code
and asserted in `engineering/tests/containment.test.ts`, which checks that
discovered paths cannot escape the roots the operator set.

### Hostile content in the files being read

The app parses markdown and JSON that AI-DLC wrote. If someone plants
instructions in one of those files hoping the dashboard will act on them,
nothing happens: extracted text is rendered as data and never interpreted as a
command. Markdown is escaped before display.

### Unauthorized access to a shared Portfolio

Shared Portfolio access uses per-user bearer tokens listed in the file you pass
with `--auth-file`. The file stores only the SHA-256 hash of each token, plus
the user's role (`viewer`, `reviewer`, or `admin`) and the projects they can
see. The server re-reads it on every request, so removing a user or rotating a
token takes effect immediately. A user signing in through the browser gets an
`HttpOnly`, `SameSite=Strict` session cookie that page scripts cannot read, and
state-changing requests need a CSRF token. Project membership is checked on
every request, and these rules are covered by `portfolio/tests/server.test.ts`.

Portfolio can also sign people in with an OpenID Connect identity provider
(`--sso-config`; see [single sign-on](portfolio/docs/single-sign-on.md)). It
uses the authorization code flow with PKCE and a nonce. The `state` is single
use, expires after 10 minutes, and is bound to the browser that started the
sign-in by an `HttpOnly` cookie, so a sign-in link cannot be completed in
another person's browser. ID tokens are verified against the IdP's published
keys, issuer, audience, nonce, and issue time. Group-to-role mappings are
re-read on every request, so removing a mapping ends access immediately; group
changes made in the IdP apply at the next sign-in. A user in no mapped group is
refused. The client secret file must not be readable by other OS users.
Signing out does not end the IdP session. These rules are covered by
`portfolio/tests/sso-server.test.ts` and `portfolio/tests/oidc.test.ts`.
Portfolio does not support SAML directly.

Portfolio does not terminate TLS. Anyone who holds a token has that user's access until
you remove it, so hand tokens out over a private channel. Put a TLS reverse
proxy in front of a shared Portfolio, as described in
[the deployment guide](docs/deployment.md), so tokens and cookies never cross
the network in clear text. Requests whose `Host` header is neither loopback nor
the public origin are rejected.

Without `--auth-file` or `--sso-config`, Portfolio runs in local mode with no sign-in, which is
why it refuses to bind to a non-loopback address in that mode.

### HTTP surface abuse

Header handling, response shaping, and behaviour on unreadable or malformed
paths are covered by `engineering/tests/server.security.test.ts` and
`engineering/tests/hardening.test.ts`. Unreadable files log a warning and fall
back to defaults rather than crashing or leaking a stack trace.

### Vulnerable dependencies

`bun audit` runs against the dependency tree and currently reports nothing.
Because the runtime set is three packages, the exposure a user actually carries
is small; most of the tree is build and test tooling that never ships.

## Running it safely

Keep the default `127.0.0.1` binding unless you have a reason to change it. If
you share Portfolio with a team, keep it on loopback behind a TLS reverse proxy
on the same host rather than binding to `0.0.0.0`, and give every person their
own token or use single sign-on. Point it only at workspaces and repositories you own, and restrict
who can read the data directory. Treat local mode as readable by anyone who can
reach the port.

## Reporting a problem

See [SECURITY.md](SECURITY.md). Please do not open a public issue for a
suspected vulnerability.
