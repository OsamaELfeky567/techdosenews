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
# The base is the merge-base of this run's checkout and the fetched main tip. That is the only base that is
# right in both directions: a producer that made a local commit is ahead of main, so its commit lands in the
# patch; a run whose checkout is older than main (main moved while it was working) must NOT produce a patch
# that reverts what landed after it. A plain HEAD base drops the local commit; a plain main base reverts.
BASE=""
TIP=""
if git fetch -q origin main 2>/dev/null; then TIP=$(git rev-parse --verify -q FETCH_HEAD); fi
[ -z "$TIP" ] && TIP=$(git rev-parse --verify -q origin/main)
if [ -n "$TIP" ]; then BASE=$(git merge-base HEAD "$TIP" 2>/dev/null); fi
if [ -z "$BASE" ]; then
  echo "cannot resolve a base against main - falling back to HEAD"
  BASE=HEAD
fi
git add -A
mkdir -p /tmp/pending
git diff --cached --binary "$BASE" > /tmp/pending/changes.patch
files=$(git diff --cached --name-only "$BASE" | wc -l)
bytes=$(wc -c < /tmp/pending/changes.patch)
echo "staged ${files} file(s) vs ${BASE} -> /tmp/pending/changes.patch (${bytes} bytes)"
if [ "$bytes" -eq 0 ]; then echo "nothing to stage"; rm -f /tmp/pending/changes.patch; fi
