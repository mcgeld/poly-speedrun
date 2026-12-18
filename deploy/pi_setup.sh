#!/usr/bin/env bash
# Runs ON THE PI after every deploy (called by remote_install.sh). Idempotent: the first
# run sets everything up, later runs only change what differs.
#
#   1. Python venv + packages          4. nginx site (tested before reload)
#   2. .env (first run only)           5. local health checks
#   3. systemd service, restarted      6. Cloudflare tunnel hostname + DNS record (once)
#
# Run by hand:  bash /var/www/websites/polyspeedrun/deploy/pi_setup.sh
set -euo pipefail

# Debian keeps nginx in /usr/sbin, which is not on a normal user's PATH over SSH.
export PATH="$PATH:/usr/local/sbin:/usr/sbin:/sbin"

APP=polyspeedrun
SITE_HOST=polyspeedrun.com
# Every hostname the tunnel sends to this site. nginx serves SITE_HOST and 301-redirects the rest to it.
TUNNEL_HOSTS="polyspeedrun.com www.polyspeedrun.com polyspeedrun.mcgeld.com"
# The zone of the Pi's cert.pem. 'cloudflared tunnel route dns' can only create records in this
# zone (for any other hostname it appends the zone, making a wrong record), so DNS for hosts
# outside it is added by hand in the Cloudflare dashboard.
CERT_ZONE=mcgeld.com
PORT=8043
SERVICE="$APP-api"
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

say()  { printf '\033[1;33m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;31mWARNING:\033[0m %s\n' "$*"; }

# Copy $1 to $2 (root-owned) only if it differs. Returns 0 when it changed.
install_if_changed() {
  if [ -f "$2" ] && cmp -s "$1" "$2"; then return 1; fi
  sudo install -m 644 "$1" "$2"
  return 0
}

command -v nginx >/dev/null || { warn "nginx is not installed on this Pi."; exit 1; }

# ---------------------------------------------------------------- 1. Python
if [ ! -x "$APP_DIR/.venv/bin/python" ]; then
  say "Creating Python venv"
  if ! python3 -m venv "$APP_DIR/.venv" 2>/dev/null; then
    rm -rf "$APP_DIR/.venv"
    sudo apt-get install -y python3-venv
    python3 -m venv "$APP_DIR/.venv"
  fi
  "$APP_DIR/.venv/bin/pip" install --quiet --upgrade pip
fi
say "Installing Python packages"
"$APP_DIR/.venv/bin/pip" install --quiet -r "$APP_DIR/requirements.txt"

# ---------------------------------------------------------------- 2. .env
if [ ! -f "$APP_DIR/.env" ]; then
  say "Writing $APP_DIR/.env"
  printf 'PORT=%s\nDATA_DIR=%s/data\n' "$PORT" "$APP_DIR" > "$APP_DIR/.env"
  chmod 640 "$APP_DIR/.env"
fi

# ---------------------------------------------------------------- 3. systemd
if ss -ltnH "sport = :$PORT" | grep -q . && ! systemctl is-active --quiet "$SERVICE"; then
  warn "Port $PORT is already used by another program on this Pi:"
  sudo ss -ltnpH "sport = :$PORT" || true
  warn "Pick another port: change it in .env, deploy/$SERVICE.service, deploy/nginx-$APP.conf and deploy/pi_setup.sh, then deploy again."
  exit 1
fi
# The unit runs as whoever deploys (the user that owns $APP_DIR).
unit_tmp="$(mktemp)"
sed "s/__PI_USER__/$(id -un)/g" "$APP_DIR/deploy/$SERVICE.service" > "$unit_tmp"
if install_if_changed "$unit_tmp" "/etc/systemd/system/$SERVICE.service"; then
  say "Installed /etc/systemd/system/$SERVICE.service"
  sudo systemctl daemon-reload
fi
rm -f "$unit_tmp"
sudo systemctl enable --quiet "$SERVICE"
say "Restarting $SERVICE"
sudo systemctl restart "$SERVICE"

