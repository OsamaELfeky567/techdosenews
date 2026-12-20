#!/usr/bin/env bash
# Stage everything a producer wrote into one patch, for the commit-batch job (owner via main, 21 Dec 2026).
# A producer workflow ends with this instead of committing and pushing: it writes /tmp/pending/changes.patch,
# the workflow uploads it as the "pending-changes" artifact, and .github/workflows/commit-batch.yml makes the
# single commit for everybody every 8 minutes.
set -uo pipefail
git add -A
mkdir -p /tmp/pending
git diff --cached --binary > /tmp/pending/changes.patch
files=$(git diff --cached --name-only | wc -l)
bytes=$(wc -c < /tmp/pending/changes.patch)
echo "staged ${files} file(s) -> /tmp/pending/changes.patch (${bytes} bytes)"
if [ "$bytes" -eq 0 ]; then echo "nothing to stage"; rm -f /tmp/pending/changes.patch; fi
