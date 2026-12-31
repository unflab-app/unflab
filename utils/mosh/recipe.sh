# mosh -- remote shell that survives roaming and dropped connections
#
# Class 1 (dependency escape). `brew install mosh` pulls protobuf, and
# protobuf pulls abseil. mosh uses a sliver of the first and none of the
# second: its messages are declared LITE_RUNTIME, so all it needs is
# protobuf's small "lite" library, linked statically here.
#
# The rest comes from macOS: AES from CommonCrypto, which is upstream's
# own default on a Mac, plus zlib and ncurses.
#
# `mosh` itself is a Perl script that starts the server over ssh and then
# runs mosh-client. macOS's /usr/bin/perl has every module it wants.

UNFLAB_NAME=mosh
UNFLAB_VERSION=1.4.0
UNFLAB_VERSION_FLAG=--version
UNFLAB_HOMEPAGE=https://mosh.org/
UNFLAB_LICENSE=GPL-3.0-or-later
UNFLAB_SOURCE=https://github.com/mobile-shell/mosh/releases/download/mosh-1.4.0/mosh-1.4.0.tar.gz
UNFLAB_CHECK=github:mobile-shell/mosh
UNFLAB_SHA256=872e4b134e5df29c8933dff12350785054d2fd2839b5ae6b5587b14db1465ddd
# For 1.4.0 the pin was compared by hand with that announcement, whose
# signature is good for the key at https://mosh.org/keithw-gpg.txt.
UNFLAB_ATTEST='none:upstream gives the SHA-256 only in the prose of a signed announcement, https://mosh.org/mosh-1.4.0-released.html'
UNFLAB_TOOLCHAIN="c c++ make pkg-config"
UNFLAB_CLASS=1
UNFLAB_PACKAGES=mosh

# shellcheck source=../../scripts/lib/protobuf.sh
source "$ROOT_DIR/scripts/lib/protobuf.sh"

unflab_build() {
  unflab_static_protobuf

  # configure insists on finding protobuf through pkg-config, whose
  # answer is the full library. protobuf_LIBS overrides just that part.
  export PKG_CONFIG_PATH="$UNFLAB_PROTOBUF_PREFIX/lib/pkgconfig"

  ./configure \
    --prefix="$BUILD_DIR/../install" \
    --with-crypto-library=apple-common-crypto \
    --enable-completion \
    PROTOC="$UNFLAB_PROTOBUF_PREFIX/bin/protoc" \
    protobuf_LIBS="-L$UNFLAB_PROTOBUF_PREFIX/lib -lprotobuf-lite" \
    >/dev/null
  make -j"$(sysctl -n hw.ncpu)"
  make install >/dev/null
}

unflab_stage() {
  local pfx="$BUILD_DIR/../install" f

  install -d "$STAGE_DIR/bin" "$STAGE_DIR/share/man/man1" "$STAGE_DIR/completion"
  for f in mosh mosh-client mosh-server; do
    install -m 755 "$pfx/bin/$f" "$STAGE_DIR/bin/$f"
    install -m 644 "$pfx/share/man/man1/$f.1" "$STAGE_DIR/share/man/man1/$f.1"
  done
  install -m 644 conf/bash-completion/completions/mosh "$STAGE_DIR/completion/mosh.bash"

  install -m 644 COPYING "$STAGE_DIR/LICENSE"
  # Part of the binaries, and its licence asks for the notice to go along.
  install -m 644 "$BUILD_DIR/../deps/share/protobuf/LICENSE" "$STAGE_DIR/LICENSE-protobuf"
  install -m 644 "$RECIPE_DIR/README.md" "$STAGE_DIR/README.md"
  install -m 644 "$RECIPE_DIR/post-install.txt" "$STAGE_DIR/.unflab/post-install.txt"
}
