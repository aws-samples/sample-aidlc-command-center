#!/bin/sh
# Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
# SPDX-License-Identifier: MIT-0
# AI-DLC Command Center installer for macOS, Linux, and WSL. Works with GitHub and GitLab.
#
# From a clone (works with any Git host you can clone from, including private ones):
#   git clone --depth 1 <repo-url> ~/.aidlc/command-center && sh ~/.aidlc/command-center/install.sh
#
# Straight from a host that serves raw files publicly:
#   curl -fsSL https://raw.githubusercontent.com/aws-samples/sample-aidlc-command-center/main/install.sh | sh
#   curl -fsSL <raw-url-of-this-file> | sh -s -- --repo <repo-url>     (a fork or another host)
#
# Options (or the matching environment variable):
#   --repo <url>      Git URL to clone (COMMAND_CENTER_REPO). GitHub or GitLab, HTTPS or SSH.
#                     Not needed when the install directory is already a clone.
#   --ref <ref>       Branch or tag to install (COMMAND_CENTER_REF, default: main)
#   --dir <path>      Install directory (COMMAND_CENTER_DIR). Default: the clone this script is
#                     in, otherwise ~/.aidlc/command-center
#   --bin-dir <path>  Where the `command-center` command goes (COMMAND_CENTER_BIN_DIR, default: ~/.local/bin)
#   --no-install-bun  Fail instead of installing Bun when it is missing or too old
#
# Run from inside a clone, the installer uses that clone as it is. `command-center update`
# (or passing --dir) fetches --ref first. Local data in .data/ is always kept.
#
# Everything is wrapped in main() so a partially downloaded script never runs.

set -eu

# Used when cloning without --repo.
DEFAULT_REPO="https://github.com/aws-samples/sample-aidlc-command-center.git"
MIN_BUN="1.3.14"
REGISTRY="https://registry.npmjs.org"

say() { printf '%s\n' "$*" >&2; }
fail() { say "error: $*"; exit 1; }

version_ok() { # $1 >= $2, both dotted numeric versions
  a=$1 b=$2
  for _ in 1 2 3; do
    x=${a%%.*} y=${b%%.*}
    x=${x%%[!0-9]*} y=${y%%[!0-9]*}
    : "${x:=0}" "${y:=0}"
    [ "$x" -gt "$y" ] && return 0
    [ "$x" -lt "$y" ] && return 1
    case $a in *.*) a=${a#*.} ;; *) a=0 ;; esac
    case $b in *.*) b=${b#*.} ;; *) b=0 ;; esac
  done
  return 0
}

find_bun() {
  if command -v bun >/dev/null 2>&1; then command -v bun
  elif [ -x "$HOME/.bun/bin/bun" ]; then printf '%s\n' "$HOME/.bun/bin/bun"
  fi
}

ensure_bun() {
  bun=$(find_bun || true)
  if [ -n "$bun" ] && version_ok "$("$bun" --version)" "$MIN_BUN"; then return; fi
  if [ -n "$bun" ]; then reason="Bun $("$bun" --version) is older than $MIN_BUN"; else reason="Bun is not installed"; fi
  [ "$INSTALL_BUN" = 1 ] || fail "$reason. Install Bun $MIN_BUN or later: https://bun.com/docs/installation"
  command -v curl >/dev/null 2>&1 || fail "$reason, and curl is needed to install it."
  say "$reason; installing Bun with the official installer (https://bun.sh/install)…"
  if [ -n "$bun" ]; then "$bun" upgrade >&2 || curl -fsSL https://bun.sh/install | bash >&2
  else curl -fsSL https://bun.sh/install | bash >&2
  fi
  bun=$(find_bun || true)
  [ -n "$bun" ] && version_ok "$("$bun" --version)" "$MIN_BUN" || fail "Bun installation did not produce Bun $MIN_BUN or later."
}

# The clone this script was run from, when it was run as a file inside one (not piped).
self_clone() {
  case $0 in */install.sh|install.sh) ;; *) return 0 ;; esac
  [ -f "$0" ] || return 0
  here=$(cd "$(dirname "$0")" && pwd)
  [ -d "$here/.git" ] && [ -f "$here/scripts/launch.ts" ] && printf '%s\n' "$here"
  return 0
}

