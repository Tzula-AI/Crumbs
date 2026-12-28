#!/usr/bin/env bash
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
if [ -x "$here/crumbs" ]; then packaged=$here; else packaged="$here/../dist/linux-unpacked"; fi
packaged=${1:-$packaged}
if [ ! -x "$packaged/crumbs" ] || [ ! -f "$packaged/resources/app.asar" ]; then
  echo "No packaged Crumbs in $packaged. Run npm run linux first." >&2
  exit 1
fi
packaged=$(cd "$packaged" && pwd)

data=${XDG_DATA_HOME:-$HOME/.local/share}
home="$data/crumbs"
app="$home/app"
if [ "$packaged" = "$app" ]; then
  echo "This folder is the installed copy already." >&2
  exit 1
fi
for process in /proc/[0-9]*/exe; do
  if [ "$(readlink "$process" 2>/dev/null)" = "$app/crumbs" ] && ! tr '\0' '\n' < "${process%/exe}/cmdline" 2>/dev/null | grep -qE '/(host|agent)\.cjs$'; then
    echo "Crumbs is open. Quit it, then run this again." >&2
    exit 1
  fi
done

mkdir -p "$home" "$data/applications" "$data/icons/hicolor/1024x1024/apps"
rm -rf "$home/app.new"
cp -a "$packaged" "$home/app.new"
if [ -d "$app" ]; then
  rm -rf "$home/app.old"
  mv "$app" "$home/app.old"
fi
if ! mv "$home/app.new" "$app"; then
  if [ -d "$home/app.old" ]; then mv "$home/app.old" "$app"; fi
  exit 1
fi
rm -rf "$home/app.old"

cp "$app/crumbs.png" "$data/icons/hicolor/1024x1024/apps/crumbs.png"
command=$(printf '%s' "$app/crumbs" | sed 's/[\\"`$]/\\&/g; s/%/%%/g; s/\\/\\\\/g')
cat > "$data/applications/crumbs.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Crumbs
Comment=Save what you see and find it again
Exec="$command"
Icon=$app/crumbs.png
Terminal=false
Categories=Graphics;
StartupWMClass=crumbs
DESKTOP
if command -v update-desktop-database >/dev/null; then update-desktop-database "$data/applications" || true; fi

if ! unshare -U true 2>/dev/null; then
  echo "This system does not allow unprivileged user namespaces, which Crumbs needs to start safely." >&2
fi
echo "Installed in $app"
