#!/usr/bin/env bash
# bump.sh <recipe>[/<part>] <new-version> -- rewrite a recipe to a new upstream
# version, re-pinning UNFLAB_SHA256 from the tarball it names.
#
# Only UNFLAB_VERSION and UNFLAB_SOURCE are rewritten. The version
# string also appears in prose ("bloaty 1.1 is from 2020"), and a
# global replace would silently turn a true comment into a false one.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"

USAGE="usage: bump.sh <recipe>[/<part>] <new-version>"
RECIPE_NAME="${1:?$USAGE}"
NEW_VERSION="${2:?$USAGE}"

# <recipe>/<part> bumps a second upstream pinned in the same recipe --
# duti/dutis -- through its UNFLAB_<PART>_* variables. It is the name
# check-updates.sh reports it under, so its output can be fed back here.
case "$RECIPE_NAME" in
  */*)
    RECIPE_DIR="${RECIPE_NAME%%/*}"
    PART="$(printf '%s' "${RECIPE_NAME#*/}" | tr 'a-z' 'A-Z')"
    P="UNFLAB_${PART}_"
    ;;
  *)
    RECIPE_DIR="$RECIPE_NAME"
    PART=""
    P="UNFLAB_"
    ;;
esac
RECIPE="$ROOT_DIR/utils/$RECIPE_DIR/recipe.sh"

[ -f "$RECIPE" ] || { echo "bump.sh: no such recipe: $RECIPE_DIR" >&2; exit 1; }

old_version="$(sed -n "s/^${P}VERSION=//p" "$RECIPE" | head -1 | tr -d '"')"
old_source="$(sed -n "s/^${P}SOURCE=//p" "$RECIPE" | head -1 | tr -d '"')"
old_sha="$(sed -n "s/^${P}SHA256=//p" "$RECIPE" | head -1 | tr -d '"')"

[ -n "$old_version" ] || { echo "bump.sh: no ${P}VERSION in $RECIPE" >&2; exit 1; }
[ -n "$old_source" ]  || { echo "bump.sh: no ${P}SOURCE in $RECIPE" >&2; exit 1; }
[ -n "$old_sha" ]     || { echo "bump.sh: no ${P}SHA256 in $RECIPE" >&2; exit 1; }

if [ "$old_version" = "$NEW_VERSION" ]; then
  echo "bump.sh: $RECIPE_NAME is already $NEW_VERSION" >&2
  exit 1
fi

# A URL written in terms of its own version variable needs no rewrite:
# only the version line changes, and the download URL is its expansion.
ref1="\$${P}VERSION"
ref2="\${${P}VERSION}"
rewrite_source=1
case "$old_source" in
  *"$ref1"*|*"$ref2"*)
    rewrite_source=0
    old_source="${old_source//$ref2/$old_version}"
    old_source="${old_source//$ref1/$old_version}"
    ;;
esac
case "$old_source" in
  *'$'*)
    echo "bump.sh: ${P}SOURCE refers to a variable other than ${P}VERSION:" >&2
    echo "  $old_source" >&2
    exit 1
    ;;
esac

# The URL embeds the version in forms that vary (1.8.1, v1.8.1,
# jq-1.8.1), so substitute the old version string wherever it appears
# in the URL rather than trying to reconstruct the URL's shape.
new_source="${old_source//$old_version/$NEW_VERSION}"

if [ "$new_source" = "$old_source" ]; then
  echo "bump.sh: $old_version does not appear in the source URL:" >&2
  echo "  $old_source" >&2
  echo "  the URL needs updating by hand" >&2
  exit 1
fi

echo "==> $RECIPE_NAME $old_version -> $NEW_VERSION"
echo "    $new_source"

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Saved under the upstream's own filename, not a temp name: checksum
# files list assets by name, so "tarball" would never be found in one.
asset="$(basename "${new_source%%\?*}")"
if ! curl -fsSL --connect-timeout 15 --max-time 300 --retry 2 \
     -o "$tmp/$asset" "$new_source"; then
  echo "bump.sh: could not download $new_source" >&2
  exit 1
fi

new_sha="$(shasum -a 256 "$tmp/$asset" | awk '{print $1}')"

# A version that resolves to the byte-identical tarball means the URL
# didn't actually change what was fetched
if [ "$new_sha" = "$old_sha" ]; then
  echo "bump.sh: $NEW_VERSION has the same SHA-256 as $old_version" >&2
  echo "  the new URL is fetching the old tarball" >&2
  exit 1
fi

echo "    sha256 $new_sha"

