#!/usr/bin/env bash
# Installs scripts/git-hooks/* as this clone's git hooks (REPO_STANDARDS P1).
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel)"
SRC_DIR="$ROOT/scripts/git-hooks"

# Husky (or any core.hooksPath) replaces .git/hooks: git never reads a hook copied there.
# Husky's .husky/<hook> files call scripts/git-hooks/<hook>, so there is nothing to copy.
if HOOKS_PATH="$(git config --get core.hooksPath)"; then
  printf 'core.hooksPath is %s; hooks run from there, nothing installed.\n' "$HOOKS_PATH"
  exit 0
fi

# The common dir, not .git: in a worktree .git is a file and the hooks are shared.
HOOK_DIR="$(git rev-parse --path-format=absolute --git-common-dir)/hooks"
mkdir -p "$HOOK_DIR"

for SRC in "$SRC_DIR"/*; do
  [ -f "$SRC" ] || continue
  HOOK="${SRC##*/}"
  cp "$SRC" "$HOOK_DIR/$HOOK"
  chmod +x "$HOOK_DIR/$HOOK"
done

printf 'Git hooks installed in %s.\n' "$HOOK_DIR"
