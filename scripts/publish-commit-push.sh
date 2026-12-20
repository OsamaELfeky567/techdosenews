#!/usr/bin/env bash
# The one safe commit+push path for the publishing workflows (owner via main, 20 Dec 2026).
#
# Why it exists: run 742 (15:28Z) failed with "Your local changes to the following files would be overwritten
# by merge". The step staged a fixed list of paths, but the rebuild also rewrote about.html, category.html,
# ai/**, free-tools/**, prices/** and the rest of the generated pages. The tree stayed dirty, git merge
# refused to start, and all three attempts failed the same way with the article unpushed. The retry was
# never going to work, because nothing in the loop ever cleaned the tree.
#
# Rules this path keeps: never force-push, never discard another bot's work, always fetch before pushing,
# take everything the build produced into the commit so the tree is clean before every merge, and verify
# that HEAD really landed on origin instead of trusting the push exit code.
set -uo pipefail

MSG="${1:-auto: publish article [bot]}"
ATTEMPTS="${ATTEMPTS:-4}"
BRANCH="${BRANCH:-main}"

stage_all() { git add -A; }
commit_all() { git diff --cached --quiet && return 0; git commit -q -m "$1"; }

stage_all
commit_all "$MSG"

for i in $(seq 1 "$ATTEMPTS"); do
  # A merge cannot start on a dirty tree. Take whatever is left with us instead of dying on it.
  if [ -n "$(git status --porcelain)" ]; then
    stage_all
    commit_all "auto: generated pages [bot]"
  fi

  git fetch -q origin "$BRANCH" || { echo "fetch failed on attempt $i"; sleep $((i * 5)); continue; }

  git merge --no-commit --no-ff "origin/$BRANCH" >/tmp/td-merge.log 2>&1
  CONFLICTED=$(git diff --name-only --diff-filter=U)
  if [ -f .git/MERGE_HEAD ]; then
    echo "conflicts on attempt $i - resolving"
    node tools/resolve_conflicts.mjs || true
    node scripts/hero-assets.mjs 4 || true
    node scripts/build-site.mjs --all || true
    node tools/generate-rss.mjs || true
  else
    # No merge in progress means the merge was refused, not conflicted: the usual cause is a tree that
    # went dirty again between the check above and the merge. Clean it and try again.
    if grep -qi "overwritten by merge\|local changes\|uncommitted changes" /tmp/td-merge.log 2>/dev/null; then
      echo "merge refused on a dirty tree on attempt $i - cleaning and retrying"
      git merge --abort 2>/dev/null || true
      stage_all
      commit_all "auto: generated pages [bot]"
      sleep $((i * 5))
      continue
    fi
  fi

  node tools/renumber-articles.mjs --assign || true
  stage_all
  # Only the files that were actually conflicted can still carry markers. Scanning the whole staged set
  # flagged files that merely contain the marker text as content and stalled the loop.
  left=""
  for f in $CONFLICTED; do
    [ -f "$f" ] && grep -q '^<<<<<<<' "$f" && left="$left $f"
  done
  if [ -n "$left" ]; then
    echo "conflict markers left in:$left - aborting merge"
    git merge --abort 2>/dev/null || true
    sleep $((i * 10))
    continue
  fi
  commit_all "auto: publish article [bot]"

  if git push origin "HEAD:$BRANCH"; then
    git fetch -q origin "$BRANCH"
    if git merge-base --is-ancestor HEAD "origin/$BRANCH"; then
      echo "pushed on attempt $i and verified on origin ($(git rev-parse --short HEAD))"
      exit 0
    fi
    echo "push reported ok but HEAD is not on origin - retrying"
  fi
  sleep $((i * 10))
done

echo "::error::push failed after $ATTEMPTS attempts - this run's work is NOT on $BRANCH"
exit 1