# ---------------------------------------------------------------- 4. nginx
AVAILABLE="/etc/nginx/sites-available/$APP"
ENABLED="/etc/nginx/sites-enabled/$APP"
if install_if_changed "$APP_DIR/deploy/nginx-$APP.conf" "$AVAILABLE" || [ ! -e "$ENABLED" ]; then
  say "Enabling nginx site $APP"
  sudo ln -sf "$AVAILABLE" "$ENABLED"
  if sudo nginx -t 2>/tmp/"$APP"-nginx-test.log; then
    sudo systemctl reload nginx
  else
    cat /tmp/"$APP"-nginx-test.log
    sudo rm -f "$ENABLED"   # don't leave a broken site that blocks other sites' reloads
    warn "nginx rejected deploy/nginx-$APP.conf; the site was disabled again. Fix it and deploy again."
    exit 1
  fi
fi

# ---------------------------------------------------------------- 5. health
ok=false
for _ in $(seq 1 15); do
  if curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1; then ok=true; break; fi
  sleep 1
done
if $ok; then
  say "Backend healthy on 127.0.0.1:$PORT"
else
  warn "Backend is not answering on port $PORT. See: journalctl -u $SERVICE -n 50"
fi
if curl -fsS -H "Host: $SITE_HOST" http://127.0.0.1/api/health >/dev/null 2>&1; then
  say "nginx routes $SITE_HOST correctly"
else
  warn "nginx did not route $SITE_HOST to the backend. Check: sudo nginx -T | grep -n $SITE_HOST"
fi

# ---------------------------------------------------------------- 6. Cloudflare tunnel
manual_tunnel_help() {
  echo "    In Cloudflare Zero Trust > Networks > Tunnels > (your tunnel) > Public Hostname, add:"
  for h in $TUNNEL_HOSTS; do echo "      $h  ->  http://localhost:80"; done
}

add_ingress() {  # $1 = config file, $2 = hostname
  local cfg="$1" host="$2" tmp out
  if sudo grep -qE "hostname:[[:space:]]*[\"']?${host//./\\.}[\"']?[[:space:]]*$" "$cfg"; then
    say "Tunnel already routes $host"
    return 0
  fi
  say "Adding $host to the tunnel ($cfg)"
  tmp="$(mktemp)"
  # Insert the new rule just above the catch-all "- service: http_status:404" rule.
  if ! sudo cat "$cfg" | awk -v host="$host" '
      !done && /^[[:space:]]*-[[:space:]]*service:[[:space:]]*http_status:/ {
        match($0, /^[[:space:]]*/); ind = substr($0, 1, RLENGTH)
        print ind "- hostname: " host
        print ind "  service: http://localhost:80"
        done = 1
      }
      { print }
      END { if (!done) exit 3 }' > "$tmp"; then
    rm -f "$tmp"
    warn "No catch-all '- service: http_status:404' rule in $cfg; add this ingress rule by hand:"
    echo "      - hostname: $host"
    echo "        service: http://localhost:80"
    return 0
  fi
  if ! out="$(cloudflared tunnel --config "$tmp" ingress validate 2>&1)"; then
    rm -f "$tmp"
    echo "$out" | tail -n 5
    warn "cloudflared rejected the edited config; $cfg was left unchanged."
    return 0
  fi
  sudo cp -p "$cfg" "$cfg.bak.$(date +%Y%m%d%H%M%S)"
  sudo cp "$tmp" "$cfg"   # cp onto the existing file keeps its owner and mode
  rm -f "$tmp"
  restart_tunnel=true   # done at the very end, see below
}

