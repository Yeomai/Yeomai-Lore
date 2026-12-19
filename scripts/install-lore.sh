#!/bin/sh
set -eu

ROOT="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
VERSION="${LORE_VERSION:-0.16.0}"
INSTALL_DIR="${LORE_INSTALL_DIR:-$ROOT/data/local/bin}"
REPO="${LORE_REPO:-EpicGames/lore}"
BINARIES="${LORE_INSTALL_BINARIES:-lore loreserver}"
TARGET_OS="${LORE_TARGET_OS:-$(uname -s)}"
TARGET_ARCH="${LORE_TARGET_ARCH:-$(uname -m)}"
SKIP_EXECUTE="${LORE_SKIP_EXECUTE:-0}"

case "$TARGET_OS" in
  Darwin|darwin)
    os=apple-darwin
    exe_suffix=""
    archive_ext="tar.gz"
    ;;
  Linux|linux)
    os=unknown-linux-gnu
    exe_suffix=""
    archive_ext="tar.gz"
    ;;
  MINGW*|MSYS*|CYGWIN*|Windows|windows)
    os=pc-windows-msvc
    exe_suffix=".exe"
    archive_ext="zip"
    ;;
  *) echo "Unsupported operating system: $TARGET_OS" >&2; exit 1 ;;
esac

case "$TARGET_ARCH" in
  arm64|aarch64) arch=aarch64 ;;
  x86_64|amd64|x64) arch=x86_64 ;;
  *) echo "Unsupported architecture: $TARGET_ARCH" >&2; exit 1 ;;
esac

triple="$arch-$os"
mkdir -p "$INSTALL_DIR"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT INT TERM

install_binary() {
  binary="$1"
  installed="$INSTALL_DIR/$binary$exe_suffix"
  if [ -x "$installed" ] && [ "$SKIP_EXECUTE" = "1" ]; then
    echo "$binary $VERSION already installed"
    return
  fi
  if [ -x "$installed" ] &&
     "$installed" --version 2>/dev/null | grep -q "$VERSION"; then
    echo "$binary $VERSION already installed"
    return
  fi

  url="https://github.com/$REPO/releases/download/v$VERSION/$binary-v$VERSION-$triple.$archive_ext"
  archive="$work/$binary.$archive_ext"
  extract="$work/$binary"
  mkdir -p "$extract"
  echo "Downloading $binary $VERSION for $triple"
  curl -fL \
    --retry 5 \
    --retry-delay 2 \
    --retry-all-errors \
    --connect-timeout 15 \
    "$url" -o "$archive"
  if [ "$archive_ext" = "zip" ]; then
    unzip -q "$archive" -d "$extract"
  else
    tar -xzf "$archive" -C "$extract"
  fi
  source_binary="$(find "$extract" -type f -name "$binary$exe_suffix" | head -n 1)"
  if [ -z "$source_binary" ]; then
    echo "Archive does not contain $binary" >&2
    exit 1
  fi
  install -m 0755 "$source_binary" "$installed"
  if [ "$SKIP_EXECUTE" != "1" ]; then
    "$installed" --version
  else
    echo "$binary $VERSION installed (execution skipped for cross-architecture build)"
  fi
}

for binary in $BINARIES; do
  install_binary "$binary"
done
echo "Installed Lore binaries ($BINARIES) in $INSTALL_DIR"
