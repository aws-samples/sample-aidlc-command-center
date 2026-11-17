<!-- Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved. -->
<!-- SPDX-License-Identifier: MIT-0 -->

# Threat model

AI-DLC Command Center is a dashboard you run on your own machine. It reads
files from git workspaces you point it at and serves them as web pages. This
document describes what it trusts, what it does not, and where the risk sits.

## What it does and does not do

The app reads local files and serves HTML and JSON over HTTP. That is the whole
surface.

It does not call AWS. There is no AWS SDK in the dependency tree. It creates no
cloud resources, stores no credentials, and asks for none. Nothing you give it
leaves your machine unless you deliberately expose the port.

Runtime dependencies are `react`, `react-dom`, and `jose`. Everything else in
`package.json` is build or test tooling.

## Trust boundary

The server binds to `127.0.0.1`. It listens on another interface only when you
pass `--host 0.0.0.0` yourself.

It reads only the workspace paths you configure. There is no multi-tenancy: one
person runs it for themselves, or a team runs it behind an identity provider
they control.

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

### Session theft in the portfolio view

The portfolio view can sit behind OIDC. The flow uses PKCE, verifies ID tokens
with `jose`, and keeps sessions in HttpOnly cookies so page scripts cannot read
them. The identity provider is whatever you configure in `sso.json`; none is
hardcoded.

If you skip OIDC and expose the port anyway, anyone who can reach it sees
everything. That is your call to make, and the default binding is there so you
have to make it on purpose.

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
you do expose it, put OIDC in front. Point it only at workspaces you own. Treat
the dashboard as readable by anyone who can reach the port, because it is.

## Reporting a problem

See [SECURITY.md](SECURITY.md). Please do not open a public issue for a
suspected vulnerability.
