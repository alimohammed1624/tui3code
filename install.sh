#!/bin/sh
# Installs TUI3 Code (`tui3`), a terminal client for T3 Code servers.
#
#   curl -fsSL https://raw.githubusercontent.com/alimohammed1624/tui3code/main/install.sh | sh
#
# Environment:
#   TUI3_VERSION      version to install, e.g. 0.1.0 (default: latest release)
#   TUI3_INSTALL_DIR  where to put the binary (default: $HOME/.local/bin)
#
# Running it again upgrades an existing install; tui3 also updates itself on startup.
set -eu

REPO="alimohammed1624/tui3code"
INSTALL_DIR="${TUI3_INSTALL_DIR:-$HOME/.local/bin}"

say() { printf '%s\n' "tui3 install: $*"; }
die() { printf '%s\n' "tui3 install: error: $*" >&2; exit 1; }

need() { command -v "$1" > /dev/null 2>&1 || die "'$1' is required but was not found."; }

need uname
need tar
need mkdir
if command -v curl > /dev/null 2>&1; then
  fetch() { curl -fsSL --retry 3 -o "$2" "$1"; }
elif command -v wget > /dev/null 2>&1; then
  fetch() { wget -q -O "$2" "$1"; }
else
  die "either 'curl' or 'wget' is required."
fi

os="$(uname -s)"
arch="$(uname -m)"
case "$os" in
  Linux) os=linux ;;
  Darwin) os=darwin ;;
  *) die "unsupported operating system: $os. Prebuilt binaries exist for Linux and macOS; on other systems build from source (see https://github.com/$REPO#building-from-source)." ;;
esac
case "$arch" in
  x86_64 | amd64) arch=x64 ;;
  arm64 | aarch64) arch=arm64 ;;
  *) die "unsupported CPU architecture: $arch. Prebuilt binaries exist for x64 and arm64." ;;
esac

# An x64 shell under Rosetta on Apple silicon should still get the native build.
if [ "$os" = darwin ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2> /dev/null || echo 0)" = 1 ]; then
  arch=arm64
fi

if [ "$os" = linux ]; then
  if ldd --version 2>&1 | grep -qi musl || { [ -e /etc/alpine-release ] && ! ldd --version > /dev/null 2>&1; }; then
    die "musl-based Linux (e.g. Alpine) is not supported yet; the prebuilt binaries need glibc."
  fi
fi

asset="tui3-$os-$arch.tar.gz"
if [ -n "${TUI3_VERSION:-}" ]; then
  version="${TUI3_VERSION#v}"
  version="${version#tui3-v}"
  base="https://github.com/$REPO/releases/download/tui3-v$version"
  label="$version"
else
  base="https://github.com/$REPO/releases/latest/download"
  label="latest"
fi

if command -v sha256sum > /dev/null 2>&1; then
  sha256() { sha256sum "$1" | cut -d ' ' -f 1; }
elif command -v shasum > /dev/null 2>&1; then
  sha256() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
else
  die "either 'sha256sum' or 'shasum' is required to verify the download."
fi

tmp="$(mktemp -d 2> /dev/null || mktemp -d -t tui3)"
trap 'rm -rf "$tmp"' EXIT INT TERM

say "downloading $asset ($label)"
fetch "$base/$asset" "$tmp/$asset" || die "could not download $base/$asset. Check that release '$label' exists and has a build for $os-$arch."
fetch "$base/checksums.txt" "$tmp/checksums.txt" || die "could not download $base/checksums.txt."

expected="$(grep " $asset\$" "$tmp/checksums.txt" | cut -d ' ' -f 1)"
[ -n "$expected" ] || die "checksums.txt has no entry for $asset."
actual="$(sha256 "$tmp/$asset")"
[ "$expected" = "$actual" ] || die "checksum mismatch for $asset (expected $expected, got $actual)."

tar -xzf "$tmp/$asset" -C "$tmp" tui3 || die "could not unpack $asset."
chmod 755 "$tmp/tui3"
if [ "$os" = darwin ]; then
  xattr -d com.apple.quarantine "$tmp/tui3" 2> /dev/null || true
fi

mkdir -p "$INSTALL_DIR" || die "could not create $INSTALL_DIR."
# Move into place atomically so upgrading a running tui3 does not corrupt it.
mv -f "$tmp/tui3" "$INSTALL_DIR/.tui3.new" 2> /dev/null || cp "$tmp/tui3" "$INSTALL_DIR/.tui3.new" || die "could not write to $INSTALL_DIR (set TUI3_INSTALL_DIR to a writable directory)."
mv -f "$INSTALL_DIR/.tui3.new" "$INSTALL_DIR/tui3" || die "could not install to $INSTALL_DIR/tui3."

installed="$("$INSTALL_DIR/tui3" --version 2> /dev/null || echo "?")"
say "installed tui3 $installed to $INSTALL_DIR/tui3"

case ":${PATH}:" in
  *":$INSTALL_DIR:"*) ;;
  *)
    say "warning: $INSTALL_DIR is not on your PATH. Add it, for example:"
    say "  echo 'export PATH=\"$INSTALL_DIR:\$PATH\"' >> ~/.profile"
    ;;
esac

say "next: tui3 --pair '<pairing link from \`t3 pair\`>'"
