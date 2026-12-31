# unflab_static_protobuf -- build Protocol Buffers as static libraries.
#
# macOS has no protobuf for other programs to use: no headers, and no
# protoc to generate code with.
#
# 3.21 is deliberate, not neglect. From 22 on, protobuf is built on
# abseil, a much larger library, and 3.21.12 is the last release without
# it. That line gets no more fixes, so weigh what a new consumer would
# feed it: mosh parses only messages it has already authenticated.
#
# Sets, on return:
#
#   UNFLAB_PROTOBUF_PREFIX   directory holding bin/protoc, include/,
#                            lib/libprotobuf-lite.a and lib/libprotobuf.a
#                            (and lib/pkgconfig for consumers that look
#                            for protobuf.pc), and share/protobuf/LICENSE
#
# Cached per recipe, like the other dependency helpers.

UNFLAB_PROTOBUF_VERSION=3.21.12
UNFLAB_PROTOBUF_SOURCE="https://github.com/protocolbuffers/protobuf/releases/download/v21.12/protobuf-cpp-3.21.12.tar.gz"
UNFLAB_PROTOBUF_SHA256=4eab9b524aa5913c6fffb20b2a8abf5ef7f95a80bc0701f3a6dbb4c607f73460

unflab_static_protobuf() {
  local deps="$BUILD_DIR/../deps"
  local src="$BUILD_DIR/../protobuf-$UNFLAB_PROTOBUF_VERSION"
  UNFLAB_PROTOBUF_PREFIX="$deps"

  [ -f "$deps/lib/libprotobuf-lite.a" ] && return 0

  echo "==> Building protobuf $UNFLAB_PROTOBUF_VERSION (static)"
  mkdir -p "$deps"

  local tarball="$BUILD_DIR/../protobuf.tar.gz"
  curl -fsSL --connect-timeout 15 --max-time 300 --retry 2 \
    -o "$tarball" "$UNFLAB_PROTOBUF_SOURCE"

  local actual
  actual="$(shasum -a 256 "$tarball" | awk '{print $1}')"
  if [ "$actual" != "$UNFLAB_PROTOBUF_SHA256" ]; then
    echo "protobuf.sh: checksum mismatch" >&2
    echo "  expected: $UNFLAB_PROTOBUF_SHA256" >&2
    echo "  actual:   $actual" >&2
    exit 1
  fi

  rm -rf "$src"
  tar xzf "$tarball" -C "$BUILD_DIR/.."

  # --disable-shared means no dylib is produced, so nothing can become a
  # runtime dependency. zlib is only for protobuf's own gzip streams.
  ( cd "$src" && \
    ./configure --prefix="$deps" --disable-shared --enable-static \
      --without-zlib >/dev/null && \
    make -j"$(sysctl -n hw.ncpu)" >/dev/null && \
    make install >/dev/null )

  install -d "$deps/share/protobuf"
  install -m 644 "$src/LICENSE" "$deps/share/protobuf/LICENSE"
}
