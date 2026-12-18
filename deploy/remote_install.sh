#!/usr/bin/env bash
# Runs ON THE PI (invoked by push_to_pi.ps1 / push_to_pi.sh over ssh -t).
# Installs an unpacked bundle from $STAGE into $APP_DIR, then runs pi_setup.sh.
#
#   bash remote_install.sh <stage_dir> <app_dir>
set -euo pipefail

STAGE="${1:?stage dir}"
APP_DIR="${2:?app dir}"

say() { printf '\033[1;33m==>\033[0m %s\n' "$*"; }

# First deploy: create the app directory owned by this user, group www-data (for nginx).
mkdir -p "$APP_DIR" 2>/dev/null || true
if [ ! -d "$APP_DIR" ] || [ ! -w "$APP_DIR" ]; then
  say "Creating $APP_DIR (sudo)"
  sudo mkdir -p "$APP_DIR"
  sudo chown "$(id -un)":www-data "$APP_DIR"
  sudo chmod 2775 "$APP_DIR"   # setgid: new files inherit group www-data
fi
mkdir -p "$APP_DIR/data" "$APP_DIR/frontend"

say "Installing code"
for d in app deploy; do
  rm -rf "${APP_DIR:?}/$d"
  cp -a "$STAGE/$d" "$APP_DIR/$d"
done
cp -a "$STAGE/requirements.txt" "$APP_DIR/"

say "Installing frontend build"
rm -rf "$APP_DIR/frontend/dist"
cp -a "$STAGE/frontend/dist" "$APP_DIR/frontend/dist"

chmod -R g+rX "$APP_DIR/frontend/dist"
chmod 2775 "$APP_DIR/data"   # data/ is never overwritten by a deploy
rm -rf "$STAGE"

bash "$APP_DIR/deploy/pi_setup.sh"
