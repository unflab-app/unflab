#!/usr/bin/env bash
# pool-plan.sh <arch> [recipe...] -- the recipes with no archive for
# their current build key, as JSON: [{"recipe": "jq", "key": "..."}].
#
# An archive counts if the latest release was built from the same key, or
# if an earlier worker pool run filed one. Naming recipes looks only at
# those, and only for a filed archive: that is how a round checks its own
# work, and how a recipe the release already has gets built again.
#
# Filed archives are artefacts named pkg.<recipe>.<arch>.<key>. Anyone
# can open a pull request from a fork, and its runs' artefacts are listed
# with ours, so only one from a run of this repo's own branches counts.
#
# Needs GH_TOKEN and GITHUB_REPOSITORY.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARCH="${1:?usage: pool-plan.sh <arch> [recipe...]}"; shift
# The label the workers run on; release.yml's keys are made with it too.
RUNNER="${RUNNER:-macos-latest}"

released="$(mktemp)"
trap 'rm -f "$released"' EXIT

recipes="$*"
if [[ -z "$recipes" ]]; then
  recipes="$("$SCRIPT_DIR/resolve.sh" list-recipes)"
  gh release download --repo "$GITHUB_REPOSITORY" --pattern BUILD-KEYS.txt \
    --output - > "$released"
fi

filed() {
  gh api "repos/$GITHUB_REPOSITORY/actions/artifacts?per_page=100&name=$1" --jq '
    any(.artifacts[]; (.expired | not)
      and .workflow_run.head_repository_id == .workflow_run.repository_id)'
}

for r in $recipes; do
  key="$("$SCRIPT_DIR/build-key.sh" "$r" "$RUNNER")"
  if grep -qxF "$r $key" "$released"; then continue; fi
  # Assigned first: a failed lookup must stop the plan, not read as "no".
  have="$(filed "pkg.$r.$ARCH.$key")"
  if [[ "$have" == true ]]; then
    echo "$r: $key already filed" >&2
    continue
  fi
  echo "$r: $key wanted" >&2
  jq -cn --arg recipe "$r" --arg key "$key" '{$recipe, $key}'
done | jq -sc .