# DNS: a proxied CNAME <host> -> <tunnel-id>.cfargotunnel.com, created once per host.
add_dns() {  # $1 = tunnel id, $2 = cert.pem, $3 = hostname
  local tunnel="$1" cert="$2" host="$3" marker out
  marker="$APP_DIR/.tunnel-dns-done-$host"
  if [ -f "$marker" ]; then return 0; fi
  case "$host" in
    *."$CERT_ZONE"|"$CERT_ZONE") ;;
    *)
      say "DNS for $host is managed in the Cloudflare dashboard (outside $CERT_ZONE):"
      echo "      CNAME  $host  ->  ${tunnel_id:-<tunnel-id>}.cfargotunnel.com  (Proxied)"
      return 0 ;;
  esac
  if [ -z "$tunnel" ] || [ -z "$cert" ]; then
    warn "Can't create the DNS record automatically (no cert.pem from 'cloudflared tunnel login')."
    echo "    In Cloudflare DNS add: CNAME  $host  ->  ${tunnel:-<tunnel-id>}.cfargotunnel.com  (Proxied)"
    return 0
  fi
  say "Creating DNS record for $host"
  if out="$(sudo cloudflared tunnel --origincert "$cert" route dns "$tunnel" "$host" 2>&1)"; then
    echo "$out" | tail -n 2
    if grep -q "$host\." <<<"$out"; then
      warn "cloudflared created the record under a different zone than $host."
      warn "cert.pem belongs to another domain: delete that record and add the CNAME by hand."
    else
      touch "$marker"
    fi
  elif grep -qi 'already exists' <<<"$out"; then
    say "DNS record for $host already exists"
    touch "$marker"
  else
    echo "$out" | tail -n 3
    warn "Could not create the DNS record. In Cloudflare DNS add: CNAME $host -> $tunnel.cfargotunnel.com (Proxied)"
  fi
}

setup_tunnel() {
  local exec_line cfg cand tunnel cert host
  tunnel_id=""
  exec_line="$(systemctl cat cloudflared 2>/dev/null | grep -m1 '^ExecStart=' || true)"
  if [ -z "$exec_line" ]; then
    warn "No cloudflared service found, so the tunnel was not configured."
    manual_tunnel_help; return 0
  fi
  if grep -q -- '--token' <<<"$exec_line"; then
    say "This tunnel is managed from the Cloudflare dashboard, so add the hostnames there (once):"
    manual_tunnel_help; return 0
  fi

  cfg=""
  for cand in "$(sed -nE 's/.*--config[ =]+([^ ]+).*/\1/p' <<<"$exec_line")" \
              /etc/cloudflared/config.yml /etc/cloudflared/config.yaml \
              "$HOME/.cloudflared/config.yml" "$HOME/.cloudflared/config.yaml"; do
    if [ -n "$cand" ] && sudo test -f "$cand"; then cfg="$cand"; break; fi
  done
  if [ -z "$cfg" ]; then
    warn "Could not find the cloudflared config.yml."; manual_tunnel_help; return 0
  fi

  for host in $TUNNEL_HOSTS; do add_ingress "$cfg" "$host"; done

  cert=""
  for cand in "$HOME/.cloudflared/cert.pem" /etc/cloudflared/cert.pem /root/.cloudflared/cert.pem; do
    if sudo test -f "$cand"; then cert="$cand"; break; fi
  done
  tunnel="$(sudo awk '/^tunnel:/ { print $2; exit }' "$cfg" | tr -d "\"'")"
  # The config may name the tunnel; hand-made CNAMEs need its ID. (route dns accepts either.)
  if [ -n "$tunnel" ] && [ -n "$cert" ] && ! [[ "$tunnel" =~ ^[0-9a-f-]{36}$ ]]; then
    tunnel_id="$(sudo cloudflared tunnel --origincert "$cert" list 2>/dev/null | awk -v n="$tunnel" '$2 == n { print $1; exit }' || true)"
  fi
  for host in $TUNNEL_HOSTS; do add_dns "$tunnel" "$cert" "$host"; done
}
restart_tunnel=false
setup_tunnel

if $restart_tunnel; then
  # The deploy may be running over SSH through this same tunnel, and restarting it here would cut
  # the connection. Let systemd do it a few seconds after this script has finished.
  say "Restarting the Cloudflare tunnel in 5 seconds (all sites on it blink briefly)"
  sudo systemd-run --quiet --collect --on-active=5 systemctl restart cloudflared
fi

say "Done: https://$SITE_HOST/"
