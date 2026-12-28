#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
name="Crumbs-$version-linux-x64"
npm run build
./node_modules/.bin/electron-builder --linux dir --x64 --publish never -c.electronDist=node_modules/electron/dist
rm -f dist/linux-unpacked/resources/default_app.asar
cp resources/icon.png dist/linux-unpacked/crumbs.png
cp scripts/install-linux.sh dist/linux-unpacked/install.sh
tar -czf "dist/$name.tar.gz" --owner=0 --group=0 --transform "s,^linux-unpacked,$name," -C dist linux-unpacked
ls -lh "dist/$name.tar.gz"
