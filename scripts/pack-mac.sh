#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
sign=${RCODESIGN:-$(command -v rcodesign || echo "$HOME/.local/share/crumbs-tools/apple-codesign-0.29.0-x86_64-unknown-linux-musl/rcodesign")}
version=$(node -p "require('./package.json').version")
npm run build
./node_modules/.bin/electron-builder --mac --arm64 --x64 --publish never
for pair in arm64:mac-arm64:apple-silicon x64:mac:intel; do
  IFS=: read -r arch folder label <<< "$pair"
  app="dist/$folder/Crumbs.app"
  if [ "$(uname)" = Darwin ]; then codesign --force --deep --sign - "$app"; else "$sign" sign "$app"; fi
  (cd "dist/$folder" && zip -qry -X "../Crumbs-$version-$label.zip" Crumbs.app)
done
ls -lh dist/*.zip
