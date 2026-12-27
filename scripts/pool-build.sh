#!/usr/bin/env bash
# pool-build.sh <recipe> <arch> -- build one recipe and leave its tested
# archives, and nothing else's, in dist/.
#
# What a build.yml job does for one recipe, as a script, so that a worker
# can do several in turn. out/ and dist/ are emptied first because
# package.sh packages whatever is in out/, and the worker files whatever
# is in dist/.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

RECIPE="${1:?usage: pool-build.sh <recipe> <arch>}"
ARCH="${2:?usage: pool-build.sh <recipe> <arch>}"

rm -rf out dist
scripts/build.sh "$RECIPE"
scripts/package.sh "$ARCH"

# The gate again, against what will actually ship: packaging is where a
# wrong file could creep in.
check="$(mktemp -d)"
trap 'rm -rf "$check"' EXIT
for a in dist/*.tgz; do
  d="$check/$(basename "$a" .tgz)"
  mkdir -p "$d"
  tar xzf "$a" -C "$d"
  scripts/verify.sh "$d"
done

scripts/litmus-test.sh "$ARCH"

# A long round shouldn't fill the disk with source trees.
rm -rf "build/$RECIPE" out
