#!/usr/bin/env bash
# Download published releases' archives into a local cache, so that
# filehistory.py can index them without fetching anything.
#
# Usage: scripts/fetch-releases.sh <cache-dir> [tag ...]
#   With no tags, every release is fetched.
#
# Layout:
#   <cache>/archives/<sha256>.tar.gz     each distinct archive, once
#   <cache>/tags/<tag>/SHA256SUMS-*.txt  that release's checksum lists
#   <cache>/tags/<tag>/<asset>.tar.gz    symlinks into archives/
#
# Stored by content rather than by name: most releases carry most
# archives forward unchanged, so the same file appears under a dozen
# tags. The same name can also mean different bytes -- a rebuild that
# kept the upstream version -- which is why the name alone won't do.
#
# Safe to re-run: only archives not already in the cache are fetched.

set -euo pipefail

CACHE="${1:?usage: fetch-releases.sh <cache-dir> [tag ...]}"; shift
REPO="${GITHUB_REPOSITORY:-$(gh repo view --json nameWithOwner -q .nameWithOwner)}"

tags=("$@")
if [[ ${#tags[@]} -eq 0 ]]; then
  while read -r t; do tags+=("$t"); done < <(
    gh release list --repo "$REPO" --limit 1000 --json tagName -q '.[].tagName')
fi

mkdir -p "$CACHE/archives"

for tag in "${tags[@]}"; do
  dir="$CACHE/tags/$tag"
  mkdir -p "$dir"
  gh release download "$tag" --repo "$REPO" --dir "$dir" --clobber \
    --pattern 'SHA256SUMS-*.txt' --pattern index.txt

  # Everything this release lists that the cache hasn't seen.
  want=()
  for sums in "$dir"/SHA256SUMS-*.txt; do
    while read -r sha name; do
      name="${name#\*}"
      [[ -f "$CACHE/archives/$sha.tar.gz" ]] || want+=(--pattern "$name")
    done < "$sums"
  done

  if [[ ${#want[@]} -gt 0 ]]; then
    tmp="$CACHE/tmp-$tag"
    rm -rf "$tmp"; mkdir -p "$tmp"
    echo "==> $tag: fetching $(( ${#want[@]} / 2 )) archive(s)"
    gh release download "$tag" --repo "$REPO" --dir "$tmp" "${want[@]}"
  else
    echo "==> $tag: nothing new"
  fi

  for sums in "$dir"/SHA256SUMS-*.txt; do
    while read -r sha name; do
      name="${name#\*}"
      if [[ ! -f "$CACHE/archives/$sha.tar.gz" ]]; then
        got="$(shasum -a 256 "$tmp/$name" | awk '{print $1}')"
        [[ "$got" == "$sha" ]] || { echo "fetch-releases: $tag/$name: checksum mismatch" >&2; exit 1; }
        mv "$tmp/$name" "$CACHE/archives/$sha.tar.gz"
      fi
      ln -sfn "../../archives/$sha.tar.gz" "$dir/$name"
    done < "$sums"
  done
  rm -rf "${tmp:-}"; tmp=
done
