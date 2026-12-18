# Poly Speedrun

Live at **https://polyspeedrun.com/**. Created by pi-site-kit.

## Controls

- **Drag** (one finger or the mouse) rolls the sculpture like a trackball.
- **Twist** spins it flat, about the axis pointing at the player: two fingers on touch screens
  (like rotating a photo), or Shift / Ctrl / Option-drag or right-click drag with a mouse, turning
  around the centre of the play area. Both live in `frontend/src/game/engine.ts` (`onMove`).

## Develop

```powershell
.\dev.ps1
```

Starts the FastAPI backend on port 8043 (auto-reload, second window) and the Vite dev server
(opens the browser). Vite proxies `/api` to the backend, the same way nginx does on the Pi.

- Page: `frontend/src/App.tsx`, styles in `frontend/src/index.css`, static files in `frontend/public/`
- API: `app/main.py`. Every route must start with `/api/`. Keep `/api/health`: deploys check it.
- Persistent files (SQLite, uploads): `data/` (`DATA_DIR`). Deploys never overwrite it.

## Friends

No accounts. Each device makes a random secret id on first visit (`frontend/src/game/friends.ts`,
localStorage); the server only keeps `pid = sha256(secret)[:32]`, which is what friends know each
other by, so a friend can read your result but never post one as you. The friend list and nicknames
live only in the browser.

- `app/friends.py`, SQLite at `data/friends.db`: `results` (one row per player, replaced on each
  daily), `invites` (one-time links, 7 days) and `acceptances` (tells the inviter who accepted, with
  the name they gave; deleted once the inviter's app acknowledges it).
- Invite links are `/?invite=<token>`; the page and accept card are in `frontend/src/Friends.tsx`.

## Deploy

```powershell
.\deploy\push_to_pi.ps1
```

Builds the frontend, uploads code + build to `pi:/var/www/websites/polyspeedrun`, then runs
`deploy/pi_setup.sh` on the Pi. That script is safe to re-run: it updates the Python packages, the
systemd unit (`polyspeedrun-api`), the nginx site and the Cloudflare tunnel rule only when they change,
then restarts the backend and checks it.

## On the Pi

| What           | Where / command                                            |
|----------------|------------------------------------------------------------|
| App files      | `/var/www/websites/polyspeedrun` (`.env` and `data/` live here)               |
| Backend logs   | `journalctl -u polyspeedrun-api -f`                             |
| Restart        | `sudo systemctl restart polyspeedrun-api`                       |
| nginx site     | `/etc/nginx/sites-available/polyspeedrun`                       |
| Re-run setup   | `bash /var/www/websites/polyspeedrun/deploy/pi_setup.sh`                      |

Traffic: visitor -> Cloudflare (HTTPS) -> cloudflared tunnel -> nginx :80 -> `/api/` to
127.0.0.1:8043, everything else from `frontend/dist`.

## Logo and icons

The "P" mark is built from the game's own pieces, materials and lighting (`frontend/src/game/look.ts`,
shared with the game; the P itself is in `frontend/src/brand/pMark.ts`). To regenerate the assets
after changing either, run `npm run dev` in `frontend/`, open `http://localhost:5191/brand.html`,
check the previews and click **Save all**. It writes:

- `public/favicon.svg`: vector favicon
- `public/icon-512.png`, `icon-192.png`, `apple-touch-icon.png`: home-screen icons with padding for OS masks
- `public/og-image.png`: 1200x630 share preview
- `src/brand/markSvg.ts`: the inline header mark

The export page and its save endpoint exist only in the dev server; `npm run build` leaves them out.