checkout() {
  if [ -d "$DIR/.git" ]; then
    current=$(git -C "$DIR" remote get-url origin 2>/dev/null || true)
    [ -z "$REPO" ] || [ "$current" = "$REPO" ] || fail "$DIR is a clone of '$current', not '$REPO'. Pass --dir to install elsewhere."
    [ -f "$DIR/scripts/launch.ts" ] || fail "$DIR is not a Command Center clone. Pass --dir to install elsewhere."
    [ "$UPDATE" = 1 ] || { say "Using the clone in $DIR"; return; }
    [ -z "$(git -C "$DIR" status --porcelain --untracked-files=no)" ] ||
      fail "$DIR has local changes. Commit or discard them, then rerun the installer."
    say "Updating $DIR to the latest $REF…"
    git -C "$DIR" fetch --quiet --tags origin "$REF" || fail "Could not fetch $REF from $current."
    if [ "$(git -C "$DIR" symbolic-ref --quiet --short HEAD 2>/dev/null || true)" = "$REF" ]; then
      git -C "$DIR" merge --quiet --ff-only FETCH_HEAD || fail "$DIR has commits that are not on origin/$REF. Reconcile them, then retry."
    else
      git -C "$DIR" checkout --quiet --detach FETCH_HEAD
    fi
  elif [ -e "$DIR" ] && [ -n "$(ls -A "$DIR" 2>/dev/null)" ]; then
    fail "$DIR exists and is not a Command Center clone. Pass --dir to install elsewhere."
  else
    REPO=${REPO:-$DEFAULT_REPO}
    say "Cloning $REPO ($REF) into $DIR…"
    mkdir -p "$(dirname "$DIR")"
    git clone --quiet --depth 1 --branch "$REF" "$REPO" "$DIR" ||
      fail "Could not clone $REPO. Check the URL and that you have read access (SSH key or HTTPS credentials)."
  fi
}

write_command() {
  mkdir -p "$BIN_DIR"
  target="$BIN_DIR/command-center"
  if [ -e "$target" ] && ! grep -q 'AI-DLC Command Center launcher' "$target" 2>/dev/null; then
    fail "$target already exists and was not created by this installer."
  fi
  # Values are single-quoted into the generated script; reject quotes to keep that safe.
  case "$DIR$bun" in *"'"*) fail "Install and Bun paths must not contain single quotes." ;; esac
  cat >"$target" <<EOF
#!/bin/sh
# AI-DLC Command Center launcher (generated by install.sh).
set -eu
DIR='$DIR'
BUN='$bun'
command -v bun >/dev/null 2>&1 && BUN=\$(command -v bun)
case "\${1:-}" in
  update)
    shift
    exec sh "\$DIR/install.sh" --dir "\$DIR" --bin-dir '$BIN_DIR' --repo "\$(git -C "\$DIR" remote get-url origin)" "\$@" ;;
  uninstall)
    printf 'Remove %s and %s? Local data in %s/.data will be deleted. [y/N] ' "\$DIR" "\$0" "\$DIR"
    read -r answer; case "\$answer" in
      y|Y|yes) rm -rf "\$DIR" "\$0"; echo "Removed." ;;
      *) echo "Cancelled." ;; esac
    exit 0 ;;
  version)
    git -C "\$DIR" describe --tags --always; exit 0 ;;
esac
exec "\$BUN" "\$DIR/scripts/launch.ts" "\$@"
EOF
  chmod 755 "$target"
}

main() {
  REPO=${COMMAND_CENTER_REPO:-}
  REF=${COMMAND_CENTER_REF:-main}
  DIR=${COMMAND_CENTER_DIR:-}
  UPDATE=1
  BIN_DIR=${COMMAND_CENTER_BIN_DIR:-$HOME/.local/bin}
  INSTALL_BUN=1
  while [ $# -gt 0 ]; do
    case $1 in
      --repo) [ $# -ge 2 ] || fail "--repo needs a value"; REPO=$2; shift 2 ;;
      --ref) [ $# -ge 2 ] || fail "--ref needs a value"; REF=$2; shift 2 ;;
      --dir) [ $# -ge 2 ] || fail "--dir needs a value"; DIR=$2; shift 2 ;;
      --bin-dir) [ $# -ge 2 ] || fail "--bin-dir needs a value"; BIN_DIR=$2; shift 2 ;;
      --no-install-bun) INSTALL_BUN=0; shift ;;
      -h|--help) say "Usage: install.sh [--repo <git-url>] [--ref <ref>] [--dir <path>] [--bin-dir <path>] [--no-install-bun]"; exit 0 ;;
      *) fail "Unknown option: $1 (see --help)" ;;
    esac
  done
  if [ -z "$DIR" ]; then
    DIR=$(self_clone)
    if [ -n "$DIR" ]; then UPDATE=0; else DIR=$HOME/.aidlc/command-center; fi
  fi
  case $DIR in /*) ;; *) DIR=$(pwd)/$DIR ;; esac
  case $BIN_DIR in /*) ;; *) BIN_DIR=$(pwd)/$BIN_DIR ;; esac

  command -v git >/dev/null 2>&1 || fail "Git is required. Install Git, then rerun the installer."
  ensure_bun
  checkout
  say "Installing dependencies…"
  (cd "$DIR" && "$bun" install --frozen-lockfile --registry="$REGISTRY" >&2) ||
    fail "Dependency install failed. Rerun with network access to $REGISTRY."
  write_command

  say ""
  say "AI-DLC Command Center is installed in $DIR"
  case ":$PATH:" in
    *":$BIN_DIR:"*) ;;
    *) say ""; say "Add $BIN_DIR to your PATH, for example:"; say "  echo 'export PATH=\"$BIN_DIR:\$PATH\"' >> ~/.profile && . ~/.profile" ;;
  esac
  say ""
  say "  command-center --demo                    Try both views with sample data"
  say "  command-center                           Both views with your projects"
  say "  command-center --view engineering        Engineering only (or --view portfolio)"
  say "  command-center --help                    All launch options"
  say "  command-center update                    Update to the latest $REF"
}

main "$@"
