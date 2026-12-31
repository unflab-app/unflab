# mosh (unflab build)

mosh is a replacement for an interactive `ssh` session. It keeps the
session alive when you change network, close the lid or lose signal, and
shows what you type straight away rather than after a round trip.

```sh
# Log in, as you would with ssh
mosh user@host

# Run something other than a login shell
mosh user@host -- tmux attach

# Pass options to ssh, which makes the first connection
mosh --ssh="ssh -p 2222" user@host

# The server isn't on the PATH ssh gives it
mosh --server=/home/me/.local/bin/mosh-server user@host

# Leave a session that has stopped responding: Ctrl-^ then .
```

mosh has to be installed at both ends. It logs in over ssh, starts
`mosh-server` there, then talks to it directly over UDP, on a port from
60000 to 61000. A firewall in between has to let those through.

It carries only the terminal: no port, agent or X11 forwarding, and no
scrollback, so it's often used with tmux.

## Connecting to a Mac

ssh looks for `mosh-server` on a shorter `PATH` than your terminal has.
If the connection fails with `command not found: mosh-server`, add the
directory to `~/.zshenv` on the Mac being connected to:

```sh
export PATH="$HOME/.local/bin:$PATH"
```

`~/.zshrc` isn't enough: zsh reads it only for interactive shells. If the
macOS firewall is on, it must also allow `mosh-server`.

## Install

```sh
./install.sh                      # into ~/.local/bin
./install.sh --prefix /usr/local/bin
./install.sh --uninstall
```

## About this build

`brew install mosh` pulls in **protobuf**, which pulls in **abseil**. This
package needs neither: mosh uses only protobuf's small "lite" library,
which is compiled from source and linked in.

That is protobuf 3.21.12, the last release that doesn't need abseil. It
no longer gets fixes. mosh hands it only messages that have already been
decrypted and authenticated with the session's key, so a stranger on the
network can't reach it.

Everything else comes with macOS. `otool -L` shows only `libSystem`,
`libc++`, `libncurses` and `libz`, all from `/usr/lib`. Encryption uses
Apple's CommonCrypto, upstream's default on a Mac. `mosh` itself is a Perl
script, run by the Perl macOS includes.

A bash completion is installed. Upstream has none for zsh or fish.
