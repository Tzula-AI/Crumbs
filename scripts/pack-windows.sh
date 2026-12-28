#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
wine_image=electronuserland/builder@sha256:f3a8d451994c881d0972e7b1846ee4d4fdc15eb41fc6b1f350b38cbf99ca90fe
version=$(node -p "require('./package.json').version")
npm run build
if [ "$(uname)" = Linux ] && ! command -v wine >/dev/null; then
  docker run --rm -v "$PWD:/project" -w /project "$wine_image" bash -c \
    "./node_modules/.bin/electron-builder --win --x64 --publish never; code=\$?; chown -R $(id -u):$(id -g) dist; exit \$code"
else
  ./node_modules/.bin/electron-builder --win --x64 --publish never
fi
ls -lh "dist/Crumbs-$version-windows-x64.exe"
