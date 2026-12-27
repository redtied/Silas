#!/usr/bin/env bash
set -euo pipefail
arch="$1"
version="$(node -p "require('./package.json').version")"
release="${SILAS_RELEASE_DIR:-release}"
case "$arch" in x64) expected=x86_64;; arm64) expected=arm64;; *) exit 2;; esac
test "$(uname -m)" = "$expected"
image="$release/Silas-$version-mac-$arch.dmg"
mount="$(mktemp -d)"
trap 'hdiutil detach "$mount" >/dev/null 2>&1 || true; rmdir "$mount" >/dev/null 2>&1 || true' EXIT
hdiutil verify "$image"
hdiutil attach "$image" -readonly -nobrowse -mountpoint "$mount" >/dev/null
cmp build/Install.txt "$mount/Install.txt"
test "$(readlink "$mount/Applications")" = /Applications
app="$mount/Silas.app"
codesign --verify --deep --strict "$app"
test "$(lipo -archs "$app/Contents/MacOS/Silas")" = "$expected"
node scripts/check-linux-smoke.mjs "$app/Contents/MacOS/Silas"
