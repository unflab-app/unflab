# AGENTS.md

Working notes for this repository — how to add a package, update one,
and cut a release. Read `README.md` first for what the project is; this
is about how to change it.

The one rule everything else serves: **a shipped binary links against
nothing outside `/usr/lib` and `/System/`**. `scripts/verify.sh` is that
rule in code, and it runs before anything can be packaged. Homebrew is
fine to use at build time — for a static `.a`, headers, tooling — and
the gate is what proves none of it survived into the artefact.

## Layout

    utils/<recipe>/recipe.sh    metadata + unflab_build + unflab_stage
    utils/<recipe>/manifest.tsv what to install where (or generated)
    utils/<recipe>/README.md    ships inside the package
    utils/<recipe>/message.txt  a stub's text, printed by `get`
    utils/<recipe>/fetch.tsv    prebuilt binaries installed, not built
    utils/unflab/               the `unflab` helper, as a package
    scripts/build.sh            fetch, verify, extract, build, stage
    scripts/verify.sh           the gate
    scripts/package.sh          staged tree -> dist/*.tgz
    scripts/litmus-test.sh      install into a throwaway HOME and use it
    scripts/build-key.sh        content hash deciding what gets rebuilt
    scripts/pool-plan.sh        recipes with no archive for their key
    scripts/pool-build.sh       one recipe, start to finish, for the pool
    scripts/templates/          install.sh and the curl|sh bootstrap
    docs/, docmd.config.json    GENERATED — never edit by hand

`docs/`, `out/` and `dist/` are build output. `make docs` regenerates
the site from the recipes, which is why a package page can't drift from
what the project actually builds.

## Adding a package

Before writing anything, check `utils/NOT-SHIPPED.md` and the stub
recipes (`scripts/resolve.sh list-stubs`) — a candidate may have been
considered and rejected already, and the reason is recorded there. If
you reject one that people will ask for by name, make it a stub (see
below); otherwise add it to `NOT-SHIPPED.md`. Either way the next
person doesn't redo the analysis.

Then look at the corresponding Homebrew recipe if there is one. This
will be a guide on what will be delivered, but treat it just as a
reference, not a recommendation.

Then decide what class it is. This is the honest part of the pitch and
it goes in the recipe's header comment:

- **Class 1** — escapes a dependency tree. `brew install poppler` pulls
  50 formulae to read text out of a PDF; `pdftotext` here needs none of
  them.
- **Class 2** — one binary out of a much larger suite (`ftp` from
  inetutils).
- **Class 3** — no dependency problem to solve. It's here so it
  installs the same way as everything else. Say so plainly; don't
  inflate it.

### The recipe

Copy the closest existing one. `utils/shfmt` (Go), `utils/typst`
(Rust), `utils/pdftotext` (CMake + a static dependency) and
`utils/tree` (plain make) cover most shapes.

Required metadata:

    UNFLAB_NAME, UNFLAB_VERSION, UNFLAB_LICENSE, UNFLAB_SOURCE, UNFLAB_SHA256

`build.sh` refuses to build without `UNFLAB_SHA256`. Also set:

- `UNFLAB_HOMEPAGE`, `UNFLAB_CLASS`, `UNFLAB_PACKAGES`
- `UNFLAB_CHECK` — how `check-updates.sh` finds the latest version
  (`github:owner/repo`, `github-tags:`, `gitlab-tags:`, `gnu:pkg`,
  `html:url:prefix`, or `html-re:url:ERE` where the ERE's first group
  is the version). A recipe without one is reported as unchecked,
  which is deliberate: an unwatched upstream is worth knowing about.
- `UNFLAB_VERSION_FLAG` — what makes the binary print its version,
  shown on its page. A bare flag applies to every binary the recipe
  ships; `name=flag` overrides it for one; `-` means there is none.
  `utils/pdftotext` (`-v`, with three `--version` exceptions) and
  `utils/socat` (`-V filan=-`) show the mixed case.
- `UNFLAB_ATTEST` — what upstream publishes to prove the tarball was
  ever the right one. `none:<reason>` is an acceptable answer and most
  recipes use it; the reason is the point.
- `UNFLAB_TOOLCHAIN` — what building it needs (`c`, `make`, `cmake`,
  `go`, `rust`/`cargo`, `autotools`, `pkg-config`). Drives
  `scripts/prereqs.sh` and the CI toolchain steps.
- `UNFLAB_SRC_DIR` — only when the tarball doesn't unpack to
  `<name>-<version>`. Use `$BUILD_ROOT`, not `$BUILD_DIR` (see below).

`UNFLAB_SOURCE=local` is for a recipe whose source lives in this repo —
so far only `utils/unflab`. Nothing is downloaded, so there is no
checksum; the recipe directory is copied in as the source, and
`build-key.sh` already hashes every file in it. Bump its
`UNFLAB_VERSION` by hand when it changes, since no upstream will.
`check-updates.sh` leaves it out.

Line 1 must be `# <name> -- <description>`. The docs generator scrapes
it for the site.

### Two traps in build.sh

Both of these have bitten. They're worth knowing before writing a
recipe, not after CI tells you.

1. **`unflab_build` and `unflab_stage` run in separate subshells.** An
   `export` in the build does not reach the stage. Anything both phases
   need goes at recipe scope.

2. **The recipe is sourced ~140 lines before `BUILD_DIR` is
   exported.** At recipe scope `$BUILD_DIR` is empty, so
   `"$BUILD_DIR/x"` silently becomes `/x` at the filesystem root. Use
   `$BUILD_ROOT` at recipe scope; `$BUILD_DIR` only inside the
   functions, where it is set. Both phases run under
   `cd "$BUILD_DIR"`, so relative paths work in them.

### The manifest

`manifest.tsv` is tab-separated: `kind mode <path-in-package>
<installed-name> <alias>`. Kinds are `bin`, `man1`, `man5`, `man8`,
`doc`, `data`, `config`, `completion-bash`, `completion-zsh`,
`completion-fish`, `function-zsh`. `-` means no alias.

An alias is claimed only if nothing on the user's machine already
answers to that name — `gtimeout` ships the alias `timeout`, and
install.sh creates the `timeout` symlink on a Mac where the name is
free and leaves it alone on one where it isn't. Prefixing the alias
with `!` forces it: the symlink is created regardless. That is for the
case where shadowing the existing command is the whole point of
installing the package, and `utils/nano` is the only one so far —
`/usr/bin/nano` is a symlink to pico, so the name is never free.
A forced alias still only shadows: it goes in the package's own prefix,
the file it hides is untouched, which one wins depends on PATH order,
and uninstalling puts things back.

The completion kinds place a file in each shell's conventional
directory (`share/bash-completion/completions`, `share/zsh/
site-functions`, `share/fish/vendor_completions.d`) and do nothing
else — no sourcing, no rc-file edits. A user whose shell already reads
those paths gets completion for every unflab package at once; one whose
shell doesn't sees no change. Name the file the way the shell expects:
zsh wants `_<tool>` with a `#compdef` line inside, bash and fish want
`<tool>`.

`function-zsh` writes to the same `site-functions` directory as
`completion-zsh`, because that is where autoloadable zsh functions
live — a completion being one kind of those. It is a separate kind so
the manifest says which it is: a completion is picked up by `compinit`,
while a plain function does nothing until `autoload -Uz <name>` names
it. `utils/ant` ships `askclaude` that way. The filename matters —
zsh autoload resolves by it — so the installed name must be exactly the
function name, with no extension.

Ship a completion when upstream provides one. If a package ships a zsh
completion, its post-install notes should mention that `fpath` must be
set before `compinit` runs — appending after that line silently does
nothing, and it is the failure people actually hit.

**A file listed but missing from the package is a fatal error on the
user's machine, not in CI.** If the staged file list is anything but
fixed — generated man pages, a per-subcommand set — generate the
manifest in `unflab_stage` instead, writing it to
`$STAGE_DIR/.unflab/manifest.tsv`. `utils/coreutils` and `utils/typst`
both do. A generated manifest can only ever describe what actually
staged.

Ship the licence. If upstream has a `NOTICE` (Apache-2.0 requires it),
ship that too.

### Post-install notes

A recipe that stages `$STAGE_DIR/.unflab/post-install.txt` gets its
contents printed after a successful install, and only on install —
never on uninstall. Most packages want none; the file is optional and
absent means nothing is printed.

It is for the case where installing is not the same as working.
`utils/fzf` is the example: its shell integration installs to
`share/fzf/` and does nothing at all until the user sources it, so
without a note the install reports success while `Ctrl-R` is silently
missing. Homebrew's `caveats` covers the same ground; this is the same
idea under a plainer name, since most of what these say is a next step
rather than a warning.

Keep it to what the user must *do*. It is printed on every install, so
prose that merely describes the package belongs in the README.

**Write the paths as variables, not as `~/.local/...`.** The installer
substitutes this run's actual directories before printing, so a note
stays correct under `--prefix`:

| In the file | Becomes |
|---|---|
| `$PREFIX` | the bin directory (`~/.local/bin` by default) |
| `$BASE` | its parent, the prefix root |
| `$DATADIR` | `$BASE/share/<util>` |
| `$DOCDIR`, `$CONFDIR`, `$MANDIR`, `$MAN5DIR`, `$MAN8DIR` | as the installer computes them |
| `$UTIL`, `$VERSION` | the package name and version |

Anything else is left exactly as written — `fpath=($DATADIR $fpath)`
comes out with the path filled in and `$fpath` untouched, which is why
these are shell instructions you can paste. A backslash before any `$`
escapes it (`\$PREFIX` prints `$PREFIX`), and `\\$PREFIX` prints a
literal backslash followed by the value.

Hardcoding `~/.local/share/...` is the mistake to avoid: it is right
for the default install and quietly wrong for every other one, in
exactly the lines a user copies into an rc file.

### Prebuilt binaries: fetch.tsv

A recipe can install a binary it doesn't build. `utils/ffmpeg` is the
case: a forty-library static build that its publisher already signs
and ships for Apple Silicon. Reach for this only when that is true — a
publisher with a signed, static, arm64 binary at a stable per-release
URL — and say why in the header comment.

`fetch.tsv` lists one file per row, tab-separated:

    <package> <src> <url> <sha256> <member> <team>

`src` is the path the manifest names (`bin/ffmpeg`); `member` is the
file's path inside the download (`-` if the download is the file);
`team` is the Apple Developer ID team it must be signed by (`-` for no
signature check). The archive is unpacked with `tar`, which reads zip
too.

The package ships only the row. Its `install.sh` downloads the file on
the user's machine and installs it only if the SHA-256 matches and, when
a team is given, `codesign` accepts it against Apple's Developer ID
requirement for that team — so an ad-hoc signature, another team's, or
a modified binary is refused, and nothing is installed. `build.sh`
fetches the same files, makes the same checks, and passes the binaries
to `verify.sh`, so the gate covers what users actually download.

`bump.sh` re-pins the rows. Each URL gets the old version replaced —
unless the recipe's check is `html-re` and the URL contains a match
of its pattern, when the match is replaced by the page's match for the
new version. That is how ffmpeg's `/<timestamp>_<version>/` directory
is found. `bump.sh` runs on Linux, so the signature is first checked
when the bump's pull request builds.

### Alternative names

`UNFLAB_ALT_NAMES="dutis"` adds index rows that resolve to one of the
recipe's packages, so `unflab dutis` installs the duti package. A bare
name maps to the recipe's first package; `alias:package` picks another.
They are index entries only — no archive, no page — and the docs
generator refuses one that collides with a real package name. Stubs
use them too: `msgfmt` and `xgettext` resolve to the gettext-tools stub.

### Verifying before you push

    make <name>.prereqs      what building it needs, and what's missing
    make <name>.build        fetch, verify, build, stage, and gate it
    make <name>.package      make the release archive
    scripts/litmus-test.sh $(uname -m)-apple-darwin

Build locally if you possibly can. CI is an eight-minute round trip and
it will catch staging mistakes that a local build catches in seconds.

The litmus test is the project's real acceptance test: it installs each
archive into a throwaway `HOME` with Homebrew and `/usr/local` stripped
from `PATH`, runs every binary, resolves every man page, then purges
and checks nothing was left behind.

Finally: `make docs` and confirm the new page renders.

## Stubs: names that aren't built

Some tools shouldn't be built here but will be asked for by name. A
stub recipe answers for them. It sets `UNFLAB_KIND`, has no source or
build functions, and puts its reasoning in the header comment — the
same place a built recipe's class argument goes.

- **`refer`** — `get` prints `message.txt`: a terse why-not, and where
  to get it instead. `dig` points at doggo; `bun` explains that its
  installer edits shell rc files with no opt-out.
- **`delegate`** — `get` prints `message.txt` and the command in
  `UNFLAB_INSTALL`, and runs it only on a `y` at the terminal. With no
  terminal it prints and installs nothing. `--uninstall` prints
  `UNFLAB_REMOVE` rather than running anything. Both may use `$PREFIX`
  (the bin directory) and `$BASE` (its parent), which `get` fills in.

Only delegate to an installer that can be told where to install and
not to edit shell config. uv, mise, deno and node (via a one-off `n`)
qualify; bun doesn't, so it's a refer.

Either way `get` exits 1: nothing was installed by unflab.

A stub recipe needs `UNFLAB_NAME`, `UNFLAB_KIND`, `UNFLAB_HOMEPAGE`,
line 1's description, and `message.txt`. `resolve.sh list-recipes`,
`affected.sh`, the Makefile and CI all skip stubs, so none of them try
to build one. `make docs` gives each a page, publishes its text under
`site-extra/stub/`, and lists it in `index.txt` with kind `refer` or
`delegate` and version `-`.

A name unflab doesn't know at all is looked up in webi's sitemap, and
if webi has it, `get` offers to run webi's installer, with the same
confirmation. webi ignores `--prefix` and edits rc files, and the
prompt says so.

## Updating a package

    scripts/check-updates.sh              what has moved on
    scripts/bump.sh <recipe> <version>    rewrite version + re-pin sha

`bump.sh` rewrites only `UNFLAB_VERSION` and `UNFLAB_SOURCE` and
re-pins the checksum. It deliberately does not touch prose: the version
often appears in a comment whose truth a global replace would quietly
destroy. Read the diff and update the header comment and README
yourself.

A second upstream pinned inside a recipe — dutis in `utils/duti` — is
watched when the recipe sets `UNFLAB_<PART>_CHECK` beside
`UNFLAB_<PART>_VERSION`, `_SOURCE` and `_SHA256`. `check-updates.sh`
reports it as `<recipe>/<part>`, and `bump.sh duti/dutis <version>`
rewrites those variables the same way. Its attestation is
`UNFLAB_<PART>_ATTEST`, never the recipe's own. A `_SOURCE` written in
terms of its own `$UNFLAB_<PART>_VERSION` is left as it is. The bump
workflow gives it the branch `bump/duti-dutis`.

A hash computed from a download cannot attest to that download —
`bump.sh` writes a candidate, not a fact. What makes it trustworthy is
CI building and gating it, and a human reading the diff. Nothing here
auto-bumps to main.

## The site

The site deploys on **every push to `main`** — no tag, no version bump.
So a docs fix, a template change, or an edit to `generate-docs.py` goes
live on push.

What it says is generated from two sources, deliberately:

- **Prose** comes from the working tree, so documentation edits are
  live immediately.
- **The download-facing data** — `index.txt` and the per-package
  versions — comes from *the latest release's asset list*.

That split is why a new package needs a release before it appears.
Pages deploys on every push while archives only publish on a tag, so a
package with no archive behind it is left out of `index.txt` entirely.
The site can only ever advertise what `get` can actually fetch —
without that rule it advertises packages that 404, which is exactly
what happened to webi, btop, shfmt and socat.

Stubs are the exception: they have no archive to wait for, so a new or
changed stub goes live on push.

To redeploy the site without touching a package, run the Pages workflow
by hand (`workflow_dispatch`). There is no need to cut a release for it.

## Releases

Tags are `vX.Y.Z`, annotated, and `X` stays `0`.

A tag push is not a marker — `.github/workflows/release.yml` builds
every recipe, publishes a GitHub release with the archives and
`SHA256SUMS`, and dispatches the Pages deploy. Tag only a commit whose
build is green.

**Users never see this number.** They ask for packages by name, and
`get` resolves them through `index.txt`. Nobody should need to know
which unflab they are on, and nothing prompts them to upgrade. The
version is release plumbing — which is an argument for tagging freely
rather than hoarding changes.

### Choosing Y or Z

`scripts/build-key.sh` decides what actually gets rebuilt. It is a
content hash of everything that determines a recipe's artefacts, and
the release job skips any recipe whose key matches the previous
release, copying its archives forward. A release is therefore mostly
unchanged artefacts being republished: v0.3.0 shipped 129 assets and
built three.

So the number says what the release *rebuilt*:

| Change | Rebuilds | Bump |
|---|---|---|
| Site, docs, `generate-docs.py`, docmd config | nothing (live on push) | none |
| A package added, or upstream versions bumped | those recipes only | **Z** |
| `templates/install.sh`, `build.sh`, `package.sh`, `verify.sh` | everything | **Y** |
| A `scripts/lib/*.sh` helper | only recipes sourcing it | **Z** |
| `prereqs.sh`, `check-updates.sh`, `bump.sh`, Makefile, workflows | nothing | none |

**Y is for the installer and for genuinely across-the-board changes** —
`templates/install.sh` ships inside every package, so an installer
bugfix reaches every user and rebuilds every artefact. Keep it
conservative; the aim is that X and Y sit still once the roster
settles.

The last row is the trap. `prereqs.sh` and friends *feel* shared, but
they are not in the build key and change no artefact — verified, not
assumed:

    scripts/build-key.sh <recipe> macos-latest   # before and after

Run that around your change. If the key moves for a recipe you did not
touch, you have a Y. If nothing moves anywhere, you have no release at
all — let it ride along with the next package change.

`scripts/affected.sh` encodes the same three-way split for CI, deciding
which recipes a push actually builds — everything, a scoped few, or
none at all. It is the counterpart to `build-key.sh`: that one answers
"would this artefact differ?" for the release cache, this one answers
"should CI run?", which additionally covers the test scripts. Both
default to doing more work rather than less when a path is unfamiliar,
so a file added to the repo can never silently skip a build.

### Batch package changes into one Z

Several bumps arriving as separate PRs should become **one** Z, not one
each. Merge them all, let `main` build green, then release once.

Merging in quick succession is safe. `build.yml` uses
`group: build-${{ github.ref }}` with `cancel-in-progress: true`, so
each merge to `main` cancels the build of the one before it — but a
push build diffs against the **last commit a Build run on main passed
at**, not the previous push. A cancelled or failed run never becomes
that baseline, so whatever it was building is carried into the next
run's diff until one passes. Green at HEAD therefore means everything
since the last green commit has been built.

Each bump PR is also built on its own, in its own concurrency group,
before it is merged. The build on `main` is the check that they still
build together.

`release.yml` has no concurrency group at all, so several releases in
quick succession run concurrently and fight over a small macOS runner
pool. Another reason for one Z.

### The worker pool

macOS runners are scarce, and GitHub cancels a job it finds none for
after about 15 minutes. `.github/workflows/pool.yml` is a build that
doesn't need all of them: up to five workers share one list, each taking
the next recipe when it finishes one, so a single worker can do it all.

    gh workflow run pool.yml                       # all changed since the release
    gh workflow run pool.yml -f recipes="jq tree"  # just these

Archives are filed as artefacts under the recipe's build key, and a
recipe that has one isn't built again. The **Filed** job is the result;
the run itself shows as failed whenever a worker went without a runner.
`.github/actions/worker-pool/pool.mjs` explains how workers avoid
building the same thing.

It is run by hand, and nothing uses its archives yet.

### Retrying

`scripts/tend.mjs`, run hourly by `.github/workflows/tend.yml`, re-runs
the jobs that got no runner in the newest Build on `main`, the Build of
each open pull request, and the newest worker pool round. If none turn
up it waits longer between tries, up to four hours.

A job that really failed is re-run once. If it fails again, or something
happens the script doesn't recognise, it sends a Pushover message and
leaves the run alone. It also sends one for each whole day without a
runner. It never starts a build or touches a release.

    GITHUB_REPOSITORY=unflab-app/unflab GH_TOKEN=$(gh auth token) \
      scripts/tend.mjs --dry-run                   # what it would do now
    gh workflow disable tend.yml                   # stop it

It needs only Node and its environment, so cron on another machine can
run it if GitHub's schedule proves unreliable.

### Cutting one

Run the **Release** workflow by hand: Actions → Release → Run
workflow, or

    gh workflow run release.yml                      # Y or Z worked out
    gh workflow run release.yml -f bump=Y            # or force one
    gh workflow run release.yml -f dry_run=true      # just show it

`bump` defaults to `auto`: `scripts/release-plan.sh` applies the table
above, calling it a Y when a file in every recipe's build key changed
and a Z otherwise. Run it locally to see the answer first.

It refuses unless `main`'s Build run **at HEAD** is green — if that run
is still queued or running, it waits for it, so dispatching straight
after a merge is fine — and unless
some recipe's build-key inputs (`scripts/build-key.sh --inputs`) have
changed since the last tag. It then works out the next version from the
latest tag, writes an annotated tag listing each affected recipe's
version change (`summary` overrides the subject line), pushes the tag,
and builds and publishes that tag in the same run. A tag pushed with
`GITHUB_TOKEN` triggers no workflow, which is why it is one run and not
two.

Pushing a `vX.Y.Z` tag yourself still works the old way — `git tag -a
vX.Y.Z -F -`, house style in `git tag -l -n1` — and runs the same
release. Either way the release job only publishes if every recipe
succeeded, so a partial release cannot ship.

Releasing is public and hard to walk back. Confirm with the user
before running it unless they have already asked for it.

## Planned: a pyinstaller toolchain

Not built yet — this records the intended shape, so a Python tool isn't
rejected just for being Python.

A Python CLI needs an interpreter, and macOS doesn't ship a usable one.
The default answer is a refer stub pointing at `uv tool install` or
`uvx` (`unflab uv`), which manages exactly that. Bundling is for a tool
unique and useful enough to justify it, and it's messy, so it should be
rare.

When one does, it should be a toolchain, not a one-off recipe:

- `UNFLAB_TOOLCHAIN="pyinstaller"`, provisioned in CI the way pandoc
  and autoconf are: a pinned Python, and PyInstaller at a pinned
  version, both at build time only.
- A shared helper, `scripts/lib/pyinstaller.sh`, that creates a venv,
  installs the tool's pinned requirements with hashes
  (`pip install --require-hashes`), and runs PyInstaller in `--onedir`
  mode. `--onefile` unpacks itself to a temp directory on every run,
  which is slow and leaves files behind.
- The onedir tree staged under `share/<name>/`, with a `bin/` entry
  point that execs into it — the same layout btop uses for its themes.
- The gate still applies: every Mach-O in the bundle — the interpreter,
  and each extension module's `.so` — must link nothing outside
  `/usr/lib` and `/System/`. Wheels that vendor their own dylibs will
  fail it, and that is the point.

## Conventions

**Comments explain why, not what.** This codebase's comments record the
reasoning and the failures behind a decision — which mirror got used
and why a signature must come from beside the tarball that served it,
why `|| true` is load-bearing in `build-key.sh`. Match that. A comment
restating the code is noise; the one recording the bug that made the
line necessary is why the code survives.

**macOS ships bash 3.2.** No `mapfile`, and expanding an empty array
under `set -u` is an error. `build.sh` carries comments where both have
already caused failures.

**Don't edit generated files.** `docs/*.md`, `docmd.config.json` and
`site-extra/` come from `make docs`. Edit the recipe or its README.

**Prefer honest scope.** If part of a package doesn't work or isn't
shipped, say so in the README and the recipe comment — the way
`utils/shfmt` records that `--version` reports `(unknown)`, and
`utils/typst` records that `typst update` replaces an unflab binary
with an unverified upstream one. Being straight about a limitation is
worth more than a clean-looking package.
