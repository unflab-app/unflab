# git-filter-repo -- rewrite git history: remove files, rename paths, rewrite authors
#
# Class 1 (escapes a dependency tree): Homebrew's formula depends on its
# own python@3, which brings mpdecimal, openssl@3, readline, sqlite and xz
# with it, all to run one script that imports only the standard library.
#
# Nothing is compiled. git-filter-repo is a single Python script, and it
# runs on the python3 in /usr/bin -- the Command Line Tools version
# (3.9 at the time of writing), which is the same install that provides
# /usr/bin/git. A Mac that can run git can run this, so it ships as a
# script and not as a uv refer stub the way utils/tomlq does. tomlq needs
# third-party modules; this needs none.
#
# The shebang is `#!/usr/bin/env python3`, so a python3 that comes first
# on PATH (uv, mise, Homebrew) gets used instead. Upstream supports any
# Python >= 3.6, so that is fine, but it isn't pinned to Apple's.
#
# Only the command and its man page are shipped. git_filter_repo.py (a
# symlink for importing it as a library) and the contrib/ demo scripts are
# left out.

UNFLAB_NAME=git-filter-repo
UNFLAB_VERSION=2.47.0
UNFLAB_VERSION_FLAG=--version
UNFLAB_HOMEPAGE=https://github.com/newren/git-filter-repo
UNFLAB_LICENSE=MIT
UNFLAB_SOURCE=https://github.com/newren/git-filter-repo/releases/download/v2.47.0/git-filter-repo-2.47.0.tar.xz
UNFLAB_CHECK=github:newren/git-filter-repo
UNFLAB_SHA256=4662cbe5918196a9f1b5b3e1211a32e61cff1812419c21df4f47c5439f09e902
UNFLAB_ATTEST='none:upstream publishes no checksum or signature for the release tarball'
UNFLAB_TOOLCHAIN=""
UNFLAB_CLASS=1
UNFLAB_PACKAGES=git-filter-repo

UNFLAB_SCRIPT_ONLY=1

unflab_build() {
  # A syntax check against the python3 users will actually have. This
  # fails the build if an upstream release ever uses syntax newer than
  # the Command Line Tools' Python.
  /usr/bin/python3 -I -c 'import ast, sys; ast.parse(open(sys.argv[1]).read())' git-filter-repo || {
    echo "git-filter-repo: does not parse under /usr/bin/python3" >&2
    return 1
  }
}

unflab_stage() {
  install -d "$STAGE_DIR/bin" "$STAGE_DIR/share/man/man1"
  install -m 755 git-filter-repo "$STAGE_DIR/bin/git-filter-repo"
  install -m 644 Documentation/man1/git-filter-repo.1 "$STAGE_DIR/share/man/man1/git-filter-repo.1"
  install -m 644 COPYING "$STAGE_DIR/COPYING"
  install -m 644 COPYING.mit "$STAGE_DIR/COPYING.mit"
  install -m 644 "$RECIPE_DIR/README.md" "$STAGE_DIR/README.md"
}
