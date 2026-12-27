#!/usr/bin/env bash
set -euo pipefail
version="$(node -p "require('./package.json').version")"
release="${SILAS_RELEASE_DIR:-release}"
for arch in x64 arm64; do
  image="$release/Silas-$version-mac-$arch.dmg"
  hdiutil verify "$image"
  mount="$(mktemp -d)"
  trap 'hdiutil detach "$mount" >/dev/null 2>&1 || true; rmdir "$mount" >/dev/null 2>&1 || true' EXIT
  hdiutil attach "$image" -readonly -nobrowse -mountpoint "$mount" >/dev/null
  cmp build/Install.txt "$mount/Install.txt"
  test "$(readlink "$mount/Applications")" = /Applications
  app="$mount/Silas.app"
  test -x "$app/Contents/MacOS/Silas"
  test "$(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist")" = "$version"
  if [ "$arch" = x64 ]; then
    expected=x86_64; unpacked="$release/mac/Silas.app"
  else
    expected=arm64; unpacked="$release/mac-arm64/Silas.app"
  fi
  test "$(lipo -archs "$app/Contents/MacOS/Silas")" = "$expected"
  codesign --verify --deep --strict "$app"
  codesign -dv --verbose=4 "$app" 2>&1 | grep '^Signature=adhoc$' >/dev/null
  for helper_arch in x64 arm64; do
    helper="$app/Contents/Resources/vendor/wireproxy-$helper_arch"
    test -x "$helper"
    if [ "$helper_arch" = x64 ]; then expected_helper=x86_64; else expected_helper=arm64; fi
    test "$(lipo -archs "$helper")" = "$expected_helper"
    codesign --verify --strict "$helper"
    # The ad-hoc signature can change Mach-O bytes; afterSign first checks the
    # unsigned files against pinned vendor bytes, then signs them. The mounted
    # image must match the final signed unpacked artifacts, not unsigned input.
    cmp "$helper" "$unpacked/Contents/Resources/vendor/wireproxy-$helper_arch"
  done
  node scripts/check-packaged-content.mjs "$app" dist "$unpacked/Contents/Resources/vendor"
  hdiutil detach "$mount" >/dev/null
  rmdir "$mount"
  trap - EXIT
  echo "PASS: macOS $arch image mounts; bundle, signature, ASAR, helpers and architecture match"
done
