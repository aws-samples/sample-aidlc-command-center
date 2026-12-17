# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added

- Portfolio: OpenID Connect single sign-on for a team-hosted dashboard (`--sso-config`). Authorization code flow with PKCE, a nonce, and a browser-bound single-use state; group-to-role and project mappings; works alongside `--auth-file` access tokens. See [single sign-on](portfolio/docs/single-sign-on.md).
- Portfolio README: configuration summary of flags and files.
- Engineering: each intent's header shows the settings recorded in its `aidlc-state.md` (test strategy, review override, guard policy, plan approval, summary confirmation, sensors, learnings, collaborators, project type, and the Construction checkpoint, autonomy and verification fields). Clicking a setting that has an `/aidlc` flag opens a tooltip with the command that changes it and a Copy button.

## [0.3.0]

Initial public release.

### Added

- **Engineering** view: live local AI-DLC work — sessions, decisions, issues, artifacts, learnings and token usage.
- **Portfolio** view: committed AI-DLC work across repositories — delivery, blockers, tokens, learnings and initiatives.
- Repository connections for GitHub, GitLab, Bitbucket Cloud and Azure DevOps (OAuth/SSO, GitHub App or access token), plus OIDC sign-in for Portfolio.
- One-line installers for macOS, Linux, WSL (`install.sh`) and Windows (`install.ps1`), and a shared `command-center` launcher.
- Bundled illustrative demos (`command-center --demo`).