# The hash above was computed from a tarball this script just
# downloaded, so on its own it attests to nothing.
# A part's evidence is its own UNFLAB_<PART>_ATTEST: the recipe's
# UNFLAB_ATTEST describes a different upstream.
attest_spec="$(sed -n "s/^${P}ATTEST=//p" "$RECIPE" | head -1 | tr -d "\"'")"
if [ -n "$attest_spec" ]; then
  # shellcheck source=lib/attest.sh
  source "$SCRIPT_DIR/lib/attest.sh"
  # `|| rc=$?`: under set -e a bare non-zero return would end the script
  # here, before 2 could be treated as the warning it is.
  rc=0
  unflab_attest "$tmp/$asset" "$new_sha" "$attest_spec" "$NEW_VERSION" \
    "$new_source.sig" || rc=$?
  case $rc in
    0) ;;
    1) echo "bump.sh: upstream evidence contradicts this download -- refusing" >&2
       exit 1 ;;
    2) echo "bump.sh: could not check upstream evidence; the branch will say so" >&2 ;;
  esac
fi

# Line-anchored so only the declarations change, never prose.
python3 - "$RECIPE" "$P" "$NEW_VERSION" "$new_source" "$new_sha" "$rewrite_source" <<'PY'
import re, sys
path, p, version, source, sha, rewrite_source = sys.argv[1:7]
s = open(path, encoding="utf-8").read()

def one(var, value, text):
    text, n = re.subn(rf'^{var}=.*$', f'{var}={value}'.replace("\\", "\\\\"),
                      text, count=1, flags=re.M)
    if n != 1:
        sys.exit(f"bump.sh: expected exactly one {var} line, changed {n}")
    return text

s = one(f'{p}VERSION', version, s)
if rewrite_source == "1":
    s = one(f'{p}SOURCE', source, s)
s = one(f'{p}SHA256', sha, s)
open(path, "w", encoding="utf-8").write(s)
PY

bash -n "$RECIPE" || { echo "bump.sh: rewrote $RECIPE into invalid bash" >&2; exit 1; }

echo "    recipe updated"

# Prebuilt binaries pinned in fetch.tsv move with the version too. Each
# URL has the old version substituted, as for UNFLAB_SOURCE -- except
# where the recipe's check is html-re and the URL contains a match of
# its pattern. Then the match is replaced by the one the same page shows
# for the new version, because that part of the URL (ffmpeg's
# /<timestamp>_<version>/) can't be derived from the version alone.
#
# Only the checksum is re-pinned here. The signature check needs macOS,
# and build.sh makes it when the bump's pull request is built.
FETCH_TSV="$(dirname "$RECIPE")/fetch.tsv"
if [ -z "$PART" ] && [ -f "$FETCH_TSV" ]; then
  check="$(sed -n 's/^UNFLAB_CHECK=//p' "$RECIPE" | head -1 | tr -d '"')"
  page_re=""
  : > "$tmp/page"
  case "$check" in
    html-re:*)
      rest="${check#html-re:}"
      page_re="${rest##*:}"
      curl -fsSL --connect-timeout 15 --max-time 60 --retry 2 \
        -o "$tmp/page" "${rest%:*}" || {
          echo "bump.sh: could not fetch ${rest%:*}" >&2; exit 1; }
      ;;
  esac

  python3 - "$FETCH_TSV" "$old_version" "$NEW_VERSION" "$page_re" "$tmp/page" "$tmp" <<'PY'
import re, subprocess, sys, hashlib
path, old, new, page_re, page_file, tmp = sys.argv[1:7]
page = open(page_file, encoding="utf-8", errors="replace").read()

def new_url(url):
    if page_re:
        m = re.search(page_re, url)
        if m and m.group(1) == old:
            for cand in re.finditer(page_re, page):
                if cand.group(1) == new:
                    return url.replace(m.group(0), cand.group(0))
            sys.exit(f"bump.sh: {new} is not on the page UNFLAB_CHECK reads")
    if old not in url:
        sys.exit(f"bump.sh: {old} does not appear in fetch URL {url}")
    return url.replace(old, new)

out = []
for line in open(path, encoding="utf-8").read().splitlines():
    if not line.strip() or line.startswith("#"):
        out.append(line); continue
    f = line.split("\t")
    url = new_url(f[2])
    dest = f"{tmp}/fetch"
    subprocess.run(["curl", "-fsSL", "--connect-timeout", "15", "--max-time", "600",
                    "--retry", "2", "-o", dest, url], check=True)
    f[2], f[3] = url, hashlib.sha256(open(dest, "rb").read()).hexdigest()
    print(f"    {f[0]}: {url}\n    sha256 {f[3]}")
    out.append("\t".join(f))
open(path, "w", encoding="utf-8").write("\n".join(out) + "\n")
PY

  echo "    fetch.tsv updated"
fi
