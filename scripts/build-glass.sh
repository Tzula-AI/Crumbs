#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
sign=${RCODESIGN:-$(command -v rcodesign || echo "$HOME/.local/share/crumbs-tools/apple-codesign-0.29.0-x86_64-unknown-linux-musl/rcodesign")}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
stub() {
  printf -- "--- !tapi-tbd\ntbd-version: 4\ntargets: [ arm64-macos, x86_64-macos ]\ninstall-name: '%s'\nexports:\n  - targets: [ arm64-macos, x86_64-macos ]\n    symbols: [ %s ]\n...\n" "$2" "$3" > "$work/$1.tbd"
}
stub libSystem /usr/lib/libSystem.B.dylib dyld_stub_binder
stub libobjc /usr/lib/libobjc.A.dylib '_objc_getClass, _sel_registerName, _objc_msgSend, _objc_msgSend_stret'
for arch in arm64 x86_64; do
  clang -target "$arch-apple-macos12" -ffreestanding -fvisibility=hidden -Os -Wall -Werror -Wno-incompatible-library-redeclaration -c native/glass.c -o "$work/$arch.o"
  ld64.lld -arch "$arch" -platform_version macos 12.0 26.0 -bundle -undefined dynamic_lookup -L"$work" -lSystem -lobjc "$work/$arch.o" -o "resources/glass/${arch/x86_64/x64}.node"
  "$sign" sign "resources/glass/${arch/x86_64/x64}.node"
done
ls -l resources/glass
