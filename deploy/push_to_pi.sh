#!/usr/bin/env bash
# Deploy Poly Speedrun to the Pi: build the frontend, bundle it with the backend, upload, install.
# The first run also sets the Pi up; later runs only change what differs. Safe to re-run.
#
#   deploy/push_to_pi.sh
#   PI_HOST=malcolm@192.168.1.155 deploy/push_to_pi.sh   # home network, without Cloudflare
#
# Connects to "pi" in ~/.ssh/config: SSH through Cloudflare (ssh.mcgeld.com), from any network.
# Cloudflare may open a browser sign-in first.
#
# Works from Git Bash on Windows, macOS or Linux. Needs: npm, ssh, scp, tar.
set -euo pipefail

PI_HOST="${PI_HOST:-pi}"
APP_DIR="${APP_DIR:-/var/www/websites/polyspeedrun}"
REMOTE_BUNDLE="/tmp/polyspeedrun-bundle.tar.gz"
REMOTE_STAGE="/tmp/polyspeedrun-stage"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

say() { printf '\033[1;33m==>\033[0m %s\n' "$*"; }

STAGE="$(mktemp -d)"
BUNDLE="$STAGE.tar.gz"
trap 'rm -rf "$STAGE" "$BUNDLE"' EXIT

say "1/4 Building frontend"
(cd frontend && { [ -d node_modules ] || npm install --no-fund --no-audit; } && npm run build)

say "2/4 Bundling"
mkdir -p "$STAGE/frontend"
tar -cf - --exclude='__pycache__' --exclude='*.pyc' app deploy requirements.txt | tar -xf - -C "$STAGE"
cp -R frontend/dist "$STAGE/frontend/dist"
tar -czf "$BUNDLE" -C "$STAGE" .
printf '    bundle: %s\n' "$(du -h "$BUNDLE" | cut -f1)"

say "3/4 Uploading to $PI_HOST"
scp -q "$BUNDLE" "$PI_HOST:$REMOTE_BUNDLE"
ssh "$PI_HOST" "rm -rf '$REMOTE_STAGE' && mkdir -p '$REMOTE_STAGE' && tar -xzf '$REMOTE_BUNDLE' -C '$REMOTE_STAGE' && rm -f '$REMOTE_BUNDLE'"

say "4/4 Installing on the Pi (you may be asked for your sudo password)"
ssh -t "$PI_HOST" "bash '$REMOTE_STAGE/deploy/remote_install.sh' '$REMOTE_STAGE' '$APP_DIR'"

printf '\nDeployed: https://polyspeedrun.com/\n'
