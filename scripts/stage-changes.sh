#!/usr/bin/env bash
# Stage everything a producer wrote into one patch, for the commit-batch job (owner via main, 21 Dec 2026).
# A producer workflow ends with this instead of committing and pushing: it writes /tmp/pending/changes.patch,
# the workflow uploads it as the "pending-changes" artifact, and .github/workflows/commit-batch.yml makes the
# single commit for everybody every 8 minutes.
#
# 21 Dec 2026 fix: the patch is diffed against origin/main, not against HEAD. Producers that still make a
# local commit (rebuild.yml, generate.yml, the ledger steps) left the tree clean, so `git diff --cached`
# was empty, no artifact was uploaded, and their work never reached main - an article logged "published"
# while its page stayed 404. Diffing against origin/main captures local commits AND the working tree.
set -uo pipefail
# The base is the fetched main tip itself (FETCH_HEAD), not the remote-tracking ref: a shallow Actions
# checkout does not always carry refs/remotes/origin/main, and a stale base puts the empty-patch bug back.
BASE=""
if git fetch -q origin main 2>/dev/null; then BASE=$(git rev-parse --verify -q FETCH_HEAD); fi
if [ -z "$BASE" ]; then BASE=$(git rev-parse --verify -q origin/main); fi
if [ -z "$BASE" ]; then
  echo "cannot resolve origin/main - falling back to HEAD as the patch base"
  BASE=HEAD
fi
git add -A
mkdir -p /tmp/pending
git diff --cached --binary "$BASE" > /tmp/pending/changes.patch
files=$(git diff --cached --name-only "$BASE" | wc -l)
bytes=$(wc -c < /tmp/pending/changes.patch)
echo "staged ${files} file(s) vs ${BASE} -> /tmp/pending/changes.patch (${bytes} bytes)"
if [ "$bytes" -eq 0 ]; then echo "nothing to stage"; rm -f /tmp/pending/changes.patch; fi
