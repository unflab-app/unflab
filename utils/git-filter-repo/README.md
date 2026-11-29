# git-filter-repo (unflab build)

`git-filter-repo` rewrites git history quickly: removing files or
directories from every commit, renaming paths, rewriting author and
committer identities, and more. It is the tool the git project itself
recommends in place of `git filter-branch`.

This is a standalone package for macOS: one Python script and its man
page. It needs `python3` 3.6 or later. The one in `/usr/bin` comes with
the Command Line Tools, the same install that provides `git`, so a Mac
that runs git already has it. Nothing else is installed.

Once it is on your `PATH`, git picks it up as a subcommand:

```sh
git filter-repo --invert-paths --path secrets.env
```

## Limitations

- `--version` prints an upstream commit id (for example `a40bce548d2c`),
  not `2.47.0`. That is upstream's behaviour.
- It runs on whichever `python3` comes first on your `PATH`, which is
  `/usr/bin/python3` unless you have installed another.
- The library module `git_filter_repo.py` and the `contrib/` demo
  scripts are not shipped.

## Install

```sh
./install.sh                      # into ~/.local/bin
./install.sh --prefix /usr/local/bin
./install.sh --uninstall
```

Run `./install.sh --help` for the full set of options.

If `~/.local/bin` isn't on your `PATH`, the installer says so and offers
to add it — it won't edit your shell config without asking.

## Upstream

- Home: https://github.com/newren/git-filter-repo
- Source: https://github.com/newren/git-filter-repo
- Version: 2.47.0
- Licence: MIT (see `COPYING` and `COPYING.mit`)

`git-filter-repo` is Elijah Newren's work, not this project's. unflab
only packages it. The exact source tarball and its checksum are recorded
in the recipe this package was built from.
